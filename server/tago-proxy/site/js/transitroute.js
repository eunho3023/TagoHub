// 대중교통 길찾기를 공공 자료로 (2026-12-18 사용자 "대중교통 길찾기 GTFS로 바꿔줘").
// 국가교통DB 전국 GTFS 를 pipeline/build_transit.py 가 지역 조각(data/transit/<칸>.json)으로 줄여 둔 것을 받아 브라우저에서 찾음.
// 방식: 라운드마다 한 번 더 타는 RAPTOR (버스·지하철 최대 4번). 시간표 대신 배차 간격으로 기다림을 어림(배차의 절반, 최대 15분)하고,
// 첫차 전·막차 뒤 노선은 뺌. 결과 꼴: {status, routes:[{totalTime, totalDistance, transfers, fare, steps}]}.
// 앱 data/TransitRouter.kt 와 같은 규칙.

import { scheduleIso } from "./holidays.js";
import { fareOf } from "./transitfare.js";
import { clockKST, setTrainFixes, withDelays, setLates } from "./railtrains.js";
import { packTrains, unpackTrains, RAIL_MIN_KM, railData, dayTrains, railRoutes, mergeRail, takeTrain } from "./railroute.js";
import { transfersOf } from "./transferwalk.js";

export const TILE = 0.5;
export const KIND = { BUS: 0, EXPRESS: 1, AIRPORT: 2, SUBWAY: 3 };
export const WALK_MPS = 4000 / 3600;        // 걷기 시속 4km
export const DETOUR = 1.25;                  // 직선거리 → 걷는 거리
export const ACCESS_M = 900;                 // 출발·도착에서 정류장까지 걸어갈 수 있는 직선거리
export const FAR_ACCESS_M = 2000;            // 900m 안에 정류장이 하나도 없는 곳 (화엄사는 1.7km) 에서만
export const TRANSFER_M = 300;               // 갈아탈 때 걸어갈 수 있는 정류장 사이 직선거리
export const MAX_RIDES = 4;
export const MAX_WAIT_S = 900;               // 배차를 몰라도 이 이상은 안 기다린다고 봄
export const MAX_TRANSFER_WAIT_S = 3600;     // 갈아탈 때는 시각을 맞춰 나갈 수 없어 드문 노선은 배차 절반을 1시간까지 그대로 봄 (2026-12-22)
export const UNKNOWN_WAIT_S = 600;           // 배차를 모를 때(하루 한 번 등) 기다림
export const TRANSFER_EXTRA_S = 60;          // 갈아탈 때 더 드는 시간 (내리고 타는 데)
export const FIRST_WAIT_S = 3 * 3600;        // 첫차를 이만큼까지는 기다림
export const LIVE_SLACK_S = 30;              // 정류장에 닿기 이만큼 앞서 오는 차까지는 탈 수 있다고 봄
export const MAX_KM = 600;                   // 직선거리가 이보다 멀면 찾지 않음

const KY = 110574, rad = Math.PI / 180;
export const meters = (aLat, aLng, bLat, bLng) => Math.hypot((aLat - bLat) * KY, (aLng - bLng) * 111320 * Math.cos(((aLat + bLat) / 2) * rad));
const walkSec = (m) => (m * DETOUR) / WALK_MPS;

/** 서지 않고 지나기만 하는 지점: "한남대교(가상)" · "금산IC(미정차)" · "(가상)양산JC". "제주버스터미널(가상정류소)" 같은 곳은 실제로 탐 */
export const passOnly = (name) => /^\((가상|미정차|무정차)\)|\((가상|미정차|무정차)\)$/.test(name || "");

