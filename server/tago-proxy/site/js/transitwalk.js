// 대중교통 경로의 걷기 단계 (2026-12-18). 노선망 길찾기는 탈것 구간만 주므로
// 출발→첫 정류장, 갈아타기, 내린 정류장→도착 걷기를 끼워 넣고, 경로를 고르면 공공 도로중심선 길(walkroute.js)로 바꿈.
import { findRide, dist as meters, SPEED } from "./walkroute.js";
import { findDrive } from "./carroute.js";
import { loadSub, exitsNear, trackSteps } from "./subride.js";

/** 걷기 단계 (처음엔 직선으로 어림, 경로를 고르면 walkSteps 가 공공 도로중심선 길로 바꿈) */
export function walkStep(a, b, guidance) {
  const m = Math.round(meters(a, b) * 1.25);   // 총 시간에 들어 있는 걷기(transitroute.js DETOUR)와 같은 어림
  return { type: "WALKING", guidance, distance: m, time: Math.round(m / SPEED.walk), stops: [], vehicles: [], points: [a, b], from: a, to: b, rough: true };
}
/**
 * 노선망 길찾기는 탈것 구간만 줌 (출발→첫 정류장, 갈아타기, 내린 정류장→도착 걷기가 빠짐).
 * 빠진 걷기를 끼워 넣어 버스에서 내려 어떻게 가는지 보여 줌 (30m 안은 생략)
 */
export function addWalks(steps, from, to) {
  const out = [];
  let at = [from.lat, from.lng], atName = from.name || "출발지", prevType = null;
  const stopWord = (s) => (s.type === "SUBWAY" || s.type === "TRAIN" ? "역" : " 정류장");
  for (const s of steps) {
    const p0 = s.points[0];
    if (s.type !== "WALKING" && p0 && prevType !== "WALKING" && meters(at, p0) >= 30) {
      const there = (s.stops[0] || "") + stopWord(s);
      out.push(walkStep(at, p0, out.length ? `${atName}에서 ${there}까지 걸어서 갈아타기` : `${atName}에서 ${there}까지`));
    }
    out.push(s);
    prevType = s.type;
    const pe = s.points[s.points.length - 1];
    if (pe) { at = pe; atName = s.type === "WALKING" ? atName : (s.stops[s.stops.length - 1] || "") + stopWord(s); }
  }
  const end = [to.lat, to.lng];
  if (prevType !== "WALKING" && out.length && meters(at, end) >= 30) out.push(walkStep(at, end, `${atName}에서 내려 ${to.name || "도착지"}까지`));
  return out;
}
/** 정류장이 선에서 이보다 멀면 (m) 그 자리를 지나지 않는 것으로 봄 */
const CUT_M = 150;
/** 가운데 정류장이 선에서 벗어나도 되는 비율 (정류장만 옮겼거나 모양이 조금 옛것) */
const CUT_MISS = 0.15;
/**
 * 노선 전체 선(line)에서 탄 정류장~내린 정류장 부분만 (stops = 탄 구간 정류장 좌표 차례). 두 끝이 선에서 150m 넘게 떨어지면 null.
 * 꺾이는 점이 아니라 선 자체와의 거리로 봄: 곧은 길은 점이 수백 m 마다 하나라, 점하고만 재면 바로 옆 정류장도 멀다고 버려
 * 정류장끼리 직선으로 이어졌음 (2026-12-22 전주 버스). 같은 길을 두 번 지나는 노선은 정류장마다 가까운 자리를 모두 두고,
 * 차례가 맞으면서 선을 따라간 길이가 정류장 사이 거리와 비슷한 쪽을 고름
 */
