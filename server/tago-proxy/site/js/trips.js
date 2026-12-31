// 기차(서버에 올린 한국철도공사 시간표 + 국토교통부 종류·요금)와 고속·시외버스(국토교통부, 0편이면 국가교통DB 평일 기준) 시간표.
// 앱 TimetablePane 처럼: 출발·도착은 빈칸에서 시작(직접 고른 것만), 아래 날짜와 "시간표 조회" 버튼, 그 아래 최근 조회.
// 조회하면 구간 요약·수정, 날짜 막대(전날·다음날·달력), 편 목록.
import { getText, xmlRows, esc, seoulNow, addDays, ymd, isoDay, scheduleDay, pad2, onReturn, cachedText, storeGet, storeSet, tryLater, distText } from "./core.js";
import { locate } from "./geo.js";
import { act, header, note, sectionHead } from "./ui.js";
import { clock } from "./subway.js";
import { hasInitials, choIndexOf } from "./busdata.js";
import { pickedTrain, clearTrain, trainCardHtml } from "./trainpick.js";
import { lateScreen } from "./trainlateui.js";
import { onRail } from "./trainlate.js";
import { go, unfold } from "./nav.js";
import { norm } from "./trainfare.js";
import { runsOn, isExtra, extraNos, IRREGULAR_KIND } from "./railtrains.js";
export { runsOn };
import * as Edits from "./edits.js";
import { parseWeekday, weekdayTrips, weekdayNote, WEEKDAY_SOURCE, groupTerminals, idsOf, codePairs, inTago, mergeTrips, reachable, weekdayVias, noTimetable, emptyNote } from "./coachweekday.js";

export const duration = (min) => (min >= 60 ? `${Math.floor(min / 60)}시간${min % 60 ? " " + (min % 60) + "분" : ""}` : min + "분");
const won = (n) => n.toLocaleString("ko-KR") + "원";
const WEEK = "월화수목금토일";

/**
 * 시·도 이름을 정식 이름으로 ("강원" → "강원특별자치도", "전북" → "전북특별자치도", "인천" → "인천광역시").
 * 광주광역시와 전라남도는 전남광주통합특별시로 합쳐짐 (한국해양교통안전공단 여객선 자료도 이 이름). 모르는 이름은 그대로
 */
const SIDO = [
  [/^서울/, "서울특별시"], [/^부산/, "부산광역시"], [/^대구/, "대구광역시"], [/^인천/, "인천광역시"], [/^(광주|전남광주|전라남|전남)/, "전남광주통합특별시"],
  [/^대전/, "대전광역시"], [/^울산/, "울산광역시"], [/^세종/, "세종특별자치시"], [/^경기/, "경기도"], [/^강원/, "강원특별자치도"],
  [/^(충청북|충북)/, "충청북도"], [/^(충청남|충남)/, "충청남도"], [/^(전라북|전북)/, "전북특별자치도"], [/^(경상북|경북)/, "경상북도"],
  [/^(경상남|경남)/, "경상남도"], [/^제주/, "제주특별자치도"],
];
export function fullSido(s) {
  const t = String(s || "").trim();
  const hit = t && SIDO.find(([re]) => re.test(t));
  return hit ? hit[1] : t;
}
/** 검색: 정식 이름과 줄인 이름(충남·전남·경북…) 둘 다로 찾게 */
const SHORT = { 충청북도: "충북", 충청남도: "충남", 경상북도: "경북", 경상남도: "경남", 전북특별자치도: "전북 전라북도", 전남광주통합특별시: "전남 광주 전라남도" };
/** 이름에 검색어가 드는지 (띄어쓰기 무시, 초성 "ㅅㅇ" 도) */
export const nameHit = (name, q) => !q || String(name).replace(/\s/g, "").includes(q) || (hasInitials(q) && choIndexOf(name, q) >= 0);
/** 이름이 검색어로 시작하는지 (초성도) */
export const nameStarts = (name, q) => String(name).startsWith(q) || (hasInitials(q) && choIndexOf(name, q) === 0);
export const sidoMatch = (full, q) => !q || full.includes(q) || (SHORT[full] || "").includes(q);
// ── 고르기 목록 차례: 가나다순(시·도별) · 가까운순(내 위치에서) — 기차·고속시외·여객선·항공 같이 씀 ──
const SORT_KEY = "tagohub.pickSort";
let sortMode = (() => { try { return localStorage.getItem(SORT_KEY) === "near" ? "near" : "name"; } catch (e) { return "name"; } })();
/** 내 위치 [위도, 경도] (가까운순을 처음 고를 때 한 번 받음), "wait" 받는 중, "fail" 못 받음 */
let here = null;
const meters = (a, b) => {
  const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r;
  return Math.hypot(x, y) * 6371000;
};
/** 지금 가까운순으로 볼 수 있으면 내 위치, 아니면 null */
const nearFrom = () => (sortMode === "near" && Array.isArray(here) ? here : null);
function askHere(redraw) {
  if (Array.isArray(here) || here === "wait") return;
  here = "wait";
  locate().then((p) => { here = [p[0], p[1]]; }, () => { here = "fail"; }).then(redraw);
}
/** 가나다순·가까운순 단추 (+ 위치 안내). redraw: 목록 다시 그리기 */
export function sortBar(redraw) {
  if (sortMode === "near") askHere(redraw);
  const set = (m) => { sortMode = m; try { localStorage.setItem(SORT_KEY, m); } catch (e) { /* 못 씀 */ } if (m === "near" && here === "fail") here = null; redraw(); };
  return `<div class="seg">${[["name", "가나다순"], ["near", "가까운순"]].map(([m, l]) => `<button class="${sortMode === m ? "on" : ""}" ${act(() => set(m))}>${l}</button>`).join("")}</div>` +
    (sortMode !== "near" ? "" : here === "wait" ? note("내 위치를 받는 중이에요. 받기 전에는 가나다순으로 보여요.") :
      here === "fail" ? note("내 위치를 받지 못해 가나다순으로 보여요. 위치 권한을 확인해 주세요.") : "");
}
/** 고르기 줄의 작은 글자: 시·도 (가까운순이면 거리도) */
export const pickSub = (region, d) => [region, d != null ? distText(d) : null].filter(Boolean).join(" · ");

