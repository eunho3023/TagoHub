// 지하철: 역 찾기(국토교통부), 역 화면(서울 실시간 도착·시간표·혼잡도·시설), 서울 지하철 노선도 그림.
import { dataBadge, liveKind, dataTime } from "./databadge.js";
import { agedArrivals, kst } from "./subride.js";
import { BASE, getText, xmlRows, esc, seoulNow, isoDay, serviceDay, pad2, subwayColor, livePoll, onReturn, cachedText, tryLater } from "./core.js";
import { act, header, note, sectionHead, bindInput, chips } from "./ui.js";
import { go, isWide } from "./nav.js";
import { metroCar } from "./vehicle3d.js";
import { Favorites, Recent } from "./store.js";
import { MapView } from "./map.js";
import { askNames, adjacency, placeTrains, advanceTrain, followTrack, TRAIN_STATUS, edgePath, trainDir } from "./trainpos.js";
import { parseKric, kricNeighbors, lineNeighbors } from "./neighbors.js";
import { pickSearchRow, rowLine, parseStations, lineMatches, stationNorm as groupNorm } from "./stations.js";
import { hasInitials, choIndexOf } from "./busdata.js";
import { directions } from "./subwaydirs.js";
import { parseOfficial } from "./subwayofficial.js";
import { liveInfo, noticesOf } from "./liveinfo.js";
import { newStations, withNew, fixEnds, noteOf } from "./subwaynew.js";
import { clockKST, madeText, metroData, metroLine, metroLineOf, metroPositions, METRO_COLOR } from "./railtrains.js";

/** 시간표 열차가 있는 운영기관 (역 ID "MTR" 뒤 두 글자): 부산·대구·대전·광주·부산김해경전철·양산선 */
const METRO_OPS = new Set(["BS", "DG", "DJ", "GJ", "BG", "YS"]);
let metroP = null;
const metroFile = () => (metroP ||= Promise.all([cachedText("data/files/metro_trains.tsv"), cachedText("data/files/metro_paths.tsv").catch(() => "")]).then(([t, p]) => metroData(t, p)).catch((e) => { metroP = null; throw e; }));

// ── 자료 ──
let namesP = null;
/** 초성("ㄱㄴ")에 맞는 역 이름 (역 목록 파일 subway_stations.tsv 에서, 앞에서 맞는 것·짧은 이름 먼저) */
export async function stationNamesByInitials(q, limit = 6) {
  const k = q.replace(/\s/g, "");
  if (k.length < 2) return [];
  namesP ||= cachedText("data/files/subway_stations.tsv").then((t) => [...new Set(parseStations(t).map((g) => g.name))]).catch((e) => { namesP = null; throw e; });
  return (await namesP).map((n) => [n, choIndexOf(n, k)]).filter(([, i]) => i >= 0)
    .sort((a, b) => (a[1] === 0 ? 0 : 1) - (b[1] === 0 ? 0 : 1) || a[0].length - b[0].length || a[0].localeCompare(b[0], "ko")).slice(0, limit).map(([n]) => n);
}

// ── 노선 찾기 (사용자 요청 2026-12-07: 노선 번호로도) ──
/** 시간표 열차 노선 화면이 있는 도시철도 (metro_trains.tsv 노선 열쇠) */
const METRO_LINE_LIST = [["BS:1", "부산 1호선"], ["BS:2", "부산 2호선"], ["BS:3", "부산 3호선"], ["BS:4", "부산 4호선"], ["DG:1", "대구 1호선"], ["DG:2", "대구 2호선"], ["DG:3", "대구 3호선"], ["DJ:1", "대전 1호선"], ["GJ:1", "광주 1호선"], ["BG:B1", "부산김해경전철"], ["YS:Y1", "양산선"]];
/** 검색어에 맞는 노선 [{id, name, color}] (수도권: 실시간 노선 화면, 그 밖: "m:열쇠" 시간표 노선 화면) */
export async function searchLines(q) {
  const seoul = Object.entries(await subwayLines().catch(() => ({}))).filter(([, L]) => lineMatches(L.name, q)).map(([id, L]) => ({ id, name: L.name, color: L.color }));
  const metro = METRO_LINE_LIST.filter(([, n]) => lineMatches(n, q)).map(([key, name]) => ({ id: "m:" + key, name, color: METRO_COLOR[key] || "#4B5563" }));
  return [...seoul, ...metro];
}

const plainName = (s) => String(s || "").replace(/[^가-힣A-Za-z0-9]/g, "");
const longestPart = (s) => s.split(/[^가-힣A-Za-z0-9]+/).sort((a, b) => b.length - a.length)[0];
export async function searchStations(q) {
  const name = q.trim().replace(/(.{2,})역$/, "$1");
  if (!name) return [];
  // 초성: 맞는 역 이름 몇 개를 골라 이름마다 물음 (국토교통부 역 찾기는 글자로만 찾음, 2026-12-02)
  if (hasInitials(name)) {
    const seen = new Set();
    return (await Promise.all((await stationNamesByInitials(name)).map((n) => searchStations(n).catch(() => [])))).flat()
      .filter((s) => !seen.has(s.id) && seen.add(s.id));
  }
  const ask = async (q) => xmlRows(await getText("w/dg/1613000/SubwayInfo/GetKwrdFndSubwaySttnList", { subwayStationName: q }));
  let rows = await ask(name);
  // 이름 속 점을 빼고 찾아도 나오게: "전대에버랜드" → 국토교통부는 "전대.에버랜드" 라야 찾음 (2026-12-24)
  if (!rows.length) {
    const g = (await stationGroupsAll().catch(() => [])).find((x) => /[^가-힣A-Za-z0-9]/.test(x.name) && plainName(x.name).includes(plainName(name)));
    if (g) rows = (await ask(longestPart(g.name))).filter((r) => plainName(r.subwaystationname || r.subwaystationnm).startsWith(plainName(g.name)));
  }
  const seen = new Set(), fresh = await newStations();
  // 이름이 똑같은 역 → 검색어로 시작하는 역 → 나머지 ("시청" 에 김해시청이 서울 시청보다 먼저 나왔음, 2026-12-02)
  const rank = (s) => { const n = s.name.replace(/역$/, ""); return n === name ? 0 : n.startsWith(name) ? 1 : 2; };
  return withNew(rows.map((r) => ({ id: r.subwaystationid, name: r.subwaystationname || r.subwaystationnm || "", line: r.subwayroutename || r.subwayroutenm || "" })), name, fresh)
    .filter((s) => s.id && !seen.has(s.id) && seen.add(s.id))
    .map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([s]) => s);
}