/** 정류장 짝의 열쇠 (차례 상관없이) */
const pairKey = (a, b) => Math.min(a, b) * 1e7 + Math.max(a, b);
/** 지역 조각들 → 노선망. 같은 정류장·같은 묶음은 한 번만 (조각마다 겹쳐 들어 있음) */
export function buildNet(tiles, day = 0) {
  const idx = new Map(), id = [], name = [], lat = [], lng = [], far = new Map();
  const pats = [], seenPat = new Set();
  for (const t of tiles) {
    if (!t || !t.stops) continue;
    const map = t.stops.map((s) => {
      let i = idx.get(s[0]);
      if (i == null) { i = id.length; idx.set(s[0], i); id.push(s[0]); name.push(s[1]); lat.push(s[2] / 1e5); lng.push(s[3] / 1e5); }
      return i;
    });
    // 갈아탈 때 직선보다 많이 돌아가야 하는 짝 (하천·선로 건너편 등, pipeline/build_transfer_gaps.mjs): 실제로 걷는 거리를 어림과 셈이 같게 바꿔 둠
    for (let k = 0; k + 2 < (t.far?.length || 0); k += 3) far.set(pairKey(map[t.far[k]], map[t.far[k + 1]]), t.far[k + 2] / DETOUR);
    for (const p of t.pats) {
      const stops = p[7].map((k) => map[k]);
      const key = p[0] + "|" + p[2] + "|" + p[5] + "|" + stops.join(",");
      if (seenPat.has(key)) continue;
      seenPat.add(key);
      const cum = [0];
      for (const g of p[8]) cum.push(cum[cum.length - 1] + g);
      pats.push({ live: p[0], kind: p[1], name: p[2], long: p[3], head: (day && p[10]?.[day - 1]) || p[4], first: p[5], last: p[6], stops, cum, cate: p[9] || "" });
    }
  }
  const at = Array.from({ length: id.length }, () => []);
  pats.forEach((p, pi) => p.stops.forEach((s, pos) => at[s].push(pi, pos)));
  // 가까운 정류장 찾기용 칸 (약 300m)
  const grid = new Map(), G = 0.003;
  for (let i = 0; i < id.length; i++) {
    const k = Math.floor(lat[i] / G) + "," + Math.floor(lng[i] / G);
    (grid.get(k) || grid.set(k, []).get(k)).push(i);
  }
  // 지하철 환승역끼리 걷는 거리: 공식 환승 시간이 있으면 그것 (직선 어림과 셈이 같게 거리로 바꿔 둠)
  const xfer = new Map();
  id.forEach((x, i) => {
    const l = transfersOf(x)?.filter(([b]) => idx.has(b)).map(([b, sec]) => [idx.get(b), (sec * WALK_MPS) / DETOUR]);
    if (l?.length) xfer.set(i, l);
  });
  return { id, name, lat, lng, pats, at, grid, G, xfer, far, pass: name.map(passOnly) };
}

/** 점에서 r(m) 안 정류장 [[정류장, 거리m]] 가까운 순 */
export function stopsNear(net, la, lo, r) {
  const { grid, G } = net, out = [];
  const dy = Math.ceil(r / KY / G) + 1, dx = Math.ceil(r / (111320 * Math.cos(la * rad)) / G) + 1;
  const cy = Math.floor(la / G), cx = Math.floor(lo / G);
  for (let y = cy - dy; y <= cy + dy; y++) for (let x = cx - dx; x <= cx + dx; x++) {
    for (const i of grid.get(y + "," + x) || []) {
      const m = meters(la, lo, net.lat[i], net.lng[i]);
      if (m <= r) out.push([i, m]);
    }
  }
  return out.sort((a, b) => a[1] - b[1]);
}

/** 묶음을 탈 때 기다리는 초 (배차의 절반). transfer: 갈아타서 타는 것인지 */
export const waitOf = (p, transfer = false) => (p.head > 0 ? Math.min(transfer ? MAX_TRANSFER_WAIT_S : MAX_WAIT_S, p.head / 2) : UNKNOWN_WAIT_S);
/**
 * 그 정류장에 닿은 때(at, 하루 중 초)와 그 정류장의 첫차·막차(초)로 기다림 [초, 첫차를 기다리는지]. 탈 차가 없으면 null.
 * w: 다니는 동안의 기다림 어림. 첫차 전이면 첫차까지(3시간 안), 막차가 가까우면 막차까지만, 막차가 지났으면 없음 (2026-12-30:
 * 전에는 막차가 지난 뒤 15분까지도 탈 수 있다고 하고, 첫차 전에는 그 노선을 아예 빼 엉뚱하게 돌아갔음)
 */
export function hoursWait(first, last, at, w) {
  if (at == null) return [w, false];
  let best = null;
  // GTFS 는 자정 넘은 운행을 24:xx 로 씀 → 새벽에는 하루 더한 시각으로도 봄
  // 밤을 넘겨 가는 경로는 at 이 24시를 넘음 → 다음 날 아침 첫차도 봄
  for (const d of [at - 86400, at, at + 86400]) {
    if (d < 0 || d > last || first - d > FIRST_WAIT_S) continue;
    const x = d < first ? [first - d, true] : [Math.min(w, last - d), false];
    if (!best || x[0] < best[0]) best = x;
  }
  return best;
}
/** 그 정류장(pos)에 at 에 닿으면 탈 수 있는지 */
export const runs = (p, pos, at) => !!hoursWait(p.first + p.cum[pos], p.last + p.cum[pos], at, waitOf(p));

/**
 * RAPTOR (배차 기반). from·to {lat, lng}, nowSec 하루 중 초(null 이면 시간 안 봄), ban 뺄 묶음 번호들.
 * → 라운드(탄 횟수)마다 가장 빠른 도착 [{rides, total, legs}] (빠른 것만, 더 타는데 느리면 뺌)
 */