export function cutAlong(line, stops) {
  if (!line || line.length < 2 || !stops || stops.length < 2) return null;
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + meters(line[i - 1], line[i]));
  // 정류장마다 선 위 가까운 자리들 [선을 따라 잰 거리, 정류장에서 거리]: 150m 안에 들어왔다 나갈 때마다 가장 가까운 곳 하나
  const spots = (p) => {
    const out = [];
    let best = null;
    const ky = 111000, kx = ky * Math.cos((p[0] * Math.PI) / 180);
    for (let i = 0; i + 1 < line.length; i++) {
      const ax = (line[i][1] - p[1]) * kx, ay = (line[i][0] - p[0]) * ky;
      const dx = (line[i + 1][1] - line[i][1]) * kx, dy = (line[i + 1][0] - line[i][0]) * ky, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy), m = at[i] + (at[i + 1] - at[i]) * t;
      if (d > CUT_M) { if (best) out.push(best); best = null; continue; }
      // 되돌아 나오는 길: 150m 안에 있는 채로 100m 넘게 더 가서 다시 가까워지면 다른 자리
      if (best && m - best[0] > 100 && d < CUT_M / 3) { out.push(best); best = [m, d]; }
      else if (!best || d < best[1]) best = [m, d];
    }
    if (best) out.push(best);
    return out;
  };
  const all = stops.map(spots), last = stops.length - 1;
  if (!all[0].length || !all[last].length) return null;
  const use = stops.map((p, i) => i).filter((i) => all[i].length);
  if (stops.length - use.length > Math.max(0, Math.floor((stops.length - 2) * CUT_MISS))) return null;
  // 앞 정류장 자리에서 이어 온 값이 가장 작은 것 (정류장에서 떨어진 거리 + 돌아간 만큼)
  let row = all[0].map(([m, d]) => ({ m, c: d, from: m }));
  for (let k = 1; k < use.length; k++) {
    const gap = meters(stops[use[k - 1]], stops[use[k]]);
    row = all[use[k]].map(([m, d]) => {
      let b = null;
      for (const r of row) {
        if (m <= r.m) continue;
        const c = r.c + d + Math.abs(m - r.m - gap) * 0.3;
        if (!b || c < b.c) b = { m, c, from: r.from };
      }
      return b;
    }).filter(Boolean);
    if (!row.length) return null;
  }
  const end = row.reduce((a, b) => (b.c < a.c ? b : a));
  const point = (m) => {
    let i = 1;
    while (i < line.length - 1 && at[i] < m) i++;
    const t = at[i] > at[i - 1] ? (m - at[i - 1]) / (at[i] - at[i - 1]) : 0;
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
  };
  return [stops[0], point(end.from), ...line.filter((_, i) => at[i] > end.from && at[i] < end.m), point(end.m), stops[last]];
}

/**
 * 길찾기 화면에 그릴 버스 구간: 통째로 잘리면 그대로, 노선 모양이 실제 노선보다 짧거나 일부가 다르면
 * 맞는 부분만 모양을 따라가고 나머지는 정류장끼리 이음. 모양 곁 정류장이 절반이 안 되면 다른 길로 보고 null
 */
export function rideLine(line, stops) {
  const whole = cutAlong(line, stops);
  if (whole || !line || line.length < 2 || !stops || stops.length < 3) return whole;
  const out = [stops[0]];
  let i = 0, good = 0;
  while (i < stops.length - 1) {
    // i 에서 시작해 잘리는 가장 긴 부분 (두 배씩 늘려 보고 안 되면 줄임)
    let best = null, n = 0;
    for (let step = stops.length - 1 - i; step >= 1; step = Math.floor(step / 2)) {
      const c = cutAlong(line, stops.slice(i, i + n + step + 1));
      if (c) { best = c; n += step; if (i + n >= stops.length - 1) break; }
    }
    if (best) { out.push(...best.slice(1)); good += n; i += n; } else { out.push(stops[++i]); }
  }
  return good * 2 >= stops.length - 1 ? out : null;
}

/** 정류장 사이가 이보다 멀면 (m) 도로를 따라 이음 */
const ROAD_MIN_M = 1000;
/** 도로로 이은 길이가 직선의 이 배를 넘으면 버스가 다니는 길로 보지 않음 */
const ROAD_MAX_X = 2.2;
const REST = /휴게소/;
/**
 * 노선 모양이 없는 버스 구간(시외·고속버스 등)을 정류장 사이마다 자동차 길찾기로 이음 (못 찾은 사이는 직선 그대로).
 * 전에는 터미널끼리 직선이라 산과 강을 가로질렀음 (사용자 보고 2026-12-22). 앱 TripController.coachRoad 와 같음
 */