/** "053000" → 하루 중 분 (새벽 0~2시는 24시 뒤로) */
function serviceMinute(s) {
  const d = (s || "").replace(/\D/g, "");
  if (d.length < 4 || /^0+$/.test(d)) return null;
  const h = +d.slice(0, 2), m = +d.slice(2, 4);
  return h < 3 ? h * 60 + m + 1440 : h * 60 + m;
}
const schedules = new Map();
// 국토교통부 시간표가 비었거나 틀린 역은 서울교통공사 공식 시각표로 (pipeline/build_subway_official.py). 못 받으면 예전처럼 국토교통부만
let officialP = null;
const official = () => (officialP ||= cachedText("data/files/subway_official.tsv").then(parseOfficial).catch(() => { officialP = null; return new Map(); }));
async function schedule(id, day, ud) {
  const k = `${id}|${day}|${ud}`;
  if (!schedules.has(k)) {
    const own = (await official()).get(k);
    if (own) { schedules.set(k, own); return own; }
    const rows = xmlRows(await getText("w/dg/1613000/SubwayInfo/GetSubwaySttnAcctoSchdulList", { subwayStationId: id, dailyTypeCode: day, upDownTypeCode: ud }));
    const seen = new Set(), fresh = await newStations();
    const list = fixEnds(rows.map((r) => {
      const d = serviceMinute(r.deptime), a = serviceMinute(r.arrtime);
      const min = d ?? a;
      return min == null ? null : { min, end: r.endsubwaystationnm || r.endsubwaystationname || "", arrivalOnly: d == null };
    }).filter((x) => x && !seen.has(x.min + "|" + x.end) && seen.add(x.min + "|" + x.end)).sort((a, b) => a.min - b.min), id, fresh);
    schedules.set(k, list);
  }
  return schedules.get(k);
}
export const clock = (min) => { const m = ((min % 1440) + 1440) % 1440; return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60); };
const dayCode = (d) => (d === 6 ? "02" : d === 7 ? "03" : "01");

// 서울 실시간 (서울 열린데이터광장, 서버 /w/seoul/arrival/<역>)
const OTHER_CITY = ["MTRYS", "MTRBS", "MTRDG", "MTRGJ", "MTRDJ", "MTRIC", "MTRGMG", "MTRUL"];
const LINE_IDS = { "1호선": "1001", "2호선": "1002", "3호선": "1003", "4호선": "1004", "5호선": "1005", "6호선": "1006", "7호선": "1007", "8호선": "1008", "9호선": "1009",
  경의중앙: "1063", 공항: "1065", 경춘: "1067", 수인분당: "1075", 신분당: "1077", 경강: "1081", 우이신설: "1092", 서해: "1093", 신림: "1094", "GTX-A": "1032" };
function lineIdOf(s) {
  if (OTHER_CITY.some((p) => s.id.startsWith(p))) return null;
  let n = s.line.replace(/ /g, "").replace(/선$/, "");
  if (n.endsWith("호")) n += "선";
  return LINE_IDS[n] || LINE_IDS[s.line.trim()] || null;
}
function mainText(m, code) {
  m = (m || "").trim();
  let r = /\[(\d+)]번째 전역/.exec(m); if (r) return r[1] + "번째 전역";
  r = /(\d+)분\s*후/.exec(m); if (r) return r[1] + "분 후";
  const c = { 0: "진입", 1: "도착", 2: "출발", 3: "전역 출발", 4: "전역 진입", 5: "전역 도착" }[code];
  return c || m || "정보 없음";
}
async function seoulLive(s) {
  const line = lineIdOf(s);
  if (!line) return null;
  let rows = [];
  // 같은 이름으로 다른 노선만 올 때가 있어 (서울 → 1·4호선만, GTX-A 는 "서울역") 이 노선 열차가 나올 때까지 물음
  for (const q of askNames(s.name, line)) {
    const b = JSON.parse(await getText("w/seoul/arrival/" + encodeURIComponent(q)));
    rows = (b.realtimeArrivalList || []).map((r) => ({
      lineId: String(r.subwayId || ""), upDown: r.updnLine || "", dest: r.bstatnNm || null, text: mainText(r.arvlMsg2, parseInt(r.arvlCd, 10)),
      seconds: parseInt(r.barvlDt, 10) > 0 ? parseInt(r.barvlDt, 10) : null, lineText: r.trainLineNm || "",
      recv: kst(r.recptnDt) || null, code: parseInt(r.arvlCd, 10),
      express: !!r.btrainSttus && r.btrainSttus !== "일반", last: r.lstcarAt === "1", order: r.ordkey || "",
    }));
    rows = rows.filter((r) => r.lineId === line);
    if (rows.length) break;
  }
  return rows.sort((a, b) => a.upDown.localeCompare(b.upDown) || a.order.localeCompare(b.order) || (a.seconds ?? 1e9) - (b.seconds ?? 1e9));
}

// 혼잡도·시설 (서버에 올린 앱 자료 파일)
const PAREN = /\(.*?\)/g;
export const stationNorm = (s) => { const t = s.replace(PAREN, "").replace(/ /g, "").trim(); return t.length >= 3 && t.endsWith("역") ? t.slice(0, -1) : t; };
const CITY = { MTRYS: "양산", MTRBS: "부산", MTRDG: "대구", MTRGJ: "광주", MTRDJ: "대전", MTRIC: "인천" };
let congP = null, facP = null;
function congestionTable() {
  if (!congP) congP = cachedText("data/files/subway_congestion.tsv").then((t) => {
    const out = new Map();
    for (const l of t.split("\n")) {
      const f = l.split("\t");
      if (f.length < 5 || !["W", "S", "U"].includes(f[0])) continue;
      const k = `${f[0]}|${f[1].trim()}|${stationNorm(f[2])}`;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push({ dir: f[3].trim(), values: f[4].split(",").map((v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : -1; }) });
    }
    return out;
  }).catch((e) => { congP = null; throw e; });
  return congP;
}
function facilityTable() {
  if (!facP) facP = cachedText("data/files/subway_station_facilities.tsv").then((t) => {
    const out = new Map();
    t.split("\n").slice(1).forEach((row) => {
      const c = row.split("\t");
      if (c.length < 5 || !c[2].trim() || !c[4].trim()) return;
      const f = { operator: c[0].trim().replace(/^﻿/, ""), line: c[1].trim(), station: c[2].trim(), category: c[3].trim(), detail: c[4].trim() };
      const k = stationNorm(f.station);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(f);
    });
    return out;
  }).catch((e) => { facP = null; throw e; });
  return facP;
}
const lineNorm = (s) => s.replace(/ /g, "").replace(/선$/, "");
async function facilities(s) {
  const rows = (await facilityTable()).get(stationNorm(s.name)) || [];
  const city = Object.entries(CITY).find(([p]) => s.id.startsWith(p))?.[1];
  const line = lineNorm(s.line);
  return rows.filter((f) => (city ? f.operator.includes(city) : !Object.values(CITY).some((c) => f.operator.includes(c))) &&
    (() => { const fl = lineNorm(f.line); return fl === line || fl.includes(line) || line.includes(fl); })());
}
function slotOf(h, mi) { let m = h * 60 + mi; if (m < 60) m += 1440; else if (m < 330) return 0; return Math.min(38, Math.max(0, Math.floor((m - 330) / 30))); }
const slotLabel = (i) => clock(330 + i * 30);
const describe = (p) => (p < 0 ? "정보 없음" : p < 60 ? "여유" : p < 100 ? "보통" : p < 130 ? "다소 혼잡" : p < 150 ? "혼잡" : "매우 혼잡");
const congColor = (p) => (p < 0 ? "#BDBDBD" : p < 60 ? "#2E9E5B" : p < 100 ? "#3B7DDD" : p < 130 ? "#F08C00" : "#D7262E");