export function raptor(net, from, to, nowSec = null, ban = new Set()) {
  const n = net.id.length;
  const around = (p) => { const l = stopsNear(net, p.lat, p.lng, ACCESS_M); return l.length ? l.slice(0, 80) : stopsNear(net, p.lat, p.lng, FAR_ACCESS_M).slice(0, 12); };
  const origin = around(from);
  const dest = around(to);
  if (!origin.length || !dest.length) return [];
  const best = new Float64Array(n).fill(Infinity);                // 어느 라운드든 가장 빠른 도착
  let prev = new Float64Array(n).fill(Infinity);
  const parents = [];                                              // 라운드마다 Map(정류장 → {p, i} 탄 것 | {walk: 정류장})
  let marked = new Set();
  for (const [s, m] of origin) { prev[s] = walkSec(m); best[s] = prev[s]; marked.add(s); }
  parents.push(new Map(origin.map(([s]) => [s, { start: true }])));
  const egress = new Map(dest.map(([s, m]) => [s, walkSec(m)]));
  const out = [];
  let bestTotal = Infinity;
  for (let k = 1; k <= MAX_RIDES && marked.size; k++) {
    const cur = new Float64Array(prev);
    const par = new Map();
    // 이번 라운드에 볼 묶음: 표시된 정류장을 지나는 묶음, 가장 앞 자리부터
    const queue = new Map();
    for (const s of marked) {
      const at = net.at[s];
      for (let j = 0; j < at.length; j += 2) {
        const pi = at[j], pos = at[j + 1];
        if (ban.has(pi)) continue;
        const q = queue.get(pi);
        if (q == null || pos < q) queue.set(pi, pos);
      }
    }
    const improved = new Set();
    for (const [pi, start] of queue) {
      const p = net.pats[pi], w = waitOf(p, k > 1), extra = k > 1 ? TRANSFER_EXTRA_S : 0;
      let base = Infinity, board = -1, bw = 0;
      for (let pos = start; pos < p.stops.length; pos++) {
        const s = p.stops[pos];
        if (net.pass[s]) continue;                 // 서지 않는 지점에서는 타지도 내리지도 않음
        // 내림: 지금 탄 차로 이 정류장에 더 빨리 닿으면
        if (board >= 0) {
          const t = base + p.cum[pos];
          if (t < cur[s] && t < best[s] && t < bestTotal) { cur[s] = t; best[s] = t; par.set(s, { p: pi, i: board, j: pos, w: bw }); improved.add(s); }
        }
        // 탐: 앞 라운드에 이 정류장에 닿았고, 여기서 타는 게 더 이르면
        const a = prev[s];
        if (a < Infinity && a + extra - p.cum[pos] < base + 1) {
          const h = hoursWait(p.first + p.cum[pos], p.last + p.cum[pos], nowSec == null ? null : nowSec + a + extra, w);
          const b = h ? a + extra + h[0] - p.cum[pos] : Infinity;
          // 같은 첫차를 기다리면 가까운 정류장에서
          if (b < base - 1 || (b < base + 1 && (b < base && !h[1] || a < prev[p.stops[board]]))) { base = b; board = pos; bw = h[0]; }
        }
      }
    }
    // 갈아타기 걷기 (한 번만): 이번 라운드에 차에서 내린 정류장에서 300m 안 정류장. 걸어서 닿은 곳에서 또 걷지 않게
    // 내린 정류장 도착 시각을 먼저 적어 두고, 내린 정류장은 걷기로 덮지 않음
    const rode = [...improved].map((s) => [s, cur[s]]);
    const rodeSet = new Set(improved);
    for (const [s, arr] of rode) {
      let near = stopsNear(net, net.lat[s], net.lng[s], TRANSFER_M);
      const own = net.xfer?.get(s);
      if (own) near = [...near.filter(([t]) => !own.some((x) => x[0] === t)), ...own];
      for (const [t, d] of near) {
        if (t === s || rodeSet.has(t)) continue;
        const m = net.far?.get(pairKey(s, t)) ?? d;
        const v = arr + walkSec(m);
        if (v < cur[t] && v < best[t]) { cur[t] = v; best[t] = v; par.set(t, { walk: s, m }); improved.add(t); }
      }
    }
    parents.push(par);
    // 도착
    let bt = Infinity, bs = -1;
    for (const [s, e] of egress) if (cur[s] + e < bt && par.has(s)) { bt = cur[s] + e; bs = s; }
    if (bs >= 0 && bt < bestTotal) {
      const legs = trace(net, parents, k, bs);
      if (legs) { out.push({ rides: k, total: bt, legs, last: bs, egress: egress.get(bs) }); bestTotal = bt; }
    }
    prev = cur;
    marked = improved;
  }
  return out;
}

