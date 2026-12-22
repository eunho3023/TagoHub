// 고속도로 소통 (한국도로공사 실시간 구간 소통, 서버 /w/ex/flow): 이웃한 차량 검지기 사이를 고속도로 위의 선
// (data/files/ex_flow_paths.json, pipeline/ex_flow_paths.py — 앱 RoadLinkIndex.highwayPath 와 같은 방법)으로 잇고,
// 선을 길이로 반 나눠 앞뒤 검지기의 소통 등급 색으로 (초록 원활 · 주황 서행 · 빨강 정체). 사용자 요청 2026-12-08
import { getJson, cachedText } from "./core.js";
import { decodePolyline } from "./busdata.js";

/** 이 확대부터 그림 (전국을 볼 때는 선이 너무 많음) */
export const EXFLOW_ZOOM = 9;
/** 0: 자료 없음 (회색, 4km 안에 자료 있는 검지기가 없는 곳 — 익산장수선처럼 검지기가 줄줄이 자료를 안 보내는 곳이 빈 채로 보였음) */
export const EXFLOW_COLORS = { 0: "#9ca3af", 1: "#16a34a", 2: "#f59e0b", 3: "#dc2626" };
/** 이웃 검지기가 이보다 멀면 잇지 않음 / 고속도로 위로 못 이은 쌍은 이보다 가까울 때만 직선 (먼 직선은 산을 가로질렀음) */
const MAX_GAP_M = 6000, STRAIGHT_MAX_M = 1500;
/** 소통 자료가 없는 검지기(분기점·영업소 곁에 많음, 남원 언저리 62개 중 26개)는 같은 줄에서 이 거리 안 가장 가까운 검지기 등급으로 (없으면 그 칸만 비움) */
export const FILL_M = 4000;

/** 이웃 쌍 줄 하나 → {검지기: 등급}. 자료 없는 검지기는 줄을 따라 앞뒤 FILL_M 안 자료 있는 검지기 등급(둘이면 나은 것), 없으면 0 */
export function chainGrades(vds, pairs, flow) {
  // 6km 넘게 떨어진 곳은 쌍이 끊겨 있음 → 검지기를 차례대로 모아 거리로 잼 (끊긴 곳은 6km 넘어 채우지 않음)
  const ids = [];
  for (const [a, b] of pairs) { if (ids[ids.length - 1] !== a) ids.push(a); ids.push(b); }
  const at = [0];
  for (let i = 1; i < ids.length; i++) at.push(at[i - 1] + meters(vds[ids[i - 1]], vds[ids[i]]));
  const own = ids.map((id) => (flow[id] && flow[id][0]) || 0);
  const out = {};
  ids.forEach((id, i) => {
    if (own[i]) { out[id] = own[i]; return; }
    // 앞뒤로 FILL_M 안 가장 가까운 자료 있는 검지기 하나씩, 둘 다 있으면 나은 등급 (한쪽 정체가 모르는 4km 를 빨갛게 번지지 않게)
    let before = 0, after = 0;
    for (let j = i - 1; j >= 0 && at[i] - at[j] <= FILL_M; j--) if (own[j]) { before = own[j]; break; }
    for (let j = i + 1; j < ids.length && at[j] - at[i] <= FILL_M; j++) if (own[j]) { after = own[j]; break; }
    out[id] = before && after ? Math.min(before, after) : before || after;
  });
  return out;
}

export function meters(a, b) {
  const kx = 111000 * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * kx);
}

/** 선을 길이로 반 나눔 → [앞 반, 뒤 반] (가운데 점을 둘 다 가짐) */
export function splitHalf(pts) {
  if (pts.length < 2) return [pts, pts];
  const seg = [];
  for (let i = 0; i < pts.length - 1; i++) seg.push(meters(pts[i], pts[i + 1]));
  let left = seg.reduce((s, x) => s + x, 0) / 2;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(1, Math.max(0, left / seg[i])) : 0;
      const mid = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
      return [[...pts.slice(0, i + 1), mid], [mid, ...pts.slice(i + 1)]];
    }
    left -= seg[i];
  }
  return [pts, pts];
}

/** 검지기 위치 {id: [위도, 경도]} → 노선·방향(번호 뒤 5자리를 뺀 앞)마다 순번대로 이웃한 쌍 (6km 안) */
export function neighbourChains(vds) {
  const by = new Map();
  for (const id of Object.keys(vds).sort()) {
    const k = id.slice(0, -5);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(id);
  }
  const chains = [];
  for (const ids of by.values()) {
    const pairs = [];
    for (let i = 0; i + 1 < ids.length; i++) {
      const a = vds[ids[i]], b = vds[ids[i + 1]];
      if (a && b && meters(a, b) <= MAX_GAP_M) pairs.push([ids[i], ids[i + 1]]);
    }
    if (pairs.length) chains.push(pairs);
  }
  return chains;
}

