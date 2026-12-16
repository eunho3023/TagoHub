// 터널 속 선로 점을 브이월드 지도 그림의 철도 선 위로 → pipeline/cache/rail_tunnels.json
// (nodes: 노드 → [위도, 경도], between: "노드A-노드B" → 두 노드 사이 [[위도, 경도]…] 25m 간격)
// 국토지리정보원 연속수치지도에는 땅 밑 철도가 없어(pipeline/build_ngii_rail.py) 터널 구간은 OpenStreetMap 선 그대로였는데,
// 브이월드 지도는 터널도 철도 점선으로 그려서 수백 m 어긋났음 (수서평택고속선 진위 근처 약 600m: KTX-산천 631, 2026-12-10).
// build_rail_paths.mjs 가 이 파일이 있으면 터널 점을 그릴 때 여기 위치로 씀 (길 찾기는 OSM 좌표 그대로).
//  - OSM 터널 선을 이어 붙인 줄마다 25m 간격 점을 찍고, 점마다 선에 수직으로 ±1km 안의 철도 색 칸을 찾음
//  - 국토지리정보원 땅 위 철도와 겹치는 칸은 뺌 (터널 옆 땅 위 철도를 잡지 않게)
//  - 줄을 따라 옆으로 비킨 거리가 매끄럽게 바뀌는 쪽을 고름 (비터비). 땅 위로 이어지는 끝은 0 에 묶음
//  - 줄의 절반 넘게 철도 칸을 찾은 줄만 씀
// 지도 그림 타일: pipeline/cache/vworld_base/15 (local.properties 의 VWORLD_KEY)
// 실행: node pipeline/build_rail_tunnels.mjs   (그 뒤 node pipeline/build_rail_paths.mjs)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const OSM = path.join(ROOT, "pipeline/cache/osm_rail.json");
const NGII = path.join(ROOT, "pipeline/cache/ngii_rail.json");
const OUT = path.join(ROOT, "pipeline/cache/rail_tunnels.json");
const CACHE = path.join(ROOT, "pipeline/cache/vworld_base");
const KEY = fs.readFileSync(path.join(ROOT, "local.properties"), "utf8").match(/^VWORLD_KEY=(.*)$/m)?.[1]?.trim();
if (!KEY) throw new Error("local.properties 에 VWORLD_KEY 가 없어요");

const Z = 15;
/** 점 간격 (m) · 옆으로 찾는 거리 (m) */
const STEP_M = 25, SEARCH_M = 1000;
/** 국토지리정보원 땅 위 철도에서 이만큼 안의 칸은 터널 선으로 보지 않음 (m) */
const SURFACE_M = 20;
/** 다른 OSM 철도 선에서 이만큼 안의 칸도 뺌 (m) */
const OTHER_M = 30;
/** 비터비: 비킨 거리 1칸 바뀔 때 · 철도 칸 없이 건너뛸 때 · 비킨 거리 1칸마다 드는 값 */
const COST_SHIFT = 1, COST_SKIP = 8, COST_OFF = 0.02;
/** 건너뛸 수 있는 점 수 (철도 선 위 글자·점선 틈) */
const MAX_SKIP = 16;
/** 줄의 이만큼 넘게 철도 칸을 찾아야 씀 */
const MIN_HIT = 0.5;

// ── 지도 좌표 (z15 픽셀) ──
const W = 256 * 2 ** Z;
const toPx = ([la, ln]) => { const r = la * Math.PI / 180; return [(ln + 180) / 360 * W, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * W]; };
const toLL = ([x, y]) => { const n = Math.PI - 2 * Math.PI * y / W; return [180 / Math.PI * Math.atan(Math.sinh(n)), x / W * 360 - 180]; };
const mPerPx = (la) => 156543.03392 * Math.cos(la * Math.PI / 180) / 2 ** Z;

// ── PNG 읽기 (팔레트·RGB·RGBA 8비트) → 철도 칸 (어두운 무채색 = 철도 점선) ──
function railMask(buf) {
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
  const m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    let r, g, b;
    if (type === 3) { const k = out[i] * 3; r = pal[k]; g = pal[k + 1]; b = pal[k + 2]; }
    else if (type === 0 || type === 4) { r = g = b = out[i * bpp]; }
    else { r = out[i * bpp]; g = out[i * bpp + 1]; b = out[i * bpp + 2]; }
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    // 검은 철도 점선만 (연회색 점선은 공사 중·없어진 철도라 잡으면 안 됨: 하동·동해선)
    m[i] = mx < 115 && mx - mn < 40 ? 1 : 0;
  }
  // 점선의 흰 칸을 메움 (둘레 2칸)
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && xx >= 0 && yy < h && xx < w) d[yy * w + xx] = 1;
    }
  }
  return d;
}