export async function coachRoads(r, base, drive = findDrive) {
  let changed = false;
  for (const s of r.steps) {
    if (s.type !== "BUS" || s.onRoad || s.points.length < 2) continue;
    s.onRoad = true;
    const out = [s.points[0]];
    let got = false, missed = false;
    for (let i = 0; i + 1 < s.points.length; i++) {
      const a = s.points[i], b = s.points[i + 1], far = meters(a, b);
      const d = far < ROAD_MIN_M ? null : await drive(a, b, "recommend", base, [REST.test(s.stops[i] || ""), REST.test(s.stops[i + 1] || "")]).catch(() => null);
      if (d && d.m <= far * ROAD_MAX_X) { out.push(...d.pts); got = true; }
      else if (far >= ROAD_MIN_M) missed = true;
      out.push(b);
    }
    if (got) { s.points = out; changed = true; }
    if (missed) { s.straight = true; changed = true; }
  }
  return changed;
}

/**
 * 지하철역으로 드나드는 걷기는 출구까지의 길로 (가까운 출구 둘 가운데 덜 걷는 쪽). 몇 번 출구인지 s.exitIn·s.exitOut 에.
 * 출구와 승강장 사이는 자료가 없어 직선거리로 더함. 출구를 모르는 역이거나 길을 못 찾으면 false (예전처럼 역 한가운데까지)
 */
async function byExit(r, i, find) {
  const s = r.steps[i], a = r.steps[i - 1], b = r.steps[i + 1];
  const outs = a?.type === "SUBWAY" ? exitsNear(a.stopIds?.[a.stopIds.length - 1], s.from, s.to) : [], ins = b?.type === "SUBWAY" ? exitsNear(b.stopIds?.[0], s.to, s.from) : [];
  if (!outs.length && !ins.length) return false;
  const free = (at) => [{ no: null, at, inside: 0 }];
  let best = null;
  for (const x of outs.length ? outs : free(s.from)) for (const y of ins.length ? ins : free(s.to)) {
    const far = meters(x.at, y.at), inside = x.inside + y.inside;
    // 출구 바로 앞이면 길을 찾을 것도 없음
    const w = far < 30 ? { pts: [x.at, y.at], gaps: [], m: Math.round(far) } : await find(x.at, y.at);
    if (!w || isDetour(w.m, far)) continue;
    if (!best || w.m + inside < best.m) best = { x, y, w, m: w.m + inside };
  }
  if (!best) return false;
  const { x, y, w } = best, m = Math.round(best.m), time = Math.round(m / SPEED.walk);
  r.totalTime = Math.max(1, r.totalTime + time - s.time);
  if (r.totalDistance != null) r.totalDistance += m - s.distance;
  Object.assign(s, { points: w.pts, gaps: [...(x.no ? [[s.from, x.at]] : []), ...(w.gaps || []), ...(y.no ? [[y.at, s.to]] : [])], distance: m, time, rough: false, tunnel: w.tunnel || 0, exitOut: x.no, exitIn: y.no });
  return true;
}