/**
 * 고르기 목록 줄들: 가까운순(내 위치를 받았을 때)이면 posOf 좌표가 있는 것을 거리 차례로(row 두 번째 값이 거리 m).
 * 가나다순이면 검색어가 없을 때 모두를 시·도별로 (SIDO 차례, 이름 가나다), 있으면 맞는 것 모두를 rank 차례로.
 * 예전엔 검색어 없이 열면 짧은 이름 차례로 80곳까지만 보여 서울·수원·동대구 같은 큰 역과 터미널이 빠졌음 (2026-11-30)
 */
export function pickRows(items, q, regionOf, rank, row, posOf) {
  const me = posOf && nearFrom();
  if (me) {
    const withD = items.map((x) => { const p = posOf(x); return [x, p && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? meters(me, p) : Infinity]; });
    return withD.sort((a, b) => a[1] - b[1] || a[0].name.localeCompare(b[0].name, "ko")).map(([x, d]) => row(x, Number.isFinite(d) ? d : null)).join("");
  }
  if (q) return [...items].sort(rank).map((x) => row(x, null)).join("");
  const order = SIDO.map(([, n]) => n), at = (r) => { const i = order.indexOf(r); return i < 0 ? order.length : i; };
  const sorted = [...items].sort((a, b) => at(regionOf(a)) - at(regionOf(b)) || String(regionOf(a)).localeCompare(String(regionOf(b)), "ko") || a.name.localeCompare(b.name, "ko"));
  let last = null, out = "";
  for (const x of sorted) {
    const r = regionOf(x) || "기타";
    if (r !== last) { out += `</div>${sectionHead(r)}<div class="list">`; last = r; }
    out += row(x, null);
  }
  return out;
}

/** 최근 조회한 구간 (앱 RecentRoutes 처럼 수단마다 3개, 이 브라우저에 저장). 조회 버튼을 누른 구간만 남김 */
export const RecentRoutes = {
  load(key) {
    try { const v = JSON.parse(storeGet("recent." + key) || "[]"); return Array.isArray(v) ? v.filter((r) => r && r.dep && r.arr) : []; } catch (e) { return []; }
  },
  add(key, dep, arr) {
    const id = (x) => JSON.stringify(x);
    const next = [{ dep, arr }, ...this.load(key).filter((r) => !(id(r.dep) === id(dep) && id(r.arr) === id(arr)))].slice(0, 3);
    storeSet("recent." + key, JSON.stringify(next));
  },
};

/** 고른 날 (st.day: 오늘부터 며칠 뒤) */
export const dayOf = (st) => addDays(seoulNow(), st.day || 0);
const isoDate = (t) => `${t.y}-${pad2(t.m)}-${pad2(t.d)}`;
const dayLabel = (st) => { const t = dayOf(st); return `${t.y}.${pad2(t.m)}.${pad2(t.d)} (${WEEK[isoDay(t) - 1]})${st.day === 0 ? " · 오늘" : st.day === 1 ? " · 내일" : ""}`; };
/** 날짜 막대: 전날 · 날짜(누르면 달력) · 다음날. max: 오늘부터 며칠 뒤까지 고를 수 있는지 */
export function dateBar(st, max, redraw) {
  const lo = seoulNow(), hi = addDays(lo, max);
  return `<div class="datebar">
    <button class="daystep" aria-label="전날" ${act(() => { st.day = Math.max(0, st.day - 1); redraw(); })} ${st.day <= 0 ? "disabled" : ""}>‹</button>
    <label class="datepick"><b>${dayLabel(st)}</b><input type="date" data-date min="${isoDate(lo)}" max="${isoDate(hi)}" value="${isoDate(dayOf(st))}" aria-label="날짜 고르기"></label>
    <button class="daystep" aria-label="다음날" ${act(() => { st.day = Math.min(max, st.day + 1); redraw(); })} ${st.day >= max ? "disabled" : ""}>›</button></div>`;
}
/** 날짜 막대의 달력 칸 연결 (그린 뒤에 부름) */
export function bindDate(root, st, max, redraw) {
  const inp = root.querySelector("[data-date]");
  if (!inp) return;
  inp.onclick = () => { try { inp.showPicker(); } catch (e) { /* 옛 브라우저는 그냥 칸 */ } };
  inp.onchange = () => {
    const [y, m, d] = inp.value.split("-").map(Number);
    if (!y) return;
    const t = seoulNow(), off = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(t.y, t.m - 1, t.d)) / 86400000);
    st.day = Math.max(0, Math.min(max, off));
    redraw();
  };
}
/** 출발·도착 칸 */
export function boxes(st, depName, arrName, redraw) {
  const b = (k, title, name) => `<button class="pbox ${st.editing === k ? "on" : ""} ${name ? "" : "empty"}" ${act(() => { st.editing = k; st.q = ""; redraw(); })}><small>${title}</small><b>${esc(name || title + " 고르기")}</b></button>`;
  return `<div class="pboxes">${b("dep", "출발", depName)}<button class="swap" aria-label="출발·도착 바꾸기" ${act(() => { [st.dep, st.arr] = [st.arr, st.dep]; redraw(); })}>⇄</button>${b("arr", "도착", arrName)}</div>`;
}
/**
 * 조회 전 화면 (앱처럼): 출발·도착 칸, 날짜, 큰 "시간표 조회" 버튼, 최근 조회.
 * o: {key, depName, arrName, label(최근 구간 이름), max, redraw, search, button}
 */
export function searchForm(st, o) {
  const ready = !!(st.dep && st.arr);
  const recents = RecentRoutes.load(o.key);
  return `<div class="searchtop">${boxes(st, o.depName, o.arrName, o.redraw)}</div>` +
    `<div class="searchform">${sectionHead("가는 날")}${dateBar(st, o.max, o.redraw)}
      <button class="btn searchgo" ${act(() => { if (ready) o.search(); })} ${ready ? "" : "disabled"}>${ready ? o.button || "시간표 조회" : "출발과 도착을 먼저 골라 주세요"}</button></div>` +
    (recents.length ? sectionHead("최근 조회") + `<div class="list">${recents.map((r) =>
      `<button class="row" ${act(() => { st.dep = r.dep; st.arr = r.arr; o.search(); })}><b class="grow">${esc(o.label(r.dep))} → ${esc(o.label(r.arr))}</b></button>`).join("")}</div>` : "");
}
/** 조회 후 위: 구간 요약 + 수정, 날짜 막대 */
export function resultTop(st, depName, arrName, max, redraw) {
  return `<div class="searchtop"><div class="toolrow routehead"><b class="grow">${esc(depName)} → ${esc(arrName)}</b><button class="pillbtn" ${act(() => { st.searched = false; st.dep = null; st.arr = null; st.q = ""; st.editing = "dep"; redraw(); })}>수정</button></div>${dateBar(st, max, redraw)}</div>`;
}
/**
 * 고르기 화면 그리기: 검색칸이 이미 있고 같은 칸(출발/도착)을 고르는 중이면 검색칸은 그대로 두고 아래 목록만 바꿈.
 * 예전엔 글자를 칠 때마다 검색칸까지 새로 그려서 폰 한글 키보드에서 글자가 안 지워지거나 겹쳤음 (2026-12-02).
 * 새로 그렸으면 검색칸을 돌려줌 (부르는 쪽이 oninput 을 걺), 목록만 바꿨으면 null
 */
