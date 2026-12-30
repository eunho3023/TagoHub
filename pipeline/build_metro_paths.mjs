// 도시철도(부산·대구·대전·광주 지하철, 부산김해경전철) 역 사이 선로 모양 → app/src/main/assets/metro_paths.tsv
// 지도 레이어의 시간표 열차(metro_trains.tsv)가 역을 직선으로 잇지 않고, 지도에 노선 색으로 그려진 선로를 따라가게.
// OpenStreetMap railway=subway·light_rail·monorail 선으로 망을 만들어 이어 서는 두 역 사이를 선로 위로만 잇는다.
//  - 차량기지·곁가지 선은 4배로 쳐서 본선으로만 다니게
//  - 역은 400m 안의 선로 점에 붙임 (가까울수록 쌈)
//  - 길이가 직선의 2.5배를 넘으면 버림 (그 구간은 예전처럼 직선)
// 형식: 노선열쇠(운영기관:노선) \t 역코드A \t 역코드B \t 위도,경도;…  (A→B 차례, B→A 는 거꾸로 씀)
// 자료: pipeline/cache/osm_metro.json (없으면 Overpass 에서 받음, © OpenStreetMap 기여자, ODbL)
// 실행: node pipeline/build_metro_paths.mjs
import fs from "node:fs";
import path from "node:path";
import { metroData, meters } from "../server/tago-proxy/site/js/railtrains.js";
import { unspike } from "./unspike.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const A = path.join(ROOT, "app/src/main/assets");
const OSM = path.join(ROOT, "pipeline/cache/osm_metro.json"), OSM_BS = path.join(ROOT, "pipeline/cache/osm_metro_busan.json");
const SNAP_M = 400, MAX_DETOUR = 2.5, SIMPLIFY_M = 4;

for (const [file, boxes] of [
  // 광주, 대구, 대전, 부산김해
  [OSM, ["35.05,126.7,35.25,127.0", "35.7,128.35,36.0,128.8", "36.25,127.25,36.45,127.5", "35.13,128.8,35.3,129.0"]],
  [OSM_BS, ["35.0,128.9,35.42,129.25"]],   // 부산 1~4호선 (2026-12-30)
]) {
  if (fs.existsSync(file)) continue;
  console.log("OpenStreetMap 도시철도 선 받는 중...");
  const sel = 'way["railway"~"^(subway|light_rail|monorail)$"]';
  const q = `[out:json][timeout:250];(${boxes.map((b) => `${sel}(${b});`).join("")});out geom;`;
  const r = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "tagohub-pipeline/1.0" } });
  if (!r.ok) throw new Error("Overpass " + r.status);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

const seen = new Set(), osm = { elements: [OSM, OSM_BS].flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")).elements).filter((e) => !seen.has(e.id) && seen.add(e.id)) };
const coord = new Map(), adj = new Map();
const link = (a, b, d) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, d]); };
for (const w of osm.elements) {
  if (w.type !== "way" || !w.geometry || !w.nodes) continue;
  const t = w.tags || {};
  if (/시험선|모노레일/.test(t.name || "") && !/도시철도/.test(t.name || "")) continue;   // 경량전철 시험선·무등산 모노레일
  const w8 = t.service && t.service !== "crossover" ? 4 : 1;
  for (let i = 0; i < w.nodes.length; i++) {
    coord.set(w.nodes[i], [w.geometry[i].lat, w.geometry[i].lon]);
    if (i) { const d = meters(coord.get(w.nodes[i - 1]), coord.get(w.nodes[i])) * w8; link(w.nodes[i - 1], w.nodes[i], d); link(w.nodes[i], w.nodes[i - 1], d); }
  }
}
const CELL = 0.005, grid = new Map();
for (const [n, [la, ln]] of coord) { const k = Math.floor(la / CELL) + ":" + Math.floor(ln / CELL); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n); }
function near(p) {
  const out = [], ci = Math.floor(p[0] / CELL), cj = Math.floor(p[1] / CELL);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++)
    for (const n of grid.get(i + ":" + j) || []) { const d = meters(p, coord.get(n)); if (d <= SNAP_M) out.push([n, d]); }
  return out;
}