/** 지하철끼리 갈아타는 걷기는 역 안 통로라 바깥 길로 바꾸지 않음. 기차역과 지하철역은 아주 가까울 때만 (서대전 ↔ 오룡처럼 떨어진 역은 길로 걸음) */
export const STATION_HALL_M = 300;
const railway = (s) => s?.type === "SUBWAY" || s?.type === "TRAIN";
export const inStation = (steps, i) => {
  const a = steps[i - 1], b = steps[i + 1], s = steps[i];
  if (!railway(a) || !railway(b)) return false;
  return (a.type === "SUBWAY" && b.type === "SUBWAY") || !s.from || meters(s.from, s.to) <= STATION_HALL_M;
};
/** 바깥 길이 직선의 이 배를 넘고 이만큼(m) 넘게 돌면, 역·건물 안 통로가 자료에 없어서일 수 있다고 알림 */
export const DETOUR_X = 3, DETOUR_M = 400;
export const isDetour = (m, far) => m > far * DETOUR_X && m - far > DETOUR_M;
/** 이 안(m)의 지하철역이 멀리 돌아야 하는 것으로 나오면 출구·지하 통로가 자료에 없는 것으로 보고 어림한 걷기를 그대로 씀 (passage) */
export const PASSAGE_M = 500;
/**
 * 갈아탈 두 정류장이 이 안(m)인데 멀리 도는 길이 나오면 인도·도로 선이나 터미널 안 길이 자료에서 끊긴 것: 어림한 걷기를 그대로 둠
 * (9m 옆 정류장이 4.6km 로 나왔음. pipeline/build_transfer_gaps.mjs 의 SAME_M 과 같은 값). 앱 TransitLive.isBrokenWay 와 같음
 */
export const SAME_M = 60;
export const isBrokenWay = (m, far) => far < SAME_M && isDetour(m, far);
/**
 * 걷기 단계를 실제 길(공공 도로중심선)로 바꾸고, 달라진 만큼 총 시간·거리도 고침 (2026-12-22: 목록은 걷기 4분인데 열면 21분이고 총 시간은 그대로였음).
 * 실시간·시간표를 맞추기(refineWaits) 전에 부름. 못 찾으면 직선 그대로 두고 straight 로 표시. 앱 TransitLive.withWalks 와 같음
 */
export async function walkSteps(r, base, find = findRide) {
  if (r.walked) return false;
  r.walked = true;
  // 지하철 선로 모양과 출구 자리
  if (r.steps.some((s) => s.type === "SUBWAY")) await loadSub();
  let changed = trackSteps(r);
  await Promise.all(r.steps.map(async (s, i) => {
    if (!s.rough || inStation(r.steps, i)) return;
    if (await byExit(r, i, (a, b) => find(a, b, "walk", base).catch(() => null))) { changed = true; return; }
    const w = await find(s.from, s.to, "walk", base).catch(() => null);
    changed = true;
    if (!w) { s.straight = true; return; }
    const far = meters(s.from, s.to), detour = isDetour(w.m, far);
    if (r.steps[i - 1] && r.steps[i + 1] && isBrokenWay(w.m, far)) { s.rough = false; return; }
    if (detour && far <= PASSAGE_M && (railway(r.steps[i - 1]) || railway(r.steps[i + 1]))) { s.passage = true; s.rough = false; return; }
    r.totalTime = Math.max(1, r.totalTime + w.sec - s.time);
    if (r.totalDistance != null) r.totalDistance += w.m - s.distance;
    Object.assign(s, { points: w.pts, gaps: w.gaps, distance: w.m, time: w.sec, rough: false, detour, tunnel: w.tunnel || 0 });
  }));
  return changed;
}


/**
 * 가까운 곳: 걷는 게 대중교통만큼 빠르면 목록 위에 "걸어서 약 N분" 안내 (2026-12-21 전국 길찾기 점검에서 1km 구간은 걷기가 더 빨랐음).
 * walkMin: 도보 탭의 분, transitMin: 가장 빠른 대중교통 분(없으면 null). 걷기 40분 넘으면 안내 안 함.
 * → {text, faster} 또는 null
 */
export function walkHint(walkMin, transitMin) {
  if (walkMin == null || walkMin > 40) return null;
  if (transitMin == null) return { text: `걸어서 약 ${walkMin}분이면 가요`, faster: true };
  if (walkMin < transitMin) return { text: `걸어서 약 ${walkMin}분 · 대중교통(${transitMin}분)보다 빨라요`, faster: true };
  if (walkMin <= transitMin + 3) return { text: `걸어서 약 ${walkMin}분 · 대중교통과 비슷해요`, faster: false };
  return null;
}
