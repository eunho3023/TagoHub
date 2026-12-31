// 걷기·자전거 길찾기 (공공 자료, 2026-12-18): 국토지리정보원 도로중심선을 0.05° 칸으로 나눈 조각(data/walk/<칸>.bin,
// pipeline/build_walk_tiles.py)을 출발·도착 둘레만 받아 브라우저에서 가장 짧은 길을 찾음. 앱 WalkRouter.kt 와 같은 방법.
// 고속국도·도시고속도로와 자동차 전용도로는 조각에 없음. 좁은 길(폭 3m 안)은 자전거만 조금 멀게 침.

const TILE_E5 = 5000;
export const SPEED = { walk: 4000 / 3600, easy: 4000 / 3600, bicycle: 15000 / 3600, car: 15000 / 3600 };   // m/초 (걷기 시속 4km, 자전거 15km)
export const MAX_M = { walk: 20000, easy: 20000, bicycle: 50000, car: 50000 };                  // 직선거리가 이보다 멀면 찾지 않음
/** 길 표시 (pipeline/build_walk_paths.mjs): 1 좁은 길, 4 인도 있음, 8 자전거도로 있음, 16 자전거·보행자 길, 32 육교, 64 인도 표시 없는 터널·지하차도 */
export const FLAG = { NARROW: 1, SIDEWALK: 4, BIKE: 8, PATH: 16, OVERPASS: 32, TUNNEL: 64 };
/**
 * 길마다 거리에 곱하는 값 (1 = 가장 좋은 길). 조금 돌아도 걸을 때는 인도, 자전거는 자전거도로 있는 길을 고름 (2026-12-22).
 * 걷기: 인도 없는 길 1.1배(좁은 골목은 그대로). 자전거: 자전거도로 없는 길 1.25배, 좁은 길 1.6배, 육교(끌고 건넘) 3배.
 * 인도 표시가 없는 터널·지하차도는 둘 다 3배 (다른 길이 있으면 피함, 2026-12-30).
 * 자동차(표준노드링크에 도로가 없는 곳): 자전거·보행자 길과 육교는 못 감
 */
export function costOf(flag, mode) {
  if (mode === "car") return flag & (FLAG.PATH | FLAG.OVERPASS) ? Infinity : flag & FLAG.NARROW ? 1.3 : 1;
  if (flag & FLAG.TUNNEL) return 3;
  if (mode === "bicycle") return flag & FLAG.OVERPASS ? 3 : flag & (FLAG.BIKE | FLAG.PATH) ? 1 : flag & FLAG.NARROW ? 1.6 : 1.25;
  if (mode === "easy" && flag & FLAG.OVERPASS) return 4;   // 「육교 적게」 걷기 (easywalk.js): 다른 길이 네 배보다 짧으면 그 길로
  return flag & (FLAG.SIDEWALK | FLAG.PATH | FLAG.OVERPASS | FLAG.NARROW) ? 1 : 1.1;
}
const SNAP_M = 300;                                                    // 출발·도착에서 이만큼 안의 길에 붙임
const SNAP_FAR_M = 1000;                                               // 그 안에 이어지는 길이 없으면 여기까지 (섬 선착장·넓은 부지)
const KX = 88000, KY = 111000;                                         // 위경도 1° ≈ m (한국 위도)

export const dist = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX);

