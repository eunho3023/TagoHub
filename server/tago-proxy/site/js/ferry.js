// 연안여객선: 항구(ferry_ports.json)·항로(ferry_lines.json, 들르는 항구 순서·소요 시간)는 서버에 올린 앱과 같은 파일,
// 그날 운항(출항 시각·배 이름·정상/통제·통제 사유)은 한국해양교통안전공단 실시간 자료 (오늘부터 5일 뒤까지 나옴). 앱 data/Ferry.kt 와 같은 규칙
import { getText, esc, ymd, onReturn, cachedText, tryLater } from "./core.js";
import { act, header, note } from "./ui.js";
import { clock } from "./subway.js";
import { gotText } from "./airlive.js";
import { liveInfo, withForecast } from "./liveinfo.js";
import { tripList, duration, RecentRoutes, blank, dayOf, nowMin, searchForm, resultTop, pickTop, drawPicker, nameHit, nameStarts, bindDate, fullSido, sidoMatch, pickRows, sortBar, pickSub } from "./trips.js";

let dataP = null;
/** {ports: Map(코드 → {code, name, sido}), lines: {키 → {name, fwd, rev, stops: [[코드, 정박]]}}, places: 고를 수 있는 항구} */
function ferryData() {
  if (!dataP) dataP = Promise.all([cachedText("data/files/ferry_ports.json"), cachedText("data/files/ferry_lines.json")]).then(([p, l]) => {
    const ports = new Map((JSON.parse(p) || []).filter((r) => r[0] && r[1]).map((r) => [r[0], { code: r[0], name: r[1], sido: fullSido(r[4] || ""), lat: +r[2], lng: +r[3] }]));
    const lines = {};
    for (const [k, v] of Object.entries(JSON.parse(l) || {})) lines[k] = { name: v.n || "", fwd: v.f || 0, rev: v.r || 0, stops: (v.s || []).map((s) => [s[0], s[1] || "YY"]) };
    const used = new Set(Object.values(lines).flatMap((x) => x.stops.map((s) => s[0])));
    const places = [...ports.values()].filter((x) => used.has(x.code)).sort((a, b) => a.name.localeCompare(b.name, "ko"));
    return { ports, lines, places };
  }).catch((e) => { dataP = null; throw e; });
  return dataP;
}
/** 출발 항구와 같은 항로에 있는 항구 (도착으로 고를 수 있는 곳) */
function connected(lines, code) {
  const out = new Set();
  for (const l of Object.values(lines)) if (l.stops.some((s) => s[0] === code)) l.stops.forEach((s) => out.add(s[0]));
  out.delete(code);
  return out;
}

const sailMemo = new Map();
/** 그날 운항 목록 (1분 기억) */
async function sailings(day) {
  const hit = sailMemo.get(day);
  if (hit && Date.now() - hit.at < 60000) return hit.p;
  const p = getText("w/dg/B554035/oprt-schd-info-v2/get-oprt-schd-info-v2", { rlvtYmd: day }).then((t) => {
    if (/NOT_FOUND_DATA/.test(t)) return [];
    const root = JSON.parse(t)?.response;
    const code = String(root?.header?.resultCode ?? "");
    if (code && code !== "200" && code !== "00" && code !== "0") throw new Error(root?.header?.resultMsg || code);
    const items = root?.body?.items?.item;
    return (Array.isArray(items) ? items : items ? [items] : []).filter((m) => m.oport_cd && m.dest_cd).map((m) => ({
      time: String(m.sail_tm || "").padStart(4, "0"), ship: m.psnshp_nm || "", from: m.oport_cd, fromName: m.oport_nm || "", to: m.dest_cd, toName: m.dest_nm || "",
      lineKey: (m.lcns_seawy_cd || "") + "|" + (m.nvg_seawy_cd || ""), reverse: String(m.nvg_drc_cd) === "2", route: m.nvg_seawy_nm || m.lcns_seawy_nm || "",
      kind: m.nvg_se_nm || "", state: m.nvg_stts_nm || "", reason: [m.cntrl_rsn_nm, m.nnavi_rsn_nm, m.cnls_etc_rsn].find((v) => v && v !== "null") || null,
    }));
  });
  const memo = { at: Date.now(), p, got: 0 };
  sailMemo.set(day, memo);
  p.then(() => { memo.got = Date.now(); }, () => {});
  p.catch(() => sailMemo.delete(day));
  return p;
}
/** 이 운항이 들르는 항구 (출항지부터 도착지까지). 역방향은 거꾸로, 정박 표시가 N 인 곳은 건너뜀 (앱 Ferry.stopsOf) */
function stopsOf(s, line) {
  const pair = [s.from, s.to];
  if (!line) return pair;
  const seq = s.reverse ? [...line.stops].reverse() : line.stops;
  const i = seq.findIndex((x) => x[0] === s.from);
  if (i < 0) return pair;
  let j = -1;
  for (let k = i + 1; k < seq.length; k++) if (seq[k][0] === s.to) { j = k; break; }
  if (j < 0) return pair;
  const flag = s.reverse ? 1 : 0;
  return seq.slice(i, j + 1).filter((x, k) => k === 0 || k === j - i || x[1][flag] !== "N").map((x) => x[0]);
}
/**
 * 지도 "여객선 통제" 레이어 (topis.js): 오늘 출항편이 있는 항구마다 [{code, name, lat, lng, total, stopped, rows}].
 * stopped: 통제·운항 안 함 편 수, ctrl: 그중 통제(기상악화·풍랑주의보 등) 편 수, rows: 그 편들 [{time, to, route, why, ctrl}] (통제 먼저, 출항 시각 순)
 */
