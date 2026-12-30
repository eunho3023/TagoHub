// 길찾기 경로의 지하철 구간·걷기 안내 (2026-12-30 사용자 "시간표하고 어림은 뭐든지 실시간 반영, 어느 방면인지·어디로·얼마나 가야 하는지, 직선이 아니라 노선을 따라").
//  - 역 사이 선로 모양·출구 자리·역 이름: data/files/transit_sub.json (pipeline/build_transit_sub.py)
//  - 서울시 실시간 도착(수도권 19개 노선)에서 이 구간을 가는 열차만 골라 몇 초 뒤에 오는지
//  - 방면(행선지·다음 역·내선/외선), 걷는 길의 방향과 꺾는 곳
// 앱 data/SubRide.kt 와 같은 규칙
import { adjacency, apiName, askNames, decodePath, routeAhead } from "./trainpos.js";
import { dist as meters } from "./walkroute.js";

/** 국가교통DB 노선 이름 → 서울 실시간 노선 ID (없는 노선은 실시간이 없음) */
const LINE_ID = { 서울1호선: "1001", 서울2호선: "1002", 서울3호선: "1003", 서울4호선: "1004", 서울5호선: "1005", 서울6호선: "1006", 서울7호선: "1007", 서울8호선: "1008", 서울9호선: "1009",
  "GTX-A": "1032", 경의중앙선: "1063", 공항철도: "1065", 경춘선: "1067", 수인분당선: "1075", 신분당선: "1077", 경강선: "1081", 우이신설경전철: "1092", 서해선: "1093", 신림선: "1094" };
export const liveLine = (s) => (s.type === "SUBWAY" && LINE_ID[s.vehicles?.[0]]) || null;
const plain = (n) => String(n || "").replace(/\(.*?\)/g, "").replace(/·/g, ".").trim();

let data = null, dataP = null;
// core.js 는 브라우저에서만 읽힘 (테스트가 계산만 불러 쓸 수 있게 쓸 때 받음)
const cachedText = async (p) => (await import("./core.js")).cachedText(p);
/** 자료를 받아 둠 (한 번). 못 받으면 null */
export function loadSub(text = cachedText) {
  return (dataP ||= Promise.resolve().then(() => text("data/files/transit_sub.json")).then((t) => (data = JSON.parse(t))).catch(() => { dataP = null; return null; }));
}
/** 테스트용 */
export const setSub = (d) => { data = d; dataP = d ? Promise.resolve(d) : null; };

// ── 선로 모양 ──
/** 지하철 단계의 선을 선로 모양으로 (모르는 역 사이는 직선). 바뀌면 true */
export function trackSteps(r, d = data) {
  let changed = false;
  for (const s of d ? r.steps : []) {
    if (s.type !== "SUBWAY" || s.tracked || !(s.stopIds?.length >= 2) || s.points.length !== s.stopIds.length) continue;
    s.tracked = true;
    s.ends = [s.points[0], s.points[1], s.points[s.points.length - 1]];
    const out = [];
    for (let i = 0; i + 1 < s.stopIds.length; i++) {
      const a = s.stopIds[i], b = s.stopIds[i + 1], t = d.tracks[a < b ? a + "|" + b : b + "|" + a];
      const p = t ? decodePath(t) : [s.points[i], s.points[i + 1]];
      out.push(...(t && a > b ? p.reverse() : p));
    }
    s.points = out; changed = true;
  }
  return changed;
}

// ── 출구 ──
/** 역 밖 자리 p 에서 그 역으로 드나들 출구 [{no, at, inside(출구~역 m)}] 가까운 순 n개 */
export function exitsNear(id, station, p, n = 2, d = data) {
  return (d?.exits?.[id] || []).map(([no, la, ln]) => ({ no, at: [la, ln], inside: meters([la, ln], station) }))
    .sort((a, b) => meters(p, a.at) + a.inside - meters(p, b.at) - b.inside).slice(0, n);
}

