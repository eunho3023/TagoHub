// 기차 정차역 사이 선로 모양 → app/src/main/assets/rail_paths.tsv
// OpenStreetMap 철도 선(railway=rail, 곁가지·차량기지 선 빼고)으로 철도망을 만들어, 이어 서는 두 역 사이를 선로 위로만 잇는다.
// 선로 위에서만 길을 찾으므로 도로로 빠지지 않는다. 실제 선로 위치라 타볼까 지도(브이월드)에 그려진 철도와도 겹친다.
// (2026-12-07 까지는 지도 그림의 철도 색을 읽었는데, 철도 옆 도로·경전철 선을 타는 곳이 많았음: 전주 아중역 KTX 524 등)
//  - 역은 600m 안의 선로 점들에 붙인다 (가까울수록 쌈)
//  - 모양은 붙인 선로 점에서 시작해 선로 점에서 끝난다 (역 좌표는 역 건물이라 넣지 않음, 2026-12-08)
//  - 길이가 직선의 2배(15km 안 짧은 구간은 2.5배)를 넘으면 버린다 (앱·웹은 그 구간을 예전처럼 역을 이어 그림)
// 형식: 역A \t 역B \t 위도,경도;위도,경도;…  (A→B 차례. B→A 는 거꾸로 씀. 역 이름은 railtrains.js trainNorm 으로 맞춘 이름)
// 자료: pipeline/cache/osm_rail.json (없으면 Overpass 에서 받음, © OpenStreetMap 기여자, ODbL)
//       pipeline/cache/ngii_rail.json (있으면 선로 점을 이 위로 옮김: 국토지리정보원 연속수치지도 철도, pipeline/build_ngii_rail.py, 2026-12-10)
//       pipeline/cache/rail_tunnels.json (있으면 터널 점을 이 위치로: 지도 그림의 철도 선, pipeline/build_rail_tunnels.mjs)
// 실행: node pipeline/build_rail_paths.mjs   (한 구간만 살펴보기: RAIL_DEBUG="대전,옥천")
import fs from "node:fs";
import path from "node:path";
import { railNet, meters } from "../server/tago-proxy/site/js/railtrains.js";
import { unspike } from "./unspike.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const A = path.join(ROOT, "app/src/main/assets");
const OSM = path.join(ROOT, "pipeline/cache/osm_rail.json");
/** 역을 선로에 붙이는 거리 (m) */
const SNAP_M = 600;
/** 길 길이가 직선의 이만큼을 넘으면 버림 */
const MAX_DETOUR = 2.0;
/** KTX 를 고속선 본선에 붙이는 거리 (m): 고속선 정차역만 (오송 등) */
const HS_SNAP_M = 300;
/** 길 양 끝에서 되돌아오는 부분을 자르는 거리 (m): 상·하행 선로 사이보다 넓게 */
const TRIM_M = 60;
const TRIM_GAIN_M = 200;
/** 단순화 허용 오차 (m) */
const SIMPLIFY_M = 8;
/** 역마다 한 점으로 다시 이을 때 구간이 이보다 더 길어지면 그 구간은 예전 길 그대로 (m) */
const ANCHOR_SLACK_M = 300;
/** OSM 선로 점을 국토지리정보원 철도 선으로 옮기는 거리 (m): 상·하행 선로 사이(약 4m)·나란한 다른 선로보다 멀면 안 옮김 */
const NGII_SNAP_M = 25;

if (!fs.existsSync(OSM)) {
  console.log("OpenStreetMap 철도 선 받는 중 (30MB 남짓)...");
  const q = '[out:json][timeout:500];way["railway"="rail"](33.0,124.5,38.7,130.0);out geom;';
  const r = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "tagohub-pipeline/1.0" } });
  if (!r.ok) throw new Error("Overpass " + r.status);
  fs.mkdirSync(path.dirname(OSM), { recursive: true });
  fs.writeFileSync(OSM, Buffer.from(await r.arrayBuffer()));
}