/**
 * 그릴 선 [{pts, grade, back}]: 화면 [box] {s,n,w,e} 에 걸친 쌍만. 같은 등급으로 이어지는 반 구간은 한 선으로.
 * back: 기점 방향(번호 7번째 글자 S) — 진행 방향이 번호 반대라 선을 뒤집어 둠 (오른쪽으로 비키면 상·하행이 나란히)
 * [line(a, b)]: 두 검지기 사이 선 (모양 파일), 없으면 null
 */
export function flowSegments(vds, chains, flow, box, line) {
  const out = [];
  // 소통 자료를 아예 못 받았으면(빈 답) 전국을 회색으로 칠하지 않음
  if (!flow || !Object.keys(flow).length) return out;
  const hit = (p, q) => Math.max(p[0], q[0]) >= box.s && Math.min(p[0], q[0]) <= box.n && Math.max(p[1], q[1]) >= box.w && Math.min(p[1], q[1]) <= box.e;
  for (const pairs of chains) {
    const grade = chainGrades(vds, pairs, flow);
    let cur = null;
    const flush = () => { if (cur && cur.pts.length >= 2) out.push(cur); cur = null; };
    const add = (g, pts, back) => {
      const last = cur && cur.pts[cur.pts.length - 1];
      if (cur && cur.grade === g && Math.abs(last[0] - pts[0][0]) < 1e-6 && Math.abs(last[1] - pts[0][1]) < 1e-6) { cur.pts.push(...pts.slice(1)); return; }
      flush();
      cur = { pts: pts.slice(), grade: g, back };
    };
    for (const [a, b] of pairs) {
      const pa = [vds[a][0], vds[a][1]], pb = [vds[b][0], vds[b][1]];
      if (!hit(pa, pb)) { flush(); continue; }
      let pts = line(a, b);
      if (!pts) {
        if (meters(pa, pb) > STRAIGHT_MAX_M) { flush(); continue; }
        pts = [pa, pb];
      }
      const [h1, h2] = splitHalf(pts);
      const back = a.charAt(6) === "S";
      add(grade[a], h1, back);
      add(grade[b], h2, back);
    }
    flush();
  }
  for (const s of out) if (s.back) s.pts.reverse();
  return out;
}

// ── 받기 ──
let shapeP = null, vdsP = null, chains = null;
const decoded = new Map();
/** 검지기 위치·이웃 쌍·선 모양 (한 번만) */
export async function exflowStatic() {
  if (!vdsP) vdsP = cachedText("data/files/ex_vds.json").then(JSON.parse).catch(() => { vdsP = null; return {}; });
  if (!shapeP) shapeP = cachedText("data/files/ex_flow_paths.json").then(JSON.parse).catch(() => { shapeP = null; return {}; });
  const [vds, shapes] = await Promise.all([vdsP, shapeP]);
  if (!chains && Object.keys(vds).length) chains = neighbourChains(vds);
  const line = (a, b) => {
    const k = a + ">" + b;
    if (!decoded.has(k)) decoded.set(k, shapes[k] ? decodePolyline(shapes[k], 5) : null);
    return decoded.get(k);
  };
  return { vds, chains: chains || [], line };
}
/** 지금 소통 (서버 2분 저장): 국가교통정보센터 {t, s: {링크: 시속}, src: "its"}, 못 받으면 한국도로공사 {t, v: {검지기: [등급, 속도, 구간]}, z} */
export const exflowNow = () => getJson("w/ex/flow");

// ── 국가교통정보센터 소통 (2026-12-18) ──
// 한국도로공사 실시간 소통이 12-08 부터 16건에서 멈춰 대부분 회색이 됐음 → 국가교통정보센터 소통(표준노드링크 링크마다 시속)으로.
// 서버 /w/ex/flow 가 {t, s: {링크 번호: 시속}, src: "its"} 를 주면, 고속국도·도시고속 링크 모양(data/files/ex_links.json,
// pipeline/build_ex_links.py)에 속도 색을 칠함. 링크는 한 방향씩이라 상·하행이 따로 그려짐.