// ── 찾기 화면 (대중교통 → 지하철) ──
const search = { q: "" };
const stLine = (s) => `<button class="row" ${act(() => go("subway", s.id, { name: s.name, line: s.line }))}>
  <span class="badge" style="background:${subwayColor(rowLine(s))}">${esc(rowLine(s).replace(/^(서울|수도권)\s*/, "").slice(0, 6))}</span><b class="grow">${esc(s.name)}</b></button>`;

export function subwaySearch(root, chipsHtml) {
  root.innerHTML = header("타볼까", "지하철 시간표") + chipsHtml +
    `<div class="searchbox"><input id="q" type="search" placeholder="역 이름·초성, 노선 번호" value="${esc(search.q)}" autocomplete="off"></div>
     <button class="link pad" ${act(() => go("subwaymap"))}>서울 지하철 노선도 보기</button><div id="out"></div>`;
  const out = root.querySelector("#out");
  let seq = 0;
  const draw = async () => {
    const q = search.q.trim();
    if (!q) {
      const fav = Favorites.stations.items, rec = Recent.stations.items;
      out.innerHTML = note("역 이름이나 노선 번호(예: 2호선)를 입력해 주세요") + (fav.length ? sectionHead("즐겨찾기") + `<div class="list">${fav.map(stLine).join("")}</div>` : "") +
        (rec.length ? sectionHead("최근 본 역", () => { Recent.stations.clear(); draw(); }) + `<div class="list">${rec.map(stLine).join("")}</div>` : "");
      return;
    }
    const my = ++seq;
    out.innerHTML = note("찾는 중...");
    const [r, lines] = await Promise.all([searchStations(q).catch(() => null), searchLines(q).catch(() => [])]);
    if (my !== seq) return;
    lastFailed = !r;
    const lineHtml = lines.length ? sectionHead("노선") + `<div class="list">${lines.map((L) => `<button class="row" ${act(() => go("subwayline", L.id, { line: L.name }))}>
      <span class="badge" style="background:${L.color}">${esc(L.name.slice(0, 8))}</span><b class="grow">${esc(L.name)}</b><small>${L.id.startsWith("m:") ? "노선·시간표 열차 위치" : "노선·실시간 열차 위치"}</small></button>`).join("")}</div>` : "";
    const stHtml = !r ? note("역 정보를 받지 못했어요") : !r.length ? (lines.length ? "" : note("찾는 역이 없어요")) : (lines.length ? sectionHead("역") : "") + `<div class="list">${r.map(stLine).join("")}</div>`;
    out.innerHTML = lineHtml + stHtml;
  };
  let lastFailed = false;
  bindInput(root, "#q", (v) => { search.q = v; draw(); }, 350);
  draw();
  // 못 받은 채로 다른 앱에 갔다 돌아오거나 인터넷이 다시 켜지면 다시 받음 (onReturn)
  return onReturn(() => { if (lastFailed) draw(); });
}

// ── 역 화면 ──
// ── 이전 역 · 다음 역 (앱 역 화면의 노선 띠와 같게) ──
// 수도권: data/files/subway_lines.json 의 역 차례·이음(갈래·2호선 순환까지). 그 밖(부산·대구·광주·대전·인천 등):
// 철도공단 역 코드 표(kric_subway_station_codes.tsv)의 같은 운영기관·노선 역을 코드 차례로 잇되, 좌표(subway_stations.tsv)로
// NEIGHBOR_GAP_M 보다 먼 이음은 끊고(다대포 연장처럼 번호가 뒤에 붙은 구간) 끊긴 쪽은 가장 가까운 역으로
let kricP = null;
const kricTable = () => (kricP ||= Promise.all([cachedText("data/files/kric_subway_station_codes.tsv"), cachedText("data/files/subway_stations.tsv")])
  .then(([a, b]) => parseKric(a, b)).catch((e) => { kricP = null; throw e; }));
// 띠 색: 부산·대구·광주·대전은 그 도시 노선 색 (역 번호의 운영기관 글자로)
const stripColor = (s) => subwayColor(rowLine(s)) || "#4B5563";
async function neighborsOf(s) {
  const lid = lineIdOf(s);
  if (lid) {
    const L = (await subwayLines().catch(() => ({})))[lid];
    const got = L && lineNeighbors(L, s.name);
    if (got) return got;
  }
  return kricNeighbors(await kricTable(), s);
}
/** 이웃 역 이름 → 같은 운영기관·노선의 역 화면으로 (역 ID 는 역 찾기로) */
async function openNeighbor(s, name) {
  const list = await searchStations(name).catch(() => []);
  const ln = lineNorm(s.line || ""), op = s.id.slice(0, 5);
  const hit = list.find((x) => x.id.slice(0, 5) === op && lineNorm(x.line) === ln) || list.find((x) => lineNorm(x.line) === ln) || list[0];
  if (hit) go("subway", hit.id, { name: hit.name, line: hit.line });
}

/** 노선 화면에서 역(지도 점·목록 이름)을 누르면 그 역 화면으로 (2026-12-24 사용자 "누르면 넘어가게"). 못 찾으면 지도만 그 역으로 */
async function openStationAt(L, i) {
  const s = L.stations[i], from = location.hash;
  if (!s) return;
  const row = pickSearchRow(await searchStations(s[0]).catch(() => []), s[0], L.lineName || L.name);
  if (location.hash !== from) return;   // 그사이 다른 화면으로 감
  if (row) go("subway", row.id, { name: row.name, line: row.line }); else MapView.view(s[1], s[2], 15);
}

/** 여러 노선이 서는 역: 같은 역의 다른 노선 화면으로 (지도에서 역을 눌러 바로 연 경우) */
async function openLine(s, lines, line) {
  const row = pickSearchRow(await searchStations(s.name).catch(() => []), s.name, line);
  if (row) go("subway", row.id, { name: row.name, line: row.line, lines: lines.join("|") });
}