export async function ferryPorts() {
  const [data, list] = await Promise.all([ferryData(), sailings(ymd())]);
  const by = new Map();
  for (const s of list) {
    const p = data.ports.get(s.from);
    if (!p || !(p.lat > 32 && p.lng > 124)) continue;
    if (!by.has(s.from)) by.set(s.from, { code: p.code, name: p.name, lat: p.lat, lng: p.lng, total: 0, stopped: 0, ctrl: 0, rows: [] });
    const x = by.get(s.from);
    x.total++;
    if (s.kind === "통제" || s.kind === "비운") {
      x.stopped++;
      if (s.kind === "통제") x.ctrl++;
      x.rows.push({ time: `${s.time.slice(0, 2)}:${s.time.slice(2)}`, to: s.toName, route: s.route, why: status(s), ctrl: s.kind === "통제" });
    }
  }
  for (const x of by.values()) x.rows.sort((a, b) => (a.ctrl !== b.ctrl ? (a.ctrl ? -1 : 1) : a.time < b.time ? -1 : 1));
  return [...by.values()];
}
/** "통제(풍랑주의보)" / "운항 안 함" / "운항 완료" / "통제 예보(기상악화)" / null (앱 Ferry.status) */
export function status(s) {
  if (s.kind === "통제") return "통제" + (s.reason ? `(${s.reason})` : "");
  if (s.kind === "비운") return "운항 안 함" + (s.reason ? `(${s.reason})` : "");
  if (s.state === "완료") return "운항 완료";
  // 2026-12-31 자료는 "운항중" (예전 문서는 "출항중")
  if (s.state === "운항중" || s.state === "출항중") return "운항 중";
  return s.forecast || (s.kind === "증회" || s.kind === "증선" ? s.kind : null);
}
/** dep 에서 출항해 arr 에 들르는 그날 운항 (도착 시각은 arr 이 종착이고 소요 시간을 알 때만) */
function trips(list, lines, dep, arr) {
  return list.map((s) => {
    if (s.from !== dep) return null;
    const line = lines[s.lineKey], stops = stopsOf(s, line);
    if (!stops.slice(1).includes(arr)) return null;
    const depMin = parseInt(s.time.slice(0, 2), 10) * 60 + parseInt(s.time.slice(2, 4), 10);
    if (!Number.isFinite(depMin)) return null;
    const min = line ? (s.reverse ? line.rev : line.fwd) : 0;
    const via = stops.length - 2;
    return { depMin, arrMin: arr === s.to && min > 0 ? depMin + min : null, ship: s.ship, route: s.route, status: status(s), via };
  }).filter(Boolean).sort((a, b) => a.depMin - b.depMin);
}