export function drawPicker(root, st, top, inputHtml, below) {
  const key = String(st.editing), box = root.querySelector(".searchbox[data-pick]"), inp = root.querySelector("#q"), rest = root.querySelector("#pickbelow");
  if (box && box.dataset.pick === key && inp && rest && inp.value === (st.q || "")) { rest.innerHTML = below; return null; }
  root.innerHTML = top + `<div class="searchbox" data-pick="${esc(key)}">${inputHtml}</div><div id="pickbelow">${below}</div>`;
  const q = root.querySelector("#q");
  q?.focus({ preventScroll: true });
  return q;
}
/** 고르는 중 위: 출발·도착 칸만 */
export const pickTop = (st, depName, arrName, redraw) => `<div class="searchtop">${boxes(st, depName, arrName, redraw)}</div>`;
/** 처음 상태: 아무것도 고르지 않음 (예전엔 기차 서울→부산·항공 김포→제주가 미리 들어가 있었음) */
export const blank = () => ({ dep: null, arr: null, day: 0, editing: null, q: "", searched: false });

/** 편 목록: 지난 것은 흐리게, 다음 편으로 내려감 */
export function tripList(root, list, now, row) {
  const next = Math.max(0, list.findIndex((t) => t.depMin >= now));
  const left = list.filter((t) => t.depMin >= now).length;
  const html = `<p class="note">${list[0]?.weekday ? `평일 기준 ${list.length}편` : `${list.length}편${now >= 0 ? ` · 남은 ${left}편` : ""}`}</p><div class="list">${list.map((t, i) => `<div class="row ${t.depMin < now ? "gone" : ""}" data-i="${i}">${row(t)}</div>`).join("")}</div>`;
  return { html, after: () => root.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: "start" }) };
}
/** 지금 시각(분), 오늘이 아니면 -1 (지난 편 흐리게 하지 않음) */
export const nowMin = (st) => { if (st.day) return -1; const t = seoulNow(); return t.h * 60 + t.mi; };

// ── 기차 ──
export { norm };
let trainsP = null, stationsP = null;
function trains() {
  if (!trainsP) trainsP = cachedText("data/files/train_timetable.tsv").then((t) => t.split("\n").map((l) => {
    const f = l.split("\t");
    if (f.length < 4 || !f[0].trim()) return null;
    // 다섯째 칸: 역마다 도착 분 (없으면 도착 = 출발) → [역, 출발분, 도착분]
    const arrs = (f[4] || "").split(";").map((x) => parseInt(x, 10));
    const stops = f[3].split(";").map((s, j) => { const i = s.lastIndexOf("@"); const n = s.slice(0, i), m = parseInt(s.slice(i + 1), 10); return i > 0 && n.trim() && Number.isFinite(m) ? [n, m, Number.isFinite(arrs[j]) && arrs[j] <= m ? arrs[j] : m] : null; }).filter(Boolean);
    return stops.length < 2 ? null : { no: f[0].trim(), kind: f[1].trim(), remark: f[2].trim(), stops, keys: stops.map((s) => norm(s[0])) };
  }).filter(Boolean));
  return trainsP;
}
/**
 * 승인된 기차 시간표 고침(edits.js trainFix: [[역, 도착|null, 출발|null], …])을 그 번호 열차에 씌움 (평일·토·일 모두).
 * 시간표 화면·역 시간표·열차 정차역이 모두 이것을 씀
 */
export function withTrainFix(x) {
  const f = Edits.trainFix(x.no);
  if (!f) return x;
  const stops = f.map(([n, a, d]) => [n, d ?? a, a ?? d]);
  return { ...x, stops, keys: stops.map((s) => norm(s[0])), fixed: true };
}
/** 기차 시간표 (고친 것 반영) */
export async function trainsNow() {
  const [all] = await Promise.all([trains(), Edits.ready().catch(() => null)]);
  return all.map(withTrainFix);
}
export function trainStations() {
  if (!stationsP) stationsP = Promise.all([trains(), cachedText("data/files/train_stations.tsv")]).then(([tr, t]) => {
    const known = new Set(tr.flatMap((x) => x.keys)), seen = new Set();
    return t.split("\n").map((l) => l.split("\t")).filter((f) => f.length >= 3 && f[0].startsWith("NAT"))
      .map((f) => ({ id: f[0], name: f[1].trim(), region: fullSido(f[2]), lat: parseFloat(f[3]), lng: parseFloat(f[4]), on: (f[5] || "").trim() === "1" })).filter((s) => (s.on || known.has(norm(s.name))) && !seen.has(norm(s.name)) && seen.add(norm(s.name)));
  });
  return stationsP;
}
/** "20261123053000" → 그날 0시부터 분 (다음 날이면 1440 을 더함) */
const planMin = (s, day) => { const d = String(s || "").replace(/\D/g, ""); if (d.length < 12) return null; return (d.slice(0, 8) > day ? 1440 : 0) + +d.slice(8, 10) * 60 + +d.slice(10, 12); };
/**
 * 국토교통부 그날 열차 (출발역 → 도착역): 종류·요금, 그리고 시간표 파일에 없는 열차를 채우는 데 씀.
 * 시간표 파일은 한국철도공사 운행 기록이라 주말 열차가 적음 (일요일 217편, 평일 871편, 2026-11) → 국토교통부가 더 많이 주면 그쪽을 씀
 */
