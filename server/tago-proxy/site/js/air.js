// 항공: 국내선·국제선 시간표(서버에 올린 운항 파일, 인천공항 국제선은 들어 있지 않아 "인천공항 운항"으로) + 한국공항공사 실시간 운항, 공항 화면(실시간 혼잡도·출발·도착·기본 정보), 인천공항 운항.
import { getText, cached, esc, seoulNow, addDays, ymd, isoDay, scheduleDay, pad2, onReturn, cachedText, tryLater } from "./core.js";
import { act, header, note, sectionHead, chips } from "./ui.js";
import { go } from "./nav.js";
import { clock } from "./subway.js";
import { liveInfo, gateWait, nextBuses, allBuses } from "./liveinfo.js";
import { RecentRoutes, blank, dayOf, nowMin, searchForm, resultTop, bindDate, pickRows, sortBar, pickSub } from "./trips.js";

const duration = (min) => (min >= 60 ? `${Math.floor(min / 60)}시간${min % 60 ? " " + (min % 60) + "분" : ""}` : min + "분");
const WEEK = "월화수목금토일";
export const ICN = "ICN";
const LOT_AIRPORT = { GMP: "김포", PUS: "김해", CJU: "제주", TAE: "대구", KWJ: "광주", RSU: "여수", USN: "울산", KUV: "군산", WJU: "원주", CJJ: "청주", MWX: "무안", HIN: "사천", YNY: "양양" };

// ── 시간표 파일 ──
let dataP = null;
function load() {
  if (!dataP) dataP = Promise.all(["air_schedule.tsv", "air_airports.tsv", "air_airlines.tsv"].map((f) => cachedText("data/files/" + f))).then(([s, a, l]) => {
    const names = (t) => Object.fromEntries(t.split("\n").map((x) => x.split("\t")).filter((f) => f.length >= 2 && f[0].trim()).map((f) => [f[0].trim(), f[1].trim()]));
    const min = (t) => { const [h, m] = t.split(":").map((x) => parseInt(x, 10)); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
    const rows = s.split("\n").map((l) => l.split("\t")).filter((f) => f.length >= 10).map((f) => ({
      intl: f[0] === "I", airline: f[1], flight: f[2], dep: f[3], arr: f[4], depMin: min(f[5]), arrMin: min(f[6]),
      days: new Set([...f[7]].map((c) => WEEK.indexOf(c) + 1).filter((x) => x > 0)), start: f[8].trim(), end: f[9].trim(),
    })).filter((r) => r.depMin != null && r.arrMin != null && /^\d{4}-\d\d-\d\d$/.test(r.start));
    // 공항 지역 (셋째 칸: 한국·일본·중국·아시아·미주…). 국제선 출·도착 공항을 고르기 목록에서 지역별로 묶음
    const areas = Object.fromEntries(a.split("\n").map((x) => x.split("\t")).filter((f) => f.length >= 2 && f[0].trim()).map((f) => [f[0].trim(), (f[2] || "").trim()]));
    return { rows, airports: names(a), airlines: names(l), areas };
  }).catch((e) => { dataP = null; throw e; });
  return dataP;
}
function flights(rows, dep, arr, t) {
  const pair = rows.filter((r) => r.dep === dep && r.arr === arr);
  if (!pair.length) return { list: [], projected: false };
  const date = `${t.y}-${pad2(t.m)}-${pad2(t.d)}`, d = isoDay(t);
  const exact = pair.filter((r) => date >= r.start && date <= r.end && r.days.has(d));
  const lastEnd = rows.reduce((m, r) => (r.end > m ? r.end : m), "");
  let picked = exact, projected = false;
  if (!exact.length && date > lastEnd) {
    const e = new Date(lastEnd + "T00:00:00Z"); e.setUTCDate(e.getUTCDate() - 7);
    const tail = e.toISOString().slice(0, 10);
    picked = pair.filter((r) => r.end >= tail && r.days.has(d)); projected = true;
  }
  const seen = new Set();
  const list = picked.filter((r) => !seen.has(r.flight + "|" + r.depMin) && seen.add(r.flight + "|" + r.depMin)).sort((a, b) => a.depMin - b.depMin)
    .map((r) => ({ airline: r.airline, flight: r.flight, depMin: r.depMin, arrMin: r.arrMin < r.depMin ? r.arrMin + 1440 : r.arrMin }));
  return { list, projected: projected && list.length > 0 };
}

// ── 실시간 (서버 /w/kac/, /w/icn/) ──
function rows(body) {
  const b = body?.response?.body;
  const items = b?.items;
  const raw = items && !Array.isArray(items) ? items.item : items;
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
}
const total = (body) => parseInt(body?.response?.body?.totalCount, 10) || 0;
const hhmm = (s) => (s && String(s).length >= 12 ? `${String(s).slice(8, 10)}:${String(s).slice(10, 12)}` : null);
const S = (v) => (v == null || v === "" || v === "null" ? null : String(v).trim());
export const normNo = (n) => n.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

export async function status(code, day) {
  if (code === ICN) {
    const term = (t) => ({ P01: "T1", P02: "탑승동", P03: "T2" })[t] || null;
    const one = async (dep) => {
      const out = [];
      for (let page = 1; page <= 5; page++) {
        const body = JSON.parse(await getText("w/icn/" + (dep ? "dep" : "arr"), { date: day, pageNo: page }));
        const r = rows(body);
        out.push(...r.filter((m) => S(m.flightId)).map((m) => ({
          flight: S(m.flightId), airline: S(m.airline) || "", scheduled: hhmm(m.scheduleDatetime), estimated: hhmm(m.estimatedDatetime), remark: S(m.remark),
          departure: dep, other: S(m.airport) || "", gate: [term(m.terminalId), S(m.gateNumber) !== "-" ? S(m.gateNumber) : null].filter(Boolean).join(" ") || null,
          codeshare: String(m.codeshare || "").toLowerCase() === "slave",
        })));
        if (r.length < 1000 || out.length >= total(body)) break;
      }
      return out;
    };
    return (await Promise.all([one(true), one(false)])).flat();
  }
  if (!(code in LOT_AIRPORT) && code !== "KPO") return [];
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const body = JSON.parse(await getText("w/kac/flight-aircraft-status/info", { air: code, date: day, pageNo: page }));
    const r = rows(body);
    out.push(...r.filter((m) => S(m.airFln)).map((m) => ({
      flight: S(m.airFln), airline: S(m.airlineKorean) || "", scheduled: hhmm(m.std), estimated: hhmm(m.etd), remark: S(m.rmkKor),
      departure: m.io === "O", other: S(m.city) || "", gate: S(m.gate), codeshare: m.cdsrYn === "Y",
    })));
    if (r.length < 100 || out.length >= total(body)) break;
  }
  return out;
}

