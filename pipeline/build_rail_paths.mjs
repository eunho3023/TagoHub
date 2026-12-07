// 기차 정차역 사이 선로 모양 → app/src/main/assets/rail_paths.tsv
// 타볼까 지도 그림(브이월드 Base 타일, 웹·앱 지도와 같은 그림)에 그려진 철도 선(검은·흰 점선, KTX 는 굵게)을 따라
// 역 사이 길을 찾는다. 브이월드는 철도 선을 벡터 자료로 주지 않아서 그림에서 읽는다 (2026-12-07).
//  - 시간표(train_timetable.tsv)에서 이어 서는 두 역마다: 두 역을 감싼 지도 그림을 받아, 철도 색(어두운 회색·검정) 칸은 싸고
//    나머지는 비싸게 둔 격자에서 가장 싼 길 → 단순화 → 위경도
//  - 결과가 철도 칸을 충분히 지나지 않거나 너무 돌면 버림 (앱·웹은 그 구간을 예전처럼 역을 이어 그림)
// 형식: 역A \t 역B \t 위도,경도;위도,경도;…  (A→B 차례. B→A 는 거꾸로 씀. 역 이름은 railtrains.js trainNorm 으로 맞춘 이름)
// 타일은 pipeline/cache/vworld_base 에 보관 (다시 돌릴 때 받지 않음). 실행: node pipeline/build_rail_paths.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { railNet, meters } from "../server/tago-proxy/site/js/railtrains.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const A = path.join(ROOT, "app/src/main/assets");
const CACHE = path.join(ROOT, "pipeline/cache/vworld_base");
const KEY = fs.readFileSync(path.join(ROOT, "local.properties"), "utf8").match(/^VWORLD_KEY=(.*)$/m)?.[1]?.trim();
if (!KEY) throw new Error("local.properties 에 VWORLD_KEY 가 없어요");

/** 칸 종류(0 그 밖, 1 노선 색, 2 연회색 철도, 3 검은 철도)별 비용. 철도를 노선 색 선(도시철도·경전철)·도로보다 먼저 고름 */
const COST_RAIL = 1;
const COST = [12, 4, 1.5, COST_RAIL];
/** 길이 철도 칸을 이만큼 넘게 지나야 씀 */
const MIN_RAIL_SHARE = 0.55;
/** 길 길이가 직선의 이만큼을 넘으면 버림 */
const MAX_DETOUR = 1.4;

// ── PNG 읽기 (팔레트·RGB·RGBA 8비트) ──
function decodePng(buf) {
  let pos = 8, w = 0, h = 0, type = 0, depth = 0, pal = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString("ascii", pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; }
    else if (name === "PLTE") pal = data;
    else if (name === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  if (depth !== 8) throw new Error("PNG depth " + depth);
  const bpp = type === 3 ? 1 : type === 2 ? 3 : type === 6 ? 4 : type === 0 ? 1 : type === 4 ? 2 : 0;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i], a = i >= bpp ? out[dst + i - bpp] : 0, b = y ? out[dst - stride + i] : 0, c = y && i >= bpp ? out[dst - stride + i - bpp] : 0;
      let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      out[dst + i] = v & 255;
    }
  }
  // 칸마다 철도 색인지 (어두운 무채색)
  const rail = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    let r, g, b;
    if (type === 3) { const k = out[i] * 3; r = pal[k]; g = pal[k + 1]; b = pal[k + 2]; }
    else if (type === 0 || type === 4) { r = g = b = out[i * bpp]; }
    else { r = out[i * bpp]; g = out[i * bpp + 1]; b = out[i * bpp + 2]; }
    rail[i] = isRail(r, g, b);
  }
  return { w, h, rail: dilate(rail, w, h) };
}