export async function trainApi(depId, arrId, day) {
  try {
    const rows = xmlRows(await getText("w/dg/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo", { depPlaceId: depId, arrPlaceId: arrId, depPlandTime: day }));
    const seen = new Set();
    return rows.filter((r) => r.trainno).map((r) => ({
      no: r.trainno.replace(/^0+/, "") || "0", kind: r.traingradename || null, fare: parseInt(r.adultcharge, 10) > 0 ? parseInt(r.adultcharge, 10) : null,
      depMin: planMin(r.depplandtime, day), arrMin: planMin(r.arrplandtime, day),
    })).filter((x) => x.depMin != null && x.arrMin != null && !seen.has(x.no + "|" + x.depMin) && seen.add(x.no + "|" + x.depMin)).sort((a, b) => a.depMin - b.depMin);
  } catch (e) { return null; }   // 못 받은 것 (열차가 없는 것 [] 과 다름)
}
/** 날짜 → 그날 다니는 열차를 고르는 값 (railtrains.js runsOn 의 day) */
export const trainDay = (t) => ({ iso: isoDay(t), ymd: ymd(t) });
/** from 에서 to 로 가는 그날([d] = trainDay) 직통 열차 (출발 순). 지난 기록에만 있는 열차(IRREGULAR_KIND)는 지도·길찾기처럼 뺌 */
export function directTrips(all, d, from, to) {
  const fk = norm(from), tk = norm(to), seen = new Set();
  return all.map((x) => {
    if (x.kind === IRREGULAR_KIND || !runsOn(x.remark, d)) return null;
    const i = x.keys.indexOf(fk), j = x.keys.indexOf(tk);
    return i < 0 || j <= i ? null : { no: x.no, kind: x.kind || null, depMin: x.stops[i][1], arrMin: x.stops[j][2], fare: null, extra: isExtra(x.remark) };
  }).filter((x) => x && !seen.has(x.no + "|" + x.depMin) && seen.add(x.no + "|" + x.depMin)).sort((a, b) => a.depMin - b.depMin);
}
/** 환승역 후보 (앱 TrainTransfers.HUBS 와 같음): 노선이 갈라지는 큰 역 */
const HUBS = ["서울", "용산", "영등포", "수원", "평택", "천안아산", "오송", "조치원", "대전", "서대전", "김천구미", "동대구", "신경주",
  "울산", "부산", "밀양", "마산", "익산", "정읍", "광주송정", "목포", "순천", "여수EXPO", "행신", "청량리", "원주", "제천", "영주", "강릉"];
/** 갈아타는 데 필요한 최소 시간(분), 너무 오래 기다리는 환승은 뺌 */
const MIN_WAIT = 10, MAX_WAIT = 180;
/**
 * 같은 도시의 다른 역: 한 역에 내려 다른 역에서 타는 환승도 찾음 (예: 일요일 강릉 → 목포는 서울역에 내려 용산역에서 탐).
 * 옮기는 데 지하철·택시로 MOVE_MIN 분 넘게. 앱 TrainTransfers.CITY_STATIONS 와 같음
 */
const CITY_STATIONS = [["서울", "용산", "청량리", "영등포", "상봉", "행신"], ["대전", "서대전"], ["광주송정", "광주"], ["부산", "부전"], ["동대구", "대구"], ["천안아산", "천안"]];
const MOVE_MIN = 30;
/**
 * 1회 환승 경로: 환승역마다 (출발 → 환승역) 첫 열차에 가장 빨리 도착하는 (환승역 → 도착) 둘째 열차를 짝지음.
 * 같은 첫 열차는 하나만, 더 늦게 떠나면서 더 일찍 도착하는 다른 경로가 있으면 뺌. 출발 순, 많으면 하루에 고르게 20개
 */
export function trainTransfers(all, d, dep, arr) {
  const out = [];
  // [hub] 에 내려 [to] 에서 탐 (같은 역이면 to 는 hub)
  const pair = (hub, to, minWait) => {
    if (norm(hub) === norm(dep) || norm(to) === norm(arr)) return;
    const first = directTrips(all, d, dep, hub);
    if (!first.length) return;
    const second = directTrips(all, d, to, arr);
    if (!second.length) return;
    for (const a of first) {
      let best = null;
      for (const b of second) {
        const w = b.depMin - a.arrMin;
        if (w >= minWait && w <= MAX_WAIT && b.no !== a.no && (!best || b.arrMin < best.arrMin)) best = b;
      }
      if (best) out.push({ hub, to: to === hub ? null : to, wait: best.depMin - a.arrMin, legs: [a, best], depMin: a.depMin, arrMin: best.arrMin });
    }
  };
  for (const hub of HUBS) pair(hub, hub, MIN_WAIT);
  for (const city of CITY_STATIONS) for (const a of city) for (const b of city) if (a !== b) pair(a, b, MOVE_MIN);
  const per = new Map();
  for (const t of out.sort((x, y) => x.arrMin - y.arrMin || y.depMin - x.depMin)) { const k = t.legs[0].no + "|" + t.legs[0].depMin; if (!per.has(k)) per.set(k, t); }
  const all2 = [...per.values()];
  const kept = all2.filter((t) => !all2.some((o) => o !== t && o.depMin >= t.depMin && o.arrMin <= t.arrMin && (o.depMin > t.depMin || o.arrMin < t.arrMin))).sort((a, b) => a.depMin - b.depMin);
  if (kept.length <= 20) return kept;
  const step = kept.length / 20;
  return Array.from({ length: 20 }, (_, i) => kept[Math.floor(i * step)]);
}