const tiles = new Map();   // "x:y" → Uint8Array | null
async function loadTile(tx, ty) {
  const f = path.join(CACHE, String(Z), `${ty}_${tx}.png`);
  let buf = fs.existsSync(f) ? fs.readFileSync(f) : null;
  for (let t = 0; !buf && t < 5; t++) {
    try {
      const r = await fetch(`https://api.vworld.kr/req/wmts/1.0.0/${KEY}/Base/${Z}/${ty}/${tx}.png`, { headers: { Referer: "https://tabolkka.pages.dev/" } });
      const b = Buffer.from(await r.arrayBuffer());
      if (r.ok && b.length > 8 && b.readUInt32BE(0) === 0x89504e47) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); buf = b; }
      else if (r.status === 404) break;
    } catch { /* 다시 */ }
    if (!buf) await new Promise((res) => setTimeout(res, 1000 * (t + 1)));
  }
  let m = null;
  try { m = buf ? railMask(buf) : null; } catch { m = null; }
  tiles.set(tx + ":" + ty, m);
}
const isRail = (x, y) => { const m = tiles.get((x >> 8) + ":" + (y >> 8)); return m ? m[(y & 255) * 256 + (x & 255)] === 1 : false; };

// ── OSM 터널 줄 ──
const osm = JSON.parse(fs.readFileSync(OSM, "utf8"));
const coord = new Map(), surfaceNode = new Set(), tw = [];
for (const w of osm.elements) {
  if (w.type !== "way" || !w.geometry || !w.nodes) continue;
  const t = w.tags || {};
  w.nodes.forEach((n, i) => coord.set(n, [w.geometry[i].lat, w.geometry[i].lon]));
  const tun = t.tunnel && t.tunnel !== "no" && !t.service;
  if (tun) tw.push(w.nodes); else for (const n of w.nodes) surfaceNode.add(n);
}
// 두 터널 선만 만나는 끝(땅 위 선 없이)은 이어 붙임
const ends = new Map();
tw.forEach((ns, i) => { for (const n of [ns[0], ns[ns.length - 1]]) { if (!ends.has(n)) ends.set(n, []); ends.get(n).push(i); } });
const joinable = (n) => !surfaceNode.has(n) && ends.get(n)?.length === 2;
const used = new Set(), chains = [];
for (let i = 0; i < tw.length; i++) {
  if (used.has(i)) continue;
  used.add(i);
  let seq = [...tw[i]];
  for (const back of [false, true]) {
    if (back) seq.reverse();
    for (;;) {
      const tail = seq[seq.length - 1];
      if (!joinable(tail)) break;
      const j = ends.get(tail).find((k) => !used.has(k));
      if (j == null) break;
      used.add(j);
      const nx = tw[j][0] === tail ? tw[j] : [...tw[j]].reverse();
      seq = seq.concat(nx.slice(1));
    }
  }
  chains.push(seq);
}

// ── 줄마다 점 찍기 ──
function samples(seq) {
  const px = seq.map((n) => toPx(coord.get(n)));
  const pts = [], at = [];   // at[i] = seq[i] 의 점 차례
  for (let i = 0; i < px.length; i++) {
    at.push(pts.length);
    pts.push(px[i]);
    if (i + 1 < px.length) {
      const [a, b] = [px[i], px[i + 1]], step = STEP_M / mPerPx(coord.get(seq[i])[0]);
      const n = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
      for (let k = 1; k < n; k++) pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
  }
  return { pts, at };
}
const work = chains.map((seq) => ({ seq, ...samples(seq) }));
// 필요한 타일 받기
const need = new Set();
for (const { seq, pts } of work) {
  const r = SEARCH_M / mPerPx(coord.get(seq[0])[0]);
  for (const [x, y] of pts) for (let ty = Math.floor((y - r) / 256); ty <= Math.floor((y + r) / 256); ty++) for (let tx = Math.floor((x - r) / 256); tx <= Math.floor((x + r) / 256); tx++) need.add(tx + ":" + ty);
}
console.log(`터널 줄 ${chains.length}개, 점 ${work.reduce((s, w) => s + w.pts.length, 0)}개, 지도 타일 ${need.size}장`);
const queue = [...need];
let got = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) {
    const [tx, ty] = queue.pop().split(":").map(Number);
    await loadTile(tx, ty);
    if (++got % 500 === 0) console.log(`  타일 ${got}/${need.size}`);
  }
}));