// ── 철도망: 점(OSM 노드) 사이를 잇는 선 ──
const osm = JSON.parse(fs.readFileSync(OSM, "utf8"));
const coord = new Map();   // 노드 → [위도, 경도]
const adj = new Map();     // 노드 → [[이웃, m]…]
const hsNodes = new Set(); // 고속선 본선(highspeed=yes, 곁가지 아님) 위 점
const link = (a, b, d) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, d]); };
let ways = 0;
const edges = [];          // [앞 노드, 뒤 노드, 배수]
const tunnel = new Set();  // 터널 위 점 (국토지리정보원 자료에 없어 옮기지 않음)
for (const w of osm.elements) {
  if (w.type !== "way" || !w.geometry || !w.nodes) continue;
  const t = w.tags || {};
  // 곁가지(측선)·차량기지·공장 인입선은 4배로 쳐서, 본선이 있으면 그리로 새지 않게 (끊긴 본선을 잇는 데만 씀)
  const w8 = (t.service && t.service !== "crossover") || ["industrial", "military", "test"].includes(t.usage) ? 4 : 1;
  ways++;
  for (let i = 0; i < w.nodes.length; i++) {
    coord.set(w.nodes[i], [w.geometry[i].lat, w.geometry[i].lon]);
    if (t.highspeed === "yes" && !t.service) hsNodes.add(w.nodes[i]);
    if (t.tunnel && t.tunnel !== "no") tunnel.add(w.nodes[i]);
    if (i) edges.push([w.nodes[i - 1], w.nodes[i], w8]);
  }
}
const shown = new Map();   // 그릴 때 쓰는 점 위치 (국토지리정보원 선 위로 옮긴 곳, 없으면 coord)
const moved = snapToNgii();
for (const [a, b, w8] of edges) { const d = meters(coord.get(a), coord.get(b)) * w8; link(a, b, d); link(b, a, d); }
if (moved) console.log(`국토지리정보원 철도 선에 맞춰 옮긴 점 ${moved.n}개 (평균 ${moved.avg.toFixed(1)}m)`);
const tunMoved = new Set(), tunBetween = new Map();
/** 터널 점 [a]→[b] 사이에 넣을 점들 */
const tunnelMid = (a, b) => tunBetween.get(a + "-" + b) || [...(tunBetween.get(b + "-" + a) || [])].reverse();
// 터널 점: 브이월드 지도 그림의 철도 선 위로 (pipeline/build_rail_tunnels.mjs, 국토지리정보원 자료에 땅 밑 철도가 없어서)
const TUN = path.join(ROOT, "pipeline/cache/rail_tunnels.json");
if (fs.existsSync(TUN)) {
  const j = JSON.parse(fs.readFileSync(TUN, "utf8"));
  let n = 0;
  for (const [id, p] of Object.entries(j.nodes)) if (coord.has(+id) && tunnel.has(+id)) { shown.set(+id, p); tunMoved.add(+id); n++; }
  for (const [k, m] of Object.entries(j.between || {})) tunBetween.set(k, m);
  console.log(`지도 그림의 철도 선에 맞춰 옮긴 터널 점 ${n}개`);
}

/**
 * OSM 선로 점을 국토지리정보원 연속수치지도 철도 선(pipeline/cache/ngii_rail.json, pipeline/build_ngii_rail.py) 위로 옮김.
 * 브이월드 지도 그림의 철도가 이 자료라 점이 그림 위 선로에 얹힘. 그리는 점만 옮기고 역 붙이기·길 찾기·길이 견주기는 OSM 좌표 그대로
 * (옮긴 좌표로 찾으면 상·하행 두 선로가 한 선으로 겹쳐 역에 반대쪽 선로 점이 붙어 역을 지나쳤다 돌아옴: 구포–사상·영암–임성리).
 * OSM 이음새 그대로 (연속수치지도는 선이 자주 끊기고
 * 땅 밑 철도(터널·지하 구간)가 없음: 수서평택고속선 등). [NGII_SNAP_M] 안에 있는 점만, 고속선 점은 고속철도 선에만
 */