/** 라운드 k 의 정류장 s 에서 거꾸로 따라가 탄 구간들 [{p, i, j} | {walk: [a, b], m}] (앞에서부터) */
function trace(net, parents, k, s) {
  const legs = [];
  let guard = 0;
  while (k > 0 && guard++ < 40) {
    const par = parents[k].get(s);
    // 이 라운드에 새로 닿은 게 아니면 앞 라운드에서 닿은 그대로 (도착 시각을 이어받음)
    if (!par) { k--; continue; }
    if (par.walk != null) { legs.unshift({ walk: [par.walk, s], m: par.m }); s = par.walk; continue; }
    legs.unshift({ p: par.p, i: par.i, j: par.j, w: par.w });
    s = net.pats[par.p].stops[par.i];
    k--;
  }
  return parents[0].has(s) ? legs : null;
}

/** RAPTOR 결과 하나 → 화면이 쓰는 꼴의 경로 (걷기 단계는 places.js addWalks 가 끼움) */
export function toRoute(net, r, nowSec, from = null) {
  const steps = [];
  let dist = 0;
  for (const L of r.legs) {
    if (L.walk) {
      const [a, b] = L.walk, pa = [net.lat[a], net.lng[a]], pb = [net.lat[b], net.lng[b]];
      const m = Math.round(L.m * DETOUR);
      steps.push({ type: "WALKING", guidance: `${net.name[a]}에서 ${net.name[b]}까지 걸어서 갈아타기`, distance: m, time: Math.round(m / WALK_MPS), stops: [], vehicles: [], points: [pa, pb], from: pa, to: pb, rough: true });
      dist += m;
      continue;
    }
    const p = net.pats[L.p], ss = p.stops.slice(L.i, L.j + 1);
    const pts = ss.map((s) => [net.lat[s], net.lng[s]]);
    let m = 0;
    for (let x = 1; x < pts.length; x++) m += meters(pts[x - 1][0], pts[x - 1][1], pts[x][0], pts[x][1]);
    m = Math.round(m * 1.15);
    dist += m;
    const subway = p.kind === KIND.SUBWAY;
    // hours: 타는 정류장의 첫차·막차 (걷는 시간이 바뀌어 다시 맞출 때도 봄, retime)
    const est = Math.round(waitOf(p, steps.some((s) => s.type !== "WALKING")));
    steps.push({
      type: subway ? "SUBWAY" : "BUS", guidance: null, distance: m, time: Math.round(p.cum[L.j] - p.cum[L.i]),
      stops: ss.map((s) => net.name[s]), vehicles: [busLabel(p)], points: pts,
      stopIds: ss.map((s) => net.id[s]), last: net.name[p.stops[p.stops.length - 1]], routeId: p.live || null, kind: p.kind, cate: p.cate || "", wait: Math.round(L.w ?? est), est, hours: [p.first + p.cum[L.i], p.last + p.cum[L.i]], headway: p.head || null,
    });
  }
  const rides = steps.filter((s) => s.type !== "WALKING").length;
  // 출발지에서 첫 정류장까지 걷는 초 (시간표 맞추기용)
  const first = r.legs.find((L) => !L.walk), s0 = first ? net.pats[first.p].stops[first.i] : -1;
  const access = from && s0 >= 0 ? Math.round(walkSec(meters(from.lat, from.lng, net.lat[s0], net.lng[s0]))) : 0;
  const route = { totalTime: Math.round(r.total), totalDistance: dist, transfers: Math.max(0, rides - 1), fare: null, steps, pub: true, access };
  route.fare = fareOf(route);   // 교통카드 성인 어림, 모르는 노선이 있으면 null (transitfare.js)
  return route;
}

/** 화면에 보일 노선 이름: 버스는 "740", 시외·고속은 "시외 ○○", 공항은 "공항 6100", 지하철은 노선 이름 */
export function busLabel(p) {
  if (p.kind === KIND.SUBWAY) return p.name;
  if (p.kind === KIND.EXPRESS) return "시외·고속 " + (p.name || "").replace(/<[^>]*>/g, "");
  if (p.kind === KIND.AIRPORT) return "공항 " + p.name;
  return p.name;
}

/**
 * 경로 여러 개: 가장 빠른 것을 찾고, 그 경로의 첫 탈것을 빼고 다시 찾기를 몇 번.
 * 같은 탈것 차례는 한 번만, 빠른 순 5개
 */
