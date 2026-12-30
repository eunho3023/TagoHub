// 걷기·자전거 도로망 조각에 인도·자전거도로·육교를 더함 (2026-12-22, 공공 자료만).
//
// 재료: build_walk_tiles.py + fill_walk_gaps.py 가 만든 조각(walk/*.bin)과 국토지리정보원 연속수치지형도
//   N3L_A0033320 인도 선 (KIND SWK001 인도 · SWK002 자전거도로, BYYN BYC001 = 자전거도로 있음)
//   N3A_A0063321 육교, N3A_A0070000 교량·N3A_A0090000 입체교차부 (다리 위 도로와 다리 밑 길을 잘못 잇지 않게)
// 하는 일:
//   1) 찻길 옆 인도·자전거도로 선은 나란한 가장 가까운 길에 표시를 붙임 (길의 절반 넘게 있을 때)
//   2) 찻길과 떨어진 자전거도로(강변·공원)는 새 길로 넣고, 끊긴 끝을 가까운 자전거도로·찻길과 이음
//   3) 육교는 양 끝이 서로 다른 길에 닿을 때만 새 길로 (큰길 하나를 건너는 육교는 도로중심선에서 이미 건너므로 뺌)
//   4) 자동차 전용도로는 뺌 (2026-12-30): 표준노드링크의 통행제한 5(고속국도·자유로·국도대체우회도로 …)와 나란한 길.
//      인도·자전거도로가 있다고 표시된 길과, 바로 옆에 일반 도로 링크가 더 가까운 길(고가 밑 길)은 남김
//   6) 다리 가운데나 끝에서 끊긴 도로중심선은 표준노드링크의 교량(도로유형 003)으로 이음 (2026-12-31). 이것만 다시: --bridges-only
//   5) 인도 표시가 없는 터널(N3A_A0110020)·지하차도(표준노드링크 도로유형 002 지하차도·004 터널)를 지나는 부분은 잘라서 표시 64
// 표시(비트): 1 좁은 길, 2 표준노드링크로 채운 길(그대로), 4 인도 있음, 8 자전거도로 있음, 16 자전거·보행자 길(차 못 감), 32 육교, 64 인도 없는 터널·지하차도
//
//   node pipeline/build_walk_paths.mjs <연속수치지형도 폴더> --nodelink <NODELINKDATA.zip> [--walk pipeline/cache/walk/walk] [--out pipeline/cache/walk/walk_paths]
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FILLED = 2, SIDEWALK = 4, BIKE = 8, PATH = 16, OVERPASS = 32, TUNNEL = 64;
const T = 5000, STEP = 8, NEAR_M = 30, SHARE = 0.5, JOIN_M = 30, COS_ANGLE = Math.cos((30 * Math.PI) / 180);

// ── 좌표: UTM-K(EPSG:5179) → 위경도 ──
export const utmk = (x, y) => tm(x, y, 0.9996, 1e6, 2e6, 127.5);
/** 표준노드링크 좌표(중부원점 TM: 38°·127°, 가산 200000·600000) → 위경도 */
export const midTm = (x, y) => tm(x, y, 1, 2e5, 6e5, 127);
function tm(x, y, k0, fe, fn, lon0) {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep = e2 / (1 - e2), lat0 = (38 * Math.PI) / 180;
  const arc = (p) => a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const m = arc(lat0) + (y - fn) / k0, mu = m / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const s = Math.sin(p), c = Math.cos(p), t = Math.tan(p), C = ep * c * c, T1 = t * t, N = a / Math.sqrt(1 - e2 * s * s), R = (a * (1 - e2)) / (1 - e2 * s * s) ** 1.5, D = (x - fe) / (N * k0);
  const la = p - ((N * t) / R) * (D ** 2 / 2 - ((5 + 3 * T1 + 10 * C - 4 * C * C - 9 * ep) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C + 45 * T1 * T1 - 252 * ep - 3 * C * C) * D ** 6) / 720);
  const lo = (D - ((1 + 2 * T1 + C) * D ** 3) / 6 + ((5 - 2 * C + 28 * T1 - 3 * C * C + 8 * ep + 24 * T1 * T1) * D ** 5) / 120) / c;
  return [(la * 180) / Math.PI, lon0 + (lo * 180) / Math.PI];
}