/** 칸 파일 → [{ flag, pts: [[위도, 경도]…] }] (좌표는 1e-5 정수에서 바꾼 값, 끝점이 같은 길은 값이 똑같음) */
export function decodeTile(buf, ty, tx) {
  const b = new Uint8Array(buf);
  if (b.length < 7 || b[0] !== 0x57 || b[1] !== 0x4b || b[2] !== 0x31) return [];
  let o = 3;
  const n = b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] * 0x1000000); o += 4;
  const uv = () => { let v = 0, s = 1, c; do { c = b[o++]; v += (c & 0x7f) * s; s *= 128; } while (c & 0x80); return v; };
  const zz = () => { const v = uv(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const out = [];
  for (let k = 0; k < n && o < b.length; k++) {
    const cnt = uv(), flag = b[o++];
    let la = ty * TILE_E5, ln = tx * TILE_E5;
    const pts = new Array(cnt);
    for (let i = 0; i < cnt; i++) { la += zz(); ln += zz(); pts[i] = [la / 1e5, ln / 1e5]; }
    out.push({ flag, pts });
  }
  return out;
}

/** 출발·도착 사이 띠(양옆 max(1km, 거리 15%)) 에 걸치는 칸 [[ty, tx]…] */
export function tilesFor(a, b, wide = 1) {
  const d = dist(a, b), margin = Math.max(1000, d * 0.15) * wide;
  const half = Math.hypot(0.025 * KY, 0.025 * KX);
  const y0 = Math.floor((Math.min(a[0], b[0]) - margin / KY) * 20), y1 = Math.floor((Math.max(a[0], b[0]) + margin / KY) * 20);
  const x0 = Math.floor((Math.min(a[1], b[1]) - margin / KX) * 20), x1 = Math.floor((Math.max(a[1], b[1]) + margin / KX) * 20);
  const out = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const c = [(ty + 0.5) / 20, (tx + 0.5) / 20];
      if (segDist(c, a, b) <= margin + half) out.push([ty, tx]);
    }
  }
  return out;
}

function proj(p, a, b) {
  const ax = a[1] * KX, ay = a[0] * KY, dx = b[1] * KX - ax, dy = b[0] * KY - ay, px = p[1] * KX - ax, py = p[0] * KY - ay;
  const ll = dx * dx + dy * dy, t = ll ? Math.max(0, Math.min(1, (px * dx + py * dy) / ll)) : 0;
  return { d: Math.hypot(px - t * dx, py - t * dy), t, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
}
const segDist = (p, a, b) => proj(p, a, b).d;
const lineLen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };

/**
 * p 에서 maxM 안의 길을 이어진 길 묶음마다 가장 가까운 것 하나씩 → Map(묶음 → { li, i, d, at }).
 * 가장 가까운 길 하나만 보면, 바깥과 이어지지 않은 광장·주차장 안 짧은 길에 붙어 길을 못 찾았음 (서울시청·원주시청, 2026-12-22)
 */
function snaps(links, p, comp, maxM, road) {
  const best = new Map(), padY = maxM / KY + 0.0003, padX = maxM / KX + 0.0006;
  for (let li = 0; li < links.length; li++) {
    if (road && links[li].flag & (FLAG.PATH | FLAG.OVERPASS)) continue;
    const pts = links[li].pts;
    for (let i = 0; i + 1 < pts.length; i++) {
      // 빠른 거르기: 조각 상자가 maxM 밖이면 건너뜀
      const a = pts[i], b = pts[i + 1];
      if (Math.min(a[0], b[0]) - p[0] > padY || p[0] - Math.max(a[0], b[0]) > padY ||
          Math.min(a[1], b[1]) - p[1] > padX || p[1] - Math.max(a[1], b[1]) > padX) continue;
      const r = proj(p, a, b);
      if (r.d > maxM) continue;
      const c = comp(li), old = best.get(c);
      if (!old || r.d < old.d) best.set(c, { li, i, d: r.d, at: r.at });
    }
  }
  return best;
}
/** 출발·도착을 서로 이어진 길에 붙임: 두 거리의 합이 가장 짧은 묶음 → [출발, 도착] 또는 null */
function snapPair(links, a, b, comp, road) {
  for (const r of [SNAP_M, SNAP_FAR_M]) {
    const sa = snaps(links, a, comp, r, road), sb = snaps(links, b, comp, r, road);
    let best = null;
    for (const [c, x] of sa) { const y = sb.get(c); if (y && (!best || x.d + y.d < best[0].d + best[1].d)) best = [x, y]; }
    if (best) return best;
  }
  return null;
}

/**
 * 기차역은 조금 더 먼 길에도 붙여 봄: 역 좌표가 승강장 쪽이라 가장 가까운 길이 선로 건너편이면
 * 역 뒤로 나가 0.9km 돌아갔음 (전주역 → 첫마중길 정류장, 2026-12-31). 앱 WalkRouter.others 와 같음.
 * 역에서만: 다른 곳에도 쓰면 선로·하천을 가로지르는 없는 지름길이 생김 (선로 옆에서 재 보니 바뀐 길의 10%)
 */
