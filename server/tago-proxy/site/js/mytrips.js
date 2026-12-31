// 나의 이동 지도: 길찾기에서 「이 경로로 이동」을 누른 대중교통 경로를 이 브라우저에만 남김 (사용자 요청 2026-12-31, 앱 MyTrips.kt 와 같은 규칙).
// 서버로 보내지 않고 계정 연동(sync.js)에도 넣지 않음. 웹은 고른 경로만 남김 (실제로 지나간 길은 앱에만)
import { storeGet, storeSet } from "./core.js";

const KEY = "myTrips";
/** 이만큼까지 남기고, 넘으면 오래된 것부터 지움 */
export const MAX_TRIPS = 1000;   // 1년치를 다 볼 수 있게 (2027-01-01 사용자 요청, 전에는 300)
/** 브라우저 저장 칸(약 5MB)을 다 쓰지 않게 */
export const MAX_CHARS = 2_500_000;
/** 선을 줄일 때 벗어나도 되는 거리 */
const SLACK_M = 8;
/** 같은 경로를 다시 열어도 새 이동으로 보지 않는 시간 */
const SAME_MS = 30 * 60_000;
const EXACT_MS = 5 * 60_000;

export const TRIP_COLORS = { BUS: "#2E9E5B", SUBWAY: "#3B7DDD", TRAIN: "#6D4FC2", WALKING: "#9E9E9E" };
export const KIND_NAMES = { BUS: "버스", SUBWAY: "지하철", TRAIN: "기차", WALKING: "걷기" };

/** 곧은 곳의 점을 덜어 냄 (Douglas-Peucker) */
export function thin(pts, slack = SLACK_M) {
  if (pts.length < 3) return pts;
  const kx = 111320 * Math.cos((pts[0][0] * Math.PI) / 180), ky = 110540;
  const keep = new Uint8Array(pts.length), todo = [[0, pts.length - 1]];
  keep[0] = keep[pts.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop();
    const ax = pts[a][1] * kx, ay = pts[a][0] * ky, dx = pts[b][1] * kx - ax, dy = pts[b][0] * ky - ay, len2 = dx * dx + dy * dy;
    let far = slack, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][1] * kx - ax, py = pts[i][0] * ky - ay;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** 점들 → 짧은 글 (Encoded Polyline, 소수 5자리 약 1m) */
export function encodeLine(pts) {
  let out = "", la = 0, ln = 0;
  const put = (v) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); };
  for (const p of pts) { const a = Math.round(p[0] * 1e5), b = Math.round(p[1] * 1e5); put(a - la); put(b - ln); la = a; ln = b; }
  return out;
}
export function decodeLine(s) {
  const out = []; let i = 0, la = 0, ln = 0;
  const get = () => { let n = 0, sh = 0, c; do { c = s.charCodeAt(i++) - 63; n |= (c & 31) << sh; sh += 5; } while (c >= 32 && i < s.length); return n & 1 ? ~(n >> 1) : n >> 1; };
  while (i < s.length) { la += get(); ln += get(); out.push([la / 1e5, ln / 1e5]); }
  return out;
}

/** 길찾기 결과 하나 → 남길 기록. at: 떠나는 때(고른 시각이면 그때), clocks: 단계마다 예상 [시작, 끝] (타임라인에 씀) */
export function tripOf(r, from, to, at, id = at, clocks = null) {
  const rides = r.steps.filter((s) => TRIP_COLORS[s.type] && s.type !== "WALKING");
  // 내 위치에서 떠났으면 나중에 봐도 어디였는지 알게 처음 탄 곳을 덧붙임
  const near = (name, stop) => (name === "내 위치" && stop ? `내 위치 (${stop} 근처)` : name);
  const first = rides[0]?.stops[0], last = rides[rides.length - 1]?.stops.at(-1);
  return {
    id, at, from: near(from, first), to: near(to, last), m: Math.round(r.totalDistance || 0), sec: Math.round(r.totalTime || 0),
    rides: rides.map((s) => ({ k: s.type, no: String(s.vehicles?.[0] || s.guidance || ""), a: s.stops[0] || "", b: s.stops[s.stops.length - 1] || "", m: Math.round(s.distance || 0), s: s.stops, ...(s.type === "BUS" && s.routeId ? { id: s.routeId } : {}), ...(clocks?.[r.steps.indexOf(s)] ? { t: clocks[r.steps.indexOf(s)].map(Math.round) } : {}) })),
    lines: r.steps.filter((s) => TRIP_COLORS[s.type] && s.points?.length >= 2).map((s) => ({ k: s.type, ...(s.type === "WALKING" ? {} : { r: rides.indexOf(s) }), p: encodeLine(thin(s.points)) })),
  };
}