/** 기차 시간표 목록에 붙이는 말 (앱 TrainScreen 과 같음) */
const NO_TODAY_NOTE = "당일 지연·운휴는 공개되지 않아요. 타기 전에 코레일에서 확인하세요.";
const train = blank();
/** 기차 화면 안 탭: time 시간표 · late 열차 지연 고치기 */
let trainTab = "time";
/** 이 역을 출발역으로 기차 탭 열기 (지도에서 고른 곳이 기차역일 때, app.js, 2026-12-23) */
export function trainFrom(name) {
  clearTrain(); trainTab = "time";
  Object.assign(train, { dep: name, arr: train.arr === name ? null : train.arr, searched: false, editing: null, q: "" });
  unfold();
  if (location.hash === "#/transit/train") window.dispatchEvent(new Event("trainpick")); else go("transit", "train");
}
export function trainScreen(root, chipsHtml) {
  const MAX = 30;
  let alive = true, trips = null, failed = false, stations = [], transfers = null, showTransfers = false;
  trainStations().then((s) => { stations = s; if (train.editing) draw(); }).catch(() => {});
  const search = () => { train.searched = true; train.editing = null; RecentRoutes.add("train", train.dep, train.arr); load(); };
  /** 국토교통부 열차 조회를 못 받았을 때 (운임·새로 생긴 편이 빠졌을 수 있음) */
  let apiFailed = false;
  const apiNote = () => (apiFailed ? note("국토교통부 열차 조회를 받지 못해, 들고 있는 시간표로만 보여 드려요. 운임이나 새로 생긴 열차가 빠졌을 수 있어요.") + `<button class="link pad" ${act(() => load())}>다시 받기</button>` : "");
  const load = async () => {
    trips = null; failed = apiFailed = false; transfers = null; showTransfers = false;
    draw();
    if (!train.dep || !train.arr) return;
    const t = dayOf(train), d = trainDay(t);
    let all = [];
    try { all = await trainsNow(); trips = directTrips(all, d, train.dep, train.arr); } catch (e) { failed = true; trips = []; }
    // 직통이 없으면 환승 경로를 바로 찾아 줌 (앱과 같음)
    if (!failed && !trips.length) { transfers = trainTransfers(all, d, train.dep, train.arr); showTransfers = true; }
    draw();
    const st2 = await trainStations().catch(() => []);
    const ds = st2.find((s) => norm(s.name) === norm(train.dep)), as = st2.find((s) => norm(s.name) === norm(train.arr));
    if (ds && as && !failed) {
      const want = `${train.dep}|${train.arr}|${train.day}`;
      const api = await trainApi(ds.id, as.id, ymd(t));
      if (!alive || want !== `${train.dep}|${train.arr}|${train.day}`) return;
      apiFailed = !api;
      if (!api) draw();
      if (!api?.length) return;
      if (api.length > trips.length) {
        // 시간표 파일보다 국토교통부가 더 많으면 그쪽 (주말 등). 직통이 생겼으면 환승은 버튼으로
        const extra = extraNos(all, d);
        trips = api.map((x) => ({ ...x, extra: extra.has(x.no) }));
        if (showTransfers && trips.length) { showTransfers = false; transfers = null; }
      } else {
        const info = new Map(api.map((x) => [x.no, x]));
        trips = trips.map((x) => { const i = info.get(x.no.replace(/^0+/, "") || "0"); return i ? { ...x, kind: i.kind || x.kind, fare: i.fare ?? x.fare } : x; });
      }
      draw();
    }
  };
  const redraw = () => { if (train.searched && !train.editing && trainTab === "time") load(); else draw(); };
  // 지도에서 누른 열차 (trainpick.js): 시간표 위에 카드로, 15초마다 지금 자리로 다시 (닫으면 시간표만)
  const pickedHtml = () => {
    const pk = pickedTrain();
    if (!pk) return "";
    let x = null;
    try { x = pk.get(); } catch (e) { x = null; }
    const ended = !x;
    return sectionHead("지도에서 고른 열차") + `<div class="picked-train">${trainCardHtml(x || pk.snap, act)}${ended ? note("지금은 지도에서 이 열차를 찾지 못했어요 (운행이 끝났거나 자료가 바뀌었어요). 고른 때의 내용이에요.") : ""}` +
      `<div class="flexrow"><button class="link" ${act(() => { history.back(); })}>지도로 돌아가기</button><button class="link" ${act(() => { clearTrain(); draw(); })}>닫기</button></div></div>`;
  };
  const pickTimer = setInterval(() => { if (alive && pickedTrain() && !train.editing && !document.hidden) draw(); }, 15000);
  // 기차 탭에 있을 때 지도에서 다른 열차를 누르면 바로 (trainpick.js)
  let paintLate = null;
  const onPick = () => { if (!alive) return; if (pickedTrain()) trainTab = "time"; if (trainTab === "late") return; draw(); };
  window.addEventListener("trainpick", onPick);
  // 열차를 고른 채(또는 조회한 채) 위의 「기차」를 다시 누르면 역 고르기부터 (2026-12-23 사용자 "기차탭을 누르면 아무 일도 안 일어나는데")
  const onTab = () => { if (!alive) return; clearTrain(); trainTab = "time"; train.searched = false; train.editing = null; draw(); };
  window.addEventListener("traintab", onTab);
  const offRail = onRail(() => { if (alive && trainTab === "late" && paintLate) paintLate(); });
  const lateTimer = setInterval(() => { if (alive && trainTab === "late" && paintLate && !document.hidden) paintLate(); }, 30000);
  const transferHtml = () => {
    if (!showTransfers) return trips.length ? `<button class="link pad" ${act(async () => { showTransfers = true; transfers = trainTransfers(await trainsNow(), trainDay(dayOf(train)), train.dep, train.arr); draw(); })}>환승해서 가는 방법도 보기</button>` : "";
    if (!transfers) return note("환승 경로를 찾는 중...");
    if (!transfers.length) return note("환승 1회로 갈 수 있는 열차를 찾지 못했어요. 2회 이상 환승이 필요하거나 그날 운행이 없을 수 있어요.");
    const now = nowMin(train), leg = (x) => `${[x.kind, x.no, x.extra && "(임시)"].filter(Boolean).join(" ")} ${clock(x.depMin)}→${clock(x.arrMin)}`;
    return sectionHead("환승해서 가기 · 1회 환승") + `<div class="list">${transfers.map((x) => `<div class="row ${x.depMin < now ? "gone" : ""}"><span class="grow"><b class="trip">${clock(x.depMin)}  →  ${clock(x.arrMin)}</b>
      <small>${duration(x.arrMin - x.depMin)} · ${x.to ? `${esc(x.hub)}역에서 내려 ${esc(x.to)}역으로 옮겨 타기 (${x.wait}분)` : `${esc(x.hub)} 환승 (${x.wait}분 기다림)`}</small><small>${esc(leg(x.legs[0]))} · ${esc(leg(x.legs[1]))}</small></span>
      ${x.legs.every((l) => l.kind) ? `<span class="right"><b class="sm">${esc(x.legs.map((l) => l.kind).join(" → "))}</b></span>` : ""}</div>`).join("")}</div>`;
  };
  function draw() {
    if (!alive) return;
    const tabs = train.editing ? "" : `<div class="seg">${[["time", "시간표"], ["late", "열차 지연 고치기"]].map(([k, l]) => `<button class="${trainTab === k ? "on" : ""}" ${act(() => { trainTab = k; if (k === "late") clearTrain(); redraw(); })}>${l}</button>`).join("")}</div>`;
    let h = header("타볼까", trainTab === "late" && !train.editing ? "열차 지연 고치기" : "기차 시간표") + chipsHtml + tabs;
    if (!train.editing && trainTab === "late") { paintLate = lateScreen(root, h); return; }
    paintLate = null;
    if (!train.editing) h += pickedHtml();
    if (train.editing) {
      const q = norm(train.q);
      const shown = stations.filter((s) => !q || norm(s.name).includes(q) || nameHit(s.name, q) || sidoMatch(s.region, q));
      const rank = (a, b) => (nameStarts(norm(a.name), q) ? 0 : 1) - (nameStarts(norm(b.name), q) ? 0 : 1) || a.name.length - b.name.length;
      const inp = drawPicker(root, train, h + pickTop(train, train.dep, train.arr, redraw), `<input id="q" type="search" placeholder="${train.editing === "dep" ? "출발역" : "도착역"} 이름·초성" value="${esc(train.q)}" autocomplete="off">`,
        `${sortBar(draw)}<div class="list">${pickRows(shown, q, (s) => s.region, rank, (s, d) => `<button class="row" ${act(() => {
          train[train.editing] = s.name;
          // 출발을 고르고 도착이 비었으면 도착 고르기로 (조회는 버튼으로)
          train.editing = train.editing === "dep" && !train.arr ? "arr" : null; train.q = "";
          if (train.editing) draw(); else redraw();
        })}><span class="grow"><b>${esc(s.name)}</b><small>${esc(pickSub(s.region, d))}</small></span></button>`, (s) => [s.lat, s.lng])}</div>`);
      if (inp) inp.oninput = () => { train.q = inp.value; draw(); };
      return;
    }
    if (!train.searched) {
      root.innerHTML = h + searchForm(train, { key: "train", depName: train.dep, arrName: train.arr, label: (x) => x, max: MAX, redraw, search });
      bindDate(root, train, MAX, redraw);
      return;
    }
    h += resultTop(train, train.dep, train.arr, MAX, redraw);
    const done = (html) => { root.innerHTML = h + html; bindDate(root, train, MAX, redraw); };
    if (!trips) return done(note("시간표를 불러오는 중..."));
    if (failed) return done(note("시간표를 받지 못했어요. " + tryLater()));
    if (!trips.length) return done(note(`${train.dep} → ${train.arr} 그날 직통 열차가 시간표에 없어요`) + apiNote() + transferHtml());
    // 역 시간표·열차 정차역 (사용자 요청 2026-12-10 "버스 시간표처럼 역 누르면 정차·출발 시간")
    const dd = train.day || 0;
    const stLinks = `<div class="flexrow"><button class="link pad" ${act(() => go("trainstation", train.dep, { day: dd }))}>${esc(train.dep)}역 시간표</button><button class="link pad" ${act(() => go("trainstation", train.arr, { day: dd }))}>${esc(train.arr)}역 시간표</button></div>`;
    const r = tripList(root, trips, nowMin(train), (x) => `<span class="grow"><b class="trip">${clock(x.depMin)}  →  ${clock(x.arrMin)}</b><small>${duration(x.arrMin - x.depMin)} · <button class="link" ${act(() => go("traintrip", x.no, { day: dd }))}>정차역 ›</button></small></span>
      <span class="right"><b class="sm">${esc([x.kind, x.no].filter(Boolean).join(" "))}</b>${x.extra ? "<small>임시열차</small>" : ""}${x.fare ? `<small>${won(x.fare)}</small>` : ""}</span>`);
    // 지연·운휴는 당일 공개 자료가 없음 (한국철도공사 운행 기록은 어제까지). 앱 TrainScreen 과 같은 말
    done(stLinks + r.html + `<p class="note pinned">${NO_TODAY_NOTE}</p>` + apiNote() + transferHtml());
    if (!showTransfers && !pickedTrain()) r.after();
  }
  if (pickedTrain()) trainTab = "time";
  redraw();
  // 못 받은 채로 다른 앱에 갔다 돌아오거나 인터넷이 다시 켜지면 다시 받음 (onReturn)
  const offReturn = onReturn(() => { if (alive && failed) load(); });
  return () => { alive = false; offReturn(); offRail(); clearInterval(pickTimer); clearInterval(lateTimer); window.removeEventListener("trainpick", onPick); window.removeEventListener("traintab", onTab); };
}