// ── zip 안의 shp·dbf ──
function unzip(file, want = "") {
  const b = fs.readFileSync(file), out = {};
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  let o = b.readUInt32LE(e + 16);
  for (let i = b.readUInt16LE(e + 10); i > 0; i--) {
    const method = b.readUInt16LE(o + 10), size = b.readUInt32LE(o + 20), nl = b.readUInt16LE(o + 28), at = b.readUInt32LE(o + 42);
    const name = b.toString("latin1", o + 46, o + 46 + nl), ext = name.slice(-4).toLowerCase();
    if (name.includes(want) && (ext === ".shp" || ext === ".dbf")) {
      const s = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(s, s + size);
      out[ext] = method ? zlib.inflateRawSync(raw) : raw;
    }
    o += 46 + nl + b.readUInt16LE(o + 30) + b.readUInt16LE(o + 32);
  }
  return out;
}
/** 도형마다 (속성 읽기 함수, 조각들 [[위도e5, 경도e5]…]) */
function* shapes(file, want = "", toLL = utmk) {
  const z = unzip(file, want), d = z[".dbf"], s = z[".shp"];
  const n = d.readUInt32LE(4), h = d.readUInt16LE(8), r = d.readUInt16LE(10), f = {};
  for (let i = 32, o = 1; i < h - 1 && d[i] !== 13; i += 32) { f[d.toString("latin1", i, i + 11).split("\0")[0]] = [o, d[i + 16]]; o += d[i + 16]; }
  for (let k = 0, p = 100; k < n; k++) {
    const len = s.readInt32BE(p + 4) * 2, c = p + 8;
    p = c + len;
    if (!s.readInt32LE(c)) continue;
    const np = s.readInt32LE(c + 36), nt = s.readInt32LE(c + 40), q = c + 44 + 4 * np, parts = [];
    for (let i = 0; i < np; i++) {
      const a = s.readInt32LE(c + 44 + 4 * i), z2 = i + 1 < np ? s.readInt32LE(c + 48 + 4 * i) : nt, pts = [];
      for (let j = a; j < z2; j++) { const [la, ln] = toLL(s.readDoubleLE(q + 16 * j), s.readDoubleLE(q + 16 * j + 8)); pts.push([la * 1e5, ln * 1e5]); }
      parts.push(pts);
    }
    yield [(name) => d.toString("latin1", h + k * r + f[name][0], h + k * r + f[name][0] + f[name][1]).trim(), parts];
  }
}

// ── 조각 읽기·쓰기 (build_walk_tiles.py 와 같은 꼴) ──
export function decode(b, ty, tx) {
  if (b.length < 7 || b.toString("latin1", 0, 3) !== "WK1") return [];
  let o = 7;
  const uv = () => { let v = 0, s = 1, c; do { c = b[o++]; v += (c & 127) * s; s *= 128; } while (c & 128); return v; };
  const zz = () => { const v = uv(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const out = [];
  for (let k = b.readUInt32LE(3); k > 0; k--) {
    const cnt = uv(), flag = b[o++], pts = new Array(cnt);
    let la = ty * T, ln = tx * T;
    for (let i = 0; i < cnt; i++) { la += zz(); ln += zz(); pts[i] = [la, ln]; }
    out.push({ flag, pts });
  }
  return out;
}
export function encode(links, ty, tx) {
  const out = [];
  const uv = (v) => { while (v >= 128) { out.push((v % 128) | 128); v = Math.floor(v / 128); } out.push(v); };
  const zz = (v) => uv(v >= 0 ? v * 2 : -v * 2 - 1);
  for (const l of links) {
    uv(l.pts.length); out.push(l.flag);
    let la = ty * T, ln = tx * T;
    for (const p of l.pts) { zz(p[0] - la); zz(p[1] - ln); [la, ln] = p; }
  }
  const head = Buffer.alloc(7);
  head.write("WK1", "latin1"); head.writeUInt32LE(links.length, 3);
  return Buffer.concat([head, Buffer.from(out)]);
}

const MY = 1.11;
const mx = (la) => 1.1132 * Math.cos((la / 1e5) * Math.PI / 180);
const gap = (a, b) => Math.hypot((a[0] - b[0]) * MY, (a[1] - b[1]) * mx(a[0]));
const lineLen = (p) => { let s = 0; for (let i = 1; i < p.length; i++) s += gap(p[i - 1], p[i]); return s; };
const tileOf = (p) => Math.floor(p[0] / T) + "_" + Math.floor(p[1] / T);
const roundPts = (pts) => { const out = []; for (const p of pts) { const q = [Math.round(p[0]), Math.round(p[1])], z = out[out.length - 1]; if (!z || z[0] !== q[0] || z[1] !== q[1]) out.push(q); } return out; };
/** 선을 STEP m 마다 찍은 점과 방향(단위 벡터) */
function* samples(pts) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], k = mx(a[0]), dy = (b[0] - a[0]) * MY, dx = (b[1] - a[1]) * k, L = Math.hypot(dx, dy);
    if (L < 0.5) continue;
    const n = Math.max(1, Math.round(L / STEP));
    for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; yield [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dx / L, dy / L]; }
  }
}