/** 노선 이름 → 색 (부산·대구·광주·대전은 그 도시 노선 색) */
const lineColor = (l) => subwayColor(l) || "#4B5563";
let groupsP = null;
const stationGroupsAll = () => (groupsP ||= cachedText("data/files/subway_stations.tsv").then(parseStations).catch((e) => { groupsP = null; throw e; }));
/** 이 역에 서는 노선들 (역 목록 파일에서 이름이 같고 지금 노선이 든 묶음). 못 찾으면 [] */
async function linesAt(s) {
  const name = groupNorm(s.name), mine = lineNorm(s.line || "");
  const gs = (await stationGroupsAll()).filter((g) => g.name === name);
  // 국토교통부 노선 이름은 대전도 서울도 "1호선": 역 번호로 도시를 가려 다른 도시 같은 이름 역의 노선이 섞이지 않게
  const city = Object.entries(CITY_OP).find(([, op]) => String(s.id || "").startsWith("MTR" + op))?.[0] || "";
  const same = (n) => (/^(부산|대구|광주|대전)\d/.test(n) ? n === (mine.startsWith(city) ? "" : city) + mine : !city && (n === mine || n.endsWith(mine) || mine.endsWith(n)));
  const g = gs.find((x) => x.lines.some((l) => same(lineNorm(l)))) || (gs.length === 1 ? gs[0] : null);
  return g ? g.lines : [];
}