const ALT_FROM_M = 25, ALT_MORE_M = 120, ALT_MAX = 40, STATION_M = 100;
/** 기차역 자리인지 (역 좌표 100m 안. 더 넓히면 역 옆 집에서 선로를 가로지름). stations: [[위도, 경도]…] */
export const nearStation = (p, stations) => stations.some((s) => dist(p, s) <= STATION_M);
function others(links, p, base, comp, road) {
  if (base.d < ALT_FROM_M) return [];
  const c = comp(base.li), by = new Map(), max = base.d + ALT_MORE_M;
  snaps(links, p, (li) => (comp(li) === c && li !== base.li ? li : -1), max, road).forEach((s, li) => { if (li >= 0) by.set(li, s); });
  return [...by.values()].sort((x, y) => x.d - y.d).slice(0, ALT_MAX);
}

/** 이진 힙 (값이 작은 것부터) */
export class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

/**
 * 길 목록에서 a → b 가장 짧은 길 (A*) → { pts, m, sec } 또는 null.
 * 길 끝점이 교차점: 같은 좌표면 같은 점. 출발·도착은 가장 가까운 길 조각에 붙여 그 길 양 끝으로 이음
 */
export function route(links, a, b, mode = "walk", station = [false, false]) {
  const near = routeFrom(links, a, b, mode, false, station);
  if (!near || mode === "car" || !near.onPath) return near;
  // 강가 자전거길에 붙었으면 그 옆 큰길에서도 찾아 보고 덜 드는 쪽 (제방 아래 길에 붙어 0.6km 돌아갔음, 대전 갑천 2026-12-22)
  const road = routeFrom(links, a, b, mode, true, station);
  return road && road.cost < near.cost ? road : near;
}
/** road: 출발·도착을 자전거·보행자 길과 육교 말고 도로에 붙임. station: 출발·도착이 기차역 둘레인지 (걸을 때만 봄) */
function routeFrom(links, a, b, mode, road, station) {
  if (mode === "car") links = links.filter((l) => costOf(l.flag, mode) < Infinity);
  const ids = new Map(), at = [];
  const node = (p) => { const key = Math.round(p[0] * 1e5) * 2e7 + Math.round(p[1] * 1e5); let n = ids.get(key); if (n === undefined) { n = at.length; ids.set(key, n); at.push(p); } return n; };
  const out = [];   // 점마다 [{ from, to, cost, len, pts, back }] (back: pts 를 거꾸로 따라감)
  const edge = (u, v, pts, flag, back = false, len = lineLen(pts)) => {
    while (out.length <= Math.max(u, v)) out.push([]);
    out[u].push({ from: u, to: v, cost: len * costOf(flag, mode), len, pts, back, flag });
  };
  const lf = (l) => l.flag;
  // 이어진 길 묶음 (합집합 찾기): 점마다 대표 점
  const up = [], root = (n) => { while (up[n] !== n) { up[n] = up[up[n]]; n = up[n]; } return n; }, first = new Array(links.length);
  links.forEach((l, li) => {
    const u = node(l.pts[0]), v = node(l.pts[l.pts.length - 1]);
    while (up.length < at.length) up.push(up.length);
    up[root(u)] = root(v); first[li] = u;
    const len = lineLen(l.pts);
    edge(u, v, l.pts, lf(l), false, len);
    edge(v, u, l.pts, lf(l), true, len);
  });
  const pair = snapPair(links, a, b, (li) => root(first[li]), road);
  if (!pair) return null;
  const [sa, sb] = pair;
  const S = at.length, T = S + 1;
  at.push(sa.at, sb.at);
  while (out.length <= T) out.push([]);
  const la = links[sa.li], lb = links[sb.li];
  // 붙일 곳 후보: 가장 가까운 길(S·T)과 조금 더 먼 길들. 더 먼 만큼은 두 배로 셈
  const comp = (li) => root(first[li]), alt = mode === "walk" || mode === "easy";
  const starts = [{ s: sa, n: S }], ends = [{ s: sb, n: T }];
  let slack = 0;
  if (alt) for (const [list, p, base, from] of [[starts, a, sa, true], [ends, b, sb, false]]) if (station[from ? 0 : 1]) for (const s of others(links, p, base, comp, road)) {
    const n = at.length;
    at.push(s.at); out.push([]); list.push({ s, n });
    const e = { from: from ? S : n, to: from ? n : T, cost: 2 * (s.d - base.d), len: 0, pts: [], back: false, flag: 0, snap: s };
    out[e.from].push(e);
    if (!from) slack = Math.max(slack, dist(s.at, sb.at));
  }
  for (const { s, n } of starts) {
    const l = links[s.li];
    edge(n, node(l.pts[0]), [s.at, ...l.pts.slice(0, s.i + 1).reverse()], lf(l));
    edge(n, node(l.pts[l.pts.length - 1]), [s.at, ...l.pts.slice(s.i + 1)], lf(l));
  }
  for (const { s, n } of ends) {
    const l = links[s.li];
    edge(node(l.pts[0]), n, [...l.pts.slice(0, s.i + 1), s.at], lf(l));
    edge(node(l.pts[l.pts.length - 1]), n, [...l.pts.slice(s.i + 1).reverse(), s.at], lf(l));
  }
  for (const x of starts) for (const y of ends) if (x.s.li === y.s.li) {
    // 같은 길 위: 그 길을 따라 바로
    const l = links[x.s.li], s = x.s, e = y.s;
    const fwd = s.i < e.i || (s.i === e.i && dist(l.pts[s.i], s.at) <= dist(l.pts[s.i], e.at));
    const mid = fwd ? l.pts.slice(s.i + 1, e.i + 1) : l.pts.slice(e.i + 1, s.i + 1).reverse();
    edge(x.n, y.n, [s.at, ...mid, e.at], lf(l));
  }
  // A*
  const g = new Float64Array(at.length).fill(Infinity), prev = new Array(at.length), done = new Uint8Array(at.length);
  const h = (n) => Math.max(0, dist(at[n], at[T]) - slack);
  const heap = new Heap();
  g[S] = 0; heap.push(h(S), S);
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === T) break;
    for (const e of out[u] || []) {
      const ng = g[u] + e.cost;
      if (ng < g[e.to]) { g[e.to] = ng; prev[e.to] = e; heap.push(ng + h(e.to), e.to); }
    }
  }
  if (!done[T]) return null;
  const chain = [];
  for (let n = T; n !== S; n = prev[n].from) chain.push(prev[n]);
  chain.reverse();
  // 길 위만 pts. 출발·도착 점과 가장 가까운 길 사이(학교 운동장·건물 안 등 길이 없는 곳)는 gaps 로 따로 (지도에 옅은 점선)
  const za = chain[0]?.snap || sa, zb = (chain.length > 1 && chain[chain.length - 1].snap) || sb;
  const pts = [za.at];
  let m = dist(a, za.at), side = 0, bike = 0, over = 0, tunnel = 0, inside = false;
  // 지도에 색을 나눠 그릴 구간: tunnel 인도 표시 없는 터널·지하차도, good 인도(자전거는 자전거도로) 있는 길, road 그 밖 (앱 WalkRouter.Span 과 같음)
  const spans = [], good = mode === "bicycle" ? FLAG.BIKE | FLAG.PATH : FLAG.SIDEWALK | FLAG.PATH;
  for (const e of chain) {
    if (e.snap) continue;
    const geom = e.back ? e.pts.slice().reverse() : e.pts;
    m += e.len;
    const kind = e.flag & FLAG.TUNNEL ? "tunnel" : e.flag & good ? "good" : "road", had = spans[spans.length - 1];
    if (had?.kind === kind) { had.pts.push(...geom.slice(1)); had.m += e.len; } else if (geom.length > 1 && e.len > 0) spans.push({ kind, m: e.len, pts: geom.slice() });
    if (e.flag & (FLAG.SIDEWALK | FLAG.PATH)) side += e.len;
    if (e.flag & (FLAG.BIKE | FLAG.PATH)) bike += e.len;
    if (e.flag & FLAG.OVERPASS) over++;
    // 터널 하나가 여러 길로 나뉘어 있어도 한 곳으로 셈 (출발·도착을 길 끝에 붙인 0m 조각은 빼고)
    if (e.len >= 5) { if (e.flag & FLAG.TUNNEL && !inside) tunnel++; inside = !!(e.flag & FLAG.TUNNEL); }
    for (const p of geom) { const q = pts[pts.length - 1]; if (q[0] !== p[0] || q[1] !== p[1]) pts.push(p); }
  }
  m += dist(zb.at, b);
  const q = pts[pts.length - 1];
  if (q[0] !== zb.at[0] || q[1] !== zb.at[1]) pts.push(zb.at);
  const gaps = [[a, za.at], [zb.at, b]].filter(([p, r]) => dist(p, r) >= 1);
  return { pts, gaps, spans, m: Math.round(m), sec: Math.round(m / SPEED[mode]), side: Math.round(side), bike: Math.round(bike), over, tunnel,
    cost: g[T] + 2 * (sa.d + sb.d), onPath: !!((la.flag | lb.flag | links[za.li].flag | links[zb.li].flag) & (FLAG.PATH | FLAG.OVERPASS)) };
}

