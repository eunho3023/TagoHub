// 고속·시외버스를 지도에 (사용자 요청 2026-12-26 "고속시외도 기차처럼 위치 표현 가능해?"). 앱 data/CoachPos.kt 와 같은 규칙.
//
// 고속: 국토교통부 고속버스도착정보(ExpBusArrInfo)가 지금 있는 곳 이름("정안IC", "전평교")과 도착 예정 시각을 줌 (GPS 좌표는 없음).
//   이름은 표준노드링크의 노드 이름이라, 고속도로 노드 이름표(coach_places.tsv)로 좌표를 앎 (2026-12-26 저녁 121대 중 102대).
//   자료가 몇십 분씩 멈춰 있기도 해서(2026-12-26 20:14 기준이 35분 넘게 그대로) 자료 시각을 구해(도착 예정 - 남은 시간),
//   그때 그 자리에서 도착 예정까지 고르게 간 것으로 보고 지금 자리를 어림함
//   (15분 뒤 자료의 71대와 견줘 어긋남 중간값 3.0km, 열에 아홉은 8.7km 안. 터미널 근처를 느리게 치면 오히려 더 어긋났음).
//     how "place": 방금 자료의 그 지점 · "moved": 지난 지점에서 어림 · "time": 이름을 몰라 시각으로 어림
//   자료 시각 뒤에 떠난 버스는 자료에 없으므로 그날 시간표로 채움 ("plan").
// 시외: 실시간이 없어 그날 시간표의 출발·도착 시각으로만 ("plan"). 도착 시각이 없으면 자동차 길 시간으로.
import { dist as meters } from "./walkroute.js";

/** 이보다 우리가 찾은 길에서 먼 지점은 다른 길로 간 버스로 보고 그 지점에 그대로 (m) */
export const ON_LINE_M = 1500;
/** 이 배(+ DETOUR_KM)보다 돌아가는 자리는 이름만 같은 딴 곳으로 보고 쓰지 않음 */
const DETOUR_X = 1.5, DETOUR_M = 15000;

/** 이름 다듬기: "신갈JC남측" → "신갈JC", "낙동Jct"·"전주분기점" → "…JC" (pipeline/build_coach_places.py key 와 같게) */
export const placeKey = (name) => String(name || "").replace(/\(.*?\)/g, "").replace(/\s+/g, "").replace(/jct|분기점/gi, "JC").replace(/나들목/g, "IC").replace(/(.)[동서남북]측$/, "$1");
/** coach_places.tsv → 다듬은 이름 → [[위도, 경도], …] (같은 이름이 여러 곳이면 모두) */
export function parsePlaces(text) {
  const by = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const [k, v] = line.split("\t");
    if (k && v) by.set(k, v.split(";").map((p) => p.split(",").map(Number)));
  }
  return by;
}

const bearing = (p, q) => (Math.atan2((q[1] - p[1]) * Math.cos((p[0] * Math.PI) / 180), q[0] - p[0]) * 180) / Math.PI;

/** 선 [[위도, 경도], …] → { pts, cum(처음부터 잰 m), len } */
export function measure(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + meters(pts[i - 1], pts[i]));
  return { pts, cum, len: cum[cum.length - 1] };
}
/** 정류장 사이의 찻길이 직선보다 이만큼 길면 그 정류장은 자리가 맞지 않는 것으로 보고 건너뜀 */
export const FAR_X = 2.2, FAR_M = 3000;
/** 정류장 둘레의 짧은 되돌이를 뺌: 정류장 좌표가 길 건너편·옆길에 붙으면 들어갔다 같은 자리로 나오는 선이 생김 (호남제일문).
 *  들어온 길 끝과 나가는 길 처음에서 SPUR_M 안의 같은 자리(SAME_M)를 찾아 그 사이를 잘라 냄. 정류장에서 PASS_M 넘게 멀어지면 자르지 않음 */