// ── 고속·시외버스 ──
let termP = null;
function terminals() {
  if (!termP) termP = cachedText("data/files/coach_terminals.tsv").then((t) => {
    const seen = new Set();
    return groupTerminals(t.split("\n").map((l) => l.split("\t")).filter((f) => f.length >= 3 && f[0].startsWith("NA")).map((f) => ({ id: f[0], name: f[1].trim(), region: fullSido(f[2]), lat: parseFloat(f[3]), lng: parseFloat(f[4]) })).filter((x) => !seen.has(x.id) && seen.add(x.id)));
  }).catch((e) => { termP = null; throw e; });
  return termP;
}
const express = (t) => t.id.startsWith("NAEK");
async function suburbTerminals(q) {
  try { return xmlRows(await getText("w/dg/1613000/SuburbsBusInfo/GetSuberbsBusTrminlList", { terminalNm: q.trim() })).filter((r) => r.terminalid).map((r) => ({ id: r.terminalid, name: r.terminalnm || "", region: fullSido(r.cityname) })); }
  catch (e) { return []; }
}
const planMinute = (s) => { const d = (s || "").replace(/\D/g, ""); return d.length >= 12 ? +d.slice(8, 10) * 60 + +d.slice(10, 12) : null; };
/**
 * 묶인 터미널이면 출발·도착 코드 조합을 모두 물어 합침 (groupTerminals: 한 터미널이 노선마다 다른 코드라 맞는 조합에만 편이 있음).
 * 조합이 모두 실패해야 실패 (하나라도 받으면 그것으로)
 */