/** 공항 실시간 정보. 하나도 못 받으면 failed (정보가 없는 공항과 가림) */
export async function live(code) {
  let asked = 0, missed = 0;
  const safe = (p) => { asked++; return p.then((t) => rows(JSON.parse(t))).catch(() => { missed++; return []; }); };
  const v = { GMP: "v1", CJU: "v1", PUS: "v2", CJJ: "v2", TAE: "v2" }[code];
  const [cong, proc, lots] = await Promise.all([
    v ? safe(getText("w/kac/airport-congestion/" + v)) : [], safe(getText("w/kac/airport-process-time/v1")), safe(getText("w/kac/parking-congestion/info")),
  ]);
  const c = cong.find((m) => m.IATA_APCD === code), p = proc.find((m) => m.IATA_APCD === code);
  const n = (x) => (x == null || x === "" ? null : parseInt(x, 10));
  return {
    failed: missed === asked,
    time: S(c?.PRC_HR), levels: ["A", "B", "C"].map((k) => n(c?.[`CGDR_${k}_LVL`])), all: n(c?.CGDR_ALL_LVL),
    processTime: S(p?.PRC_HR), processOpen: p ? n(p.OPR_STS_CD) === 1 : null, processSec: n(p?.STY_TCT_AVG_ALL),
    lots: LOT_AIRPORT[code] ? lots.filter((m) => String(m.airportKor || "").startsWith(LOT_AIRPORT[code])).map((m) => [S(m.parkingAirportCodeName), S(m.parkingCongestion), S(m.parkingCongestionDegree)]).filter((x) => x[0]) : [],
  };
}