/**
 * 철도 색: 일반 철도·고속철도는 어두운 무채색(검은·흰 점선), 수도권 등 전철이 다니는 구간은 노선 색(1호선 파랑, 경의중앙선 청록 …)
 * 으로 그려진다. 진한 색 선을 철도로 보되 도로(노랑·주황, 밝음)·물(밝은 파랑)은 뺀다.
 */
function isRail(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx - mn;
  if (mx < 115 && sat < 40) return 3;
  // 시골 구간은 철도를 연회색(184,184,184)·흰 점선으로 그림. 도로 테두리는 누런 기가 있어 다름 (전라선 괴목, 2026-12-07)
  if (sat <= 3 && mx >= 170 && mx <= 192) return 2;
  if (sat < 60 || mx > 235) return 0;
  if (r > 200 && g > 150 && b < 170) return 0;              // 노란 도로
  if (b > 190 && mn > 110) return 0;                         // 밝은 물줄기
  return 1;
}

/** 점선의 흰 칸·얇은 틈을 메움 (둘레 2칸 안에 철도 칸이 있으면 철도) */
function dilate(m, w, h) {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && xx >= 0 && yy < h && xx < w && out[yy * w + xx] < m[y * w + x]) out[yy * w + xx] = m[y * w + x];
    }
  }
  return out;
}

// ── 타일 ──
const tileX = (lng, z) => (lng + 180) / 360 * 2 ** z;
const tileY = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z; };
const lngOf = (x, z) => x / 2 ** z * 360 - 180;
const latOf = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };

const tileMemo = new Map();
async function tile(z, y, x) {
  const k = `${z}/${y}/${x}`;
  if (tileMemo.has(k)) return tileMemo.get(k);
  const f = path.join(CACHE, String(z), `${y}_${x}.png`);
  let buf = fs.existsSync(f) ? fs.readFileSync(f) : null;
  for (let t = 0; !buf && t < 4; t++) {
    try {
      const r = await fetch(`https://api.vworld.kr/req/wmts/1.0.0/${KEY}/Base/${z}/${y}/${x}.png`, { headers: { Referer: "https://tabolkka.pages.dev/" } });
      const b = Buffer.from(await r.arrayBuffer());
      if (r.ok && b.readUInt32BE(0) === 0x89504e47) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); buf = b; }
      else if (r.status === 404) break;
    } catch (e) { /* 다시 */ }
    if (!buf) await new Promise((res) => setTimeout(res, 1000 * (t + 1)));
  }
  let v = null;
  try { v = buf ? decodePng(buf) : null; } catch (e) { v = null; }
  if (tileMemo.size > 3000) tileMemo.clear();
  tileMemo.set(k, v);
  return v;
}

// ── 격자에서 가장 싼 길 ──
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