/** 길 종류 한 줄: "인도 있는 길 1.2km (78%) · 육교 1곳", 자전거는 "자전거도로 3.1km (45%)". 모르면 "" (앱 WalkRouter.kindText 와 같음) */
export function kindText(r, mode) {
  const part = mode === "bicycle" ? r?.bike : r?.side;
  if (!r?.m || part == null) return "";
  const km = part >= 1000 ? (part / 1000).toFixed(1) + "km" : Math.round(part) + "m", pct = Math.min(100, Math.round((part / r.m) * 100));
  const head = mode === "bicycle" ? (part < 50 ? "자전거도로 거의 없음" : `자전거도로 ${km} (${pct}%)`) : part < 50 ? "인도 표시된 길 거의 없음" : `인도 있는 길 ${km} (${pct}%)`;
  return head + (r.over ? ` · 육교 ${r.over}곳` : "") + (r.tunnel ? ` · 인도 표시 없는 터널·지하차도 ${r.tunnel}곳` : "");
}

let lost = 0;              // 인터넷이 끊기거나 서버 오류로 못 받은 칸 수 (없는 칸 404 는 아님)
const tiles = new Map();   // "ty_tx" → Promise<길 목록>
function loadTile(ty, tx, base) {
  const key = `${ty}_${tx}`;
  if (!tiles.has(key)) {
    tiles.set(key, fetch(`${base}data/walk/${key}.bin`).then((r) => { if (r.status >= 500) throw new Error("HTTP " + r.status); return r.ok ? r.arrayBuffer() : null; })
      .then((buf) => (buf ? decodeTile(buf, ty, tx) : []))
      .catch(() => { tiles.delete(key); lost++; return []; }));
    if (tiles.size > 200) tiles.delete(tiles.keys().next().value);
  }
  return tiles.get(key);
}