const SPUR_M = 900, SAME_M = 25, PASS_M = 250;
export function trimSpur(into, away, stop) {
  let best = null;
  for (let i = into.length - 1, a = 0; i >= 0 && a <= SPUR_M; a += i ? meters(into[i], into[i - 1]) : 0, i--) {
    for (let j = 0, b = 0; j < away.length && b <= SPUR_M; b += j + 1 < away.length ? meters(away[j], away[j + 1]) : 0, j++) {
      if (a + b > 60 && (!best || a + b > best.cut) && meters(into[i], away[j]) <= SAME_M && meters(into[i], stop) <= PASS_M) best = { cut: a + b, i, j };
    }
  }
  return best ? [into.slice(0, best.i + 1), away.slice(best.j)] : [into, away];
}
/** 중간 정류장을 차례로 거치는 길 → { pts, sec } 또는 null (끝까지 이어지지 않음). drive(a, b, [휴게소에서 떠남, 휴게소로 감]) → { pts, m, sec } */
export async function roadVia(a, b, vias, drive) {
  let pts = [], cur = a, rest = false, sec = 0;
  for (const v of [...vias, null]) {
    const to = v ? [v.lat, v.lng] : b, far = meters(cur, to);
    if (v && (far < 300 || meters(to, b) < 300)) continue;
    const r = await drive(cur, to, [rest, !!v?.rest]).catch(() => null);
    if (!r || r.pts.length < 2 || r.m > far * FAR_X + FAR_M) { if (v) continue; return null; }
    const [x, y] = pts.length && !rest ? trimSpur(pts, r.pts, cur) : [pts, r.pts];
    pts = [...x, ...y]; sec += r.sec; cur = to; rest = !!v?.rest;
  }
  return { pts, sec };
}
/** 처음부터 [m] 미터 간 자리 */
export function pointAt(line, m) {
  const { pts, cum, len } = line, d = Math.max(0, Math.min(len, m));
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
  const s = cum[hi] - cum[lo], t = s > 0 ? (d - cum[lo]) / s : 0;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
}
/** 점 p 에서 가장 가까운 선 위 자리 → { d: 떨어진 m, at: 처음부터 m } */
export function nearestOn(line, p) {
  const { pts, cum } = line, kx = 111320 * Math.cos((p[0] * Math.PI) / 180), ky = 110540;
  let best = { d: Infinity, at: 0 };
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = (pts[i][1] - p[1]) * kx, ay = (pts[i][0] - p[0]) * ky, bx = (pts[i + 1][1] - p[1]) * kx, by = (pts[i + 1][0] - p[0]) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const d = Math.hypot(ax + dx * t, ay + dy * t);
    if (d < best.d) best = { d, at: cum[i] + (cum[i + 1] - cum[i]) * t };
  }
  return best;
}