async function coachTrips(dep, arr, day) {
  const path = express(dep) && express(arr) ? EXP_PATH : !express(dep) && !express(arr) ? SUB_PATH : null;
  if (!path) return [];
  const groups = await terminals().catch(() => []);
  const pairs = codePairs(idsOf(dep, groups).filter(inTago), idsOf(arr, groups).filter(inTago));
  if (!pairs.length) return [];
  const got = await Promise.allSettled(pairs.map(([d, a]) => coachPair(path, d, a, day)));
  const ok = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
  if (!ok.length) throw (got[0] && got[0].reason) || new Error("no trips");
  return mergeTrips(ok);
}
export const EXP_PATH = "w/dg/1613000/ExpBusInfo/GetStrtpntAlocFndExpbusInfo", SUB_PATH = "w/dg/1613000/SuburbsBusInfo/GetStrtpntAlocFndSuberbsBusInfo";
export async function coachPair(path, depId, arrId, day) {
  const rows = xmlRows(await getText(path, { depTerminalId: depId, arrTerminalId: arrId, depPlandTime: day }));
  const seen = new Set();
  return rows.map((r) => {
    const d = planMinute(r.depplandtime); if (d == null) return null;
    let a = planMinute(r.arrplandtime); if (a != null && a < d) a += 1440;
    return { pair: [depId, arrId], depMin: d, arrMin: a, grade: (r.gradenm || "").trim() || "일반", fare: parseInt(r.charge, 10) > 0 ? parseInt(r.charge, 10) : null };
  }).filter((x) => x && !seen.has(x.depMin + "|" + x.grade) && seen.add(x.depMin + "|" + x.grade)).sort((a, b) => a.depMin - b.depMin);
}
// 국토교통부가 0편이면(시외는 당일만·고속은 3일만 주고 빠진 터미널도 있음) 국가교통DB 평일 시간표 (coachweekday.js)
let weekdayP = null;
function weekdayDb() {
  if (!weekdayP) weekdayP = cachedText("data/files/coach_weekday.tsv").then(parseWeekday).catch((e) => { weekdayP = null; throw e; });
  return weekdayP;
}
async function coachWeekday(dep, arr) {
  const db = await weekdayDb(), groups = await terminals().catch(() => []);
  const all = codePairs(idsOf(dep, groups), idsOf(arr, groups)).flatMap(([d, a]) => weekdayTrips(db, d, a));
  const seen = new Set();
  return all.filter((x) => !seen.has(x.depMin + "|" + x.route) && seen.add(x.depMin + "|" + x.route)).sort((a, b) => a.depMin - b.depMin).map((x) => ({ depMin: x.depMin, arrMin: x.arrMin, grade: "평일 기준", fare: null, route: x.route, weekday: true }));
}
async function coachAll(dep, arr, day) {
  let live = [], err = null;
  try { live = await coachTrips(dep, arr, day); } catch (e) { err = e; }
  if (live.length) return live;
  let wk = [];
  try { wk = await coachWeekday(dep, arr); } catch (e) { if (err) throw err; }
  if (!wk.length && err) throw err;
  wk.failed = !!err;   // 0편이 아니라 못 받은 것 (안내 글을 다르게)
  return wk;
}

/** 지도(coachmap.js)에 쓸 것: 터미널 코드로 두 터미널과 오늘 시간표. 모르는 터미널이거나 자리를 모르면 null (터미널 표를 못 받으면 오류) */
export async function coachToday(depId, arrId) {
  const l = await terminals(), of = (id) => l.find((x) => x.ids.includes(id)), dep = of(depId), arr = of(arrId);
  if (!dep || !arr || ![dep.lat, dep.lng, arr.lat, arr.lng].every(Number.isFinite)) return null;
  let trips = [], failed = false;
  const mid = weekdayDb().then((db) => weekdayVias(db, dep.ids, arr.ids)).catch(() => []);
  try { trips = await coachAll(dep, arr, ymd()); } catch (e) { failed = true; }
  return { dep, arr, vias: await mid, express: express(dep) && express(arr), trips, failed, pairs: codePairs(dep.ids, arr.ids) };
}