// ── 방면 ──
/** 2호선 순환선이 아닌 지선 역 */
const BRANCH2 = new Set(["용답", "신답", "용두", "신설동", "도림천", "양천구청", "신정네거리", "까치산"]);
/** 2호선 순환 구간이면 "내선순환"(시계 방향: 시청 → 성수 → 강남) · "외선순환" */
export function loopOf(s) {
  if (liveLine(s) !== "1002" || s.stops.length < 2 || s.stops.some((n) => BRANCH2.has(plain(n)))) return null;
  const [a, b] = s.ends || [s.points[0], s.points[1]], c = [37.525, 126.99];
  return (a[1] - c[1]) * (b[0] - c[0]) - (a[0] - c[0]) * (b[1] - c[1]) < 0 ? "내선순환" : "외선순환";
}
/** 어느 쪽으로 가는 것을 타야 하는지 {dest: "성수행"·"내선순환"·"", toward: "시청 방면"·""} */
export function wayOf(s, d = data) {
  if (s.type === "SUBWAY") {
    const end = plain(s.live?.dest || (s.destId && d?.names?.[s.destId]) || ""), loop = loopOf(s);
    return { dest: loop && (!end || end === "성수" || (!s.live && end === "신도림")) ? loop : end ? end.replace(/행$/, "") + "행" : "", toward: s.stops[1] ? plain(s.stops[1]) + " 방면" : "" };
  }
  if (s.type === "BUS") {
    // 도착 정보가 방면을 알려 주면 그것, 아니면 그 노선이 끝나는 정류장. 내릴 정류장이 끝이면 그대로 그 이름
    const to = s.live?.towards || s.last || "";
    return { dest: "", toward: to ? to.replace(/\s*(방면|방향|행)$/, "") + " 방면" : "" };
  }
  return { dest: "", toward: "" };
}

// ── 실시간 열차 ──
let linesP = null;
const subwayLines = () => (linesP ||= cachedText("data/files/subway_lines.json").then(JSON.parse).catch((e) => { linesP = null; throw e; }));
/** 서울시 실시간 도착에서 이 단계 역·노선의 행들 */
export async function askTrains(s) {
  const line = liveLine(s);
  for (const q of askNames(plain(s.stops[0]), line)) {
    const rows = (JSON.parse(await (await import("./core.js")).getText("w/seoul/arrival/" + encodeURIComponent(q))).realtimeArrivalList || []).filter((r) => String(r.subwayId) === line);
    if (rows.length) return { rows, line: (await subwayLines())[line] };
  }
  return { rows: [], line: null };
}
/** 노선 자료의 역 번호: 이름, 없으면(이름이 바뀐 역) 600m 안 가장 가까운 역 */
function stationIn(line, name, p = null) {
  const n = apiName(plain(name)), i = line.stations.findIndex((s) => s[0] === n);
  if (i >= 0 || !p) return i;
  let best = -1, far = 600;
  line.stations.forEach((s, k) => { const m = meters(p, [s[1], s[2]]); if (m < far) { far = m; best = k; } });
  return best;
}
/** 역 하나를 지나지 못하게 막은 이음 */
const without = (adj, x) => adj.map((l, i) => (i === x ? [] : l.filter((j) => j !== x)));
const chainTo = (adj, a, b) => { const c = routeAhead(adj, a, b); return c[c.length - 1] === b ? c : null; };
/** 역 사이를 달리는 초 어림 (평균 시속 45km + 역마다 35초) */
const hopSec = (line, i, j) => meters(line.stations[i].slice(1), line.stations[j].slice(1)) / 12.5 + 35;
/**
 * 역 화면의 실시간 도착 줄을 지금(now) 것으로: 서울시가 자료를 만든 뒤(recv, ms) 지난 만큼 남은 초를 빼고, 이미 지나갔거나 10분 넘게 묵은 줄은 뺌.
 * 줄: {recv, seconds, code, text, …} (2026-12-30: 전에는 뺀 것 없이 그대로 보여 실제보다 늦게 온다고 나왔음. 앱 arrivalMain 과 같은 규칙)
 */
export function agedArrivals(rows, now = Date.now()) {
  const out = [];
  for (const r of rows || []) {
    const age = r.recv ? Math.max(0, (now - r.recv) / 1000) : 0;
    if (age > 600 || (r.code === 2 && age > 40) || (r.code === 1 && age > 60) || (r.code === 0 && age > 90)) continue;
    if (!(r.seconds > 0)) { if (age <= 300) out.push(r); continue; }
    const left = Math.round(r.seconds - age);
    if (left < -60) continue;
    out.push({ ...r, seconds: Math.max(0, left), text: left < 60 && /분 후$/.test(r.text) ? "곧 도착" : r.text });
  }
  return out;
}
export const kst = (t) => Date.parse(String(t || "").replace(" ", "T") + "+09:00");