const DAY = 1440;
/** 자료가 이보다(분) 새것이면 그 지점에 그대로 */
export const FRESH_MIN = 3;
/** "18:40" → 1120, 아니면 null */
export const hmMin = (s) => { const m = /^(\d{1,2}):?(\d{2})/.exec(String(s || "").trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
/** "2026-12-26 20:58" → 한국 시각의 분 (1970년부터) */
const dayMin = (s) => { const m = /(20\d{2})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(String(s || "")); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : null; };
/** 지금(ms) → 한국 시각의 분 (dayMin 과 같은 자) */
export const kstMin = (ms) => ms / 60000 + 540;
/** "01시간 10분" → 70, "도착완료" → null */
const leftMin = (s) => { const m = /(\d+)\s*시간\s*(\d+)\s*분/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };

/** 고속버스도착정보 줄들 → { snap: 자료 시각(분) 또는 null, buses: 아직 도착하지 않은 버스 [{dep, arr, place, grade, corp}] } */
export function readLive(rows) {
  const buses = [];
  let snap = null, came = null;
  for (const r of rows || []) {
    const arr = dayMin(r.arrprdttm), hm = hmMin(r.deptm), left = leftMin(r.rmntm), place = String(r.curlocnm || "").trim();
    if (arr == null || hm == null) continue;
    if (left == null || place === "도착") { came = Math.max(came ?? 0, arr); continue; }
    // 출발은 시·분만 옴: 도착 예정보다 앞선 가장 가까운 그 시각
    let dep = Math.floor(arr / DAY) * DAY + hm;
    if (dep >= arr) dep -= DAY;
    snap = Math.max(snap ?? 0, arr - left);
    buses.push({ dep, arr, place, grade: String(r.busgrdnm || "").trim(), corp: String(r.corpnm || "").trim() });
  }
  return { snap: snap ?? came, buses };
}

/** 짝("NAEK021,NAEK602") → 받은 것 을 하나로 (같은 버스가 두 짝에 있으면 하나). snaps: 짝마다의 자료 시각 */
export function joinLive(byPair) {
  const lists = [...byPair.values()], snaps = lists.map((l) => l.snap).filter((s) => s != null), seen = new Set();
  return { snap: snaps.length ? Math.max(...snaps) : null, snaps: new Map([...byPair].map(([k, l]) => [k, l.snap])), buses: lists.flatMap((l) => l.buses).filter((b) => { const k = [b.dep, b.arr, b.place, b.grade, b.corp].join("|"); return !seen.has(k) && seen.add(k); }) };
}

/** 이름의 자리 [위도, 경도] (모르거나 두 터미널에서 터무니없이 먼 곳뿐이면 null). 여러 곳이면 우리가 찾은 길에 가장 가까운 곳 */
export function placeOf(name, places, line) {
  const a = line.pts[0], b = line.pts[line.pts.length - 1], direct = meters(a, b);
  let best = null, d0 = Infinity;
  for (const p of places.get(placeKey(name)) || []) {
    if (meters(a, p) + meters(p, b) > direct * DETOUR_X + DETOUR_M) continue;
    const { d } = nearestOn(line, p);
    if (d < d0) { d0 = d; best = p; }
  }
  return best;
}
/** 우리가 찾은 길 밖으로 다니는 버스가 있으면 그 가운데쯤 지점 (그곳을 지나는 길을 한 번 더 찾게), 없으면 null */
export function otherWay(buses, places, line) {
  const off = buses.map((x) => placeOf(x.place, places, line)).filter((p) => p && nearestOn(line, p).d > ON_LINE_M);
  if (!off.length) return null;
  const a = line.pts[0], b = line.pts[line.pts.length - 1], gap = (p) => Math.abs(meters(a, p) - meters(p, b));
  return off.reduce((x, y) => (gap(y) < gap(x) ? y : x));
}
/** 그 길도 버스가 서는 정류장은 거치게: 기본 길에서의 차례대로 지점 [p] 를 끼움. 이것 없이 찾아 전주→센트럴시티의 둘째 선이 호남제일문을 빼고 전주역 쪽으로 나갔음 (사용자 보고 2026-12-27).
 *  휴게소는 뺌 (다른 고속도로로 간 버스를 기본 길의 휴게소로 되돌리지 않게) */
export function wayStops(vias, p, line) {
  const at = nearestOn(line, p).at, stops = vias.filter((v) => !v.rest), before = (v) => nearestOn(line, [v.lat, v.lng]).at <= at;
  return [...stops.filter(before), { lat: p[0], lng: p[1], rest: true }, ...stops.filter((v) => !before(v))];
}

/**
 * 지금 달리고 있을 버스들 → [{ dep, arr(분, kstMin 자), at:[위도,경도], dir(진행 방향 도), left(분), how, way(lines 의 몇째 길), place, grade, corp }] 출발 순.
 * live: readLive 결과(시외·못 받음이면 null. snaps: 터미널 번호 짝마다의 자료 시각), trips: 그날 시간표 [{depMin, arrMin|null, grade, pair}],
 * days: 시간표를 댈 날 (0 오늘, -1 어제: 어젯밤에 떠나 자정을 넘겨 달리는 버스), lines: measure 한 길들(첫째가 기본), driveMin: 자동차 길 시간(분)
 */
export function coachBuses({ live, trips, lines, places, nowMs, driveMin, days = [-1, 0] }) {
  const now = kstMin(nowMs), out = [], day0 = Math.floor(now / DAY) * DAY, snap = live?.snap ?? null;
  const used = lines.map(() => 0);
  const put = (bus, line, m, how) => {
    const t = Math.max(0, Math.min(line.len, m)), p = pointAt(line, t), q = pointAt(line, Math.min(line.len, t + 300)), o = pointAt(line, Math.max(0, t - 300));
    out.push({ ...bus, at: p, dir: bearing(o, q), left: Math.max(0, Math.round(bus.arr - now)), how, way: lines.indexOf(line) });
  };
  for (const x of live?.buses || []) {
    if (now >= x.arr || x.dep > now) continue;     // 예정대로면 벌써 도착
    const known = snap != null ? Math.min(snap, now) : now, p = placeOf(x.place, places, lines[0]);
    let line = lines[0], m = null, d = Infinity;
    if (p) lines.forEach((l, i) => { const n = nearestOn(l, p); if (n.d < d - 50) { d = n.d; line = l; m = n.at; } });
    if (m != null) used[lines.indexOf(line)]++;
    if (p && now - known <= FRESH_MIN) {
      if (d > ON_LINE_M) out.push({ ...x, at: p, dir: null, left: Math.round(x.arr - now), how: "place" }); else put(x, line, m, "place");
      continue;
    }
    // 그때 있던 자리의 시간 비율에서 끝까지를, 자료 시각부터 도착 예정까지 고르게
    const from = m != null ? m / line.len : Math.max(0, Math.min(1, (known - x.dep) / (x.arr - x.dep)));
    const f = x.arr > known ? (now - known) / (x.arr - known) : 1;
    put(x, line, line.len * (from + (1 - from) * Math.min(1, Math.max(0, f))), m != null ? "moved" : "time");
  }
  const main = lines[used.indexOf(Math.max(...used))];
  const liveDeps = new Set(out.map((b) => b.dep));
  for (const day of days) for (const t of trips || []) {
    const base = day0 + day * DAY, dep = base + t.depMin, arr = t.arrMin != null ? base + t.arrMin : driveMin > 0 ? dep + Math.round(driveMin) : null;
    if (arr == null || arr <= dep || now < dep || now >= arr) continue;
    // 실시간 자료가 있으면 그 시각까지 떠난 버스는 자료가 맞음 (그 편의 터미널 번호 짝을 받은 때만)
    const s = t.pair && live?.snaps ? live.snaps.get(t.pair.join()) ?? null : snap;
    if ((s != null && dep <= s) || liveDeps.has(dep)) continue;
    put({ dep, arr, place: "", grade: t.grade || "", corp: "" }, main, (main.len * (now - dep)) / (arr - dep), "plan");
  }
  return out.sort((a, b) => a.dep - b.dep || a.arr - b.arr);
}