/** 도로망 조각들을 찾기 쉽게: near(점, 거리, 방향?, 뺄 길?, all?) → 가장 가까운 길 { key, li, i, t, d, at }. all(Map)을 주면 거리 안의 길을 모두 담음 */
export class Roads {
  constructor(read) { this.read = read; this.cache = new Map(); }
  tile(key) {
    let t = this.cache.get(key);
    if (t) return t;
    const [ty, tx] = key.split("_").map(Number), links = this.read(key), C = 40, side = T / C + 20, head = new Int32Array(side * side).fill(-1), next = [], seg = [];
    links.forEach((l, li) => {
      for (let i = 0; i + 1 < l.pts.length; i++) {
        const a = l.pts[i], b = l.pts[i + 1], q = (v, z) => Math.floor((v - z * T) / C) + 10;
        const y0 = Math.max(0, q(Math.min(a[0], b[0]), ty)), y1 = Math.min(side - 1, q(Math.max(a[0], b[0]), ty)), x0 = Math.max(0, q(Math.min(a[1], b[1]), tx)), x1 = Math.min(side - 1, q(Math.max(a[1], b[1]), tx));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { next.push(head[y * side + x]); head[y * side + x] = seg.length; seg.push(li, i); next.push(0); }
      }
    });
    t = { ty, tx, links, head, next, seg, side, C };
    this.cache.set(key, t);
    if (this.cache.size > 420) this.cache.delete(this.cache.keys().next().value);
    return t;
  }
  near(p, maxM, dx = null, dy = null, skip = null, all = null) {
    const ty = Math.floor(p[0] / T), tx = Math.floor(p[1] / T), k = mx(p[0]);
    let best = null, bd = maxM;
    for (let yy = ty - 1; yy <= ty + 1; yy++) for (let xx = tx - 1; xx <= tx + 1; xx++) {
      const t = this.tile(yy + "_" + xx);
      if (!t.links.length) continue;
      const cy = Math.floor((p[0] - yy * T) / t.C) + 10, cx = Math.floor((p[1] - xx * T) / t.C) + 10;
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
        if (y < 0 || x < 0 || y >= t.side || x >= t.side) continue;
        for (let s = t.head[y * t.side + x]; s >= 0; s = t.next[s]) {
          const li = t.seg[s], i = t.seg[s + 1], pts = t.links[li].pts, a = pts[i], b = pts[i + 1];
          const ux = (b[1] - a[1]) * k, uy = (b[0] - a[0]) * MY, px = (p[1] - a[1]) * k, py = (p[0] - a[0]) * MY, L2 = ux * ux + uy * uy;
          if (!L2) continue;
          if (dx != null && Math.abs(ux * dx + uy * dy) < COS_ANGLE * Math.sqrt(L2)) continue;
          const u = Math.max(0, Math.min(1, (px * ux + py * uy) / L2)), d = Math.hypot(px - u * ux, py - u * uy);
          if (d >= bd || (skip && skip(t.links[li]))) continue;
          if (all) { const id = yy + "_" + xx + ":" + li, z = all.get(id); if (!z || d < z.d) all.set(id, { key: yy + "_" + xx, li, i, t: u, d, at: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u] }); continue; }
          bd = d; best = { key: yy + "_" + xx, li, i, t: u, d, at: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u] };
        }
      }
    }
    return best;
  }
}
/** 다각형들 안에 드는지 (약 500m 칸으로 거름) */
export class Areas {
  constructor() { this.g = new Map(); }
  add(ring) {
    const la = ring.map((p) => p[0]), ln = ring.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...la) / 500); y <= Math.floor(Math.max(...la) / 500); y++) for (let x = Math.floor(Math.min(...ln) / 500); x <= Math.floor(Math.max(...ln) / 500); x++) {
      const k = y * 1e6 + x; (this.g.get(k) || this.g.set(k, []).get(k)).push(ring);
    }
  }
  has(p) {
    return (this.g.get(Math.floor(p[0] / 500) * 1e6 + Math.floor(p[1] / 500)) || []).some((r) => {
      let c = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][0] > p[0] !== r[j][0] > p[0] && p[1] < ((r[j][1] - r[i][1]) * (p[0] - r[i][0])) / (r[j][0] - r[i][0]) + r[i][1]) c = !c;
      return c;
    });
  }
}
/** 육교 다각형 → 가장 먼 두 꼭짓점 */
export function axis(ring) {
  let best = 0, out = null;
  for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) { const d = gap(ring[i], ring[j]); if (d > best) { best = d; out = [ring[i], ring[j]]; } }
  return out;
}

/**
 * read(칸) → 길 목록, sides [{ bikeOnly, bike, pts }], decks 육교 다각형들, bridges Areas
 * → { flags: Map(칸 → Map(길 번호 → 표시)), cuts: Map(칸 → Map(길 번호 → [{ i, t, p }])), add: [{ flag, pts }], n }
 */