const ferry = blank();
export function ferryScreen(root, chipsHtml) {
  // 운항 자료는 오늘부터 5일 뒤까지 나옴 (2026-11 확인, 6일 뒤는 NOT_FOUND_DATA)
  const MAX = 5;
  let alive = true, list = null, failed = false, data = null;
  ferryData().then((d) => { data = d; if (alive) (ferry.searched && !ferry.editing ? load() : draw()); }).catch(() => { failed = true; draw(); });
  const search = () => { ferry.searched = true; ferry.editing = null; RecentRoutes.add("ferry", ferry.dep, ferry.arr); load(); };
  let seq = 0;
  const load = async () => {
    const my = ++seq;
    list = null; failed = false; draw();
    if (!ferry.dep || !ferry.arr || !data) return;
    const day = ymd(dayOf(ferry)), dep = ferry.dep.code, arr = ferry.arr.code, tomorrow = ferry.day === 1;
    let all;
    try { all = await sailings(day); } catch (e) { if (my === seq) { failed = true; list = []; draw(); } return; }
    if (my !== seq) return;   // 그사이 날짜·항구를 바꿈
    list = trips(all, data.lines, dep, arr); draw();
    // 내일 편은 통제 예보도 얹음 (15144520: 운항 자료는 "정상"인데 예보는 통제인 편이 있음, 2026-12-27). 늦게 와도 운항 목록은 먼저 보임
    if (!tomorrow) return;
    const fc = await liveInfo("ferry");
    if (fc && my === seq && alive && !ferry.editing) { list = trips(withForecast(all, day, fc), data.lines, dep, arr); draw(); }
  };
  const redraw = () => { if (ferry.searched && !ferry.editing) load(); else draw(); };
  function draw() {
    if (!alive) return;
    const h = header("타볼까", "여객선 운항") + chipsHtml;
    if (ferry.editing) {
      const top = h + pickTop(ferry, ferry.dep?.name, ferry.arr?.name, redraw);
      if (!data) { root.innerHTML = top + note(failed ? "항구 목록을 받지 못했어요. " + tryLater() : "항구 목록을 불러오는 중..."); return; }
      const q = ferry.q.replace(/\s/g, ""), other = ferry.editing === "arr" ? ferry.dep : null;
      const ok = other ? connected(data.lines, other.code) : null;
      const shown = data.places.filter((x) => (!ok || ok.has(x.code)) && (!q || nameHit(x.name, q) || sidoMatch(x.sido, q)));
      const rank = (a, b) => (nameStarts(a.name, q) ? 0 : 1) - (nameStarts(b.name, q) ? 0 : 1) || a.name.length - b.name.length;
      const inp = drawPicker(root, ferry, top, `<input id="q" type="search" placeholder="${ferry.editing === "dep" ? "출발" : "도착"} 항구 이름·초성" value="${esc(ferry.q)}" autocomplete="off">`,
        `${other ? note(`${other.name}에서 배로 갈 수 있는 항구만 보여요`) : ""}
        ${sortBar(draw)}<div class="list">${pickRows(shown, q, (x) => x.sido, rank, (x, d) => `<button class="row" ${act(() => {
          if (ferry.editing === "dep") { ferry.dep = x; if (ferry.arr && !connected(data.lines, x.code).has(ferry.arr.code)) ferry.arr = null; ferry.editing = ferry.arr ? null : "arr"; }
          else { ferry.arr = x; ferry.editing = null; }
          ferry.q = ""; ferry.editing ? draw() : redraw();
        })}><span class="grow"><b>${esc(x.name)}</b><small>${esc(pickSub(x.sido, d))}</small></span></button>`, (x) => [x.lat, x.lng])}</div>`);
      if (inp) inp.oninput = () => { ferry.q = inp.value; draw(); };
      return;
    }
    if (!ferry.searched) {
      root.innerHTML = h + searchForm(ferry, { key: "ferry", depName: ferry.dep?.name, arrName: ferry.arr?.name, label: (x) => x.name, max: MAX, redraw, search, button: "운항 조회" });
      bindDate(root, ferry, MAX, redraw);
      return;
    }
    const done = (html) => { root.innerHTML = h + resultTop(ferry, ferry.dep.name, ferry.arr.name, MAX, redraw) + html; bindDate(root, ferry, MAX, redraw); };
    if (failed) return done(note("운항 정보를 받지 못했어요. " + tryLater()));
    if (!list) return done(note("운항 정보를 불러오는 중..."));
    if (!list.length) return done(note(`${ferry.dep.name} → ${ferry.arr.name} 그날 운항이 없어요`));
    const r = tripList(root, list, nowMin(ferry), (x) => `<span class="grow"><b class="trip">${clock(x.depMin)}${x.arrMin != null ? "  →  약 " + clock(x.arrMin) : ""}</b>
      <small>${esc([x.arrMin != null ? "약 " + duration(x.arrMin - x.depMin) : null, x.via > 0 ? `경유 ${x.via}곳` : null, x.route].filter(Boolean).join(" · "))}</small></span>
      <span class="right"><b class="sm">${esc(x.ship)}</b>${x.status ? `<small class="${/통제|안 함/.test(x.status) ? "red" : ""}">${esc(x.status)}</small>` : ""}</span>`);
    const got = sailMemo.get(ymd(dayOf(ferry)))?.got;
    done(r.html + note((got ? gotText(got, "한국해양교통안전공단") + ". " : "한국해양교통안전공단 운항 정보예요. ") + (list.some((x) => x.arrMin != null) ? "걸리는 시간은 항로 표준 시간이에요. " : "") + "날씨에 따라 바뀔 수 있으니 출항 전 선사에 확인해 주세요."));
    r.after();
  }
  draw();
  const offReturn = onReturn(() => { if (alive && failed) load(); });
  return () => { alive = false; offReturn(); };
}