// ── 국토지리정보원 땅 위 철도 (터널 둘레 타일에만, 타일마다 칸) ──
const surf = new Map();   // "x:y" → Uint8Array
if (fs.existsSync(NGII)) {
  for (const l of JSON.parse(fs.readFileSync(NGII, "utf8")).lines) {
    const r = Math.ceil(SURFACE_M / mPerPx(l.pts[0][0]));
    for (let i = 1; i < l.pts.length; i++) {
      const a = toPx(l.pts[i - 1]), b = toPx(l.pts[i]);
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
      for (let k = 0; k <= n; k++) {
        const x = Math.round(a[0] + (b[0] - a[0]) * k / n), y = Math.round(a[1] + (b[1] - a[1]) * k / n);
        if (!need.has((x >> 8) + ":" + (y >> 8))) continue;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const xx = x + dx, yy = y + dy, key = (xx >> 8) + ":" + (yy >> 8);
          if (!surf.has(key)) surf.set(key, new Uint8Array(65536));
          surf.get(key)[(yy & 255) * 256 + (xx & 255)] = 1;
        }
      }
    }
  }
} else console.log("국토지리정보원 철도 자료가 없어요 (python -I pipeline/build_ngii_rail.py <폴더>): 땅 위 철도를 빼지 못함");
// ── 다른 OSM 철도 선 둘레 칸 (그 선의 그림이라 이 줄의 터널 그림이 아님: 이매역 경강선 터널이 1km 옆 수서평택고속선 그림을 잡았음) ──
// 칸마다 지나는 줄 번호+1 (땅 위 선·두 줄 넘게 지나면 -1)
const owner = new Map();
function paint(lls, id) {
  const r = Math.ceil(OTHER_M / mPerPx(lls[0][0]));
  for (let i = 1; i < lls.length; i++) {
    const a = toPx(lls[i - 1]), b = toPx(lls[i]);
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    for (let k = 0; k <= n; k++) {
      const x = Math.round(a[0] + (b[0] - a[0]) * k / n), y = Math.round(a[1] + (b[1] - a[1]) * k / n);
      if (!need.has((x >> 8) + ":" + (y >> 8))) continue;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const xx = x + dx, yy = y + dy, key = (xx >> 8) + ":" + (yy >> 8);
        if (!owner.has(key)) owner.set(key, new Int32Array(65536));
        const m = owner.get(key), j = (yy & 255) * 256 + (xx & 255);
        m[j] = m[j] === 0 || m[j] === id ? id : -1;
      }
    }
  }
}
const twSet = new Set(tw);
for (const w of osm.elements) if (w.type === "way" && w.geometry && w.nodes && !twSet.has(w.nodes)) paint(w.nodes.map((n) => coord.get(n)), -1);
work.forEach((w, i) => paint(w.seq.map((n) => coord.get(n)), i + 1));
/** [x, y] 칸이 [ci] 번째 줄 말고 다른 철도 선 둘레인지 */
const otherLine = (x, y, ci) => { const m = owner.get((x >> 8) + ":" + (y >> 8)); const v = m ? m[(y & 255) * 256 + (x & 255)] : 0; return v !== 0 && v !== ci + 1; };
const onSurface = (x, y) => { const m = surf.get((x >> 8) + ":" + (y >> 8)); return m ? m[(y & 255) * 256 + (x & 255)] === 1 : false; };