export function build(read, sides, decks, bridges) {
  const roads = new Roads(read), marks = new Map(), paths = [], cuts = new Map(), add = [], n = { side: 0, bike: 0, path: 0, join: 0, deck: 0 };
  const mark = (r, bit) => {
    const id = r.key + ":" + r.li;
    let m = marks.get(id);
    if (!m) { const pts = roads.tile(r.key).links[r.li].pts, cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + gap(pts[i - 1], pts[i])); marks.set(id, (m = { cum, bins: new Uint8Array(Math.max(1, Math.ceil(cum[cum.length - 1] / STEP))) })); }
    const at = Math.min(m.bins.length - 1, Math.floor((m.cum[r.i] + (m.cum[r.i + 1] - m.cum[r.i]) * r.t) / STEP));
    // 점 사이가 STEP 보다 조금 벌어져도 비지 않게 앞뒤 한 칸까지
    for (let b = Math.max(0, at - 1); b <= Math.min(m.bins.length - 1, at + 1); b++) m.bins[b] |= bit;
  };
  // 같은 칸끼리 모아 봐서 조각을 덜 다시 읽음
  sides.sort((a, b) => Math.floor(a.pts[0][0] / T) - Math.floor(b.pts[0][0] / T) || a.pts[0][1] - b.pts[0][1]);
  for (const s of sides) {
    let far = 0, all = 0;
    const hits = [];
    for (const [p, dx, dy] of samples(s.pts)) { all++; const r = roads.near(p, NEAR_M, dx, dy); if (r) hits.push(r); else far++; }
    if (s.bikeOnly && all && far / all >= 0.5) { const pts = roundPts(s.pts); if (pts.length > 1) paths.push({ flag: PATH, pts }); continue; }
    for (const r of hits) mark(r, s.bikeOnly ? BIKE : SIDEWALK | (s.bike ? BIKE : 0));
  }
  const flags = new Map();
  for (const [id, m] of marks) {
    const [key, li] = id.split(":");
    let f = 0;
    for (const bit of [SIDEWALK, BIKE]) { let c = 0; for (const b of m.bins) if (b & bit) c++; if (c / m.bins.length >= SHARE) { f |= bit; n[bit === BIKE ? "bike" : "side"]++; } }
    if (f) (flags.get(key) || flags.set(key, new Map()).get(key)).set(+li, f);
  }
  /** 길 위 한 점을 교차점으로: 끝점에 가까우면 그 끝점, 아니면 거기서 길을 자름 */
  const attach = (r) => {
    const pts = roads.tile(r.key).links[r.li].pts;
    for (const e of [pts[0], pts[pts.length - 1]]) if (gap(e, r.at) < 4) return e;
    const p = roundPts([r.at])[0], t = cuts.get(r.key) || cuts.set(r.key, new Map()).get(r.key);
    (t.get(r.li) || t.set(r.li, []).get(r.li)).push({ i: r.i, t: r.t, p });
    return p;
  };
  n.path = paths.length;
  add.push(...paths);
  // 자전거도로의 홀로 끝난 끝: 가까운 다른 자전거도로 끝, 그리고 가까운 찻길과 이음
  const deg = new Map(), grid = new Map(), k = (p) => p[0] * 2e7 + p[1], cell = (y, x) => y * 1e6 + x;
  paths.forEach((l, li) => { for (const p of [l.pts[0], l.pts[l.pts.length - 1]]) { deg.set(k(p), (deg.get(k(p)) || 0) + 1); const c = cell(Math.floor(p[0] / 40), Math.floor(p[1] / 40)); (grid.get(c) || grid.set(c, []).get(c)).push([p, li]); } });
  const seen = new Set();
  const join = (a, b, flag) => { const id = [k(a), k(b)].sort().join(); if (k(a) === k(b) || seen.has(id)) return; seen.add(id); add.push({ flag, pts: [a, b] }); };
  paths.forEach((l, li) => {
    for (const p of [l.pts[0], l.pts[l.pts.length - 1]]) {
      if (deg.get(k(p)) > 1) continue;
      let best = JOIN_M, to = null;
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) for (const [q, lj] of grid.get(cell(Math.floor(p[0] / 40) + y, Math.floor(p[1] / 40) + x)) || []) { const d = gap(p, q); if (lj !== li && d < best) { best = d; to = q; } }
      if (to) { join(p, to, PATH); n.join++; }
      const r = roads.near(p, JOIN_M);
      // 다리·입체교차 위 도로에는 다리 밑 길을 잇지 않음 (둘 다 다리 위면 이음)
      if (r && (!bridges.has(r.at) || bridges.has(p))) { join(p, attach(r), PATH); n.join++; }
    }
  });
  for (const ring of decks) {
    const ax = axis(ring);
    if (!ax || gap(...ax) < 10) continue;
    const ends = ax.map((p) => roads.near(p, JOIN_M));
    if (!ends[0] || !ends[1] || gap(ends[0].at, ends[1].at) < 10) continue;
    if (ends[0].key === ends[1].key && ends[0].li === ends[1].li) continue;
    const pts = roundPts([attach(ends[0]), ...ax, attach(ends[1])]);
    if (pts.length > 1) { add.push({ flag: OVERPASS, pts }); n.deck++; }
  }
  return { flags, cuts, add, n };
}

/** 한 칸의 새 길 목록: 표시를 붙이고, 이은 자리에서 자르고, 더한 길을 넣음 */
export function apply(links, flags, cuts, extra) {
  const out = [];
  links.forEach((l, li) => {
    const flag = l.flag | (flags?.get(li) || 0), cs = (cuts?.get(li) || []).sort((a, b) => a.i - b.i || a.t - b.t);
    let cur = [l.pts[0]], i = 0;
    const end = () => { const pts = roundPts(cur); if (pts.length > 1) out.push({ flag, pts }); };
    for (const c of cs) {
      while (i < c.i) cur.push(l.pts[++i]);
      cur.push(c.p); end(); cur = [c.p];
    }
    while (i < l.pts.length - 1) cur.push(l.pts[++i]);
    end();
  });
  return [...out, ...(extra || [])];
}