const coach = blank();
export function coachScreen(root, chipsHtml) {
  const MAX = 30;
  let alive = true, trips = null, failed = false, list = [], extra = [], seq = 0, wkDb = null, showAll = false, reachMemo = null;
  terminals().then((l) => { list = l; if (coach.editing || (coach.searched && trips)) draw(); }).catch(() => {});
  // 이어지는 곳만 보이기에 쓰는 평일 기준표 (못 받으면 거르지 않음)
  weekdayDb().then((d) => { wkDb = d; if (alive && coach.editing) draw(); }).catch(() => {});
  /** 지금 고르는 쪽에 보일 터미널 코드들 (반대쪽을 골랐고 그 터미널이 표에 있을 때만, 아니면 null) */
  const reachSet = (other, forward) => {
    if (!wkDb || !other || showAll) return null;
    const ids = idsOf(other, list), k = (forward ? ">" : "<") + ids.join(",");
    if (!reachMemo || reachMemo.k !== k) reachMemo = { k, v: reachable(wkDb, ids, forward) };
    return reachMemo.v && reachMemo.v.size ? reachMemo.v : null;
  };
  const search = () => { coach.searched = true; coach.editing = null; RecentRoutes.add("coach", coach.dep, coach.arr); load(); };
  const load = async (keep) => {
    // 못 받아 평일 시간표를 보이던 중 다시 받을 때는 목록을 지우지 않음
    if (!keep) trips = null;
    failed = false; draw();
    if (!coach.dep || !coach.arr) return;
    try { trips = await coachAll(coach.dep, coach.arr, ymd(dayOf(coach))); } catch (e) { failed = true; trips = []; }
    draw();
  };
  const redraw = () => { if (coach.searched && !coach.editing) load(); else draw(); };
  function draw() {
    if (!alive) return;
    let h = header("타볼까", "고속·시외버스 시간표") + chipsHtml;
    if (coach.editing) {
      const forward = coach.editing === "arr", other = forward ? coach.dep : coach.arr, q = coach.q.replace(/ /g, ""), seen = new Set();
      let reach = reachSet(other, forward);
      // 묶음의 코드가 하나라도 이미 나왔으면 뺌 (검색으로 더 받은 시외 터미널이 목록의 묶음과 겹칠 때)
      const found = [...list, ...groupTerminals(extra)].filter((x) => { const ids = x.ids || [x.id]; if (ids.some((i) => seen.has(i))) return false; ids.forEach((i) => seen.add(i)); return true; })
        .filter((x) => !q || nameHit(x.name, q) || sidoMatch(x.region, q)).filter((x) => !other || (express(x) === express(other) && x.id !== other.id));
      let shown = found.filter((x) => !reach || (x.ids || [x.id]).some((i) => reach.has(i)));
      // 이름으로 찾았는데 표에 이어지지 않은 곳이면 없는 것처럼 두지 않고 보여 줌: 2025년 3월 뒤에 생긴 노선일 수 있음 (사용자 보고 2026-12-27 전주역)
      const past = !!(q && reach && !shown.length && found.length);
      if (past) { shown = found; reach = null; }
      // 이어지는 곳만 보이는 중이면 알리고 모두 보기 (평일 기준표가 오래돼 빠진 노선이 있을 수 있음)
      const reachNote = past ? `<p class="note">${WEEKDAY_SOURCE} 노선에는 ${esc(other.name)}${forward ? "에서 가는" : "(으)로 오는"} 버스가 없던 곳이에요. 그 뒤 새로 생겼을 수 있으니 골라서 확인해 보세요.</p>` : other && wkDb && (reach || showAll) ? `<p class="note">${reach ? `${esc(other.name)}${forward ? "에서 갈 수 있는" : "(으)로 올 수 있는"} 곳만 보여요 (${WEEKDAY_SOURCE} 노선) · ` : "모든 터미널을 보여요 · "}<button class="link" ${act(() => { showAll = !showAll; draw(); })}>${reach ? "모두 보기" : "갈 수 있는 곳만"}</button></p>` : "";
      const rank = (a, b) => (nameStarts(a.name, q) ? 0 : 1) - (nameStarts(b.name, q) ? 0 : 1) || (express(a) ? 0 : 1) - (express(b) ? 0 : 1) || a.name.length - b.name.length;
      const inp = drawPicker(root, coach, h + pickTop(coach, coach.dep?.name, coach.arr?.name, redraw), `<input id="q" type="search" placeholder="${coach.editing === "dep" ? "출발" : "도착"} 터미널 이름·초성" value="${esc(coach.q)}" autocomplete="off">`,
        `${reachNote}${sortBar(draw)}<div class="list">${pickRows(shown, q, (x) => x.region, rank, (x, d) => `<button class="row" ${act(() => {
          if (coach.editing === "dep") { coach.dep = x; if (coach.arr && express(coach.arr) !== express(x)) coach.arr = null; coach.editing = coach.arr ? null : "arr"; }
          else { coach.arr = x; coach.editing = null; }
          coach.q = ""; extra = []; showAll = false; coach.editing ? draw() : redraw();
        })}><span class="grow"><b>${esc(x.name)}</b><small>${esc(pickSub(x.region, d))}</small></span><small class="blue">${express(x) ? "고속" : "시외"}</small></button>`, (x) => [x.lat, x.lng])}</div>`);
      if (inp) inp.oninput = () => {
        coach.q = inp.value; draw();
        const my = ++seq, qq = coach.q.trim();
        if (qq.length >= 2 && !hasInitials(qq)) setTimeout(async () => { if (my !== seq) return; extra = await suburbTerminals(qq); if (my === seq && coach.editing) draw(); }, 400);
      };
      return;
    }
    if (!coach.searched) {
      root.innerHTML = h + searchForm(coach, { key: "coach", depName: coach.dep?.name, arrName: coach.arr?.name, label: (x) => x.name, max: MAX, redraw, search });
      bindDate(root, coach, MAX, redraw);
      return;
    }
    h += resultTop(coach, coach.dep.name, coach.arr.name, MAX, redraw);
    const done = (html) => { root.innerHTML = h + html; bindDate(root, coach, MAX, redraw); };
    if (failed) return done(note("시간표를 받지 못했어요. " + tryLater()));
    if (!trips) return done(note("시간표를 불러오는 중..."));
    if (!trips.length) {
      const none = wkDb && [coach.dep, coach.arr].find((x) => noTimetable(wkDb, idsOf(x, list)));
      return done(note(none ? `${none.name}은(는) 공개된 시간표가 없어요. 버스가 다니는지, 몇 시에 있는지 터미널에 확인하세요.` : emptyNote(coach.dep.name, coach.arr.name, coach.day || 0, !express(coach.dep))));
    }
    const wk = trips[0].weekday;
    // 오늘 것만: 지금 어디쯤인지 (coachmap.js). 자리를 아는 터미널끼리만
    const at = (x) => list.find((t) => idsOf(x, list).some((i) => t.ids.includes(i)) && Number.isFinite(t.lat));
    const mapBtn = !coach.day && at(coach.dep) && at(coach.arr)
      ? `<button class="link pad" ${act(() => go("coachmap", at(coach.dep).id + "~" + at(coach.arr).id))}>${express(coach.dep) ? "지금 버스 위치를 지도에서 보기" : "지금 어디쯤인지 지도에서 보기 (시간표 기준)"} ›</button>` : "";
    const r = tripList(root, trips, nowMin(coach), (x) => `<span class="grow"><b class="trip">${clock(x.depMin)}${x.arrMin != null ? "  →  " + (x.weekday ? "약 " : "") + clock(x.arrMin) : ""}</b>${x.arrMin != null ? `<small>${x.weekday ? "약 " : ""}${duration(x.arrMin - x.depMin)}${x.route ? " · " + esc(x.route) : ""}</small>` : ""}</span>
      <span class="right"><b class="sm">${esc(x.grade)}</b>${x.fare ? `<small>${won(x.fare)}</small>` : ""}</span>`);
    // 평일 시간표는 안내 글을 먼저 보게 다음 편으로 내리지 않음
    done((wk ? note(weekdayNote({ day: scheduleDay(addDays(seoulNow(), coach.day)), later: coach.day > 0, suburb: !express(coach.dep), failed: trips.failed })) : "") + mapBtn + r.html);
    if (!wk) r.after();
  }
  coach.searched && coach.dep && coach.arr ? load() : draw();
  // 못 받은 채로 다른 앱에 갔다 돌아오거나 인터넷이 다시 켜지면 다시 받음 (onReturn)
  const offReturn = onReturn(() => { if (alive && (failed || trips?.failed)) load(!failed); });
  return () => { alive = false; offReturn(); };
}
