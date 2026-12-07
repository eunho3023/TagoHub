// 기차 정차역 사이 선로 모양 → app/src/main/assets/rail_paths.tsv
// OpenStreetMap 철도 선(railway=rail, 곁가지·차량기지 선 빼고)으로 철도망을 만들어, 이어 서는 두 역 사이를 선로 위로만 잇는다.
// 선로 위에서만 길을 찾으므로 도로로 빠지지 않는다. 실제 선로 위치라 타볼까 지도(브이월드)에 그려진 철도와도 겹친다.
// (2026-12-07 까지는 지도 그림의 철도 색을 읽었는데, 철도 옆 도로·경전철 선을 타는 곳이 많았음: 전주 아중역 KTX 524 등)
//  - 역은 600m 안의 선로 점들에 붙인다 (가까울수록 쌈)
//  - 모양은 붙인 선로 점에서 시작해 선로 점에서 끝난다 (역 좌표는 역 건물이라 넣지 않음, 2026-12-08)
//  - 길이가 직선의 2배(15km 안 짧은 구간은 2.5배)를 넘으면 버린다 (앱·웹은 그 구간을 예전처럼 역을 이어 그림)
// 형식: 역A \t 역B \t 위도,경도;위도,경도;…  (A→B 차례. B→A 는 거꾸로 씀. 역 이름은 railtrains.js trainNorm 으로 맞춘 이름)
// 자료: pipeline/cache/osm_rail.json (없으면 Overpass 에서 받음, © OpenStreetMap 기여자, ODbL)
// 실행: node pipeline/build_rail_paths.mjs   (한 구간만 살펴보기: RAIL_DEBUG="대전,옥천")
import fs from "node:fs";
import path from "node:path";
import { railNet, meters } from "../server/tago-proxy/site/js/railtrains.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const A = path.join(ROOT, "app/src/main/assets");
const OSM = path.join(ROOT, "pipeline/cache/osm_rail.json");
/** 역을 선로에 붙이는 거리 (m) */
const SNAP_M = 600;
/** 길 길이가 직선의 이만큼을 넘으면 버림 */
const MAX_DETOUR = 2.0;
/** 단순화 허용 오차 (m) */
const SIMPLIFY_M = 8;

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
const link = (a, b, d) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, d]); };
let ways = 0;
for (const w of osm.elements) {
  if (w.type !== "way" || !w.geometry || !w.nodes) continue;
  const t = w.tags || {};
  // 곁가지(측선)·차량기지·공장 인입선은 4배로 쳐서, 본선이 있으면 그리로 새지 않게 (끊긴 본선을 잇는 데만 씀)
  const w8 = (t.service && t.service !== "crossover") || ["industrial", "military", "test"].includes(t.usage) ? 4 : 1;
  ways++;
  for (let i = 0; i < w.nodes.length; i++) {
    coord.set(w.nodes[i], [w.geometry[i].lat, w.geometry[i].lon]);
    if (i) {
      const d = meters(coord.get(w.nodes[i - 1]), coord.get(w.nodes[i])) * w8;
      link(w.nodes[i - 1], w.nodes[i], d); link(w.nodes[i], w.nodes[i - 1], d);
    }
  }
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
function railPath(a, b, one = false) {
  const straight = meters(a, b);
  // one: 역마다 가장 가까운 선로 점 하나에서만 (들어오는 길 끝 = 나가는 길 처음이라 역에 설 때 점이 튀지 않음)
  const pick = (p) => { const l = near(p); return one && l.length ? [l.reduce((x, y) => (y[1] < x[1] ? y : x))] : l; };
  const from = pick(a), to = new Map(pick(b).map(([n, d]) => [n, d]));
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
  // 양 끝은 역 좌표가 아니라 역에 붙인 선로 점: 역 좌표(국토교통부)는 역 건물·광장이라 선로에서 100m 넘게 떨어진 곳이 많아
  // 서 있는 열차가 역 건물 위에 그려지고, 들고 날 때 선로를 벗어났음 (전주역 ITX-마음 1523, 2026-12-08)
  const pts = simplify(nodes.map((n) => coord.get(n)), SIMPLIFY_M);
  if (pts.length < 2) pts.push(pts[0]);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += meters(pts[i - 1], pts[i]);
  const detour = len / Math.max(1, straight), max = straight < 15000 ? MAX_DETOUR * 1.25 : MAX_DETOUR;
  return { ok: detour <= max, detour, pts, why: detour > max ? "너무 돎" : "" };
}

/** 더글러스-포이커 단순화 ([tol] m) */
function simplify(p, tol) {
  if (p.length < 3) return p;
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
  return p.filter((_, i) => keep[i]);
}

const net = railNet(fs.readFileSync(path.join(A, "train_timetable.tsv"), "utf8"), fs.readFileSync(path.join(A, "train_stations.tsv"), "utf8"));
if (process.env.RAIL_DEBUG) {
  const [a, b] = process.env.RAIL_DEBUG.split(",");
  const r = railPath(net.coords.get(a), net.coords.get(b));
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
for (const [a, b] of pairs) {
  let r = railPath(net.coords.get(a), net.coords.get(b), true);
  if (!r.ok) r = railPath(net.coords.get(a), net.coords.get(b));
  if (r.ok) out.push([a, b, r.pts.map(([la, ln]) => la.toFixed(5) + "," + ln.toFixed(5)).join(";")].join("\t"));
  else bad.push(`${a}–${b} ${(meters(net.coords.get(a), net.coords.get(b)) / 1000).toFixed(0)}km ${r.why} ${r.detour ? "돌기 " + r.detour.toFixed(2) : ""}`);
}
out.sort();
fs.writeFileSync(path.join(A, "rail_paths.tsv"), out.join("\n") + "\n");
fs.writeFileSync(path.join(ROOT, "pipeline/cache/rail_paths_rejected.txt"), bad.join("\n") + "\n");
console.log(`선로 모양 ${out.length}곳 → rail_paths.tsv (${(fs.statSync(path.join(A, "rail_paths.tsv")).size / 1024).toFixed(0)}KB), 버림 ${bad.length}곳 → pipeline/cache/rail_paths_rejected.txt`);