// ── 자동차 전용도로·지하차도 (표준노드링크) ──
const CAR_ONLY = 1, UNDER = 2, CELL = 20, LINE_M = 9, COS_LINE = Math.cos((20 * Math.PI) / 180), LONG_M = 150, HOLE = 3, TUNNEL_MIN = 5;
/** 표준노드링크 조각들. at(점, 방향) → 9m 안에서 나란한 가장 가까운 링크의 갈래(0 일반, 1 자동차 전용, 2 지하차도), 없으면 -1 */
export class LinkKinds {
  constructor() { this.g = new Map(); this.seg = []; }
  static cell(la, ln) { return Math.floor(la / CELL) * 2e6 + Math.floor(ln / CELL); }
  /** near: 이미 있는 칸 둘레만 넣음 (일반 도로는 전용도로 옆 것만 있으면 됨) */
  add(kind, pts, near = false) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(gap(a, b) / 12)), cells = new Set();
      for (let j = 0; j <= n; j++) cells.add(LinkKinds.cell(a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n));
      let id = -1;
      for (const c of cells) {
        if (near && !this.zone.has(c)) continue;
        if (id < 0) { id = this.seg.length; this.seg.push(kind, a[0], a[1], b[0], b[1]); }
        (this.g.get(c) || this.g.set(c, []).get(c)).push(id);
      }
    }
  }
  /** 지금까지 넣은 칸의 둘레를 기억 (add 의 near 용) */
  close() { this.zone = new Set(); for (const c of this.g.keys()) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) this.zone.add(c + y * 2e6 + x); }
  at(p, dx, dy) {
    const c = LinkKinds.cell(p[0], p[1]);
    if (this.zone && !this.zone.has(c)) return -1;
    const k = mx(p[0]), s = this.seg;
    let bd = LINE_M, kind = -1;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) for (const i of this.g.get(c + y * 2e6 + x) || []) {
      const ux = (s[i + 4] - s[i + 2]) * k, uy = (s[i + 3] - s[i + 1]) * MY, px = (p[1] - s[i + 2]) * k, py = (p[0] - s[i + 1]) * MY, L2 = ux * ux + uy * uy;
      if (!L2 || Math.abs(ux * dx + uy * dy) < COS_LINE * Math.sqrt(L2)) continue;
      const u = Math.max(0, Math.min(1, (px * ux + py * uy) / L2)), d = Math.hypot(px - u * ux, py - u * uy);
      if (d < bd) { bd = d; kind = s[i]; }
    }
    return kind;
  }
}
/** 거짓이 [hole]개 안으로 끼어 있으면 참으로 메움 (양 끝은 그대로) */
function fillHoles(on, hole) {
  let last = -1;
  for (let i = 0; i < on.length; i++) if (on[i]) { if (last >= 0 && i - last > 1 && i - last - 1 <= hole) on.fill(true, last + 1, i); last = i; }
  return on;
}
/**
 * 길 하나 → 남길 길들. 자동차 전용도로(길의 85% 넘게, 또는 150m 넘게 이어진 부분)는 빼고, 터널·지하차도 부분은 잘라 표시 64.
 * 인도·자전거도로·보행자 길·육교 표시가 있으면 그대로 둠
 */
export function restrict(l, kinds, tunnels) {
  if (l.flag & (SIDEWALK | BIKE | PATH | OVERPASS)) return [l];
  const at = [], car = [], under = [];
  for (let i = 1; i < l.pts.length; i++) {
    const a = l.pts[i - 1], b = l.pts[i], k = mx(a[0]), dy = (b[0] - a[0]) * MY, dx = (b[1] - a[1]) * k, L = Math.hypot(dx, dy);
    if (L < 0.5) continue;
    const n = Math.max(1, Math.round(L / STEP));
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], c = kinds.at(p, dx / L, dy / L);
      at.push([i - 1, j / n, (j + 1) / n, L / n]);
      car.push(c === CAR_ONLY);
      under.push(c === UNDER || tunnels.has(p));
    }
  }
  if (!car.some(Boolean) && !under.some(Boolean)) return [l];
  if (car.filter(Boolean).length >= car.length * 0.85) return [];
  fillHoles(car, HOLE); fillHoles(under, HOLE);
  // 짧은 토막은 없던 것으로 (교차점에서 잠깐 겹친 곳, 터널 위를 가로지르는 길)
  const runs = [];
  const keep = (on, ok) => { for (let i = 0; i < on.length; ) { let j = i; while (j < on.length && on[j] === on[i]) j++; if (on[i] && !ok(i, j)) on.fill(false, i, j); i = j; } };
  keep(car, (i, j) => { let m = 0; for (let k = i; k < j; k++) m += at[k][3]; return m >= LONG_M; });
  keep(under, (i, j) => j - i >= TUNNEL_MIN || j - i >= under.length * 0.85);
  for (let i = 0; i < at.length; ) { const v = car[i] ? 1 : under[i] ? 2 : 0; let j = i; while (j < at.length && (car[j] ? 1 : under[j] ? 2 : 0) === v) j++; runs.push([v, i, j]); i = j; }
  if (runs.length === 1) return runs[0][0] === 1 ? [] : [{ flag: l.flag | (runs[0][0] === 2 ? TUNNEL : 0), pts: l.pts }];
  const point = (i, t) => { const a = l.pts[i], b = l.pts[i + 1]; return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)]; };
  const out = [];
  for (const [v, i, j] of runs) {
    if (v === 1) continue;
    const [si, st] = at[i], [ei, , et] = at[j - 1];
    const pts = roundPts([i ? point(si, st) : l.pts[0], ...l.pts.slice(si + 1, ei + 1), j < at.length ? point(ei, et) : l.pts[l.pts.length - 1]]);
    if (pts.length > 1) out.push({ flag: l.flag | (v === 2 ? TUNNEL : 0), pts });
  }
  return out;
}