function snapToNgii() {
  const file = path.join(ROOT, "pipeline/cache/ngii_rail.json");
  if (!fs.existsSync(file)) return null;
  const C = 0.002, cells = new Map();
  for (const l of JSON.parse(fs.readFileSync(file, "utf8")).lines) {
    const hs = l.divi === "RRD001";
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i], s = [a, b, hs];
      for (let x = Math.floor(Math.min(a[0], b[0]) / C); x <= Math.floor(Math.max(a[0], b[0]) / C); x++)
        for (let y = Math.floor(Math.min(a[1], b[1]) / C); y <= Math.floor(Math.max(a[1], b[1]) / C); y++) {
          const k = x + ":" + y;
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(s);
        }
    }
  }
  let n = 0, sum = 0;
  for (const [id, p] of coord) {
    if (tunnel.has(id)) continue;
    const hs = hsNodes.has(id), x0 = Math.floor(p[0] / C), y0 = Math.floor(p[1] / C);
    let best = null, bd = NGII_SNAP_M;
    for (let x = x0 - 1; x <= x0 + 1; x++) for (let y = y0 - 1; y <= y0 + 1; y++) {
      for (const [a, b, h] of cells.get(x + ":" + y) || []) {
        if (hs && !h) continue;
        const [q, d] = onSeg(p, a, b);
        if (d < bd) { bd = d; best = q; }
      }
    }
    if (best && bd > 0.5) { shown.set(id, best); n++; sum += bd; }
  }
  return { n, avg: n ? sum / n : 0 };
}
// 가까운 점 찾기용 칸 (약 1km)
const CELL = 0.01;
const grid = new Map();
const cellKey = (la, ln) => Math.floor(la / CELL) + ":" + Math.floor(ln / CELL);
for (const [n, [la, ln]] of coord) { const k = cellKey(la, ln); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n); }
/** [p] 에서 SNAP_M 안의 선로 점들 [[노드, m]…] (없으면 2.5배까지 넓힘: 역 좌표가 조금 어긋난 곳) */
function near(p, snap = SNAP_M) {
  const out = [], r = Math.ceil(snap / 1000 / (CELL * 100)) + 1;
  const [ci, cj] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)];
  for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
    for (const n of grid.get(i + ":" + j) || []) { const d = meters(p, coord.get(n)); if (d <= snap) out.push([n, d]); }
  }
  return out.length || snap > SNAP_M ? out : near(p, SNAP_M * 2.5);
}
console.log(`OpenStreetMap 철도 선 ${ways}개, 점 ${coord.size}개`);

class Heap {
  constructor() { this.k = []; this.v = []; }
  push(key, val) { const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val); while (i) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; } k[i] = key; v[i] = val; }
  pop() {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n) { let i = 0; while (true) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; } k[i] = lk; v[i] = lv; }
    return top;
  }
  get size() { return this.k.length; }
}