// ── 오래된 소통 지우기 (2026-12-22 사용자 "오래된 교통정보 지우기", 앱 data/FlowAge.kt 와 같게) ──
/** 측정한 지 이보다 오래된 소통은 색을 칠하지 않음 (평소 3~8분 늦게 옴) */
export const FLOW_OLD_MS = 20 * 60000;
/** 측정 시각 "202612220925"(한국 시각) → ms. 모양이 다르면 null */
export function flowTime(t) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(t || ""));
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 9, +m[5]) : null;
}
/** 아직 보여 줄 만한 소통인지. 측정 시각이 없으면 받은 때([got])로 */
export const flowFresh = (t, got, now = Date.now()) => now - (flowTime(t) ?? got ?? 0) < FLOW_OLD_MS;
/** 고속도로 답 {t, s, v, vt} 에서 오래된 쪽을 뺀 것 {s, v} (둘 다 오래됐으면 null). s 가 없는 답은 t 가 도로공사 시각 */
export function freshHighway(ex, got, now = Date.now()) {
  if (!ex) return null;
  const s = ex.s && flowFresh(ex.t, got, now) ? ex.s : null;
  const v = ex.v && flowFresh(ex.s ? ex.vt : ex.t, got, now) ? ex.v : null;
  return s || v ? { s, v } : null;
}

/** 시속 → 등급 (서버 exFlowGrade 와 같은 기준: 70 이상 원활, 40 이상 서행, 그 밑 정체) */
export const speedGrade = (v) => (!(v > 0) ? 0 : v >= 70 ? 1 : v >= 40 ? 2 : 3);
/**
 * 고속도로 링크 등급: 국가교통정보센터 시속이 있으면 그것, 없으면 붙여 둔 도로공사 검지기의 등급 ([ex] = 서버 v {검지기: [등급, 시속, 구간]}).
 * 국가교통정보센터는 고속도로 본선의 42% 남짓만 줘서 (2026-12-21 전국 점검) 나머지를 도로공사로 채움
 */
export const highwayGrade = (ex) => (v, l) => speedGrade(v) || (ex && l && l.vds && ex[l.vds] ? ex[l.vds][0] || 0 : 0);

/**
 * 링크 모양 {l: [[링크, 시작 노드, 끝 노드, 폴리라인, 다섯째]]} → [{id, fn, tn, pts, c, vds, s, n, w, e}].
 * 다섯째 값: road_links 는 광역시도면 1 (c), ex_links 는 같은 방향 가장 가까운 도로공사 검지기 번호 (vds)
 */
export function decodeLinks(json) {
  const out = [];
  for (const [id, fn, tn, poly, x, near] of (json && json.l) || []) {
    const pts = decodePolyline(poly, 5);
    if (pts.length < 2) continue;
    let s = 90, n = -90, w = 180, e = -180;
    for (const [la, ln] of pts) { if (la < s) s = la; if (la > n) n = la; if (ln < w) w = ln; if (ln > e) e = ln; }
    out.push({ id, fn, tn, pts, c: x === 1 || x === 2 ? x : 0, vds: typeof x === "string" && x ? x : null, near: Array.isArray(near) ? near : null, s, n, w, e });
  }
  return out;
}

/** 짧은 구간 속도를 맞출 때 앞뒤 링크 하나를 몇 m 로 볼지 (앱 RoadFlow.NEAR_M 과 같게) */
const NEAR_M = 100;
/**
 * 링크를 칠할 속도 (2026-12-22 사용자 "끊긴 선 잇고 색 맞춰서"). near = [앞, 뒤] 링크 (pipeline/build_road_links.py joins):
 *  - 자료 없는 링크: near 에 적힌 링크에 자료가 다 있으면 그 평균 (교차로 토막·한 구간 빈 곳). 하나라도 없으면 0
 *  - 자료 있는 60m 미만 링크: 앞뒤와 함께 지나는 데 걸리는 시간으로 낸 평균 (신호 대기로 짧은 토막만 빨갛게 튀지 않게)
 */
export function linkSpeed(l, speeds) {
  const own = speeds[l.id] > 0 ? speeds[l.id] : 0;
  if (!l.near) return own;
  const ids = l.near.filter(Boolean), vs = ids.map((k) => speeds[k]).filter((v) => v > 0);
  if (!own && (!ids.length || vs.length < ids.length)) return 0;
  const m = own ? Math.max(1, lineMeters(l.pts)) : 0;
  return (m + NEAR_M * vs.length) / ((own ? m / own : 0) + vs.reduce((x, v) => x + NEAR_M / v, 0));
}
function lineMeters(pts) {
  let m = 0;
  for (let i = 1; i < pts.length; i++) m += Math.hypot((pts[i][0] - pts[i - 1][0]) * 111320, (pts[i][1] - pts[i - 1][1]) * 111320 * Math.cos(pts[i][0] * Math.PI / 180));
  return m;
}