// ── 끊긴 다리 (표준노드링크 도로유형 003 교량, 2026-12-31) ──
const SNAP_BRIDGE = 25, EXTRA_M = 800, RATIO = 2, CHAIN = 12, LOCAL_M = 80, TAIL_M = 40, END_M = 12;
/**
 * 도로중심선이 다리 가운데나 끝에서 끊겨 강을 못 건너거나 몇 km 를 돌아가던 곳을 잇는다 (한강 성수대교·영동대교·양화대교 …).
 * links [{ id, f, t, pts }] 걸을 수 있는 교량 링크와 그 앞뒤 링크 (f·t 는 노드 번호, 양방향이면 둘). 링크를 따라가며 옆에 나란한 길을 짚다가,
 * 짚던 길이 끝나고 다음 길까지 도로망으로 (빈 곳 길이의 2배 + 800m) 안에 갈 수 없을 때만 그 빈 곳만큼 넣음 (이미 길이 있는 곳에 겹쳐 넣지 않음). 빈 곳은 다음 링크로 이어 감.
 * → { cuts, add, m } (build 의 결과와 같은 꼴. 이미 이어져 있으면 아무것도 안 넣으므로 여러 번 돌려도 같음)
 */
export function joinBridges(read, links) {
  const roads = new Roads(read), cuts = new Map(), add = [], onLink = new Map(), more = new Map(), nodeIdx = new Map(), key = (p) => p[0] * 2e7 + p[1];
  const index = (k) => {
    let t = nodeIdx.get(k);
    if (t) return t;
    t = new Map();
    roads.tile(k).links.forEach((l, li) => { const m = lineLen(l.pts), a = key(l.pts[0]), b = key(l.pts[l.pts.length - 1]); for (const [x, y] of [[a, b], [b, a]]) (t.get(x) || t.set(x, []).get(x)).push([y, m, k + ":" + li, x === a]); });
    nodeIdx.set(k, t);
    if (nodeIdx.size > 300) nodeIdx.delete(nodeIdx.keys().next().value);
    return t;
  };
  /** 점에서 갈 수 있는 곳들 [점, m]: 원래 길, 그 길 위에 새로 생긴 교차점, 더한 길 */
  const next = (n) => {
    const out = [...(more.get(n) || [])], ty = Math.floor(Math.floor(n / 2e7) / T), tx = Math.floor((n % 2e7) / T);
    for (let y = ty - 1; y <= ty + 1; y++) for (let x = tx - 1; x <= tx + 1; x++) for (const [to, m, id, head] of index(y + "_" + x).get(n) || []) {
      out.push([to, m]);
      for (const s of onLink.get(id) || []) out.push([s.n, head ? s.at : m - s.at]);
    }
    return out;
  };
  /** 옆의 나란한 길들 id → 그 위의 점 */
  const beside = (p, dx, dy) => {
    const all = new Map(), out = new Map();
    roads.near(p, SNAP_BRIDGE, dx, dy, (l) => l.flag & (PATH | OVERPASS), all);
    for (const [id, r] of all) {
      const pts = roads.tile(r.key).links[r.li].pts;
      let at = 0, m = 0;
      for (let i = 1; i < pts.length; i++) { const g = gap(pts[i - 1], pts[i]); if (i <= r.i) at += g; else if (i === r.i + 1) at += g * r.t; m += g; }
      out.set(id, { r, id, at, m, ends: [pts[0], pts[pts.length - 1]] });
    }
    return out;
  };
  const reach = (a, b, limit) => {
    if (a.id === b.id && Math.abs(a.at - b.at) <= limit) return true;
    const d = new Map(), q = [], goal = new Map([[key(b.ends[0]), b.at]]);
    goal.set(key(b.ends[1]), Math.min(goal.get(key(b.ends[1])) ?? Infinity, b.m - b.at));
    const put = (n, m) => { if (m <= limit && !(d.get(n) <= m)) { d.set(n, m); q.push([m, n]); let i = q.length - 1; while (i) { const h = (i - 1) >> 1; if (q[h][0] <= q[i][0]) break; [q[h], q[i]] = [q[i], q[h]]; i = h; } } };
    const pop = () => { const top = q[0], z = q.pop(); if (q.length) { q[0] = z; for (let i = 0; ; ) { let c = 2 * i + 1; if (c >= q.length) break; if (c + 1 < q.length && q[c + 1][0] < q[c][0]) c++; if (q[i][0] <= q[c][0]) break; [q[i], q[c]] = [q[c], q[i]]; i = c; } } return top; };
    for (const s of onLink.get(b.id) || []) goal.set(s.n, Math.min(goal.get(s.n) ?? Infinity, Math.abs(s.at - b.at)));
    put(key(a.ends[0]), a.at); put(key(a.ends[1]), a.m - a.at);
    for (const s of onLink.get(a.id) || []) put(s.n, Math.abs(s.at - a.at));
    while (q.length) {
      const [m, n] = pop();
      if (m > d.get(n)) continue;
      if (goal.has(n) && m + goal.get(n) <= limit) return true;
      for (const [to, len] of next(n)) put(to, m + len);
    }
    return false;
  };
  const edge = (a, b, m) => { for (const [x, y] of [[a, b], [b, a]]) (more.get(x) || more.set(x, []).get(x)).push([y, m]); };
  /** 붙인 점을 교차점으로 (끝점에 가까우면 그 끝점, 아니면 길을 자름) */
  const attach = (s) => {
    if (Math.min(s.at, s.m - s.at) < END_M) return s.ends[s.at < s.m - s.at ? 0 : 1];
    const p = roundPts([s.r.at])[0], n = key(p), list = onLink.get(s.id) || onLink.set(s.id, []).get(s.id);
    if (list.some((x) => x.n === n)) return p;
    edge(n, key(s.ends[0]), s.at); edge(n, key(s.ends[1]), s.m - s.at);
    for (const x of list) edge(n, x.n, Math.abs(x.at - s.at));
    list.push({ n, at: s.at });
    const t = cuts.get(s.r.key) || cuts.set(s.r.key, new Map()).get(s.r.key);
    (t.get(s.r.li) || t.set(s.r.li, []).get(s.r.li)).push({ i: s.r.i, t: s.r.t, p });
    return p;
  };
  // 양방향 길은 링크가 둘이고 노드도 다를 수 있어, 같은 노드 쌍만 하나로
  const seen = new Set(), at = new Map(), use = [];
  for (const l of links) {
    const id = [l.f, l.t].sort().join();
    if (l.f === l.t || l.pts.length < 2 || seen.has(id)) continue;
    seen.add(id); use.push(l);
    for (const n of [l.f, l.t]) (at.get(n) || at.set(n, []).get(n)).push(l);
  }
  use.sort((a, b) => Math.floor(a.pts[0][0] / T) - Math.floor(b.pts[0][0] / T) || a.pts[0][1] - b.pts[0][1]);
  let m = 0;
  const best = (c) => [...c.values()].reduce((a, b) => (b.r.d < a.r.d ? b : a));
  /** 짚던 길 from 들에서 갈 수 있는 길만 */
  const linked = (from, c, limit) => new Map([...c].filter(([id, b]) => (limit === LOCAL_M && from.has(id)) || [...from.values()].some((a) => reach(a, b, limit))));
  for (const l of use) for (const start of [l.f, l.t]) {
    // on 지금 짚은 길들, hole 빈 곳의 점들 (null 이면 짚고 있음), past 첫 링크를 지나 더 간 거리
    const stack = [[l, start, null, null, 0, 0, 0]], been = new Set([start]);
    while (stack.length) {
      let [x, from, on, hole, len, past, depth] = stack.pop(), stop = false;
      const to = from === x.f ? x.t : x.f;
      if (been.has(to)) continue;
      been.add(to);
      for (const [p, dx, dy] of samples(from === x.f ? x.pts : [...x.pts].reverse())) {
        if (depth) past += STEP;
        const c = beside(p, dx, dy);
        if (!on) { if (c.size) on = c; continue; }
        if (!hole) {
          const go = linked(on, c, LOCAL_M);
          if (go.size) { on = go; if (past >= TAIL_M) { stop = true; break; } continue; }
          hole = []; len = 0;
        }
        len += STEP;
        if (!c.size) { hole.push([p, dx, dy]); continue; }
        const go = linked(on, c, len * RATIO + EXTRA_M);
        if (go.size) on = go;
        else {
          const u = attach(best(on)), v = attach(best(c)), mid = hole.filter((h, i) => !i || i === hole.length - 1 || h[1] !== hole[i - 1][1] || h[2] !== hole[i - 1][2]).map((h) => h[0]);
          const line = roundPts([u, ...mid, v]), n = lineLen(line);
          if (line.length > 1) { add.push({ flag: FILLED, pts: line }); edge(key(u), key(v), n); m += n; }
          on = new Map([[best(c).id, best(c)]]);
        }
        hole = null;
      }
      if (!stop && on && depth < CHAIN) for (const y of at.get(to)) if (y !== x) stack.push([y, to, on, hole && [...hole], len, past, depth + 1]);
    }
  }
  return { cuts, add, m };
}