export function plan(net, from, to, nowSec = null, adjust = null) {
  const found = [], seen = new Set(), ban = new Set();
  for (let round = 0; round < 5; round++) {
    const rs = raptor(net, from, to, nowSec, ban);
    if (!rs.length) break;
    let added = false;
    for (const r of rs) {
      const key = r.legs.filter((L) => !L.walk).map((L) => net.pats[L.p].name + "@" + net.pats[L.p].stops[L.i]).join(">");
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(r);
      added = true;
    }
    // 가장 빠른 경로에서 가장 오래 탄 구간의 묶음을 빼고 다시 (다른 노선으로 가는 길)
    const top = rs[rs.length - 1];
    const rides = top.legs.filter((L) => !L.walk);
    const longest = rides.sort((a, b) => (net.pats[b.p].cum[b.j] - net.pats[b.p].cum[b.i]) - (net.pats[a.p].cum[a.j] - net.pats[a.p].cum[a.i]))[0];
    if (!longest) break;
    // 같은 이름 노선(같은 번호 다른 묶음)도 함께 뺌
    const nm = net.pats[longest.p].name;
    net.pats.forEach((p, i) => { if (p.name === nm) ban.add(i); });
    if (!added && round > 1) break;
  }
  // 지하철 위주·버스만 경로도 하나씩 (고를 수 있게): 지하철 아닌 것을 빼고 한 번, 지하철을 빼고 한 번
  const subway = new Set(), other = new Set();
  net.pats.forEach((p, i) => (p.kind === KIND.SUBWAY ? subway : other).add(i));
  for (const ban2 of subway.size ? [other, subway] : []) {
    for (const r of raptor(net, from, to, nowSec, ban2)) {
      const key = r.legs.filter((L) => !L.walk).map((L) => net.pats[L.p].name + "@" + net.pats[L.p].stops[L.i]).join(">");
      if (!seen.has(key)) { seen.add(key); found.push(r); }
    }
  }
  const routes = found.map((r) => toRoute(net, r, nowSec, from));
  if (adjust) routes.forEach(adjust);
  // 막차가 지난 지하철을 타는 경로는 다른 경로가 있으면 뺌
  const ok = routes.filter((r) => !r.missed);
  return pickRoutes((ok.length ? ok : routes).sort((a, b) => a.totalTime - b.totalTime));
}

/** 고르는 순서: 걸리는 시간 + 갈아타기마다 5분 (시간이 비슷하면 덜 갈아타는 경로가 앞에, 1정거장 타고 갈아타는 경로가 뒤로) */
export const TRANSFER_COST_S = 300;
const score = (r) => r.totalTime + TRANSFER_COST_S * r.transfers;
/** 5개 (가장 빠른 것의 1.6배 + 10분 넘게 느린 것은 뺌). 지하철을 타는 경로·버스만 타는 경로가 있으면 하나씩은 들어가게 */
export function pickRoutes(routes, n = 5) {
  routes = [...routes].sort((a, b) => score(a) - score(b));
  const fastest = Math.min(...routes.map((r) => r.totalTime));
  const ok = routes.filter((r) => r.totalTime <= fastest * 1.6 + 600);
  const out = ok.slice(0, n);
  const hasSub = (r) => r.steps.some((s) => s.type === "SUBWAY");
  for (const want of [hasSub, (r) => !hasSub(r)]) {
    if (out.some(want)) continue;
    const r = ok.find(want);
    if (!r) continue;
    // 맨 뒤에서부터, 그 종류가 둘 이상인 것과 바꿈
    for (let i = out.length - 1; i > 0; i--) {
      const kind = hasSub(out[i]);
      if (out.filter((x) => hasSub(x) === kind).length > 1) { out[i] = r; break; }
    }
  }
  return out.sort((a, b) => score(a) - score(b));
}

/** 출발·도착을 덮는 조각 번호들: 가까우면 둘을 감싼 칸 전부, 멀면 두 끝 둘레만 (가운데 도시 갈아타기는 못 봄) */
export function tilesFor(from, to, have = null) {
  const ty = (v) => Math.floor(v / TILE);
  const keys = new Set();
  const pad = 0.012;   // 약 1km: 칸 가장자리 정류장. 어느 쪽으로 가든 바깥으로 넓힘 (2026-12-30: 남서쪽으로 가면 거꾸로 좁아졌음)
  const box = (la0, lo0, la1, lo1) => {
    for (let y = ty(Math.min(la0, la1) - pad); y <= ty(Math.max(la0, la1) + pad); y++)
      for (let x = ty(Math.min(lo0, lo1) - pad); x <= ty(Math.max(lo0, lo1) + pad); x++) keys.add(`${y}_${x}`);
  };
  const km = meters(from.lat, from.lng, to.lat, to.lng) / 1000;
  if (km <= 70) box(from.lat, from.lng, to.lat, to.lng);
  else for (const p of [from, to]) box(p.lat, p.lng, p.lat, p.lng);
  return [...keys].filter((k) => !have || have.has(k));
}