async function staticInfo(code) {
  const root = await cached("data/files/airport_info.json");
  for (const [short, m] of Object.entries(root.airports || {})) {
    if (m.code !== code) continue;
    return {
      name: m.name || short, address: S(m.address), phone: S(m.phone),
      transport: (m.transport || []).filter((t) => t.type).map((t) => [t.type, t.routes || ""]),
      lounges: (m.lounges || []).map((l) => [l.name, l.place, l.hours].filter(Boolean).join(" · ")).filter(Boolean),
      shops: (m.shops || []).length, delay: m.delay?.["국내"] || {}, cancel: m.cancel?.["국내"] || {},
    };
  }
  return null;
}
const levelLabel = (l) => ({ 1: "원활", 2: "보통", 3: "혼잡", 4: "매우 혼잡" })[l] || "정보 없음";
const levelColor = (l) => ({ 1: "#2E9E5B", 2: "#3B7DDD", 3: "#F08C00", 4: "#D7262E" })[l] || "#9E9E9E";

// 국내 공항 이름 (공항 이름 파일 air_airports.tsv 에 김해·사천이 빠져 "PUS"·"HIN" 으로 보였음)
const KR_AIRPORTS = { GMP: "김포", CJU: "제주", PUS: "김해", TAE: "대구", CJJ: "청주", KWJ: "광주", YNY: "양양", USN: "울산", RSU: "여수",
  HIN: "사천", KPO: "포항경주", KUV: "군산", WJU: "원주", MWX: "무안", ICN: "인천" };

// 국내 공항 자리 [위도, 경도] (가까운순 고르기용)
const AIRPORT_POS = { GMP: [37.5583, 126.7906], CJU: [33.5113, 126.4930], PUS: [35.1795, 128.9382], TAE: [35.8941, 128.6589], CJJ: [36.7166, 127.4991],
  KWJ: [35.1264, 126.8089], YNY: [38.0613, 128.6692], USN: [35.5935, 129.3518], RSU: [34.8423, 127.6169], HIN: [35.0886, 128.0703],
  KPO: [35.9879, 129.4204], KUV: [35.9038, 126.6158], WJU: [37.4381, 127.9604], MWX: [34.9914, 126.3828], ICN: [37.4602, 126.4407] };