/** [a] → [b] 선로 위 가장 짧은 길 (A*). 역에서 선로 점까지는 떨어진 거리의 3배로 쳐서 가까운 점에 붙게 */
function railPath(a, b, one = false, hs = false, trim = hs, fixA = null, fixB = null) {
  const straight = meters(a, b);
  // one: 역마다 가장 가까운 선로 점 하나에서만 (들어오는 길 끝 = 나가는 길 처음이라 역에 설 때 점이 튀지 않음)
  // hs: 역 근처에 고속선 점이 있으면 그 점들 중에서만 (오송역은 가장 가까운 선로가 충북선이라
  //     대전·동탄에서 오는 KTX 가 고속선으로 역을 지나쳤다가 충북선으로 되돌아와 섰음, 2026-12-09)
  // fixA·fixB: 역을 이 선로 점에 붙임 (역마다 고른 점, 아래 anchor)
  const pick = (p, fix) => {
    if (fix != null) return [[fix, meters(p, coord.get(fix))]];
    let l = near(p);
    if (hs) { const h = l.filter(([n, d]) => d <= HS_SNAP_M && hsNodes.has(n)); if (h.length) l = h; }
    return one && l.length ? [l.reduce((x, y) => (y[1] < x[1] ? y : x))] : l;
  };
  const from = pick(a, fixA), to = new Map(pick(b, fixB).map(([n, d]) => [n, d]));
  if (!from.length) return { ok: false, why: "출발역 근처 선로 없음" };
  if (!to.size) return { ok: false, why: "도착역 근처 선로 없음" };
  const g = new Map(), prev = new Map(), done = new Set(), heap = new Heap();
  const h = (n) => meters(coord.get(n), b);
  for (const [n, d] of from) { g.set(n, d * 3); heap.push(d * 3 + h(n), n); }
  const limit = straight * MAX_DETOUR * 1.25 * 4 + SNAP_M * 15;
  let best = null, bestCost = Infinity;
  while (heap.size) {
    const u = heap.pop();
    if (done.has(u)) continue;
    done.add(u);
    const gu = g.get(u);
    if (gu + h(u) >= bestCost || gu > limit) break;
    if (to.has(u)) { const c = gu + to.get(u) * 3; if (c < bestCost) { bestCost = c; best = u; } }
    for (const [v, d] of adj.get(u) || []) {
      const ng = gu + d;
      if (ng < (g.get(v) ?? Infinity)) { g.set(v, ng); prev.set(v, u); heap.push(ng + h(v), v); }
    }
  }
  if (best == null) return { ok: false, why: "선로로 이어지지 않음" };
  const nodes = [best];
  while (prev.has(nodes[nodes.length - 1])) nodes.push(prev.get(nodes[nodes.length - 1]));
  nodes.reverse();
  let raw = nodes.map((n) => coord.get(n));
  if (trim) raw = trimBack(raw);
  // 그릴 모양: 같은 길을 국토지리정보원 선 위로 옮긴 점으로 (고르기·길이 재기는 위 raw 로 해서 예전과 같은 길을 고름)
  let drawn = nodes.map((n) => shown.get(n) || coord.get(n));
  if (trim) drawn = trimBack(drawn);
  // 남길 점은 raw 로 골라 같은 차례의 옮긴 점을 씀 (옮긴 점으로 고르면 역 뒤로 갔다 오는 짧은 곁가지가 드러남: 창원역 차량기지 선로)
  let draw;
  if (drawn.length !== raw.length) draw = simplify(drawn, SIMPLIFY_M);
  else {
    draw = [];
    const keep = simplify(raw, SIMPLIFY_M, true), aligned = drawn.length === nodes.length;
    for (let q = 0; q < keep.length; q++) {
      const i = keep[q];
      // 옮긴 터널 점이 있는 사이는 그 사이 점(지도 그림을 따라 찍은 25m 간격 점)까지 넣고 따로 단순화
      if (q && aligned) {
        const j = keep[q - 1];
        let tun = false;
        for (let k = j; k <= i && !tun; k++) tun = tunMoved.has(nodes[k]);
        if (tun) {
          const piece = [drawn[j]];
          for (let k = j + 1; k <= i; k++) { piece.push(...tunnelMid(nodes[k - 1], nodes[k])); piece.push(drawn[k]); }
          draw.push(...simplify(piece, SIMPLIFY_M).slice(1, -1));
        }
      }
      draw.push(drawn[i]);
    }
  }
  if (draw.length < 2) draw.push(draw[0]);
  // 양 끝은 역 좌표가 아니라 역에 붙인 선로 점: 역 좌표(국토교통부)는 역 건물·광장이라 선로에서 100m 넘게 떨어진 곳이 많아
  // 서 있는 열차가 역 건물 위에 그려지고, 들고 날 때 선로를 벗어났음 (전주역 ITX-마음 1523, 2026-12-08)
  const pts = simplify(raw, SIMPLIFY_M);
  if (pts.length < 2) pts.push(pts[0]);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += meters(pts[i - 1], pts[i]);
  const detour = len / Math.max(1, straight), max = straight < 15000 ? MAX_DETOUR * 1.25 : MAX_DETOUR;
  return { ok: detour <= max, detour, len, pts, draw, ends: [nodes[0], nodes[nodes.length - 1]], why: detour > max ? "너무 돎" : "" };
}

/** [p] 에서 선분 [a]-[b] 위 가장 가까운 점 [점, m] */
function onSeg(p, a, b) {
  const kx = 111320 * Math.cos(p[0] * Math.PI / 180), ky = 110540;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], Math.hypot(ax + dx * t, ay + dy * t)];
}

/**
 * 역을 붙인 점이 반대쪽 선로(상·하행이 따로 그려진 곳)면 길이 역을 지나쳤다가 건넘선에서 되돌아옴 (오송역 KTX, 2026-12-09).
 * 처음 점 [TRIM_M] 안을 마지막으로 지나는 곳부터, 끝 점 [TRIM_M] 안에 처음 닿는 곳까지만 남김.
 * 잘라 내는 길이 [TRIM_GAIN_M] 보다 짧으면 자르지 않음 (끝이 붙인 점에서 조금 비켜나 앞뒤 구간이 어긋나기만 함: 서원주·상봉)
 */