export function stationScreen(root, p) {
  const s = { id: p.id, name: p.name || "역", line: p.line || "" };
  let lines = (p.lines || "").split("|").filter(Boolean);
  // 검색·즐겨찾기로 열어 노선 목록이 없으면 역 목록 파일에서 (여러 노선 역은 위에 노선 고르기, 사용자 요청 2026-12-07)
  if (lines.length < 2) linesAt(s).then((ls) => { if (alive && ls.length >= 2) { lines = ls; draw(); } }).catch(() => {});
  Recent.addStation(s);
  let nb = null;
  let alive = true, fresh = null, tab = 0, day = dayCode(serviceDay()), noSat = null, all = false, up = null, down = null, failed = false, live = undefined, liveAt = 0, liveFailed = false, congDay = ["W", "W", "W", "W", "W", "S", "U"][serviceDay() - 1];
  const realtime = !!lineIdOf(s);
  // 서울교통공사가 낸 이 노선의 지금 알림 (무정차·지연, 2026-12-27)
  let alerts = [];
  if (realtime) liveInfo("metro").then((x) => { alerts = noticesOf(x?.list, s.line); if (alive && alerts.length) draw(); });
  const timers = [];
  const segs = (list, cur, set) => `<div class="segs">${list.map(([k, l]) => `<button class="${k === cur ? "on" : ""}" ${act(() => { set(k); draw(); })}>${l}</button>`).join("")}</div>`;
  const loadSched = async () => {
    up = down = null; failed = false; draw();
    try {
      // 국토교통부 지하철 시간표는 서울교통공사·코레일 수도권 전철·인천 등의 토요일 칸을 비워 줌 (평일·휴일 두 가지로 다님,
      // 역·방향 2,216곳 중 494곳만 토요일이 있음). 그런 역은 요일을 "평일 / 토요일·휴일" 둘로 (앱과 같음, 사용자 요청 2026-12-16).
      // 토요일이 따로 있는 부산 도시철도·우이신설 등은 셋 그대로
      if (noSat === null) {
        const [su, sd] = await Promise.all([schedule(s.id, "02", "U"), schedule(s.id, "02", "D")]);
        noSat = !su.length && !sd.length;
      }
      if (noSat && day === "02") day = "03";
      [up, down] = await Promise.all([schedule(s.id, day, "U"), schedule(s.id, day, "D")]);
    } catch (e) { failed = true; }
    draw();
  };
  function liveHtml() {
    // 서울 밖 역은 실시간 도착 자료가 없음: 기다리게 하지 말고 처음부터 알림 (2026-12-20)
    if (!realtime) return `<p class="dbrow">${dataBadge("sched")}</p>` + note("실시간 도착은 서울시가 자료를 주는 수도권 노선만 있어요. 이 역은 시간표로 보여 드려요");
    // 배지는 우리가 받은 때가 아니라 서울시가 자료를 만든 때로
    const made = live?.length && liveAt ? dataTime(liveAt, live.map((x) => x.recv)) : 0;
    let h = `<div class="shead live">실시간 도착 ${made ? dataBadge(liveKind(made, Date.now(), liveAt), made, Date.now(), liveAt) : ""} <button class="link" ${act(() => { if (!poll) return; live = undefined; liveFailed = false; draw(); poll.now(); })}>↻ 새로고침</button></div>`;
    if (liveFailed) return h + note("실시간 도착을 받지 못했어요. " + tryLater());
    if (live === undefined) return h + note("실시간 도착을 불러오는 중...");
    const rows = agedArrivals(live);
    if (!rows.length) return h + note("지금 실시간 도착 정보가 없어요");
    // 버스처럼 방면(상행·하행·내선·외선)마다 한 줄: 먼저 오는 열차는 크게, 그다음 열차는 "다음 8분" (행선지가 다르면 함께) (사용자 요청 2026-11-30)
    const by = new Map();
    rows.forEach((a) => { if (!by.has(a.upDown)) by.set(a.upDown, []); if (by.get(a.upDown).length < 2) by.get(a.upDown).push(a); });
    const when = (a) => (a.seconds >= 60 && !a.text.endsWith("전역") ? Math.floor(a.seconds / 60) + "분" : a.text);
    const title = (a) => (a.dest ? a.dest + "행" : a.lineText) + (a.express ? " (급행)" : "");
    return h + `<div class="list">${[...by].map(([dir, [a, b]]) => {
      const soon = ["진입", "도착", "전역 출발", "전역 진입", "전역 도착"].includes(a.text) || (a.seconds ?? 1e9) <= 180;
      const next = b ? `<small>다음 ${esc(when(b) + (title(b) !== title(a) ? " · " + title(b) : "") + (b.last ? " · 막차" : ""))}</small>` : "";
      return `<div class="row"><span class="grow"><b>${esc(title(a))}</b><small>${esc(dir || "")}</small></span>` +
        `<span class="right"><b class="eta ${soon ? "soon" : ""}">${esc(when(a))}</b>${a.last ? `<small class="eta soon">막차</small>` : ""}${next}</span></div>`;
    }).join("")}</div>`;
  }
  // 노선 바꾸기 (여러 노선 역): 노선 색 알약, 지금 노선은 칠하고 나머지는 테두리만
  function lineSwitch() {
    if (lines.length < 2) return "";
    const mine = lineNorm(s.line);
    const isMine = (l) => { const n = lineNorm(l); return n === mine || n.endsWith(mine) || mine.endsWith(n); };
    return `<div class="linepills">${lines.map((l) => `<button class="${isMine(l) ? "on" : ""}" style="--c:${lineColor(l)}" ${isMine(l) ? "" : act(() => openLine(s, lines, l))}>${esc(l.replace(/^(서울|수도권)\s*/, ""))}</button>`).join("")}</div>`;
  }
  // 노선 띠: ‹ 이전 역 [ 이 역 ] 다음 역 › (누르면 그 역으로)
  function stripHtml() {
    if (!nb) return "";
    const side = (n, cls, text) => (n ? `<button class="${cls}" ${act(() => openNeighbor(s, n))}>${esc(text)}</button>` : `<span class="${cls}"></span>`);
    return `<div class="stnstrip" style="--c:${stripColor(s)}">${side(nb.prev, "prev", "‹ " + nb.prev)}<b class="here">${esc(stationNorm(s.name))}</b>${side(nb.next, "next", nb.next + " ›")}</div>`;
  }
  newStations().then((f) => { fresh = f; if (alive && noteOf(f, s.id)) draw(); });
  neighborsOf(s).then((v) => { nb = v; if (alive && v) draw(); }).catch(() => {});
  /** 자료 파일을 못 받았을 때 (자료가 없는 역과 구분) */
  const missed = () => note("받지 못했어요. " + tryLater()) + `<button class="link pad" ${act(() => draw())}>다시 시도</button>`;
  async function draw() {
    if (!alive) return;
    let h = header(s.name, rowLine(s), { back: true, star: { on: Favorites.hasStation(s), toggle: () => { Favorites.toggleStation(s); draw(); } } }) +
      alertHtml(alerts) + lineSwitch() + stripHtml() + chips(["시간표", "혼잡도", "시설"].map((l, i) => ({ label: l, on: tab === i, run: () => { tab = i; draw(); } })));
    if (tab === 1) {
      h += segs([["W", "평일"], ["S", "토요일"], ["U", "일요일"]], congDay, (k) => (congDay = k));
      root.innerHTML = h + `<div id="c">${note("혼잡도를 불러오는 중...")}</div>`;
      const seoulArea = !Object.keys(CITY).some((k) => s.id.startsWith(k));
      const table = seoulArea ? await congestionTable().catch(() => null) : new Map();
      const list = seoulArea && table ? (table.get(`${congDay}|${s.line.trim()}|${stationNorm(s.name)}`) || []) : [];
      const box = root.querySelector("#c");
      if (!box) return;
      if (!table) { box.innerHTML = missed(); return; }
      if (!list.length) { box.innerHTML = note("이 역은 혼잡도 자료가 없어요 (서울교통공사 1~8호선만 있어요)"); return; }
      const t = seoulNow(), slot = slotOf(t.h, t.mi);
      box.innerHTML = `<div class="list">${list.map((x) => {
        const v = x.values[slot] ?? -1, top = Math.max(100, ...x.values);
        return `<div class="row col"><span class="flexrow"><b class="grow">${esc(x.dir)}</b><b style="color:${congColor(v)}">${slotLabel(slot)} ${v >= 0 ? v + "% · " : ""}${describe(v)}</b></span>
          <span class="cbars">${x.values.map((p2, i) => `<i style="height:${Math.max(2, Math.min(100, (Math.max(0, p2) / top) * 100))}%;background:${congColor(p2)};opacity:${i === slot ? 1 : 0.45}"></i>`).join("")}</span>
          <span class="cticks"><small>05:30</small><small>12:00</small><small>18:00</small><small>00:30</small></span></div>`;
      }).join("")}</div>` + note("지금 상황이 아니라 과거 평균이에요 (정원 대비 %, 서울교통공사 2026-06-30 기준).");
      return;
    }
    if (tab === 2) {
      root.innerHTML = h + `<div id="c">${note("역 시설 정보를 불러오는 중...")}</div>`;
      const list = await facilities(s).catch(() => null);
      const box = root.querySelector("#c");
      if (!box) return;
      if (!list) { box.innerHTML = missed(); return; }
      if (!list.length) { box.innerHTML = note("이 역은 시설 정보가 없어요"); return; }
      const groups = new Map();
      list.forEach((f) => { if (!groups.has(f.category)) groups.set(f.category, new Set()); groups.get(f.category).add(f.detail); });
      box.innerHTML = [...groups].map(([c, ds]) => sectionHead(c) + `<div class="list">${[...ds].map((d) => `<div class="row">${esc(d)}</div>`).join("")}</div>`).join("");
      return;
    }
    h += `<div class="toolrow">${segs(noSat ? [["01", "평일"], ["03", "토요일·휴일"]] : [["01", "평일"], ["02", "토요일"], ["03", "일·공휴일"]], day, (k) => { day = k; loadSched(); })}<button class="link" ${act(() => { all = !all; draw(); })}>${all ? "다음 열차만" : "전체 시간표"}</button></div>`;
    // 서울 실시간 노선: 지도에 노선·열차 위치 (버스 노선 화면처럼)
    if (realtime) h += `<button class="link pad" ${act(() => go("subwayline", lineIdOf(s), { station: s.name }))}>${esc(s.line)} 노선·열차 위치 보기 ›</button>`;
    // 부산·대구·대전·광주·김해: 실시간 위치가 없어 시간표 위치로 (railtrains.js)
    else if (METRO_OPS.has(s.id.slice(3, 5))) h += `<button class="link pad" ${act(() => go("subwayline", "m:" + s.id, { station: s.name, line: s.line }))}>${esc(s.line)} 노선·열차 위치 보기 (시간표) ›</button>`;
    // 막 연 역은 시간표 대신 안내 글 (시간표가 오면 안 보임)
    h += noteOf(fresh, s.id) && !up?.length && !down?.length ? note(noteOf(fresh, s.id)) : liveHtml();
    if (failed) { root.innerHTML = h + note("시간표를 받지 못했어요. " + tryLater()); return; }
    if (!up || !down) { root.innerHTML = h + note("시간표를 불러오는 중..."); return; }
    const today = day === dayCode(serviceDay()) || (noSat && day === "03" && dayCode(serviceDay()) === "02");
    const t = seoulNow(), nowSec = (t.h * 3600 + t.mi * 60 + new Date().getSeconds()) + (t.h < 3 ? 86400 : 0);
    // 상행·하행이 섞여 온 노선(김해경전철 등)은 행선지로 다시 나눔 (subwaydirs.js). 2호선은 순환이라 그대로
    const dirs = directions(up, down, /^2호선$/.test(String(s.line).trim()) && !Object.keys(CITY).some((k) => s.id.startsWith(k)));
    for (const [title, deps] of dirs) {
      const counts = new Map(); deps.forEach((d) => counts.set(d.end, (counts.get(d.end) || 0) + 1));
      const main = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
      h += sectionHead(title.endsWith("방면") ? title : title + (main ? ` · ${main} 방면` : ""));
      const upcoming = today ? deps.filter((d) => d.min * 60 >= nowSec - 30) : deps;
      const shown = all ? deps : upcoming.slice(0, 6);
      if (!shown.length) { h += note(!deps.length ? "시간표가 없어요" : alerts.some((x) => x.late) ? "시간표의 열차는 끝났어요. 오늘은 막차를 늦춘 구간이 있으니 역 안내를 확인하세요" : "오늘 운행이 끝났어요"); continue; }
      h += `<div class="list">${shown.map((d) => {
        const left = d.min * 60 - nowSec, gone = today && left < -30;
        const lt = today && !gone && left < 3600 ? (left <= 60 ? "곧 도착" : left < 180 ? `${Math.floor(left / 60)}분 ${pad2(left % 60)}초` : Math.floor(left / 60) + "분") : "";
        return `<div class="row ${gone ? "gone" : ""}"><b class="clock">${clock(d.min)}</b><span class="grow muted">${esc(d.end + (d.arrivalOnly ? " (종착)" : ""))}행</span>${lt ? `<b class="eta-m ${left <= 180 ? "soon" : ""}">${lt}</b>` : ""}</div>`;
      }).join("")}</div>`;
    }
    const y = root.scrollTop;
    root.innerHTML = h;
    root.scrollTop = y;
  }
  loadSched();
  // 시간표를 못 받은 채로 다른 앱에 갔다 돌아오면 다시 받음
  const offReturn = onReturn(() => { if (alive && failed) loadSched(); });
  // 실시간 도착: 20초마다, 다른 앱에서 돌아오면 바로, 못 받으면 2·4·6초 뒤 다시 (livePoll).
  // 다시 묻는 동안은 받은 지 2분 안의 도착을 그대로, 그보다 오래됐으면 "불러오는 중". 예전엔 처음에 못 받으면 "실시간 도착 정보가 없어요"로 보였음
  let poll = null;
  if (realtime) {
    poll = livePoll(async ({ lastTry }) => {
      let got;
      try { got = await seoulLive(s); } catch (e) {
        if (!alive) return;
        if (lastTry) { liveFailed = true; live = undefined; }
        else if (Date.now() - liveAt > 120000) live = undefined;
        if (tab === 0) draw();
        return false;
      }
      if (!alive) return;
      live = got; liveAt = Date.now(); liveFailed = false;
      if (tab === 0) draw();
    }, 20000);
  }
  timers.push(setInterval(() => { if (tab === 0 && !all) draw(); }, 15000));
  return () => { alive = false; timers.forEach(clearInterval); poll?.stop(); offReturn(); };
}

