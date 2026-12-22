// 도로 소통 선을 그림(캔버스 조각)으로 그려 저장해 두고 보여 주기 (2026-12-22 사용자 "확대하면 멈췄다가 움직이는데 그냥 저장해서 보여주면 안돼?").
// 예전엔 선 수천 개를 지도 위에 하나씩 올려 두고 확대할 때마다 모두 지우고 새로 만들어 화면이 멈췄음.
// 이제 지도 그림처럼 512px 조각마다 한 장씩 그려 두고, 확대하는 동안은 그 그림을 늘려 보여 주다가 새 그림으로 바꿈.
// 묶음 {lines: [{pts: [[위도, 경도]…], color}], width, have}: 같은 묶음 객체면 다시 계산하지 않음. have = 선이 이미 길 가운데에서 떨어진 m (sideline.js flowSide)
import { flowSide } from "./sideline.js";

const TILE = 512;
/** 칸 색인의 확대 단계 (한 칸 = 이 단계의 256px 지도 조각 하나) */
const GRID_Z = 13, GRID = 2 ** GRID_Z / 256;
/** 한 번에 그림을 그리는 시간 (ms): 넘으면 다음 화면 갱신 때 이어서 */
const BUDGET_MS = 8;

/** 위도·경도 선 → 웹 지도 좌표 (확대 0 단계의 256px 기준) [x0, y0, x1, y1, …] */
export function worldLine(pts) {
  const out = new Float64Array(pts.length * 2);
  pts.forEach((p, i) => {
    const s = Math.sin((p[0] * Math.PI) / 180);
    out[i * 2] = ((p[1] + 180) / 360) * 256;
    out[i * 2 + 1] = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256;
  });
  return out;
}

/** 묶음의 선들을 칸마다 나눠 둠 (묶음마다 한 번) → {items: [{w, color, 테두리}], cells: Map} */
const indexed = new WeakMap();
export function flowIndex(group) {
  let ix = indexed.get(group);
  if (ix) return ix;
  const items = [], cells = new Map();
  for (const l of group.lines) {
    if (l.pts.length < 2) continue;
    const w = worldLine(l.pts);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < w.length; i += 2) {
      if (w[i] < x0) x0 = w[i]; if (w[i] > x1) x1 = w[i];
      if (w[i + 1] < y0) y0 = w[i + 1]; if (w[i + 1] > y1) y1 = w[i + 1];
    }
    const k = items.push({ w, color: l.color, x0, y0, x1, y1 }) - 1;
    for (let gx = Math.floor(x0 * GRID); gx <= Math.floor(x1 * GRID); gx++) for (let gy = Math.floor(y0 * GRID); gy <= Math.floor(y1 * GRID); gy++) {
      const c = gx * 65536 + gy, a = cells.get(c);
      if (a) a.push(k); else cells.set(c, [k]);
    }
  }
  indexed.set(group, ix = { items, cells });
  return ix;
}

/** 네모(웹 지도 좌표)에 걸친 선들 */
export function flowHits(group, x0, y0, x1, y1) {
  const { items, cells } = flowIndex(group), seen = new Set();
  for (let gx = Math.floor(x0 * GRID); gx <= Math.floor(x1 * GRID); gx++) for (let gy = Math.floor(y0 * GRID); gy <= Math.floor(y1 * GRID); gy++) {
    for (const k of cells.get(gx * 65536 + gy) || []) {
      const it = items[k];
      if (it.x1 >= x0 && it.x0 <= x1 && it.y1 >= y0 && it.y0 <= y1) seen.add(k);
    }
  }
  return [...seen].map((k) => items[k]);
}