function trimBack(raw) {
  if (raw.length < 3) return raw;
  const s0 = raw[0], s1 = raw[raw.length - 1];
  const span = (p) => { let l = 0; for (let i = 1; i < p.length; i++) l += meters(p[i - 1], p[i]); return l; };
  let out = raw;
  for (let k = out.length - 2; k >= 1; k--) {
    const [q, d] = onSeg(s0, out[k], out[k + 1]);
    if (d <= TRIM_M) { if (span([...out.slice(0, k + 1), q]) > TRIM_GAIN_M) out = [q, ...out.slice(k + 1)]; break; }
  }
  for (let k = 0; k + 2 < out.length; k++) {
    const [q, d] = onSeg(s1, out[k], out[k + 1]);
    if (d <= TRIM_M) { if (span([q, ...out.slice(k + 1)]) > TRIM_GAIN_M) out = [...out.slice(0, k + 1), q]; break; }
  }
  return out;
}

/** 더글러스-포이커 단순화 ([tol] m). [idx] 면 남긴 점의 차례 */
function simplify(p, tol, idx = false) {
  if (p.length < 3) return idx ? p.map((_, i) => i) : p;
  const lat0 = p[0][0] * Math.PI / 180;
  const xy = p.map(([la, ln]) => [ln * 111320 * Math.cos(lat0), la * 110540]);
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = xy[i], [bx, by] = xy[j], L = Math.hypot(bx - ax, by - ay) || 1;
    let far = -1, fd = tol;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((bx - ax) * (ay - xy[k][1]) - (ax - xy[k][0]) * (by - ay)) / L; if (d > fd) { fd = d; far = k; } }
    if (far > 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
  }
  return idx ? p.map((_, i) => i).filter((i) => keep[i]) : p.filter((_, i) => keep[i]);
}