// ── 서울 지하철 노선도 (그림, 끌어서 옮기기·휠로 확대, 역 이름을 누르면 그 역 찾기) ──
export function subwayMap(root) {
  root.innerHTML = header("서울 지하철 노선도", "역 이름을 누르면 그 역 찾기", { back: true }) +
    `<div class="mapimg"><img alt="서울 지하철 노선도" draggable="false"><span class="hint">끌어서 옮기기 · 휠·두 손가락으로 확대</span></div>`;
  const box = root.querySelector(".mapimg"), img = box.querySelector("img");
  let spots = [], scale = 0, ox = 0, oy = 0;
  cachedText("data/files/seoul_metro_map_hotspots.tsv").then((t) => {
    spots = t.split("\n").map((l) => l.split("\t")).filter((f) => f.length >= 3 && Number.isFinite(+f[1])).map((f) => [f[0].trim(), +f[1], +f[2]]);
  }).catch(() => {});
  const apply = () => { img.style.transform = `translate(${ox}px, ${oy}px) scale(${scale})`; };
  const fit = () => Math.min(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight);
  img.onload = () => { scale = fit(); ox = (box.clientWidth - img.naturalWidth * scale) / 2; oy = (box.clientHeight - img.naturalHeight * scale) / 2; apply(); };
  img.onerror = () => { box.innerHTML = note("노선도를 받지 못했어요"); };
  img.src = BASE + "data/files/seoul_metro_map.jpg";
  const zoomAt = (cx, cy, k) => { const s2 = Math.min(2.5, Math.max(fit(), scale * k)); const r = s2 / scale; ox = cx - (cx - ox) * r; oy = cy - (cy - oy) * r; scale = s2; apply(); };
  box.addEventListener("wheel", (e) => { e.preventDefault(); const b = box.getBoundingClientRect(); zoomAt(e.clientX - b.left, e.clientY - b.top, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
  const pts = new Map(); let moved = 0, lastDist = 0;
  box.addEventListener("pointerdown", (e) => { box.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; lastDist = 0; });
  box.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    const [px, py] = pts.get(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), bb = box.getBoundingClientRect();
      if (lastDist) zoomAt((a[0] + b[0]) / 2 - bb.left, (a[1] + b[1]) / 2 - bb.top, d / lastDist);
      lastDist = d; moved += 10; return;
    }
    ox += e.clientX - px; oy += e.clientY - py; moved += Math.abs(e.clientX - px) + Math.abs(e.clientY - py); apply();
  });
  box.addEventListener("pointerup", (e) => {
    pts.delete(e.pointerId);
    if (moved > 6 || !scale || !spots.length) return;
    const b = box.getBoundingClientRect();
    const ix = (e.clientX - b.left - ox) / scale / img.naturalWidth, iy = (e.clientY - b.top - oy) / scale / img.naturalHeight;
    let best = null, bd = Infinity;
    for (const sp of spots) { const d = (sp[1] - ix) ** 2 + (sp[2] - iy) ** 2; if (d < bd) { bd = d; best = sp; } }
    if (best) { const dx = (best[1] - ix) * img.naturalWidth * scale, dy = (best[2] - iy) * img.naturalHeight * scale; if (dx * dx + dy * dy < 1600) { search.q = best[0]; location.hash = "#/transit/subway"; } }
  });
  box.addEventListener("pointercancel", (e) => pts.delete(e.pointerId));
}

// ── 서울 지하철 노선 화면: 지도에 노선 선·역·실시간 열차 점 (버스 노선 화면처럼), 아래 역 목록 ──
// 노선 모양: data/files/subway_lines.json (pipeline/build_subway_lines.py, 한국철도공단 노선 정보의 역 차례 + 역 좌표)
// 열차 위치: 서울 열린데이터광장 realtimePosition (서버 /w/seoul/position/<노선>, 10초 저장)
let linesP = null;
const subwayLines = () => (linesP ||= cachedText("data/files/subway_lines.json").then((t) => JSON.parse(t)).catch((e) => { linesP = null; throw e; }));
/** 역 화면 → 그 역의 서울 실시간 노선 ID (없으면 null) */
export const seoulLineOf = (s) => lineIdOf(s);