const sig = (t) => [t.from, t.to, ...t.rides.map((x) => `${x.k}|${x.no}|${x.a}|${x.b}`)].join("\n");
/**
 * 이미 남긴 같은 이동: 같은 곳에서 같은 버스·열차를 타고 내리고, 떠난 때가 걸리는 시간이나 30분 안.
 * exact(시각을 고른 경로)면 5분 안: 앞뒤 시각의 다른 이동을 이미 남긴 것으로 보지 않게
 */
export const findSame = (list, t, exact = false) => list.find((x) => sig(x) === sig(t) && Math.abs(x.at - t.at) < (exact ? EXACT_MS : Math.max(SAME_MS, x.sec * 1000))) || null;

const good = (t) => t && Number.isFinite(t.at) && Number.isFinite(t.id) && typeof t.to === "string" && typeof t.from === "string" && Array.isArray(t.rides) && Array.isArray(t.lines);
function read() {
  try { const v = JSON.parse(storeGet(KEY) || "[]"); return Array.isArray(v) ? v.filter(good) : []; } catch (e) { return []; }
}
/** 저장하고, 정말 저장됐는지 돌려줌 (저장 공간이 없으면 storeSet 은 조용히 넘어감) */
function write(list) {
  let l = [...list].sort((a, b) => b.at - a.at).slice(0, MAX_TRIPS), t = JSON.stringify(l);
  while (t.length > MAX_CHARS && l.length > 1) { l = l.slice(0, Math.floor(l.length * 0.9)); t = JSON.stringify(l); }
  storeSet(KEY, t);
  return storeGet(KEY) === t;
}

export const MyTrips = {
  /** 떠난 때가 늦은 것부터 */
  all: read,
  /** id: 이 화면에서 누른 기록 (있으면 그것) */
  find: (t, exact, id) => { const l = read(); return l.find((x) => x.id === id) || findSame(l, t, exact); },
  /** 남기고 그 번호를 돌려줌. 방금 남긴 같은 이동이면 그것, 저장 공간이 없으면 null */
  add(t) {
    const l = read(), was = findSame(l, t, true);
    if (was) return was.id;
    while (l.some((x) => x.id === t.id)) t = { ...t, id: t.id + 1 };
    return write([t, ...l]) ? t.id : null;
  },
  /** 길 모양을 나중에 받아 선이 좋아졌으면 바꿔 둠 */
  refresh(t, exact, id) {
    const l = read(), x = l.find((v) => v.id === id) || findSame(l, t, exact);
    // 다시 찾은 직후의 덜 자세한 선으로 되돌리지 않음
    if (!x || x.hand || x.edited || JSON.stringify(t.lines).length <= JSON.stringify(x.lines).length) return;
    x.lines = t.lines; x.m = t.m;
    write(l);
  },
  /**
   * 직접 넣은 것(fresh)·고친 것을 그대로 저장하고 번호를 돌려줌. 저장 공간이 없으면 null,
   * 남길 수 있는 만큼 꽉 차서 가장 오래된 이 기록이 밀려나면 "full" (둘 다 전 것은 그대로)
   */
  put(t, fresh = false) {
    const l = read(), before = storeGet(KEY) || "";
    // 같은 시각에 떠난 다른 기록을 덮어쓰지 않게
    if (fresh) while (l.some((x) => x.id === t.id)) t = { ...t, id: t.id + 1 };
    if (!write([t, ...l.filter((x) => x.id !== t.id)])) { storeSet(KEY, before); return null; }
    if (read().some((x) => x.id === t.id)) return t.id;
    storeSet(KEY, before);
    return "full";
  },
  remove(id) { write(read().filter((x) => x.id !== id)); },
  clear() { storeSet(KEY, ""); },
};

