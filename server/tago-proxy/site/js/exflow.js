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
/** 지금 소통 {t, v: {검지기: [등급, 속도, 구간]}, z: {구간: [노선, 구간 이름]}} (서버 2분 저장) */
export const exflowNow = () => getJson("w/ex/flow");