async function railPath(a, b) {
  const km = meters(a, b) / 1000;
  // 격자가 너무 커지지 않게 거리에 따라 축척 (z13 ≈ 15m, z12 ≈ 30m, z11 ≈ 60m 한 칸)
  const z = km <= 35 ? 13 : km <= 90 ? 12 : 11;
  const margin = Math.max(3, km * 0.3) / 111;
  const s = Math.min(a[0], b[0]) - margin, n = Math.max(a[0], b[0]) + margin;
  const wl = Math.min(a[1], b[1]) - margin * 1.25, el = Math.max(a[1], b[1]) + margin * 1.25;
  const x0 = Math.floor(tileX(wl, z) * 256), x1 = Math.ceil(tileX(el, z) * 256), y0 = Math.floor(tileY(n, z) * 256), y1 = Math.ceil(tileY(s, z) * 256);
  const W = x1 - x0, H = y1 - y0;
  const rail = new Uint8Array(W * H);
  let missing = 0;
  for (let ty = y0 >> 8; ty <= (y1 - 1) >> 8; ty++) for (let tx = x0 >> 8; tx <= (x1 - 1) >> 8; tx++) {
    const t = await tile(z, ty, tx);
    if (!t) { missing++; continue; }
    for (let py = 0; py < 256; py++) {
      const gy = ty * 256 + py - y0;
      if (gy < 0 || gy >= H) continue;
      for (let px = 0; px < 256; px++) {
        const gx = tx * 256 + px - x0;
        if (gx >= 0 && gx < W) rail[gy * W + gx] = t.rail[py * 256 + px];
      }
    }
  }
  const pix = (p) => [Math.min(W - 1, Math.max(0, Math.round(tileX(p[1], z) * 256 - x0))), Math.min(H - 1, Math.max(0, Math.round(tileY(p[0], z) * 256 - y0)))];
  // 역 점이 철도 선에서 조금 떨어져 있으면 동네 길을 돌아 역 점까지 가므로, 600m 안의 가장 가까운 철도 칸에서 시작·끝
  const mpp = 40075016 * Math.cos(a[0] * Math.PI / 180) / 2 ** (z + 8);
  // 검은 철도 칸이 있으면 그쪽 (역 옆 도시철도 색 선에 붙지 않게), 없으면 노선 색 칸
  const snap = ([x, y]) => {
    const R = Math.round(600 / mpp);
    const best = [null, null, null, null], bd = [Infinity, Infinity, Infinity, Infinity];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = x + dx, yy = y + dy, d = dx * dx + dy * dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H || d > R * R) continue;
      const k = rail[yy * W + xx];
      if (k && d < bd[k]) { bd[k] = d; best[k] = [xx, yy]; }
    }
    return best[3] || best[2] || best[1] || [x, y];
  };
  const [sx, sy] = snap(pix(a)), [ex, ey] = snap(pix(b));
  const dist = new Float32Array(W * H).fill(Infinity), prev = new Int32Array(W * H).fill(-1);
  const start = sy * W + sx, end = ey * W + ex;
  const heap = new Heap();
  dist[start] = 0; heap.push(0, start);
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], DL = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
  // 남은 거리 어림 (A*): 철도 칸 비용 × 직선 칸 수
  const h = (i) => Math.hypot(i % W - ex, ((i / W) | 0) - ey) * COST_RAIL;
  const g = new Float32Array(W * H).fill(Infinity); g[start] = 0;
  while (heap.size) {
    const u = heap.pop();
    if (u === end) break;
    if (dist[u] === -1) continue;
    dist[u] = -1;
    const ux = u % W, uy = (u / W) | 0;
    for (let d = 0; d < 8; d++) {
      const vx = ux + DX[d], vy = uy + DY[d];
      if (vx < 0 || vy < 0 || vx >= W || vy >= H) continue;
      const v = vy * W + vx;
      if (dist[v] === -1) continue;
      const ng = g[u] + DL[d] * COST[rail[v]];
      if (ng < g[v]) { g[v] = ng; prev[v] = u; heap.push(ng + h(v), v); }
    }
  }
  if (prev[end] < 0 && end !== start) return { ok: false, why: "길 없음" };
  const cells = [];
  for (let i = end; i !== -1; i = i === start ? -1 : prev[i]) cells.push(i);
  cells.reverse();
  const onRail = cells.filter((i) => rail[i]).length / cells.length;
  // 철도가 아닌 칸이 400m 넘게 이어지면(지하·터널처럼 지도에 선로가 없는 곳) 도로를 따라 꺾지 않게 그 양 끝만 곧게 이음
  const gap = Math.round(400 / mpp);
  const keep = [];
  for (let k = 0; k < cells.length;) {
    if (rail[cells[k]]) { keep.push(cells[k]); k++; continue; }
    let e = k;
    while (e < cells.length && !rail[cells[e]]) e++;
    if (e - k > gap) keep.push(cells[k], cells[e - 1]);
    else for (let q = k; q < e; q++) keep.push(cells[q]);
    k = e;
  }
  const px = keep.map((i) => [i % W, (i / W) | 0]);
  const simple = simplify(px, 2);
  const pts = simple.map(([x, y]) => [latOf((y + y0 + 0.5) / 256, z), lngOf((x + x0 + 0.5) / 256, z)]);
  pts[0] = a; pts[pts.length - 1] = b;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += meters(pts[i - 1], pts[i]);
  const detour = len / Math.max(1, meters(a, b));
  // 거의 다 진짜 철도(검은·연회색) 위로 가면 산악 구간처럼 많이 굽어도 씀 (태백선·영동선 등은 실제로 많이 돎)
  const onTrack = cells.filter((i) => rail[i] >= 2).length / cells.length;
  const ok = (onRail >= MIN_RAIL_SHARE && detour <= MAX_DETOUR) || (onTrack >= 0.85 && detour <= 1.9);
  return { ok: ok && missing === 0, onRail, onTrack, detour, z, pts, why: missing ? `타일 ${missing}개 못 받음` : "" };
}