// ── 항공 시간표 화면 (대중교통 → 항공): 국내선 + 김포·김해·제주·대구·청주 등 국제선 (2026-12-02 국제선도) ──
// 앱처럼 출발·도착은 빈칸에서 시작 (예전엔 김포→제주가 미리 들어가 있었음), 아래 날짜와 "시간표 조회" 버튼
const air = blank();
export function airScreen(root, chipsHtml) {
  const MAX = 30;
  let alive = true, data = null, failed = false, liveMap = new Map();
  const name = (c) => { const n = data?.airports[c] || KR_AIRPORTS[c]; return n ? (n.endsWith("공항") ? n : n + "공항") : c; };
  /** 고르기 목록 묶음: 국내 공항 먼저, 해외는 지역(일본·중국·아시아·미주…) */
  const areaOf = (c) => { const a = data?.areas?.[c]; return KR_AIRPORTS[c] || a === "한국" ? "국내 공항" : a || "해외"; };
  const loadLive = async () => {
    liveMap = new Map();
    // 실시간 운항은 오늘만
    if (air.day || !air.searched || !air.dep) return;
    const want = air.dep;
    const st = await status(air.dep, ymd()).catch(() => []);
    if (want !== air.dep) return;
    liveMap = new Map(st.filter((s) => s.departure && s.other).map((s) => [normNo(s.flight), s]));
    if (alive) draw();
  };
  const search = () => { air.searched = true; air.editing = null; RecentRoutes.add("air", air.dep, air.arr); root.scrollTop = 0; draw(); loadLive(); };
  const redraw = () => { draw(); if (air.searched && !air.editing) loadLive(); };
  function draw() {
    if (!alive) return;
    let h = header("타볼까", "항공 시간표 (국내선·국제선)") + chipsHtml;
    if (failed) { root.innerHTML = h + note("시간표를 받지 못했어요. " + tryLater()); return; }
    if (!data) { root.innerHTML = h + note("시간표를 불러오는 중..."); return; }
    if (air.editing) {
      const box = (k, title) => `<button class="pbox ${air.editing === k ? "on" : ""} ${air[k] ? "" : "empty"}" ${act(() => { air.editing = k; draw(); })}><small>${title}</small><b>${esc(air[k] ? name(air[k]) : title + " 고르기")}</b></button>`;
      // 가나다순(공항 이름) · 가까운순 (trips.js sortBar). 한 목록이라 시·도 머리 없이
      // 한쪽을 골랐으면 그 공항과 바로 잇는 공항만 (국제선이 들어와 공항이 80곳 넘음)
      const other = air.editing === "arr" ? air.dep : null;
      const pairs = other ? data.rows.filter((r) => r.dep === other || r.arr === other) : data.rows;
      const codes = [...new Set(pairs.flatMap((r) => [r.dep, r.arr]))].filter((c) => c !== other).map((c) => ({ code: c, name: name(c), area: areaOf(c) }));
      const byName = (a, b) => a.name.localeCompare(b.name, "ko");
      root.innerHTML = h + `<div class="searchtop"><div class="pboxes">${box("dep", "출발")}<span class="swap"></span>${box("arr", "도착")}</div></div>${sortBar(draw)}` +
        note(other ? `${name(other)}에서 바로 가는 공항만 보여요` : "인천공항 국제선은 시간표 파일에 없어 아래 '인천공항 운항'에서 실시간으로 볼 수 있어요") +
        `<div class="list">${pickRows(codes, "", (x) => x.area, byName, ({ code: c }, d) => `<button class="row" ${act(() => {
        air[air.editing] = c;
        // 출발을 바꿨는데 도착과 바로 잇는 편이 없으면 도착을 비움
        if (air.editing === "dep" && air.arr && !data.rows.some((r) => r.dep === c && r.arr === air.arr)) air.arr = null;
        // 출발을 고르고 도착이 비었으면 도착 고르기로 (조회는 버튼으로)
        air.editing = air.editing === "dep" && !air.arr ? "arr" : null;
        draw();
      })}><span class="grow"><b>${esc(name(c))}</b>${d != null ? `<small>${esc(pickSub("", d))}</small>` : ""}</span><small>${c}</small></button>`, (x) => AIRPORT_POS[x.code])}</div>`;
      return;
    }
    if (!air.searched) {
      root.innerHTML = h + searchForm(air, { key: "air", depName: air.dep && name(air.dep), arrName: air.arr && name(air.arr), label: name, max: MAX, redraw, search });
      bindDate(root, air, MAX, redraw);
      return;
    }
    const t = dayOf(air);
    h += resultTop(air, name(air.dep), name(air.arr), MAX, redraw);
    h += `<div class="links">${[air.dep, air.arr].map((c) => `<button class="link" ${act(() => go("airport", c, { name: name(c) }))}>${esc(name(c))} 정보</button>`).join("")}<button class="link" ${act(() => go("airport", ICN, { name: "인천국제공항" }))}>인천공항 운항</button></div>`;
    const r = flights(data.rows, air.dep, air.arr, t);
    if (!r.list.length) { root.innerHTML = h + note(`${name(air.dep)} → ${name(air.arr)} 그날 운항편이 없어요`); bindDate(root, air, MAX, redraw); return; }
    const now = nowMin(air);
    // 국제선은 출발·도착이 각 공항 현지 시각이라 걸리는 시간을 빼서 보이지 않음
    const intl = areaOf(air.dep) !== "국내 공항" || areaOf(air.arr) !== "국내 공항";
    const next = Math.max(0, r.list.findIndex((f) => f.depMin >= now));
    h += `<p class="note">${r.list.length}편${air.day ? "" : ` · 남은 편 ${r.list.filter((f) => f.depMin >= now).length}`}${r.projected ? " · 시간표 기간이 지나 지난주 운항으로 예상" : ""}</p>
      <div class="list">${r.list.map((f, i) => {
        const s = liveMap.get(normNo(f.flight));
        const tt = s ? [s.remark, s.estimated && s.estimated !== s.scheduled ? "변경 " + s.estimated : null, s.gate ? "탑승구 " + s.gate : null].filter(Boolean).join(" · ") : "";
        return `<div class="row ${f.depMin < now ? "gone" : ""}" data-i="${i}"><span class="grow"><b class="trip">${clock(f.depMin)}  →  ${clock(f.arrMin)}</b><small>${intl ? "현지 시각" : duration(f.arrMin - f.depMin)}</small></span>
          <span class="right"><b class="sm">${esc(data.airlines[f.airline] || f.airline)}</b><small>${esc(f.flight)}</small>${tt ? `<small class="${/지연|결항|변경/.test(tt) ? "red" : "blue"}">${esc(tt)}</small>` : ""}</span></div>`;
      }).join("")}</div>`;
    const y = root.scrollTop;
    root.innerHTML = h;
    bindDate(root, air, MAX, redraw);
    if (y) root.scrollTop = y; else root.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: "start" });
  }
  const loadAll = () => { failed = false; load().then((d) => { data = d; draw(); }).catch(() => { failed = true; draw(); }); };
  loadAll();
  loadLive();
  draw();
  // 못 받은 채로 다른 앱에 갔다 돌아오거나 인터넷이 다시 켜지면 다시 받음 (onReturn)
  const offReturn = onReturn(() => { if (alive && failed) { loadAll(); draw(); } });
  return () => { alive = false; offReturn(); };
}