/**
 * 도착 행들 가운데 이 단계(타는 역 → 내릴 역)를 가는 열차 [{sec, prev, dest, express, guess}] (이른 순).
 *  - 방향: "○○방면"이 타야 할 쪽, 행선지까지 가는 길에 내릴 역이 있어야 함 (2호선 순환선은 성수행이라도 계속 돎)
 *  - 급행: 역 시간표(deps)에 그 무렵 같은 행선지로 가면서 내릴 역에 서는 급행이 있을 때만. ITX 는 표가 따로라 뺌
 *  - 초를 주지 않는 노선(코레일 등)은 지금 있는 역에서 오는 시간을 어림 (guess)
 */
export function trainsFor(s, { rows, line }, { deps = null, nowSec = null, now = Date.now(), names = data?.names } = {}) {
  if (!line || !rows?.length) return [];
  const ends = s.ends || [s.points[0], s.points[1], s.points[s.points.length - 1]];
  const a = stationIn(line, s.stops[0], ends[0]), z = stationIn(line, s.stops[s.stops.length - 1], ends[2]), n1 = stationIn(line, s.stops[1], ends[1]);
  if (a < 0 || z < 0 || n1 < 0 || a === z) return [];
  const adj = adjacency(line), cut = without(adj, a), next = chainTo(adj, a, n1)?.[1];
  if (next == null) return [];
  const ride = next === z ? [z] : chainTo(cut, next, z);
  if (!ride) return [];
  // 급행만 타는 구간인지 (노선 자료에 한두 역 더 있거나 덜 있는 것은 봐줌)
  const skips = s.stops.length - 1 < ride.length - Math.floor(ride.length / 10), circle = !!loopOf(s), out = [];
  for (const r of rows) {
    const kind = String(r.btrainSttus || "");
    if (/ITX/i.test(kind + r.trainLineNm)) continue;
    const toward = / - (.+?)\s*방면/.exec(r.trainLineNm || "")?.[1], t = toward ? stationIn(line, toward) : -1;
    if (t < 0 || t === a || chainTo(adj, a, t)?.[1] !== next) continue;
    const destName = apiName(r.bstatnNm, true), dest = line.stations.findIndex((x) => x[0] === destName);
    const round = circle && destName === "성수" && !/종착|지선/.test(r.bstatnNm);
    if (!round) {
      const way = dest < 0 || dest === a ? null : dest === next ? [next] : chainTo(cut, next, dest);
      if (!way || !way.includes(z)) continue;
    }
    // 받은 뒤 지난 만큼 뺌 (시계가 앞선 노선도 있어 0 밑으로는 보지 않음)
    const age = Math.max(0, (now - kst(r.recptnDt)) / 1000 || 0), code = parseInt(r.arvlCd, 10);
    if (age > 600) continue;
    let sec = parseInt(r.barvlDt, 10) || 0, guess = false, prev = null;
    const from = stationIn(line, r.arvlMsg3);
    const back = from >= 0 && from !== a ? chainTo(without(adj, next), from, a) : null;
    if (back) prev = back.length - 1;
    if (code === 2) continue;                       // 떠남
    if (code === 1) { if (age > 40) continue; sec = 0; }
    else if (code === 0) sec = Math.max(0, 20 - age);
    else {
      if (sec <= 0) {
        if (!back) continue;
        guess = true;
        for (let k = 0; k + 1 < back.length; k++) sec += hopSec(line, back[k], back[k + 1]);
        if (code === 3) sec *= 0.8;
      }
      sec = Math.max(0, sec - Math.min(age, 180));
    }
    const express = /급행|특급/.test(kind);
    if (skips && !express) continue;
    if (express && !stopsThere(s, deps, nowSec == null ? null : nowSec + sec, destName, names, ride.length)) continue;
    out.push({ sec: Math.round(sec), prev, dest: round ? "성수" : line.stations[dest][0], express, guess, last: r.lstcarAt === "1" });
  }
  return out.sort((x, y) => x.sec - y.sec);
}
/** 그 무렵(20분 안) 같은 행선지 급행이 내릴 역에 서는지: 역 시간표로 */
function stopsThere(s, deps, at, dest, names, local) {
  if (!deps || at == null || !names) return false;
  const a = s.stopIds[0], z = s.stopIds[s.stopIds.length - 1];
  return deps.some(([d, seq]) => {
    if (![d, d - 86400, d + 86400].some((v) => Math.abs(v - at) <= 1200) || apiName(plain(names[seq[seq.length - 1]])) !== dest) return false;
    const i = seq.indexOf(a), j = seq.indexOf(z, i + 1);
    return i >= 0 && j > i && (j - i < local || local === 1);
  });
}