/**
 * 링크 속도 → 칠할 선 [{pts, grade}] (box 안만). 자료 없는 링크는 앞뒤로 이어진 링크 중 자료 있는 것의 등급(둘이면 나은 것),
 * 그래도 없으면 그리지 않음 (회색으로 덮지 않음). 같은 등급으로 이어진 링크는 한 선으로 합침.
 */
export function linkSegments(links, speeds, box, gradeOf = speedGrade, bridge = 0) {
  if (!speeds) return [];
  const memo = new Map();
  const own = (l) => { let g = memo.get(l); if (g === undefined) memo.set(l, g = gradeOf(l.near ? linkSpeed(l, speeds) : speeds[l.id], l)); return g; };
  const byFn = new Map(), byTn = new Map();
  for (const l of links) {
    if (l.n < box.s || l.s > box.n || l.e < box.w || l.w > box.e) continue;
    (byFn.get(l.fn) || byFn.set(l.fn, []).get(l.fn)).push(l);
    (byTn.get(l.tn) || byTn.set(l.tn, []).get(l.tn)).push(l);
  }
  // [bridge] > 0 (국도·지방도): 자료 없는 링크는 앞뒤로 [bridge] 링크 안에 자료 있는 링크가 둘 다 있을 때만 (나은 등급) — 띄엄띄엄 오는 자료를 이음
  const reach = (l, d, fwd) => {
    let best = 0;
    for (const m of (fwd ? byFn.get(l.tn) : byTn.get(l.fn)) || []) {
      if ((fwd ? m.tn : m.fn) === (fwd ? l.fn : l.tn)) continue;   // 되돌아가는 반대 방향 링크
      const g = own(m) || (d > 1 ? reach(m, d - 1, fwd) : 0);
      if (g && (!best || g < best)) best = g;
    }
    return best;
  };
  const grade = new Map();
  for (const ls of byFn.values()) for (const l of ls) {
    let g = own(l);
    if (!g && bridge) {
      const a = reach(l, bridge, false), b = a ? reach(l, bridge, true) : 0;
      g = a && b ? Math.min(a, b) : 0;
    } else if (!g) {
      const near = [...(byTn.get(l.fn) || []), ...(byFn.get(l.tn) || [])].map(own).filter(Boolean);
      g = near.length ? Math.min(...near) : 0;
    }
    if (g) grade.set(l, g);
  }
  const used = new Set(), out = [];
  for (const [l, g] of grade) {
    if (used.has(l)) continue;
    used.add(l);
    let pts = l.pts.slice();
    // 앞으로 이어 붙이기
    for (let cur = l; ;) {
      const nx = (byFn.get(cur.tn) || []).find((m) => !used.has(m) && grade.get(m) === g);
      if (!nx) break;
      used.add(nx); pts.push(...nx.pts.slice(1)); cur = nx;
    }
    // 뒤로 이어 붙이기
    for (let cur = l; ;) {
      const pv = (byTn.get(cur.fn) || []).find((m) => !used.has(m) && grade.get(m) === g);
      if (!pv) break;
      used.add(pv); pts = [...pv.pts, ...pts.slice(1)]; cur = pv;
    }
    out.push({ pts, grade: g });
  }
  return out;
}

// ── 국도·지방도 소통 (2026-12-21 사용자 "국도나 지방도 교통상황은 못해?") ──
// 같은 국가교통정보센터 소통에서 일반국도·국가지원지방도·지방도 링크 속도를 0.5도 칸마다 (서버 /w/its/roadflow?tile=, 2분 저장).
// 링크 모양도 칸마다 data/files/road_links/<칸>.json (pipeline/build_road_links.py). 9만 개 남짓이라 확대했을 때 화면 둘레 칸만 받음

/** 이 확대부터 국도·지방도도 그림 (고속도로는 EXFLOW_ZOOM 부터) */
export const ROADFLOW_ZOOM = 11;
/** 한 번에 받는 칸 수 (넓은 화면에서 너무 많이 받지 않게, 가운데에서 가까운 순) */
export const ROADFLOW_TILES_MAX = 9;
/**
 * 국도·지방도 시속 → 등급: 신호·마을 구간이 섞여 고속도로보다 느린 게 보통이라 기준을 낮춤
 * (40 이상 원활 · 20 이상 서행 · 그 밑 정체, 서울시 교통정보 일반도로 30/15 와 고속도로 70/40 사이).
 * 광역시 시내 큰길(링크 c=1)은 서울시 교통정보 일반도로와 같게 30 · 15
, 제한속도 30 이하인 좁은 길(c=2)은 20 · 10
 */