let stationsP = null;
/** 기차역 좌표들 (열차가 서는 역만). 못 받으면 빈 목록이고 다음에 다시 */
const loadStations = (base) => (stationsP ||= fetch(`${base}data/files/train_stations.tsv`).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
  .then((t) => t.split("\n").map((l) => l.trim().split("\t")).filter((f) => +f[3] > 30 && f[5] !== "0").map((f) => [+f[3], +f[4]])).catch(() => { stationsP = null; return []; }));

/** a, b [위도, 경도], mode "walk"|"bicycle" → { pts, m, sec } 또는 null (멀거나 길을 못 찾음). 도로망을 못 받아 못 찾은 것이면 오류 */
export async function findRide(a, b, mode = "walk", base = "") {
  if (dist(a, b) > MAX_M[mode]) return null;
  const before = lost, st = mode === "walk" || mode === "easy" ? await loadStations(base) : [], station = [nearStation(a, st), nearStation(b, st)];
  // 띠 안에서 이어지지 않으면(산·강을 멀리 돌아가는 길, 곡성 → 옥과) 띠를 세 배로 넓혀 한 번 더
  for (const wide of [1, 3]) {
    const links = (await Promise.all(tilesFor(a, b, wide).map(([ty, tx]) => loadTile(ty, tx, base)))).flat();
    const r = links.length ? route(links, a, b, mode, station) : null;
    if (r) return r;
  }
  if (lost > before) throw new Error("도로망을 받지 못함");
  return null;
}
