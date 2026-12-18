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