// ── 비터비 ──
function match({ seq, pts, at }, ci) {
  const mpp = mPerPx(coord.get(seq[0])[0]), R = Math.round(SEARCH_M / mpp), n = pts.length;
  const cand = [], nrm = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L;
    nrm.push([nx, ny]);
    const c = [];
    let run = null;
    for (let t = -R; t <= R + 1; t++) {
      const x = Math.round(pts[i][0] + nx * t), y = Math.round(pts[i][1] + ny * t);
      const on = t <= R && isRail(x, y) && !onSurface(x, y) && !otherLine(x, y, ci);
      if (on) { if (run == null) run = t; }
      else if (run != null) { c.push((run + t - 1) / 2); run = null; }
    }
    cand.push(c);
  }
  const pinA = surfaceNode.has(seq[0]), pinB = surfaceNode.has(seq[seq.length - 1]);
  // best[i][k]: i 번째 점에서 k 번째 후보를 고른 가장 싼 값
  const best = cand.map((c) => new Float64Array(c.length).fill(Infinity)), from = cand.map((c) => new Int32Array(c.length * 2).fill(-1));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < cand[i].length; k++) {
      const o = cand[i][k], own = Math.abs(o) * COST_OFF;
      // 처음에서 바로 (앞 점들을 건너뜀)
      let b = i * COST_SKIP + (pinA ? Math.abs(o) * COST_SHIFT : 0) + own, fj = -1, fk = -1;
      for (let j = Math.max(0, i - MAX_SKIP - 1); j < i; j++) {
        for (let l = 0; l < cand[j].length; l++) {
          const v = best[j][l] + (i - j - 1) * COST_SKIP + Math.abs(o - cand[j][l]) * COST_SHIFT + own;
          if (v < b) { b = v; fj = j; fk = l; }
        }
      }
      best[i][k] = b; from[i][2 * k] = fj; from[i][2 * k + 1] = fk;
    }
  }
  let end = n * COST_SKIP, ei = -1, ek = -1;   // 아무 것도 고르지 않음
  for (let i = 0; i < n; i++) for (let k = 0; k < cand[i].length; k++) {
    const v = best[i][k] + (n - 1 - i) * COST_SKIP + (pinB ? Math.abs(cand[i][k]) * COST_SHIFT : 0);
    if (v < end) { end = v; ei = i; ek = k; }
  }
  if (ei < 0) return null;
  const off = new Float64Array(n).fill(NaN);
  let hits = 0;
  for (let i = ei, k = ek; i >= 0;) { off[i] = cand[i][k]; hits++; const j = from[i][2 * k], l = from[i][2 * k + 1]; i = j; k = l; }
  if (hits / n <= MIN_HIT) return null;
  // 고르지 않은 점은 앞뒤 사이를 이음 (끝은 묶였으면 0, 아니면 가장 가까운 값)
  const known = [];
  for (let i = 0; i < n; i++) if (!Number.isNaN(off[i])) known.push(i);
  if (pinA && Number.isNaN(off[0])) { off[0] = 0; known.unshift(0); }
  if (pinB && Number.isNaN(off[n - 1])) { off[n - 1] = 0; known.push(n - 1); }
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(off[i])) continue;
    let p = -1, q = -1;
    for (const k of known) { if (k < i) p = k; else { q = k; break; } }
    off[i] = p < 0 ? off[q] : q < 0 ? off[p] : off[p] + (off[q] - off[p]) * (i - p) / (q - p);
  }
  const ll = (i) => toLL([pts[i][0] + nrm[i][0] * off[i], pts[i][1] + nrm[i][1] * off[i]]).map((v) => +v.toFixed(6));
  const out = [], mid = [];
  seq.forEach((id, s) => {
    const i = at[s];
    if (Math.abs(off[i]) * mpp >= 1.5) out.push([id, ll(i), off[i] * mpp]);
    // 두 점 사이 (OSM 점이 드문 긴 터널은 곧은 선이라 지도 그림의 굽은 선을 따라가게)
    if (s + 1 < seq.length && at[s + 1] - i > 1) {
      const m = [];
      for (let k = i + 1; k < at[s + 1]; k++) m.push(ll(k));
      if (m.some((_, k) => Math.abs(off[i + 1 + k]) * mpp >= 1.5)) mid.push([id + "-" + seq[s + 1], m]);
    }
  });
  return { out, mid, hit: hits / n };
}

const result = {}, between = {};
let useChains = 0, moved = 0, far = 0;
for (const [ci, w] of work.entries()) {
  const r = match(w, ci);
  if (!r) continue;
  useChains++;
  for (const [id, p, d] of r.out) { result[id] = p; moved++; if (Math.abs(d) > 100) far++; }
  for (const [k, m] of r.mid) between[k] = m;
}
fs.writeFileSync(OUT, JSON.stringify({ source: "브이월드 Base 지도 그림의 철도 선 (z15)", nodes: result, between }));
console.log(`쓴 줄 ${useChains}/${chains.length}개, 옮긴 터널 점 ${moved}개 (100m 넘게 ${far}개) → ${path.relative(ROOT, OUT)}`);