/** 표준노드링크에서 걸을 수 있는 교량(도로유형 003)과 그 앞뒤 두 링크까지 (고속국도·도시고속도로·자동차 전용과 터널·지하차도는 뺌) */
function bridgeLinks(nodelink) {
  const all = [], byNode = new Map();
  for (const [v, parts] of shapes(nodelink, "MOCT_LINK", midTm)) {
    if (v("REST_VEH") === "5" || ["101", "102"].includes(v("ROAD_RANK")) || ["002", "004"].includes(v("ROAD_TYPE"))) continue;
    all.push({ id: v("LINK_ID"), f: v("F_NODE"), t: v("T_NODE"), bridge: v("ROAD_TYPE") === "003", flat: Float64Array.from(parts[0].flat()) });
  }
  for (const l of all) for (const n of [l.f, l.t]) (byNode.get(n) || byNode.set(n, []).get(n)).push(l);
  const use = new Set(all.filter((l) => l.bridge));
  for (let k = 0; k < 2; k++) for (const l of [...use]) for (const n of [l.f, l.t]) for (const y of byNode.get(n)) use.add(y);
  return [...use].map((l) => { const pts = []; for (let i = 0; i < l.flat.length; i += 2) pts.push([l.flat[i], l.flat[i + 1]]); return { id: l.id, f: l.f, t: l.t, pts }; });
}
/** 다 만든 조각 폴더에 끊긴 다리를 이어 넣음 */
function bridgesInto(out, nodelink) {
  const t0 = Date.now(), links = bridgeLinks(nodelink), file = (key) => path.join(out, key + ".bin");
  const read = (key) => (fs.existsSync(file(key)) ? decode(fs.readFileSync(file(key)), ...key.split("_").map(Number)) : []);
  const r = joinBridges(read, links), extra = new Map();
  for (const l of r.add) { const key = tileOf(l.pts[l.pts.length >> 1]); (extra.get(key) || extra.set(key, []).get(key)).push(l); }
  for (const key of new Set([...r.cuts.keys(), ...extra.keys()])) fs.writeFileSync(file(key), encode(apply(read(key), null, r.cuts.get(key), extra.get(key)), ...key.split("_").map(Number)));
  console.log(`교량 둘레 링크 ${links.length}개 가운데 끊긴 곳에 넣은 길 ${r.add.length}개 ${(r.m / 1000).toFixed(0)}km (${Math.round((Date.now() - t0) / 1000)}초)`);
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url)), arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const src = process.argv[2], walk = arg("--walk", path.join(here, "cache/walk/walk")), out = arg("--out", path.join(here, "cache/walk/walk_paths")), only = arg("--only", ""), nodelink = arg("--nodelink", ""), t0 = Date.now();
  if (!nodelink) throw new Error("--nodelink <NODELINKDATA.zip> 이 필요함 (자동차 전용도로를 빼려고)");
  if (process.argv.includes("--bridges-only")) return bridgesInto(out, nodelink);
  const log = (...a) => console.log(...a, `(${Math.round((Date.now() - t0) / 1000)}초)`);
  // (구광주)와 (구전남)처럼 이름이 달라도 도형이 같은 파일이 있어 같은 크기는 한 번만
  const files = (code) => { const seen = new Set(); return fs.readdirSync(src).filter((f) => f.endsWith(code + ".zip") && f.includes(only)).filter((f) => { const s = fs.statSync(path.join(src, f)).size; return !seen.has(s) && seen.add(s); }).map((f) => path.join(src, f)); };
  const sides = [], decks = [], bridges = new Areas();
  for (const f of files("N3L_A0033320")) for (const [v, parts] of shapes(f)) { const bikeOnly = v("KIND") === "SWK002", bike = v("BYYN") === "BYC001"; for (const pts of parts) if (pts.length > 1) sides.push({ bikeOnly, bike, pts }); }
  for (const f of files("N3A_A0063321")) for (const [, parts] of shapes(f)) decks.push(parts[0]);
  for (const c of ["N3A_A0070000", "N3A_A0090000"]) for (const f of files(c)) for (const [, parts] of shapes(f)) parts.forEach((r) => bridges.add(r));
  log(`인도·자전거도로 선 ${sides.length}개, 육교 ${decks.length}개`);
  const tunnels = new Areas(), kinds = new LinkKinds(), plain = [];
  for (const f of files("N3A_A0110020")) for (const [, parts] of shapes(f)) parts.forEach((r) => tunnels.add(r));
  for (const [v, parts] of shapes(nodelink, "MOCT_LINK", midTm)) {
    const kind = v("REST_VEH") === "5" ? CAR_ONLY : ["002", "004"].includes(v("ROAD_TYPE")) ? UNDER : 0;
    for (const pts of parts) if (kind) kinds.add(kind, pts); else plain.push(Float64Array.from(pts.flat()));
  }
  kinds.close();
  for (const f of plain) { const pts = []; for (let i = 0; i < f.length; i += 2) pts.push([f[i], f[i + 1]]); kinds.add(0, pts, true); }
  plain.length = 0;
  log(`자동차 전용·지하차도 둘레 링크 조각 ${kinds.seg.length / 5}개`);
  const names = fs.readdirSync(walk).filter((f) => f.endsWith(".bin")), have = new Set(names.map((f) => f.slice(0, -4)));
  const read = (key) => (have.has(key) ? decode(fs.readFileSync(path.join(walk, key + ".bin")), ...key.split("_").map(Number)) : []);
  const r = build(read, sides, decks, bridges);
  log("표시한 길", JSON.stringify(r.n));
  const extra = new Map();
  for (const l of r.add) { const key = tileOf(l.pts[l.pts.length >> 1]); (extra.get(key) || extra.set(key, []).get(key)).push(l); }
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(out)) if (f.endsWith(".bin")) fs.unlinkSync(path.join(out, f));
  let bytes = 0;
  const cut = { drop: 0, dropM: 0, tunnel: 0, tunnelM: 0 };
  for (const key of new Set([...have, ...extra.keys()])) {
    const links = [];
    for (const l of apply(read(key), r.flags.get(key), r.cuts.get(key), null)) {
      const left = restrict(l, kinds, tunnels);
      if (left.length !== 1 || left[0] !== l) {
        const m = lineLen(l.pts) - left.reduce((s, x) => s + lineLen(x.pts), 0);
        if (m > 1) { cut.drop++; cut.dropM += m; }
        for (const x of left) if (x.flag & TUNNEL) { cut.tunnel++; cut.tunnelM += lineLen(x.pts); }
      }
      links.push(...left);
    }
    const b = encode([...links, ...(extra.get(key) || [])], ...key.split("_").map(Number));
    fs.writeFileSync(path.join(out, key + ".bin"), b); bytes += b.length;
  }
  log(`자동차 전용이라 뺀 길 ${cut.drop}개 ${(cut.dropM / 1000).toFixed(0)}km, 인도 없는 터널·지하차도 ${cut.tunnel}개 ${(cut.tunnelM / 1000).toFixed(0)}km`);
  log(`칸 ${new Set([...have, ...extra.keys()]).size}개 (전에 ${have.size}), ${(bytes / 1e6).toFixed(0)}MB, 자전거도로 ${(r.add.filter((l) => l.flag === PATH).reduce((s, l) => s + lineLen(l.pts), 0) / 1000).toFixed(0)}km`);
  bridgesInto(out, nodelink);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
