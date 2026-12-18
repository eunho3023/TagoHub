// 걷기·자전거 길찾기 (공공 자료, 2026-12-18): 국토지리정보원 도로중심선을 0.05° 칸으로 나눈 조각(data/walk/<칸>.bin,
// pipeline/build_walk_tiles.py)을 출발·도착 둘레만 받아 브라우저에서 가장 짧은 길을 찾음. 앱 WalkRouter.kt 와 같은 방법.
// 고속국도·도시고속도로는 조각에 없음. 좁은 길(폭 3m 안)은 자전거만 조금 멀게 침.

const TILE_E5 = 5000;
export const SPEED = { walk: 4000 / 3600, bicycle: 15000 / 3600 };   // m/초 (걷기 시속 4km, 자전거 15km)
export const MAX_M = { walk: 20000, bicycle: 50000 };                  // 직선거리가 이보다 멀면 찾지 않음
const NARROW_COST = { walk: 1.0, bicycle: 1.3 };
const SNAP_M = 300;                                                    // 출발·도착에서 이만큼 안의 길에 붙임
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
export function tilesFor(a, b) {
  const d = dist(a, b), margin = Math.max(1000, d * 0.15);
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

function snap(links, p) {
  let best = null;
  for (let li = 0; li < links.length; li++) {
    const pts = links[li].pts;
    for (let i = 0; i + 1 < pts.length; i++) {
      // 빠른 거르기: 조각 상자가 SNAP_M 밖이면 건너뜀
      const a = pts[i], b = pts[i + 1];
      if (Math.min(a[0], b[0]) - p[0] > 0.003 || p[0] - Math.max(a[0], b[0]) > 0.003 ||
          Math.min(a[1], b[1]) - p[1] > 0.004 || p[1] - Math.max(a[1], b[1]) > 0.004) continue;
      const r = proj(p, a, b);
      if (r.d <= SNAP_M && (!best || r.d < best.d)) best = { li, i, d: r.d, at: r.at };
    }
  }
  return best;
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
export function route(links, a, b, mode = "walk") {
  const sa = snap(links, a), sb = snap(links, b);
  if (!sa || !sb) return null;
  const narrow = NARROW_COST[mode] || 1;
  const ids = new Map(), at = [];
  const node = (p) => { const key = Math.round(p[0] * 1e5) * 2e7 + Math.round(p[1] * 1e5); let n = ids.get(key); if (n === undefined) { n = at.length; ids.set(key, n); at.push(p); } return n; };
  const out = [];   // 점마다 [{ from, to, cost, len, pts, back }] (back: pts 를 거꾸로 따라감)
  const edge = (u, v, pts, f, back = false, len = lineLen(pts)) => {
    while (out.length <= Math.max(u, v)) out.push([]);
    out[u].push({ from: u, to: v, cost: len * f, len, pts, back });
  };
  const lf = (l) => (l.flag & 1 ? narrow : 1);
  links.forEach((l) => {
    const u = node(l.pts[0]), v = node(l.pts[l.pts.length - 1]);
    const len = lineLen(l.pts);
    edge(u, v, l.pts, lf(l), false, len);
    edge(v, u, l.pts, lf(l), true, len);
  });
  const S = at.length, T = S + 1;
  at.push(sa.at, sb.at);
  while (out.length <= T) out.push([]);
  const la = links[sa.li], lb = links[sb.li];
  edge(S, node(la.pts[0]), [sa.at, ...la.pts.slice(0, sa.i + 1).reverse()], lf(la));
  edge(S, node(la.pts[la.pts.length - 1]), [sa.at, ...la.pts.slice(sa.i + 1)], lf(la));
  edge(node(lb.pts[0]), T, [...lb.pts.slice(0, sb.i + 1), sb.at], lf(lb));
  edge(node(lb.pts[lb.pts.length - 1]), T, [...lb.pts.slice(sb.i + 1).reverse(), sb.at], lf(lb));
  if (sa.li === sb.li) {
    // 같은 길 위: 그 길을 따라 바로
    const fwd = sa.i < sb.i || (sa.i === sb.i && dist(la.pts[sa.i], sa.at) <= dist(la.pts[sa.i], sb.at));
    const mid = fwd ? la.pts.slice(sa.i + 1, sb.i + 1) : la.pts.slice(sb.i + 1, sa.i + 1).reverse();
    edge(S, T, [sa.at, ...mid, sb.at], lf(la));
  }
  // A*
  const g = new Float64Array(at.length).fill(Infinity), prev = new Array(at.length), done = new Uint8Array(at.length);
  const h = (n) => dist(at[n], at[T]);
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
  const pts = [sa.at];
  let m = dist(a, sa.at);
  for (const e of chain) {
    const geom = e.back ? e.pts.slice().reverse() : e.pts;
    m += e.len;
    for (const p of geom) { const q = pts[pts.length - 1]; if (q[0] !== p[0] || q[1] !== p[1]) pts.push(p); }
  }
  m += dist(sb.at, b);
  const q = pts[pts.length - 1];
  if (q[0] !== sb.at[0] || q[1] !== sb.at[1]) pts.push(sb.at);
  const gaps = [[a, sa.at], [sb.at, b]].filter(([p, r]) => dist(p, r) >= 1);
  return { pts, gaps, m: Math.round(m), sec: Math.round(m / SPEED[mode]) };
}

const tiles = new Map();   // "ty_tx" → Promise<길 목록>
function loadTile(ty, tx, base) {
  const key = `${ty}_${tx}`;
  if (!tiles.has(key)) {
    tiles.set(key, fetch(`${base}data/walk/${key}.bin`).then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf ? decodeTile(buf, ty, tx) : []))
      .catch(() => { tiles.delete(key); return []; }));
    if (tiles.size > 200) tiles.delete(tiles.keys().next().value);
  }
  return tiles.get(key);
}

/** a, b [위도, 경도], mode "walk"|"bicycle" → { pts, m, sec } 또는 null (멀거나 길을 못 찾음) */
export async function findRide(a, b, mode = "walk", base = "") {
  if (dist(a, b) > MAX_M[mode]) return null;
  const parts = await Promise.all(tilesFor(a, b).map(([ty, tx]) => loadTile(ty, tx, base)));
  const links = parts.flat();
  return links.length ? route(links, a, b, mode) : null;
}