// ── 걷는 길 ──
const DIRS = ["북쪽", "북동쪽", "동쪽", "남동쪽", "남쪽", "남서쪽", "서쪽", "북서쪽"];
const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), b[0] - a[0]) * 180) / Math.PI;
const diff = (a, b) => ((b - a + 540) % 360) - 180;
/** 앞뒤로 이만큼(m) 간 자리를 이은 방향을 견줌: 이보다 자잘한 꺾임은 넘기고, 촘촘한 점으로 된 모퉁이는 그 자리에서 잡음 */
const BIT_M = 15;
/**
 * 걷는 선 → [{turn: null|"왼쪽"|"오른쪽", dir: "북동쪽", m}] (방향이 45도 넘게 바뀌는 곳마다). 10m 도 안 되면 빈 목록. 앱 SubRide.walkGuide 와 같음
 */
export function walkGuide(pts) {
  const p = [], cum = [];
  for (const q of pts || []) {
    const m = p.length ? meters(p[p.length - 1], q) : 0;
    if (p.length && m < 0.5) continue;
    p.push(q); cum.push(p.length > 1 ? cum[cum.length - 1] + m : 0);
  }
  const total = cum[cum.length - 1] || 0;
  if (total < 10) return [];
  const at = (s) => {
    const x = Math.min(Math.max(s, 0), total);
    let i = 1;
    while (i < p.length - 1 && cum[i] < x) i++;
    const t = (x - cum[i - 1]) / (cum[i] - cum[i - 1]);
    return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t];
  };
  let turns = [];
  for (let i = 1; i < p.length - 1; i++) {
    const s = cum[i];
    if (s < BIT_M || total - s < BIT_M) continue;
    const from = bearing(at(s - BIT_M), p[i]), to = bearing(p[i], at(s + BIT_M)), d = diff(from, to);
    if (Math.abs(d) < 45) continue;
    // 한 모퉁이에 점이 여럿이면 가장 많이 꺾인 점 하나만
    const last = turns[turns.length - 1];
    if (last && s - last.s < 10 && last.d < 0 === d < 0) { if (Math.abs(d) > Math.abs(last.d)) turns[turns.length - 1] = { s, d, from, to }; } else turns.push({ s, d, from, to });
  }
  // 바로 되꺾어 가던 쪽으로 이어지는 곳(길 건너기 같은 어긋남)은 꺾는 곳이 아님
  for (let i = 0; i + 1 < turns.length; ) {
    const a = turns[i], b = turns[i + 1];
    if (b.s - a.s < BIT_M && a.d < 0 !== b.d < 0 && Math.abs(diff(a.from, b.to)) < 45) turns.splice(i, 2); else i++;
  }
  turns = [{ s: 0, d: 0, to: bearing(p[0], at(BIT_M)) }, ...turns];
  return turns.map((t, i) => ({ turn: i ? (t.d < 0 ? "왼쪽" : "오른쪽") : null, dir: DIRS[Math.round(((t.to + 360) % 360) / 45) % 8], m: Math.round((turns[i + 1]?.s ?? total) - t.s) }));
}
/** 한 줄씩: "북동쪽으로 120m" · "왼쪽으로 꺾어 80m (북쪽)" */
export const guideText = (g, dist) => (g.turn ? `${g.turn}으로 꺾어 ${dist(g.m)} (${g.dir})` : `${g.dir}으로 ${dist(g.m)}`);
/** 걷기 한 줄: 어디로 ("5번 출구로 들어가세요") */
export function exitText(s) {
  return [s.exitOut ? `${s.exitOut}번 출구로 나가세요` : "", s.exitIn ? `${s.exitIn}번 출구로 들어가세요` : ""].filter(Boolean).join(" · ");
}