/** 웹 지도 좌표 선 → 화면 점 [x, y, …]: 1px 안 되는 꼭짓점은 빼고, 진행 방향 오른쪽으로 d px (sideline.js offsetRight 와 같은 규칙) */
export function screenLine(w, scale, ox, oy, d) {
  const p = [];
  const n = w.length;
  for (let i = 0; i < n; i += 2) {
    const x = w[i] * scale - ox, y = w[i + 1] * scale - oy, k = p.length;
    if (k && Math.hypot(x - p[k - 2], y - p[k - 1]) < 1) {
      if (i < n - 2) continue;
      if (k > 2) { p[k - 2] = x; p[k - 1] = y; continue; }   // 끝점은 꼭 남김
    }
    p.push(x, y);
  }
  if (!(d > 0)) return p;
  const m = p.length / 2, nx = [], ny = [];
  for (let i = 0; i < m - 1; i++) {
    const dx = p[i * 2 + 2] - p[i * 2], dy = p[i * 2 + 3] - p[i * 2 + 1], len = Math.hypot(dx, dy) || 1;
    nx.push(-dy / len); ny.push(dx / len);   // 화면은 y 가 아래로
  }
  const out = [];
  for (let i = 0; i < m; i++) {
    const a = Math.max(0, i - 1), b = Math.min(m - 2, i);
    let mx = nx[a] + nx[b], my = ny[a] + ny[b];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-3) { mx = nx[b]; my = ny[b]; } else { mx /= ml; my /= ml; }
    const r = d / Math.max(0.5, mx * nx[b] + my * ny[b]);
    out.push(p[i * 2] + mx * r, p[i * 2 + 1] + my * r);
  }
  return out;
}

/** 조각 하나 그리기. [x],[y] 는 512px 조각 번호 */
export function paintTile(ctx, groups, x, y, z, dpr = 1) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, TILE * dpr, TILE * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = ctx.lineJoin = "round";
  const scale = 2 ** z, ox = x * TILE, oy = y * TILE;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (oy + TILE / 2)) / (256 * scale)))) * 180) / Math.PI;
  const mpp = (156543.03 * Math.cos((lat * Math.PI) / 180)) / scale;
  for (const g of groups) {
    const d = flowSide(z, g.have) / mpp, pad = g.width + d * 2 + 1;
    const by = new Map();
    for (const it of flowHits(g, (ox - pad) / scale, (oy - pad) / scale, (ox + TILE + pad) / scale, (oy + TILE + pad) / scale)) (by.get(it.color) || by.set(it.color, []).get(it.color)).push(it);
    ctx.lineWidth = g.width;
    for (const [color, its] of by) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const it of its) {
        const p = screenLine(it.w, scale, ox, oy, d);
        ctx.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      }
      ctx.stroke();
    }
  }
}

/** Leaflet 지도에 소통 그림 층을 붙임 → (묶음들) => 그림. 바뀐 묶음이 없으면 아무 일도 안 함 */
export function flowCanvas(L, map) {
  const pane = map.createPane("flow");
  pane.style.zIndex = 350;   // 지도 그림(200) 위, 노선 선(400)·점 아래
  pane.style.pointerEvents = "none";
  let groups = [], jobs = new Map(), asked = false;
  const run = () => {
    asked = false;
    const end = performance.now() + BUDGET_MS;
    for (const [el, job] of jobs) {
      jobs.delete(el);
      if (job.gone) continue;
      paintTile(el.getContext("2d"), groups, job.x, job.y, job.z, job.dpr);
      if (job.done) { const f = job.done; job.done = null; f(null, el); }
      if (performance.now() > end) break;
    }
    if (jobs.size) ask();
  };
  const ask = () => {
    if (asked) return;
    asked = true;
    // 숨은 화면에서는 requestAnimationFrame 이 멈춤
    if (document.hidden) setTimeout(run, 0); else requestAnimationFrame(run);
  };
  const tiles = new Map();   // 캔버스 → 조각 정보
  const Layer = L.GridLayer.extend({
    createTile(c, done) {
      const el = document.createElement("canvas"), dpr = Math.min(2, window.devicePixelRatio || 1);
      el.width = el.height = TILE * dpr;
      const job = { x: c.x, y: c.y, z: c.z, dpr, done };
      tiles.set(el, job); jobs.set(el, job);
      ask();
      return el;
    },
  });
  const layer = new Layer({ pane: "flow", tileSize: TILE, updateWhenZooming: false, updateWhenIdle: false, keepBuffer: 1 });
  layer.on("tileunload", (e) => { const t = tiles.get(e.tile); if (t) t.gone = true; tiles.delete(e.tile); jobs.delete(e.tile); });
  return (next) => {
    if (next.length === groups.length && next.every((g, i) => g === groups[i])) return;
    groups = next;
    if (!groups.length) { map.removeLayer(layer); return; }
    if (!map.hasLayer(layer)) { layer.addTo(map); return; }
    // 이미 있는 그림 위에 다시 그림 (지웠다 새로 만들지 않아 깜빡이지 않음)
    for (const [el, t] of tiles) jobs.set(el, t);
    ask();
  };
}