/** 지하철 알림 상자 (끝난 알림은 회색으로) */
const alertHtml = (list) => list.map((x) => `<div class="metroalert${x.done ? " done" : ""}"><b>${esc(x.title)}</b><small>${esc(x.text)}</small><small>${esc(x.by || `${new Date(x.at + 9 * 3600e3).toISOString().slice(11, 16)} 서울교통공사 알림`)}</small></div>`).join("");

export function lineScreen(root, p, ctx) {
  if (String(p.id || "").startsWith("m:")) return metroLineScreen(root, p, ctx);
  let alive = true, L = null, adj = null, trains = null, gotAt = 0, madeAt = 0, failed = false, fitted = false, poll = null, moveT = null;
  const focus = p.station ? stationNorm(p.station) : null;
  root.innerHTML = header("지하철 노선", null, { back: true }) + note("노선을 불러오는 중...");
  const trainText = (t) => [t.dest && t.dest + "행", TRAIN_STATUS[t.status], t.express && "급행", t.last && "막차"].filter(Boolean).join(" ");
  // 받은 위치에서 흐른 시간만큼 달리는 쪽으로 (서울 API 는 역 단위 상태만 줘서 다시 받기 전엔 점이 멈춰 있었음)
  // 새로 받을 때 앞뒤로 튀지 않게, 지난번 그린 자리에서 선로를 따라 이어 감 (followTrack)
  const shown = new Map();
  const moved = () => (trains || []).map((t0) => {
    const now = Date.now(), was = shown.get(t0.no);
    const t = followTrack(L, adj, was, advanceTrain(L, t0, (now - gotAt) / 1000), was ? (now - was.ms) / 1000 : 0);
    t.ms = now;
    shown.set(t0.no, t);
    return t;
  });
  const drawMap = () => {
    if (!L || !alive) return;
    // 역 사이는 실제 선로 모양 (OSM, pipeline/build_subway_lines.py). 없는 이음만 직선
    MapView.lines(L.edges.map(([i, j]) => ({ pts: edgePath(L, i, j), color: L.color, width: 5 })));
    const z = MapView.zoom();
    const dots = L.stations.map((s, i) => ({ id: "s:" + i, lat: s[1], lng: s[2], color: s[0] === focus ? "#D7262E" : "#fff", ring: L.color, r: s[0] === focus ? 7 : 4, labelColor: s[0] === focus ? "#D7262E" : L.color,
      label: s[0] === focus || z >= 15 ? s[0] : null }));
    // 열차 점 열쇠는 열차 번호 (순서 번호였을 때 목록 순서가 바뀌면 그림이 다른 열차 자리로 뛰었음)
    const mv = moved();
    mv.forEach((t, k) => dots.push({ id: "t:" + (t.no || "k" + k), car: metroCar(L.id, t.no, L.name), lat: t.lat, lng: t.lng, color: L.color, ring: "#fff", r: 8, bus3d: { train: true, no: L.name, dir: trainDir(L, t), caption: z >= 13 ? trainText(t) : null } }));
    MapView.dots(dots, (d) => {
      if (d.id.startsWith("s:")) { openStationAt(L, +d.id.slice(2)); return; }
      const i = mv.find((t, k) => d.id === "t:" + (t.no || "k" + k))?.at;
      if (i != null) root.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    if (!fitted) {
      fitted = true;
      const f = L.stations.find((s) => s[0] === focus);
      if (f) MapView.view(f[1], f[2], 13); else MapView.fit(L.stations.map((s) => [s[1], s[2]]));
    }
  };
  const drawList = () => {
    if (!L || !alive) return;
    const st = root.querySelector("#status"), list = root.querySelector("#stops");
    if (!st || !list) return;
    const n = trains ? trains.length : 0;
    st.innerHTML = (trains && n ? failed ? dataBadge("late", gotAt) : dataBadge(liveKind(madeAt, Date.now(), gotAt), madeAt, Date.now(), gotAt) : "") + `<b>${esc(failed && !trains ? "열차 위치를 받지 못했어요" : !trains ? "열차 위치를 받는 중..." : n ? `운행 중 ${n}대 · 10초마다 새로 (${Math.max(0, Math.round((Date.now() - gotAt) / 1000))}초 전)` : "지금 운행 중인 열차가 없어요")}</b>` +
      `<small>${esc(`역 ${L.stations.length}개 · 실시간 위치는 서울 열린데이터광장 자료예요`)}</small>`;
    const by = new Map();
    (trains || []).forEach((t) => { if (!by.has(t.at)) by.set(t.at, []); by.get(t.at).push(t); });
    list.innerHTML = L.stations.map((s, i) => {
      const here = by.get(i) || [];
      return `<div class="rstop" data-i="${i}">
        <button class="dotbtn" ${act(() => { MapView.view(s[1], s[2], 15); drawMap(); })}><span class="rdot ${here.length ? "bus" : ""}" style="--c:${L.color}"></span></button>
        <button class="grow rname ${s[0] === focus ? "here" : ""}" ${act(() => openStationAt(L, i))}>${esc(s[0])}</button>
        ${here.length ? `<span class="plate" style="background:${L.color}">${esc(here.map(trainText).join(" · "))}</span>` : ""}
      </div>`;
    }).join("");
  };
  subwayLines().then((all) => {
    if (!alive) return;
    L = all[p.id] || null;
    if (!L) { root.innerHTML = header("지하철 노선", null, { back: true }) + note("이 노선은 노선 모양 자료가 없어요"); return; }
    adj = adjacency(L);
    root.innerHTML = header(L.name, focus ? `${focus}역에서 연 노선` : "실시간 열차 위치", { back: true }) +
      `<div class="map-slot"></div><div class="under-map"><div id="status" class="status"></div><button class="link pad" id="lrefresh">↻ 새로고침</button><div id="stops" class="list"></div></div>`;
    ctx.useMap(root.querySelector(".map-slot"));
    liveInfo("metro").then((x) => { if (alive) root.querySelector("#status")?.insertAdjacentHTML("beforebegin", alertHtml(noticesOf(x?.list, L.name))); });
    // 새로고침 (버스 노선 화면처럼): 누르자마자 "다시 받는 중"으로, 받는 대로 그림
    root.querySelector("#lrefresh").addEventListener("click", () => {
      const st = root.querySelector("#status b");
      if (st) st.textContent = "열차 위치를 다시 받는 중...";
      poll?.now();
    });
    drawList(); drawMap();
    const offIdle = MapView.onIdle(drawMap);
    // 열차 위치: 10초마다, 다른 앱에서 돌아오면 바로, 못 받으면 2·4·6초 뒤 다시 (livePoll). 다시 묻는 동안은 받은 위치를 그대로
    poll = livePoll(async ({ lastTry }) => {
      let rows;
      try { rows = JSON.parse(await getText("w/seoul/position/" + encodeURIComponent(L.name))).realtimePositionList || []; } catch (e) {
        if (!alive) return;
        if (lastTry) { failed = true; drawList(); }
        return false;
      }
      if (!alive) return;
      trains = placeTrains(L, adj, rows);
      gotAt = Date.now();
      madeAt = dataTime(gotAt, rows.map((x) => kst(x.recptnDt)));   // 배지는 서울시가 자료를 만든 때로
      failed = false;
      drawList(); drawMap();
    }, 10000);
    // 받은 사이에도 2초마다 앞으로 옮겨 그림
    moveT = setInterval(() => { if (alive && trains && !document.hidden) { drawMap(); const st = root.querySelector("#status b"); if (st && trains.length) st.textContent = `운행 중 ${trains.length}대 · 10초마다 새로 (${Math.max(0, Math.round((Date.now() - gotAt) / 1000))}초 전)`; } }, 2000);
    const prevStop = poll.stop.bind(poll);
    poll.stop = () => { prevStop(); offIdle(); clearInterval(moveT); };
  }).catch(() => { if (alive) root.innerHTML = header("지하철 노선", null, { back: true }) + note("노선을 받지 못했어요. " + tryLater()); });
  return () => { alive = false; poll?.stop(); };
}

// ── 대구·대전·광주 지하철, 부산김해경전철 노선 화면: 실시간 위치 API 가 없어 시간표 위치 (railtrains.js, 서버 요청 없이 5초마다 다시 계산) ──
const METRO_TICK_MS = 5000;
function metroLineScreen(root, p, ctx) {
  let alive = true, L = null, data = null, trains = [], fitted = false, timer = null, offIdle = null;
  const focus = p.station ? stationNorm(p.station) : null;
  root.innerHTML = header("지하철 노선", null, { back: true }) + note("노선을 불러오는 중...");
  const trainText = (t) => `${t.dest}행` + (t.stopped ? "" : ` · ${t.to.name} 쪽`);
  const drawMap = () => {
    if (!L || !alive) return;
    MapView.lines(L.edges.map(([i, j]) => ({ pts: edgePath(L, i, j), color: L.color, width: 5 })));
    const z = MapView.zoom();
    const dots = L.stations.map((s, i) => ({ id: "s:" + i, lat: s[1], lng: s[2], color: stationNorm(s[0]) === focus ? "#D7262E" : "#fff", ring: L.color, r: stationNorm(s[0]) === focus ? 7 : 4,
      labelColor: stationNorm(s[0]) === focus ? "#D7262E" : L.color, label: stationNorm(s[0]) === focus || z >= 15 ? s[0] : null }));
    trains.forEach((t, k) => dots.push({ id: "t:" + (t.no || "k" + k), car: metroCar(String(p.id).slice(2), t.no, L.lineName || L.name), lat: t.lat, lng: t.lng, color: L.color, ring: "#fff", r: 8, bus3d: { train: true, no: L.lineName || L.name, caption: z >= 13 ? trainText(t) + " · 시간표" : null, dir: t.dir } }));
    MapView.dots(dots, (d) => {
      if (d.id.startsWith("s:")) { openStationAt(L, +d.id.slice(2)); return; }
      const i = trains.find((t, k) => d.id === "t:" + (t.no || "k" + k))?.at;
      if (i != null) root.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    if (!fitted) {
      fitted = true;
      const f = L.stations.find((s) => stationNorm(s[0]) === focus);
      if (f) MapView.view(f[1], f[2], 13); else MapView.fit(L.stations.map((s) => [s[1], s[2]]));
    }
  };
  const drawList = () => {
    if (!L || !alive) return;
    const st = root.querySelector("#status"), list = root.querySelector("#stops");
    if (!st || !list) return;
    st.innerHTML = dataBadge("sched") + `<b>${esc(trains.length ? `운행 중 ${trains.length}대 (시간표 기준)` : "지금 시간표상 운행 중인 열차가 없어요")}</b>` +
      `<small>${esc(`역 ${L.stations.length}개 · 실시간 위치가 아니라 시간표로 계산한 자리예요 (지연은 반영 안 됨, 공휴일은 휴일 시간표)`)}</small>` + (madeText(data, L.key) ? `<small>${esc(madeText(data, L.key))}</small>` : "");
    const by = new Map();
    trains.forEach((t) => { if (!by.has(t.at)) by.set(t.at, []); by.get(t.at).push(t); });
    list.innerHTML = L.stations.map((s, i) => {
      const here = by.get(i) || [];
      return `<div class="rstop" data-i="${i}">
        <button class="dotbtn" ${act(() => { MapView.view(s[1], s[2], 15); drawMap(); })}><span class="rdot ${here.length ? "bus" : ""}" style="--c:${L.color}"></span></button>
        <button class="grow rname ${stationNorm(s[0]) === focus ? "here" : ""}" ${act(() => openStationAt(L, i))}>${esc(s[0])}</button>
        ${here.length ? `<span class="plate" style="background:${L.color}">${esc(here.map(trainText).join(" · "))}</span>` : ""}
      </div>`;
    }).join("");
  };
  const tick = () => {
    if (!alive || !L || document.hidden) return;
    const idx = new Map(L.stations.map((s, i) => [s[3], i]));
    trains = metroPositions(data, clockKST(), new Set([L.key])).map((t) => ({ ...t, at: idx.get(t.from.code) }));
    drawList(); drawMap();
  };
  metroFile().then((d) => {
    if (!alive) return;
    data = d;
    // "m:DG:1" 처럼 노선 열쇠로 열면 그대로 (노선 검색), 아니면 역 ID·노선 이름으로 찾음 (역 화면)
    const raw = String(p.id).slice(2);
    const key = d.lines.has(raw) ? raw : metroLineOf(d, { id: raw, line: p.line || "" });
    L = key && metroLine(d, key);
    if (!L) { root.innerHTML = header("지하철 노선", null, { back: true }) + note("이 노선은 시간표 열차 자료가 없어요"); return; }
    root.innerHTML = header(L.name, focus ? `${focus}역에서 연 노선 · 시간표 열차 위치` : "시간표 열차 위치", { back: true }) +
      `<div class="map-slot"></div><div class="under-map"><div id="status" class="status"></div><button class="link pad" id="lrefresh">↻ 새로고침</button><div id="stops" class="list"></div></div>`;
    ctx.useMap(root.querySelector(".map-slot"));
    root.querySelector("#lrefresh").addEventListener("click", tick);   // 시간표 자리를 바로 다시 계산
    offIdle = MapView.onIdle(drawMap);
    tick();
    timer = setInterval(tick, METRO_TICK_MS);
  }).catch(() => { if (alive) root.innerHTML = header("지하철 노선", null, { back: true }) + note("노선을 받지 못했어요. " + tryLater()); });
  return () => { alive = false; clearInterval(timer); offIdle?.(); };
}
