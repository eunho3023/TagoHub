// 「육교 적게」: 걷는 길에서 육교를 피하고, 지하철은 엘리베이터 길을 펼쳐 보이고 고장 난 승강기를 알림 (2026-12-30).
// 계단·경사 자료는 없어 휠체어 길이라고 하지 않음. 고른 값은 이 기기에만. 앱 data/EasyWalk.kt 와 같은 규칙
import { storeGet, storeSet, getJson } from "./core.js";

export const EASY_NAME = "육교 적게";
export const EASY_NOTE = "육교를 피하고 엘리베이터 길을 펼쳐 보여 드려요. 계단·턱·경사 자료는 없어서 실제 길과 다를 수 있어요.";
export const easyWalk = () => storeGet("easywalk") === "1";
export const setEasyWalk = (v) => storeSet("easywalk", v ? "1" : "0");

const key = (s) => String(s || "").replace(/\(.*?\)/g, "").trim().replace(/역$/, "");
/** 승강기 현황이 있는 곳: 수도권 1~8호선. 노선 이름은 국가교통DB 것이라 "서울2호선" (끝에 "<하행>"이 붙기도 함) (다른 도시에도 같은 역·호선 이름이 있어 자리로 가림) */
const covered = (line, at) => /^서울[1-8]호선(<|$)/.test(line || "") && at && at[0] > 37.2 && at[0] < 37.8 && at[1] > 126.6 && at[1] < 127.3;
/** 경로에서 타고 내리는 역 [역 이름…] (겹치면 한 번) */
export function liftStations(steps) {
  const out = [];
  for (const s of steps) {
    if (s.type !== "SUBWAY" || s.stops.length < 2) continue;
    const p = s.points || [];
    if (covered(s.vehicles[0], p[0])) out.push(key(s.stops[0]));
    if (covered(s.vehicles[0], p[p.length - 1])) out.push(key(s.stops[s.stops.length - 1]));
  }
  return [...new Set(out)];
}
/** 승강기 현황 {역: [[구분, 자리, 구간, 1|0, 호선]]} 에서 지금 못 쓰는 엘리베이터·휠체어리프트 → 알리는 글 목록 */
export function brokenLifts(table, stations) {
  return stations.flatMap((n) => {
    const bad = (table?.[n] || []).filter((x) => (x[0] === "EV" || x[0] === "WL") && !x[3]);
    if (!bad.length) return [];
    const where = [...new Set(bad.map((x) => x[1]).filter(Boolean))].slice(0, 3).join(", ");
    return [`${n}역 ${bad.some((x) => x[0] === "EV") ? "엘리베이터" : "휠체어리프트"} ${bad.length}대를 지금 쓸 수 없어요${where ? ` (${where})` : ""}`];
  });
}
/** 경로 r 의 고장 승강기 글을 r.broken 에 붙임. 붙은 것이 있으면 true */
export async function addBroken(r) {
  if (r.broken || !easyWalk()) return false;
  const st = liftStations(r.steps);
  r.broken = [];
  if (!st.length) return false;
  try { r.broken = brokenLifts(await getJson("w/topis/elevator"), st); } catch (e) { r.broken = null; }
  return !!r.broken?.length;
}