export const roadGrade = (v, l) => (!(v > 0) ? 0 : l && l.c === 2 ? (v >= 20 ? 1 : v >= 10 ? 2 : 3) : l && l.c ? (v >= 30 ? 1 : v >= 15 ? 2 : 3) : v >= 40 ? 1 : v >= 20 ? 2 : 3);
/** 국도·지방도 빈 링크를 앞뒤 몇 링크까지 보고 이을지 (pipeline/build_road_links.py BRIDGE_HOPS 와 같게) */
export const ROAD_BRIDGE = 5;
export const roadTileKey = (lat, lng, T = 0.5) => `${Math.floor(lng / T)}_${Math.floor(lat / T)}`;
/** 화면 [box] 에 걸친 칸 열쇠들 (가운데에서 가까운 순, [max] 개까지). [have] 가 있으면 그 안에 있는 칸만 */
export function roadTilesIn(box, have = null, max = ROADFLOW_TILES_MAX, T = 0.5) {
  const out = [];
  const cy = (box.s + box.n) / 2, cx = (box.w + box.e) / 2;
  for (let y = Math.floor(box.s / T); y <= Math.floor(box.n / T); y++) {
    for (let x = Math.floor(box.w / T); x <= Math.floor(box.e / T); x++) {
      const k = `${x}_${y}`;
      if (have && !have.has(k)) continue;
      out.push([k, Math.hypot((y + 0.5) * T - cy, ((x + 0.5) * T - cx) * 0.8)]);
    }
  }
  return out.sort((a, b) => a[1] - b[1]).slice(0, max).map((a) => a[0]);
}
let roadIndexP = null;
const roadShapeP = new Map();
/** 링크 모양이 있는 칸들 (Set, 한 번만) */
export function roadTileIndex() {
  if (!roadIndexP) roadIndexP = cachedText("data/files/road_links/index.json").then((t) => new Set(JSON.parse(t).tiles || [])).catch(() => { roadIndexP = null; return new Set(); });
  return roadIndexP;
}
/** 칸 하나의 링크 모양 (칸마다 한 번) */
export function roadTileLinks(key) {
  if (!roadShapeP.has(key)) roadShapeP.set(key, cachedText(`data/files/road_links/${key}.json`).then((t) => decodeLinks(JSON.parse(t))).catch(() => { roadShapeP.delete(key); return []; }));
  return roadShapeP.get(key);
}
/** 칸 하나의 지금 속도 {t, s} */
export const roadTileNow = (key) => getJson("w/its/roadflow", { tile: key });

// ── 시내 도로(시군도) 소통 (2026-12-22 사용자 "원래 교통상황이 전체 다 안 나오는게 맞아?") ──
// 링크가 19만 개라 0.1도 칸으로 따로 (data/files/road_links_city), 많이 확대했을 때만. 속도는 0.5도 칸 /w/its/roadflow?tile=&city=1
export const TOWNFLOW_ZOOM = 13;
export const TOWN_T = 0.1;
export const TOWN_TILES_MAX = 16;
/** 0.1도 칸 → 속도를 묻는 0.5도 칸 */
export const townParent = (key) => key.split("_").map((v) => Math.floor(v / 5)).join("_");
let townIndexP = null;
const townShapeP = new Map();
export function townTileIndex() {
  if (!townIndexP) townIndexP = cachedText("data/files/road_links_city/index.json").then((t) => new Set(JSON.parse(t).tiles || [])).catch(() => { townIndexP = null; return new Set(); });
  return townIndexP;
}
export function townTileLinks(key) {
  if (!townShapeP.has(key)) townShapeP.set(key, cachedText(`data/files/road_links_city/${key}.json`).then((t) => decodeLinks(JSON.parse(t))).catch(() => { townShapeP.delete(key); return []; }));
  return townShapeP.get(key);
}
export const townTileNow = (key) => getJson("w/its/roadflow", { tile: key, city: 1 });

let linksP = null;
/** 고속도로 링크 모양 (한 번만) */
export function exLinks() {
  if (!linksP) linksP = cachedText("data/files/ex_links.json").then((t) => decodeLinks(JSON.parse(t))).catch(() => { linksP = null; return []; });
  return linksP;
}