/** 더글러스-포이커 단순화 (칸 단위) */
function simplify(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = p[i], [bx, by] = p[j], L = Math.hypot(bx - ax, by - ay) || 1;
    let far = -1, fd = tol;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((bx - ax) * (ay - p[k][1]) - (ax - p[k][0]) * (by - ay)) / L; if (d > fd) { fd = d; far = k; } }
    if (far > 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
  }
  return p.filter((_, i) => keep[i]);
}

const net = railNet(fs.readFileSync(path.join(A, "train_timetable.tsv"), "utf8"), fs.readFileSync(path.join(A, "train_stations.tsv"), "utf8"));
const pairs = [];
const seen = new Set();
for (const [a, m] of net.graph) for (const b of m.keys()) {
  const k = a < b ? a + "\t" + b : b + "\t" + a;
  if (!seen.has(k)) { seen.add(k); pairs.push(k.split("\t")); }
}
pairs.sort((p, q) => meters(net.coords.get(p[0]), net.coords.get(p[1])) - meters(net.coords.get(q[0]), net.coords.get(q[1])));
console.log(`역 사이 ${pairs.length}곳`);
// 살펴보기: RAIL_DEBUG="대전,옥천" 이면 그 구간만 계산해 결과를 보여 주고 파일은 쓰지 않음
if (process.env.RAIL_DEBUG) {
  const [a, b] = process.env.RAIL_DEBUG.split(",");
  const r = await railPath(net.coords.get(a), net.coords.get(b));
  console.log(JSON.stringify({ ok: r.ok, onRail: r.onRail, onTrack: r.onTrack, detour: r.detour, z: r.z, pts: r.pts?.map((p) => p.map((v) => +v.toFixed(5))) }));
  process.exit(0);
}
const out = [], bad = [];
let done = 0;
for (const [a, b] of pairs) {
  const r = await railPath(net.coords.get(a), net.coords.get(b));
  done++;
  if (r.ok) out.push([a, b, r.pts.map(([la, ln]) => la.toFixed(5) + "," + ln.toFixed(5)).join(";")].join("\t"));
  else bad.push(`${a}–${b} ${(meters(net.coords.get(a), net.coords.get(b)) / 1000).toFixed(0)}km 철도칸 ${((r.onRail || 0) * 100).toFixed(0)}% 돌기 ${(r.detour || 0).toFixed(2)} ${r.why || ""}`);
  if (done % 25 === 0) console.log(`  ${done}/${pairs.length} (쓸 수 있음 ${out.length})`);
}
out.sort();
fs.writeFileSync(path.join(A, "rail_paths.tsv"), out.join("\n") + "\n");
fs.writeFileSync(path.join(ROOT, "pipeline/cache/rail_paths_rejected.txt"), bad.join("\n") + "\n");
console.log(`선로 모양 ${out.length}곳 → rail_paths.tsv (${(fs.statSync(path.join(A, "rail_paths.tsv")).size / 1024).toFixed(0)}KB), 버림 ${bad.length}곳 → pipeline/cache/rail_paths_rejected.txt`);