/** 다익스트라 (짧은 구간이라 단순하게) */
function railPath(a, b) {
  const straight = meters(a, b), from = near(a), to = new Map(near(b));
  if (!from.length || !to.size) return { ok: false, why: "역 근처 선로 없음" };
  const g = new Map(), prev = new Map(), done = new Set(), q = [];
  for (const [n, d] of from) { g.set(n, d * 3); q.push([d * 3, n]); }
  const limit = straight * MAX_DETOUR * 4 + SNAP_M * 6;
  let best = null, bestCost = Infinity;
  while (q.length) {
    let bi = 0; for (let i = 1; i < q.length; i++) if (q[i][0] < q[bi][0]) bi = i;
    const [gu, u] = q[bi]; q[bi] = q[q.length - 1]; q.pop();
    if (done.has(u)) continue;
    done.add(u);
    if (gu >= bestCost || gu > limit) break;
    if (to.has(u)) { const c = gu + to.get(u) * 3; if (c < bestCost) { bestCost = c; best = u; } }
    for (const [v, d] of adj.get(u) || []) { const ng = gu + d; if (ng < (g.get(v) ?? Infinity)) { g.set(v, ng); prev.set(v, u); q.push([ng, v]); } }
  }
  if (best == null) return { ok: false, why: "선로로 이어지지 않음" };
  const nodes = [best];
  while (prev.has(nodes[nodes.length - 1])) nodes.push(prev.get(nodes[nodes.length - 1]));
  nodes.reverse();
  const pts = [a, ...simplify(nodes.map((n) => coord.get(n)), SIMPLIFY_M), b];
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += meters(pts[i - 1], pts[i]);
  const detour = len / Math.max(1, straight);
  return { ok: detour <= MAX_DETOUR, pts, detour, why: "너무 돎" };
}

function simplify(p, tol) {
  if (p.length < 3) return p;
  const lat0 = p[0][0] * Math.PI / 180, xy = p.map(([la, ln]) => [ln * 111320 * Math.cos(lat0), la * 110540]);
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop(), [ax, ay] = xy[i], [bx, by] = xy[j], L = Math.hypot(bx - ax, by - ay) || 1;
    let far = -1, fd = tol;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((bx - ax) * (ay - xy[k][1]) - (ax - xy[k][0]) * (by - ay)) / L; if (d > fd) { fd = d; far = k; } }
    if (far > 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
  }
  return p.filter((_, i) => keep[i]);
}

const data = metroData(fs.readFileSync(path.join(A, "metro_trains.tsv"), "utf8"));
const pairs = new Map();
for (const list of Object.values(data.trains)) for (const t of list) for (let i = 1; i < t.stops.length; i++) {
  const [x, y] = [t.stops[i - 1].code, t.stops[i].code].sort();
  pairs.set(`${t.key}\t${x}\t${y}`, [t.key, x, y]);
}
const out = [], bad = [];
for (const [key, x, y] of pairs.values()) {
  const s = data.stations.get(key + ":" + x), e = data.stations.get(key + ":" + y);
  if (!s || !e) continue;
  const r = railPath([s.lat, s.lng], [e.lat, e.lng]);
  // 역을 지나쳤다 되돌아오는 곳은 잘라 냄 (pipeline/unspike.mjs)
  if (r.ok) out.push([key, x, y, unspike(unspike(r.pts).map(([la, ln]) => [+la.toFixed(5), +ln.toFixed(5)])).map(([la, ln]) => la.toFixed(5) + "," + ln.toFixed(5)).join(";")].join("\t"));
  else bad.push(`${key} ${s.name}–${e.name} ${r.why}${r.detour ? " " + r.detour.toFixed(2) : ""}`);
}
out.sort();
fs.writeFileSync(path.join(A, "metro_paths.tsv"), out.join("\n") + "\n");
console.log(`도시철도 역 사이 ${pairs.size}곳 중 ${out.length}곳 선로 모양 → metro_paths.tsv (${(fs.statSync(path.join(A, "metro_paths.tsv")).size / 1024).toFixed(0)}KB)`);
if (bad.length) console.log("버림:\n" + bad.join("\n"));