const tileCache = new Map();
let indexP = null;
function loadIndex(base) {
  if (!indexP) indexP = fetch(`${base}data/transit/index.json`).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? Object.assign(new Set(j.tiles), { sub: new Set(j.sub || []), days: !!j.days }) : null)).catch(() => { indexP = null; return null; });
  return indexP;
}
function loadTile(key, base) {
  if (!tileCache.has(key)) {
    tileCache.set(key, fetch(`${base}data/transit/${key}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => { tileCache.delete(key); return null; }));
    if (tileCache.size > 16) tileCache.delete(tileCache.keys().next().value);
  }
  return tileCache.get(key);
}

/**
 * 지하철 시간표 조각(sub_<칸>.json)들 → 역 → [[출발 초(그날 0시부터, 자정 넘으면 86400 이상), 그 열차가 서는 역 차례], …]
 */
export function subLookup(files) {
  const m = new Map();
  for (const f of files) {
    if (!f || !f.d) continue;
    const seqs = f.seqs.map((q) => q.map((i) => f.ids[i])), weekday = f.allWeekday ? null : new Set(f.wk || []);
    for (const [k, flat] of Object.entries(f.d)) {
      if (m.has(k)) continue;
      const out = [];
      for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i] * 60, seqs[flat[i + 1]]]);
      if (!weekday || weekday.has(k)) out.weekday = true;   // 주말·공휴일인데 평일 시간표뿐인 역
      m.set(k, out);
    }
  }
  return m;
}

/**
 * 지하철 구간의 기다림을 시간표로 (2026-12-18 "지하철 시간표도 맞춰줘").
 * 출발해서 그 역에 닿는 시각(nowSec + 앞 단계들)을 따라가며, 그 뒤 처음 떠나는 열차 중 내릴 역에 서는 것을 탐 (급행·완행·구간 운행).
 * 고친 단계에는 sched(출발 시각, 하루 중 초). 버스는 배차 어림 그대로 (첫 버스는 나중에 실시간으로, transitlive.js)
 */
export function subwayTimes(r, lookup, nowSec) {
  if (!lookup || !lookup.size || nowSec == null) return false;
  return retime(r, nowSec, lookup);
}
/**
 * 경로를 처음부터 따라가며 탈것마다 기다림을 시각표로 다시 맞춤 (앞 구간이 바뀌면 뒤 환승 시각도 달라지므로 한꺼번에).
 * 실시간 도착(s.lives, transitlive.js)을 받은 버스·지하철은 그곳에 닿은 뒤 오는 첫 차로 (2026-12-30: 전에는 첫 버스만).
 * 그런 차가 없으면 지하철은 역 시간표(lookup), 기차는 열차 시간표(railroute.takeTrain, 앞이 늦으면 다음 열차로), 버스는 s.times(그 정류장 공식 시간표 시각, 하루 중 분)가 있으면 그 뒤 첫 차, 다 모르면 배차 어림(s.est).
 * 3시간 안에 탈 차가 없으면 r.missed
 */
export function retime(r, nowSec, lookup) {
  // 걷기 단계를 끼우기 전에는 첫 걷기가 r.access 에만 있음
  let t = r.steps[0]?.type === "WALKING" ? 0 : r.access || 0, rides = 0, changed = false;
  let prev = null;   // 바로 앞에 탄 것 (기차끼리 갈아타면 여유를 더 둠)
  const take = (s, at, dep) => {
    const wait = Math.round(dep - at), sched = ((dep % 86400) + 86400) % 86400;
    if (wait === s.wait && sched === s.sched && !s.live) return;
    waitFor(s, wait);
    delete s.live; s.sched = sched; changed = true;
  };
  const waitFor = (s, wait) => { r.totalTime = Math.max(1, Math.round(r.totalTime + wait - (s.wait || 0))); s.wait = wait; };
  /** 실시간 도착 가운데 at 에 닿아 탈 수 있는 첫 차 (30초 여유). 이미 떠난 것(s.gone)은 그대로 */
  const takeLive = (s, at) => {
    if (!s.lives) return false;
    const off = (s.lives.at - r.t0) / 1000;
    const a = s.gone ? s.live : s.lives.list.find((x) => nowSec + off + x.sec >= at - LIVE_SLACK_S);
    if (!a) return false;
    const dep = s.gone ? nowSec + (a.dep - r.t0) / 1000 : nowSec + off + a.sec, wait = Math.max(0, Math.round(dep - at));
    if (s.live?.dep !== Math.round(r.t0 + (dep - nowSec) * 1000) || s.live.at !== s.lives.at || wait !== s.wait) changed = true;
    waitFor(s, wait);
    delete s.sched;
    if (!s.gone) s.live = { ...a, at: s.lives.at, dep: Math.round(r.t0 + (dep - nowSec) * 1000), later: rides > 1 };
    return true;
  };
  r.missed = false;
  for (const s of r.steps) {
    if (s.type === "WALKING") { t += s.time || 0; continue; }
    if (s.type === "VIA") { t += s.time || 0; rides = 0; prev = null; continue; }   // 경유지에서는 새로 떠남
    if (rides++ > 0) t += TRANSFER_EXTRA_S;
    if (s.est == null) s.est = s.wait || 0;
    if (takeLive(s, nowSec + t)) { prev = s.type; t += (s.wait || 0) + (s.time || 0); continue; }
    // 받아 둔 실시간에 탈 차가 없게 됨 (앞이 늦어짐 등): 시간표도 없으면 배차 어림으로 되돌림
    if (s.live || s.after) { delete s.live; delete s.after; waitFor(s, s.est); changed = true; }
    // 지금 오는 버스는 모두 닿기 전에 지나감: 마지막 버스에서 배차만큼 뒤의 것으로 어림 (배차 절반보다 맞음)
    if (s.type === "BUS" && s.lives?.list.length && !s.times?.length && s.headway > 0) {
      const at = nowSec + t, last = nowSec + (s.lives.at - r.t0) / 1000 + s.lives.list[s.lives.list.length - 1].sec;
      const dep = last + Math.max(1, Math.ceil((at - LIVE_SLACK_S - last) / s.headway)) * s.headway;
      waitFor(s, Math.max(0, Math.round(dep - at)));
      s.after = { last: Math.round(r.t0 + (last - nowSec) * 1000), dep: Math.round(r.t0 + (dep - nowSec) * 1000) }; changed = true;
    }
    let fitted = s.type === "TRAIN" || !!s.after;
    if (s.type === "BUS" && s.times?.length) {
      fitted = true;
      const at = nowSec + t;
      let dep = Infinity;
      for (const m of s.times) for (const v of [m * 60, m * 60 - 86400, m * 60 + 86400]) if (v >= at && v < dep) dep = v;
      if (dep - at <= 3 * 3600) take(s, at, dep); else r.missed = true;
    }
    if (s.type === "TRAIN") {
      const was = s.train, time = s.time || 0, at = nowSec + t, dep = takeTrain(s, at, prev === "TRAIN");
      if (dep == null) r.missed = true;
      else { r.totalTime += s.time - time; take(s, at, dep); if (was !== s.train) changed = true; }
    }
    prev = s.type;
    if (s.type === "SUBWAY" && lookup && s.stopIds?.length >= 2) {
      const a = s.stopIds[0], z = s.stopIds[s.stopIds.length - 1];
      const deps = lookup.get(a);
      if (deps && deps.length) {
        const at = nowSec + t;
        let dep = Infinity, end = null;
        for (const [d, seq] of deps) {
          const i = seq.indexOf(a);
          if (i < 0 || seq.indexOf(z, i + 1) < 0) continue;
          for (const v of [d, d - 86400, d + 86400]) if (v >= at && v < dep) { dep = v; end = seq[seq.length - 1]; }
        }
        if (dep !== Infinity && dep - at <= 3 * 3600) {
          take(s, at, dep); fitted = true;
          if (deps.weekday) s.weekday = true; else delete s.weekday;
          s.destId = end;   // 어디 행인지 (subride.wayOf)
        } else if (deps.some(([, seq]) => { const i = seq.indexOf(a); return i >= 0 && seq.indexOf(z, i + 1) > i; })) {
          r.missed = fitted = true;   // 이 구간을 가는 열차는 있는데 3시간 안에 없음 (막차가 지남)
        }
      }
    }
    // 시간표를 모르면 배차 어림. 첫차 전이면 첫차까지, 막차가 지났으면 못 탐
    if (!fitted && s.hours) {
      const at = nowSec + t, h = hoursWait(...s.hours, at, s.est);
      if (!h) r.missed = true;
      else if (h[1]) take(s, at, at + h[0]);
      else if (Math.round(h[0]) !== s.wait || s.sched != null) { waitFor(s, Math.round(h[0])); delete s.sched; changed = true; }
    }
    t += (s.wait || 0) + (s.time || 0);
  }
  return changed;
}

/** 그 시각의 운행 요일 0 평일 · 1 토요일 · 2 일요일과 공휴일 (새벽 2시까지는 전날 운행: 첫차를 3시간까지 기다려 주므로 그 뒤는 그날 첫차) */
export function dayKind(ms = Date.now()) {
  const d = new Date(ms + 7 * 3600e3), iso = scheduleIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay() || 7);
  return iso === 7 ? 2 : iso === 6 ? 1 : 0;
}
/** 한국 시각 하루 중 초 */
export const kstDaySec = (ms = Date.now()) => Math.floor(((ms / 1000 + 9 * 3600) % 86400 + 86400) % 86400);

let railP = null;
/** 열차 시간표·역·선로 모양 (기차를 찾을 만큼 멀 때 한 번 받음, 못 받으면 null) */
function loadRail(base, text) {
  const get = text || ((p) => fetch(base + p).then((r) => (r.ok ? r.text() : Promise.reject(new Error(p)))));
  return (railP ||= Promise.all([get("data/files/train_timetable.tsv"), get("data/files/train_stations.tsv"), Promise.resolve(get("data/files/rail_paths.tsv")).catch(() => "")])
    .then(([t, s, p]) => railData(t, s, p)).catch(() => { railP = null; return null; }));
}
let avgP = null, avgAt = 0;
/** 열차 최근 2주 평균 지연 (1시간마다 새로). 4초 안에 못 받으면 null (계획 시각 그대로) */
function loadAvg(base) {
  if (avgP && Date.now() - avgAt < 3600e3) return avgP;
  avgAt = Date.now();
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 4000);
  return (avgP = fetch(base + "w/ov/train/delays", { signal: stop.signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))).catch(() => { avgP = null; return null; }).finally(() => clearTimeout(t)));
}
/** 기차 말고 버스·지하철로 a → b [위도, 경도] 가장 나은 하나 (없으면 null) */
export function groundRoute(net, a, b, sec, lookup) {
  const from = { lat: a[0], lng: a[1] }, to = { lat: b[0], lng: b[1] };
  const rs = raptor(net, from, to, sec).map((r) => toRoute(net, r, sec, from));
  rs.forEach((r) => subwayTimes(r, lookup, sec));
  return rs.filter((r) => !r.missed).sort((x, y) => score(x) - score(y))[0] || null;
}

/**
 * from·to {lat, lng} → {status, routes} (걷기 단계는 부른 쪽이 addWalks 로). lates: 오늘 직접 고친 열차 지연 {d: "YYYY-MM-DD", m: {번호: {역: 분}}} (그날 타는 기차에만), fixes: 관리자가 바로잡은 열차 시간표 {번호: [[역, 도착, 출발], …]}
 * status: OK · NO_RESULTS(근처 정류장·길 없음) · FAR(너무 멂) · NO_DATA(자료를 못 받음)
 */
export async function findTransit(from, to, base = "", nowMs = Date.now(), text = null, lates = null) {
  const km = meters(from.lat, from.lng, to.lat, to.lng) / 1000;
  if (km > MAX_KM) return { status: "FAR", routes: [] };
  if (km < 0.3) return { status: "EQUAL_POINTS", routes: [] };
  const railWait = km >= RAIL_MIN_KM ? loadRail(base, text) : null, avgWait = railWait && loadAvg(base);
  const have = await loadIndex(base);
  if (!have) return { status: "NO_DATA", routes: [] };
  const tiles = (await Promise.all(tilesFor(from, to, have).map((k) => loadTile(k, base)))).filter(Boolean);
  if (!tiles.length && !railWait) return { status: "NO_RESULTS", routes: [] };
  const day = dayKind(nowMs), net = buildNet(tiles, day);
  // 지하철 시간표 (지하철이 있는 칸만, 못 받으면 배차 어림 그대로)
  const kind = have.days ? ["sub_", "sat_", "sun_"][day] : "sub_";
  const subs = (await Promise.all(tilesFor(from, to, have.sub).map((k) => loadTile(kind + k, base)))).map((f) => (f && day && !have.days ? { ...f, allWeekday: true } : f));
  const lookup = subLookup(subs), now = kstDaySec(nowMs);
  let routes = plan(net, from, to, now, (r) => subwayTimes(r, lookup, now));
  const rail = await railWait;
  if (rail) {
    const avg = await avgWait;
    if (lates?.fixes) setTrainFixes(rail.net, lates.fixes);
    withDelays(rail.net, avg);
    setLates(rail.net, lates?.d === new Date(nowMs + 9 * 3600e3).toISOString().slice(0, 10) ? lates.m : null);
    const got = railRoutes(rail, dayTrains(rail, clockKST(nowMs)), [from.lat, from.lng], [to.lat, to.lng], now,
      { reach: (a, b, sec) => groundRoute(net, a, b, sec, lookup), walkSec, retime: (r) => retime(r, now, lookup) });
    // 막차가 지난 버스·지하철은 기차 경로가 있으면 견주지 않음 (기다림을 못 맞춘 짧은 시간이라 탈 수 있는 기차가 밀려났음)
    routes = mergeRail(got, got.length ? routes.filter((r) => !r.missed) : routes, pickRoutes);
  }
  return { status: routes.length ? "OK" : "NO_RESULTS", routes, lookup };
}
/** findTransit 결과를 일꾼에서 화면으로 보낼 모양으로: 기차 단계는 packTrains, 역 시간표는 이 경로들이 타는 역만 */
export function packTransit(got) {
  if (!got.routes.length) return { status: got.status, routes: [] };
  const routes = got.routes.map((r) => ({ ...r, steps: r.steps.map(packTrains) })), ids = new Set(routes.flatMap((r) => r.steps.filter((s) => s.type === "SUBWAY").map((s) => s.stopIds?.[0])));
  // 배열에 붙인 weekday 는 건너가며 그대로 남음
  return { status: got.status, routes, lookup: new Map([...(got.lookup || [])].filter(([k]) => ids.has(k))) };
}
export const unpackTransit = (got) => ({ ...got, routes: got.routes.map((r) => ({ ...r, steps: r.steps.map(unpackTrains) })) });
