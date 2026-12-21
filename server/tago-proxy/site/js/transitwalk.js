// 대중교통 경로의 걷기 단계 (2026-12-18). 카카오 대중교통은 탈것 구간만 주므로
// 출발→첫 정류장, 갈아타기, 내린 정류장→도착 걷기를 끼워 넣고, 경로를 고르면 공공 도로중심선 길(walkroute.js)로 바꿈.
import { findRide, dist as meters, SPEED } from "./walkroute.js";

/** 걷기 단계 (처음엔 직선으로 어림, 경로를 고르면 walkSteps 가 공공 도로중심선 길로 바꿈) */
export function walkStep(a, b, guidance) {
  const m = Math.round(meters(a, b) * 1.3);
  return { type: "WALKING", guidance, distance: m, time: Math.round(m / SPEED.walk), stops: [], vehicles: [], points: [a, b], from: a, to: b, rough: true };
}
/**
 * 카카오 대중교통은 탈것 구간만 줌 (출발→첫 정류장, 갈아타기, 내린 정류장→도착 걷기가 빠짐).
 * 빠진 걷기를 끼워 넣어 버스에서 내려 어떻게 가는지 보여 줌 (30m 안은 생략)
 */
export function addWalks(steps, from, to) {
  const out = [];
  let at = [from.lat, from.lng], atName = from.name || "출발지", prevType = null;
  const stopWord = (s) => (s.type === "SUBWAY" ? "역" : " 정류장");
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
/**
 * 노선 전체 선(line)에서 탄 정류장~내린 정류장 부분만 (stops = 탄 구간 정류장 좌표 차례). 정류장이 선에서 150m 넘게 떨어지면 null.
 * 내린 정류장은 탄 자리 뒤에서 찾음 (돌아오는 노선이 같은 길을 지나도 방향이 맞게)
 */
export function cutAlong(line, stops) {
  if (!line || line.length < 2 || !stops || stops.length < 2) return null;
  const near = (p, from) => {
    let bi = -1, bd = Infinity;
    for (let i = from; i < line.length; i++) { const d = meters(p, line[i]); if (d < bd) { bd = d; bi = i; } }
    return [bi, bd];
  };
  const [i, di] = near(stops[0], 0);
  if (i < 0 || di > 150) return null;
  // 가운데 정류장들을 차례로 따라가며 내린 정류장 자리를 찾음 (같은 길을 두 번 지나는 노선)
  let at = i;
  for (const p of stops.slice(1)) {
    const [j, dj] = near(p, at);
    if (j < 0 || dj > 150) return null;
    at = j;
  }
  if (at <= i) return null;
  return [stops[0], ...line.slice(i, at + 1), stops[stops.length - 1]];
}

/** 고른 경로의 걷기 단계를 실제 길(공공 도로중심선)로 (못 찾으면 직선 그대로) */
export async function walkSteps(r, base) {
  if (r.walked) return false;
  r.walked = true;
  let changed = false;
  await Promise.all(r.steps.filter((s) => s.rough).map(async (s) => {
    const w = await findRide(s.from, s.to, "walk", base).catch(() => null);
    if (!w) return;
    Object.assign(s, { points: w.pts, gaps: w.gaps, distance: w.m, time: w.sec, rough: false });
    changed = true;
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