// ── 화면에 쓰는 셈 ──
const kst = (ms) => new Date(ms + 9 * 3600e3);
/** "2027-01" (한국 시각) */
export const monthOf = (ms) => kst(ms).toISOString().slice(0, 7);
export const dayOf = (ms) => kst(ms).toISOString().slice(0, 10);
export function addMonth(ym, n) { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); }
/** 1년 보기의 마지막 달: 이번 달까지 열두 달. 보던 달이 그보다 앞이면 그 달이 든 열두 달 (앱 yearEnd 와 같음) */
export function yearEnd(month, now) { let e = now; while (month < addMonth(e, -11)) e = addMonth(e, -12); return e; }
/** 여러 이동의 선에서 겹치는 것은 하나만: 날마다 다닌 길을 수백 번 그리지 않게 */
export function uniqueLines(list) {
  const seen = new Set();
  return list.flatMap((t) => t.lines).filter((l) => { const k = l.k + "|" + l.p; return !seen.has(k) && seen.add(k); });
}
/** 횟수·거리·시간. 아직 떠나지 않은 것(예정)은 세지 않음 */
export function summary(list, now = Date.now()) {
  const went = list.filter((t) => t.at <= now), kinds = {};
  let m = 0, sec = 0;
  for (const t of went) { m += t.m; sec += t.sec; for (const r of t.rides) kinds[r.k] = (kinds[r.k] || 0) + r.m; }
  return { count: went.length, m, sec, kinds };
}