const net = railNet(fs.readFileSync(path.join(A, "train_timetable.tsv"), "utf8"), fs.readFileSync(path.join(A, "train_stations.tsv"), "utf8"));
// KTX 가 다니는 구간
const ktx = new Set();
for (const r of net.runs) if (r.kind.startsWith("KTX")) for (let i = 0; i + 1 < r.stops.length; i++) ktx.add(r.stops[i][0] + "\t" + r.stops[i + 1][0]).add(r.stops[i + 1][0] + "\t" + r.stops[i][0]);
/** 고속선 본선 점이 가까이 있는 역 */
const nearHs = (p) => near(p).some(([n, d]) => d <= HS_SNAP_M && hsNodes.has(n));
/** [a]~[b] 선로 모양 */
const bestPath = (a, b, one, hs = false) => railPath(net.coords.get(a), net.coords.get(b), one, hs);
const line = (p) => p.map(([la, ln]) => la.toFixed(5) + "," + ln.toFixed(5)).join(";");
if (process.env.RAIL_DEBUG) {
  const [a, b] = process.env.RAIL_DEBUG.split(",");
  const r = bestPath(a, b, true);
  console.log(JSON.stringify({ ok: r.ok, detour: r.detour, why: r.why, pts: r.pts?.map((p) => p.map((v) => +v.toFixed(5))) }));
  process.exit(0);
}
const pairs = [], seen = new Set();
for (const [a, m] of net.graph) for (const b of m.keys()) {
  const k = a < b ? a + "\t" + b : b + "\t" + a;
  if (!seen.has(k)) { seen.add(k); pairs.push(k.split("\t")); }
}
console.log(`역 사이 ${pairs.length}곳`);
const out = [], bad = [];
// 1) 역마다 가장 가까운 선로 점 하나에 붙여 잇고, 못 이으면 근처 아무 점에나
const res = new Map(), anchor = new Map();   // anchor: 역 → 다시 고른 선로 점
for (const [a, b] of pairs) {
  let r = bestPath(a, b, true);
  if (!r.ok) r = bestPath(a, b, false);
  res.set(a + "\t" + b, r);
}
// 2) 한 역에 붙은 점이 구간마다 다르면 (가장 가까운 점이 끊긴 짧은 선로 위라 어떤 구간은 다른 점으로 이었음)
//    열차가 그 역에 설 때 수백 m 튐 (남원 347m·곡성 308m·나주 223m·천안 206m, 2026-12-09).
//    그 역은 구간들이 쓴 점 중 가장 많은 구간을 이을 수 있는 점 하나로 다시 이음 (못 잇거나 ANCHOR_SLACK_M 넘게 길어지는 구간은 예전 길 그대로)
const endAt = (k, r, s) => (k.split("\t")[0] === s ? r.ends[0] : r.ends[1]);
for (const s of net.coords.keys()) {
  const mine = [...res].filter(([k, r]) => r.ok && k.split("\t").includes(s));
  const used = new Map();
  for (const [k, r] of mine) { const n = endAt(k, r, s); used.set(n, (used.get(n) || 0) + 1); }
  if (used.size < 2) continue;
  let best = null;
  for (const [n, cnt] of used) {
    const redo = new Map();
    for (const [k, r] of mine) {
      const [a, b] = k.split("\t");
      const fa = a === s ? n : r.ends[0], fb = b === s ? n : r.ends[1];
      const t = endAt(k, r, s) === n ? r : railPath(net.coords.get(a), net.coords.get(b), true, false, false, fa, fb);
      if (t.ok && t.len <= r.len + ANCHOR_SLACK_M) redo.set(k, t);   // 눈에 띄게 길어지면 (역을 지나쳤다 돌아옴) 예전 길 그대로
    }
    let total = 0;
    for (const [k, r] of mine) total += (redo.get(k) || r).len;
    const score = [redo.size, -Math.round(total / 50), cnt, -meters(net.coords.get(s), coord.get(n))];
    // 이을 수 있는 구간 수 → 구간 길이 합이 짧은 (반대 방향 선로라 역을 지나쳤다 돌아오는 점은 길어짐) → 원래 그 점을 쓴 구간 수 → 역에서 가까운 차례
    const better = (x, y) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
    if (!best || better(score, best.score)) best = { n, score, redo };
  }
  for (const [k, t] of best.redo) res.set(k, t);
  anchor.set(s, best.n);
}
for (const [a, b] of pairs) {
  const r = res.get(a + "\t" + b);
  // 갈림목·건넘선까지 갔다 되돌아오는 곳은 잘라 냄 (열차 점이 앞뒤로 왔다 갔다 함, pipeline/unspike.mjs)
  if (r.ok) out.push([a, b, line(unspike(r.draw))].join("\t"));
  // KTX 용 모양 ("KTX:역A \t KTX:역B"): 역을 고속선 본선에 붙인 길. 같은 두 역 사이를 KTX 는 고속선으로, 무궁화는 일반선으로
  // 다니는 곳이 있음 (오송역은 가장 가까운 선로가 충북선이라 대전·동탄에서 오는 KTX 가 고속선으로 역을 지나쳤다가
  // 충북선으로 되돌아와 섰음, 2026-12-09). 한 KTX 의 앞뒤 구간이 같은 점에 붙도록 KTX 가 다니는 구간은 모두 이 방식으로 만듦.
  // 일반 모양보다 눈에 띄게 길면 (다른 선로로 돌아감) 쓰지 않음
  if (ktx.has(a + "\t" + b) && (nearHs(net.coords.get(a)) || nearHs(net.coords.get(b)))) {
    // 고속선이 없는 쪽 역은 보통 모양과 같은 점에 (다시 고른 점이 있으면 그 점): KTX 의 앞뒤 구간이 같은 점에 서도록
    const fa = nearHs(net.coords.get(a)) ? null : anchor.get(a) ?? null, fb = nearHs(net.coords.get(b)) ? null : anchor.get(b) ?? null;
    let h = railPath(net.coords.get(a), net.coords.get(b), true, true, true, fa, fb);
    if (!h.ok) h = bestPath(a, b, false, true);
    if (h.ok && (!r.ok || h.len <= r.len * 1.02 + 200) && line(h.pts) !== (r.ok ? line(r.pts) : "")) out.push(["KTX:" + a, "KTX:" + b, line(unspike(h.draw))].join("\t"));
  }
  if (!r.ok) bad.push(`${a}–${b} ${(meters(net.coords.get(a), net.coords.get(b)) / 1000).toFixed(0)}km ${r.why} ${r.detour ? "돌기 " + r.detour.toFixed(2) : ""}`);
}
out.sort();
fs.writeFileSync(path.join(A, "rail_paths.tsv"), out.join("\n") + "\n");
fs.writeFileSync(path.join(ROOT, "pipeline/cache/rail_paths_rejected.txt"), bad.join("\n") + "\n");
console.log(`선로 모양 ${out.length}곳 → rail_paths.tsv (${(fs.statSync(path.join(A, "rail_paths.tsv")).size / 1024).toFixed(0)}KB), 버림 ${bad.length}곳 → pipeline/cache/rail_paths_rejected.txt`);