// ── 공항 화면 ──
/** 출국장 대기: 20분부터 주황, 40분부터 빨강 */
const waitColor = (min) => levelColor(min >= 40 ? 4 : min >= 20 ? 3 : 1);
export function airportScreen(root, p) {
  const code = p.id, icn = code === ICN;
  let alive = true, tab = icn ? 1 : 0, info, lv, fl, il, ib, area = "서울", bq = "";
  const today = ymd();
  function draw() {
    if (!alive) return;
    const tabs = ["실시간", "출발", "도착", "공항 정보", "공항버스"].map((l, i) => ({ label: l, i })).filter((t) => (icn ? t.i !== 3 : t.i !== 4));
    let h = header(info?.name || p.name || (icn ? "인천국제공항" : code), info?.address || null, { back: true }) + chips(tabs.map((t) => ({ label: t.label, on: tab === t.i, run: () => { tab = t.i; if (icn) icnLoad(); draw(); } })));
    const line = (l, r, c) => `<div class="row"><span class="grow">${esc(l)}</span>${r ? `<b style="${c ? "color:" + c : ""}">${esc(r)}</b>` : ""}</div>`;
    if (tab === 0 && icn) {
      if (il === undefined) { root.innerHTML = h + note("실시간 정보를 불러오는 중..."); return; }
      if (!il || (!il.gates.length && !il.lots.length)) { root.innerHTML = h + note("실시간 정보를 받지 못했어요. " + tryLater()); return; }
      for (const t of ["T1", "T2"]) {
        const g = il.gates.filter((x) => x.t === t), l = il.lots.filter((x) => x.name.startsWith(t));
        if (g.length) h += sectionHead(`제${t[1]}터미널 출국장 대기`) + `<div class="list">${g.map((x) => `<div class="row"><span class="grow"><b>${x.gate}번 출국장</b><small>${esc(`${x.people.toLocaleString()}명 대기 · 운영 ${x.hours}`)}</small></span><b style="color:${waitColor(x.max)}">${gateWait(x)}</b></div>`).join("")}</div>`;
        if (l.length) h += sectionHead(`제${t[1]}터미널 주차 빈자리`) + `<div class="list">${l.map((x) => line(x.name.slice(3), x.free ? x.free.toLocaleString() + "대" : "만차", x.free ? null : levelColor(4))).join("")}</div>`;
      }
      root.innerHTML = h + note("인천국제공항공사 실시간 자료예요. 운영하지 않는 출국장은 빼고 보여요.");
      return;
    }
    if (tab === 4) {
      if (ib === undefined) { root.innerHTML = h + note("공항버스를 불러오는 중..."); return; }
      if (!ib) { root.innerHTML = h + note("공항버스 정보를 받지 못했어요. " + tryLater()); return; }
      const areas = ["서울", "경기", "인천", "강원", "충청", "전라", "경상"].filter((a) => ib.list.some((x) => x.area === a));
      // 치는 동안 입력칸은 그대로 두고 아래만 바꿈 (한글 조합이 끊기지 않게)
      root.innerHTML = h + `<div class="searchbox"><input id="bq" type="search" placeholder="버스 번호·내리는 곳" value="${esc(bq)}" autocomplete="off"></div><div id="busbody"></div>`;
      const inp = root.querySelector("#bq"), box = root.querySelector("#busbody");
      const term = (n, ts, at, w, nowMin) => { const next = nextBuses(ts[w], nowMin); return !ts[w].length ? "" : `<small>제${n}터미널${at ? ` (${esc(at)})` : ""} <b class="wk">${next.length ? next.join(" · ") : "오늘 끝"}</b></small>`; };
      const all = (n, ts) => ["평일", "주말"].map((d, i) => (ts[i].length ? `<p><b>제${n}터미널 ${d}</b> ${allBuses(ts[i]).join(" · ")}</p>` : "")).join("");
      const fill = () => {
        const q = bq.replace(/\s/g, ""), now = seoulNow(), nowMin = now.h * 60 + now.mi, w = scheduleDay() >= 6 ? 1 : 0;
        const shown = ib.list.filter((x) => (q ? (x.name + x.route).replace(/\s/g, "").includes(q) : x.area === area));
        box.innerHTML = (q ? "" : chips(areas.map((a) => ({ label: a, on: a === area, run: () => { area = a; fill(); } })))) +
          (shown.length ? `<div class="list">${shown.map((x) => `<div class="row col"><span class="flexrow"><b class="grow">${esc(x.name)}</b>${x.fare ? `<b>${x.fare.toLocaleString()}원</b>` : ""}</span>
            ${x.route ? `<small>${esc(x.route)}</small>` : ""}${term(1, x.t1, x.p1, w, nowMin)}${term(2, x.t2, x.p2, w, nowMin)}<small>${esc([x.cls, x.co].filter(Boolean).join(" · "))}</small>
            ${x.t1.some((t) => t.length) || x.t2.some((t) => t.length) ? `<details class="lift"><summary>시간표 모두 보기</summary>${all(1, x.t1)}${all(2, x.t2)}</details>` : ""}</div>`).join("")}</div>` : note("찾는 공항버스가 없어요")) +
          note("인천공항에서 떠나는 시각이에요 (인천국제공항공사). 어른 요금이고, 바뀔 수 있으니 타기 전에 운수사에 확인해 주세요.");
      };
      fill();
      inp.oninput = () => { bq = inp.value; fill(); };
      return;
    }
    if (tab === 0) {
      if (!lv) { root.innerHTML = h + note("실시간 정보를 불러오는 중..."); return; }
      if (lv.failed) { root.innerHTML = h + note("실시간 정보를 받지 못했어요. " + tryLater()); return; }
      if (lv.all != null || lv.levels.some((x) => x != null)) h += sectionHead("출국장 혼잡도" + (lv.time ? ` · ${lv.time}시 기준` : "")) + `<div class="list">${line("전체", levelLabel(lv.all), levelColor(lv.all))}${lv.levels.map((x, i) => (x != null ? line("ABC"[i] + " 구역", levelLabel(x), levelColor(x)) : "")).join("")}</div>`;
      if (lv.processSec != null || lv.processOpen != null) h += sectionHead("출국 소요시간" + (lv.processTime ? ` · ${lv.processTime}시 기준` : "")) + `<div class="list">${line("보안검색까지 평균", lv.processOpen === false ? "운영 안 함" : lv.processSec != null ? `약 ${Math.max(1, Math.round(lv.processSec / 60))}분` : null)}</div>`;
      if (lv.lots.length) h += sectionHead("주차장") + `<div class="list">${lv.lots.map(([n, a, b]) => line(n, [a, b].filter(Boolean).join(" · ") || null)).join("")}</div>`;
      if (lv.all == null && lv.levels.every((x) => x == null) && lv.processSec == null && !lv.lots.length) h += note("이 공항은 실시간 정보가 없어요");
      root.innerHTML = h;
      return;
    }
    if (tab === 3) {
      if (info === undefined) { root.innerHTML = h + note("공항 정보를 불러오는 중..."); return; }
      if (!info) { root.innerHTML = h + note("공항 정보가 없어요"); return; }
      h += sectionHead("기본 정보") + `<div class="list">${info.address ? line(info.address) : ""}${info.phone ? line("대표 전화", info.phone) : ""}${info.shops ? line("입점 매장", info.shops + "곳") : ""}</div>`;
      if (info.transport.length) h += sectionHead("교통편") + `<div class="list">${info.transport.map(([t, r]) => `<div class="row col"><b>${esc(t)}</b>${r ? `<small>${esc(r)}</small>` : ""}</div>`).join("")}</div>`;
      if (info.lounges.length) h += sectionHead("라운지") + `<div class="list">${info.lounges.map((l) => line(l)).join("")}</div>`;
      if (info.delay["지연율(퍼센트)"] || info.cancel["결항률(퍼센트)"]) h += sectionHead("국내선 지연·결항 (지난해)") + `<div class="list">${info.delay["지연율(퍼센트)"] ? line("지연율", info.delay["지연율(퍼센트)"] + "%") : ""}${info.cancel["결항률(퍼센트)"] ? line("결항률", info.cancel["결항률(퍼센트)"] + "%") : ""}</div>`;
      root.innerHTML = h;
      return;
    }
    if (fl === null) { root.innerHTML = h + note("실시간 운항 정보를 받지 못했어요. " + tryLater()); return; }
    if (!fl) { root.innerHTML = h + note("실시간 운항을 불러오는 중..."); return; }
    const dep = tab === 1, seen = new Set();
    const list = fl.filter((f) => f.departure === dep && !f.codeshare && !seen.has(f.flight + f.scheduled) && seen.add(f.flight + f.scheduled)).sort((a, b) => (a.scheduled || "99").localeCompare(b.scheduled || "99"));
    if (!list.length) { root.innerHTML = h + note("오늘 실시간 운항 정보가 없어요"); return; }
    const t = seoulNow(), from = pad2(Math.floor(Math.max(0, t.h * 60 + t.mi - 30) / 60)) + ":" + pad2(Math.max(0, t.h * 60 + t.mi - 30) % 60);
    let next = list.findIndex((f) => (f.scheduled || "") >= from); if (next < 0) next = list.length - 1;
    root.innerHTML = h + `<div class="list">${list.map((f, i) => {
      const changed = f.estimated && f.estimated !== f.scheduled;
      return `<div class="row" data-i="${i}"><span class="grow"><b class="trip ${changed ? "red" : ""}">${esc(changed ? f.estimated : f.scheduled || "")}${changed ? `<small class="inl"> 예정 ${esc(f.scheduled)}</small>` : ""}</b>
        <small>${esc([(dep ? "→ " : "← ") + f.other, f.airline, f.flight].join("  ·  "))}</small></span>
        <span class="right">${f.remark ? `<b class="sm ${/지연|결항/.test(f.remark) ? "red" : "blue"}">${esc(f.remark)}</b>` : ""}${dep && f.gate ? `<small>탑승구 ${esc(f.gate)}</small>` : ""}</span></div>`;
    }).join("")}</div>`;
    root.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: "start" });
  }
  if (!icn) {
    staticInfo(code).then((x) => { info = x; draw(); }).catch(() => { info = null; draw(); });
    liveLoad();
  } else info = null;
  function icnLoad() {
    if (tab === 0) liveInfo("icn").then((x) => { il = x || il || null; if (tab === 0) draw(); });
    if (tab === 4 && !ib) liveInfo("icnbus").then((x) => { ib = x; if (tab === 4) draw(); });
  }
  function liveLoad() { live(code).then((x) => { lv = x; if (tab === 0) draw(); }); }
  // 못 받은 것(null)과 오늘 편이 없는 것(빈 목록)을 가림
  function flLoad() { status(code, today).then((x) => { fl = x; if (tab === 1 || tab === 2) draw(); }).catch(() => { fl = null; if (tab === 1 || tab === 2) draw(); }); }
  flLoad();
  const offReturn = onReturn(() => { if (!alive) return; if (fl === null) flLoad(); if (lv?.failed) liveLoad(); });
  draw();
  return () => { alive = false; offReturn(); };
}