// ── 직접 넣기·고치기 (tripedit.js, 앱 TripEdit.kt 와 같은 규칙) ──
const metersOf = (a, b) => Math.hypot((b.lat - a.lat) * 110540, (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));
/** 기점으로 되돌아오는 순환 노선 (첫 정류장과 마지막 정류장이 같은 곳) */
export function isLoop(stops) {
  if (stops.length < 4) return false;
  const a = stops[0], b = stops[stops.length - 1];
  return (a.id && a.id === b.id) || (a.name === b.name && a.lat != null && b.lat != null && metersOf(a, b) < 200);
}
/** 탄 정류장 [i] 부터 내린 정류장 [j] 까지. 순환 노선은 종점을 지나 이어 타도 됨. 갈 수 없으면 null */
export function cutStops(stops, i, j) {
  if (i === j || !stops[i] || !stops[j]) return null;
  if (j > i) return stops.slice(i, j + 1);
  return isLoop(stops) ? [...stops.slice(i), ...stops.slice(1, j + 1)] : null;
}
/** 두 정류장 고르기(a 번째 → b 번째) 가운데 조건에 맞고 가장 나은 것 [i, j]. 왕복 노선은 같은 이름이 두 번 나오므로 모두 견줌 */
function bestCut(stops, isA, isB, cost) {
  let best = null, bc = Infinity;
  const js = stops.flatMap((s, j) => (isB(s) ? [j] : []));
  stops.forEach((s, i) => { if (isA(s)) for (const j of js) { const cut = cutStops(stops, i, j), c = cut ? cost(cut) + (j < i ? 0.5 : 0) : Infinity; if (c < bc) { bc = c; best = [i, j]; } } });
  return best;
}
/** 전에 고른 구간을 다시 찾음: 정류장 이름 차례가 같은 곳, 없으면 정류장 수가 가장 비슷한 곳 */
export function findCut(stops, names) {
  const z = names[names.length - 1];
  return bestCut(stops, (s) => s.name === names[0], (s) => s.name === z, (cut) => (cut.length === names.length && cut.every((s, i) => s.name === names[i]) ? -1 : Math.abs(cut.length - names.length)));
}
/** 다른 노선에서 같은 구간: 같은 정류장이 있으면 그것, 없으면 60m 안(길 건너일 수 있음). 가장 짧은 것 */
export function sameCut(stops, a, b, same) {
  const pick = (s) => (stops.some((x) => same(x, s)) ? (x) => same(x, s) : (x) => metersOf(x, s) < 60);
  return bestCut(stops, pick(a), pick(b), (cut) => cut.length);
}
/** 정류장마다 어느 쪽으로 가는 길인지: 회차까지는 회차하는 곳, 그 뒤는 종점 이름 (반대 방향과 가리게) */
export function headings(stops) {
  const out = new Array(stops.length).fill(null);
  let from = 0;
  for (let i = 1; i <= stops.length; i++) {
    if (i < stops.length && !(stops[i].upDown && stops[i - 1].upDown && stops[i].upDown !== stops[i - 1].upDown)) continue;
    out.fill(stops[i - 1]?.name || null, from, i);
    from = i;
  }
  return out;
}
/** 기록에서 탈것마다의 선 (예전 기록은 차례로 맞춤). 알 수 없으면 null */
export function rideLines(t) {
  const l = t.lines.filter((x) => x.k !== "WALKING");
  if (l.every((x) => x.r != null)) return t.rides.map((_, i) => l.find((x) => x.r === i)?.p ?? null);
  return l.length === t.rides.length ? l.map((x) => x.p) : t.rides.map(() => null);
}
/** 탄 것이 바뀐 기록: 걷는 선은 맞지 않게 되므로 빼고, 거리는 탄 거리의 합. rides 는 선을 p 로 함께 가짐 */
export function withRides(t, rides) {
  const was = t.rides, a = rides[0], z = rides[rides.length - 1];
  // 길찾기가 남긴 지하철역 이름은 "시청(2호선)" 이라 노선 이름을 떼고 견줌
  const bare = (s) => String(s).replace(/\(.*?\)/g, "").trim(), same = (x, y, k) => x[k] === y[k] || (x.k === "SUBWAY" && y.k === "SUBWAY" && bare(x[k]) === bare(y[k]));
  // 타고 내린 곳은 그대로고 노선만 바꿨으면 걷는 길도 그대로 맞음
  if (rides.length === was.length && rides.every((r, i) => same(was[i], r, "a") && same(was[i], r, "b")) && t.lines.every((l) => l.k === "WALKING" || l.r != null)) {
    const has = new Set(t.lines.map((l) => l.r));
    return {
      ...t, m: Math.max(0, t.m + rides.reduce((s, r, i) => s + r.m - was[i].m, 0)), rides: rides.map(({ p, ...r }) => r),
      lines: [...t.lines.flatMap((l) => (l.k === "WALKING" ? [l] : rides[l.r]?.p ? [{ k: rides[l.r].k, r: l.r, p: rides[l.r].p }] : [])), ...rides.flatMap((r, i) => (r.p && !has.has(i) ? [{ k: r.k, r: i, p: r.p }] : []))],
    };
  }
  return {
    ...t, m: rides.reduce((s, r) => s + r.m, 0),
    // 처음 탄 곳·마지막에 내린 곳이 그대로면 적어 둔 출발지·도착지도 그대로
    from: was.length && same(was[0], a, "a") ? t.from : a.a, to: was.length && same(was[was.length - 1], z, "b") ? t.to : z.b,
    rides: rides.map(({ p, ...r }) => r), lines: rides.flatMap((r, i) => (r.p ? [{ k: r.k, r: i, p: r.p }] : [])),
  };
}
/** 갈아탄 곳 한 줄: 같은 정류장이면 이름만, 걸어서 옮겼으면 두 곳 */
export function transferText(a, b) {
  const bare = (s) => String(s || "").replace(/\(.*?\)/g, "").trim();
  return bare(a.b) === bare(b.a) ? `환승 · ${b.a}` : `환승 · ${a.b} → ${b.a}`;
}
/** 지도에 찍을 점: 떠난 곳, 탈 때마다 노선 번호와 탄 곳, 마지막에 내린 곳. rides 의 선은 ps */
export function rideDots(t, ps = rideLines(t)) {
  const dot = (id, x, color, label, r = 7) => ({ id, lat: x[0], lng: x[1], color, ring: "#fff", r, label });
  const first = t.lines[0], last = t.lines[t.lines.length - 1], out = [];
  if (first?.k === "WALKING") out.push(dot("from", decodeLine(first.p)[0], "#2E9E5B", "출발"));
  t.rides.forEach((r, i) => { if (ps[i]) out.push(dot("ride" + i, decodeLine(ps[i])[0], TRIP_COLORS[r.k] || TRIP_COLORS.BUS, `${t.rides.length > 1 ? i + 1 + ". " : ""}${r.no || KIND_NAMES[r.k]} · ${r.a}`)); });
  const z = t.rides.length - 1;
  if (last?.k === "WALKING") out.push(dot("to", decodeLine(last.p).at(-1), "#D7262E", "도착"));
  else if (ps[z]) out.push(dot("to", decodeLine(ps[z]).at(-1), "#D7262E", `하차 · ${t.rides[z].b}`));
  return out;
}
/** 화면에 적은 날짜·시각(한국) → 밀리초. 비었거나 틀리면 null */
export function whenOf(day, time) { const v = Date.parse(`${day}T${time}:00+09:00`); return Number.isFinite(v) ? v : null; }
/** 걸린 초. 도착이 출발보다 이르면 자정을 넘긴 것. 안 적었으면 0(모름) */
export function spentSec(at, day, arrive) { if (!arrive) return 0; let e = whenOf(day, arrive); if (e == null) return 0; if (e < at) e += 86400e3; return Math.round((e - at) / 1000); }
