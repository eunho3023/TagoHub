// 지하철 갈아타기 안내: 빨리 갈아타는 칸·문과 엘리베이터 길 (data/files/subway_transfer.json, pipeline/build_transfer.py).
// 국토교통부 철도역 빠른 환승 정보·환승 이동경로 정보. 앱 data/SubwayTransfer.kt 와 같은 규칙
import { cachedText } from "./core.js";

const ALIAS = { 이수: "총신대입구", 불암산: "당고개" };
/** 역 이름 맞추기 (build_transfer.py name 과 같게: 괄호·띄어쓰기·끝의 "역" 뺌) */
export function name(s) {
  let t = String(s || "").replace(/\([^)]*\)|\s/g, "");
  if (t === "서울역") t = "서울"; else if (t.length > 2) t = t.replace(/역$/, "");
  return ALIAS[t] || t;
}

const hit = (rows, prev, line, next) => (rows || []).find((r) => r[1] === line && r[0].includes(prev) && (!r[2].length || r[2].includes(next)));

/** 내리는 구간 a, 이어 타는 구간 b (둘 다 {line, stops}) → {doors: ["6-1"…], lift: ["…탑승"…]} (모르면 빈 목록) */
export function transferOf(table, a, b) {
  if (!table || a.stops.length < 2 || b.stops.length < 2) return { doors: [], lift: [] };
  const key = a.line + "|" + name(a.stops[a.stops.length - 1]), prev = name(a.stops[a.stops.length - 2]), next = name(b.stops[1]);
  return { doors: hit(table.door[key], prev, b.line, next)?.[3] || [], lift: hit(table.lift[key], prev, b.line, next)?.[3] || [] };
}

/** ["6-1"] → "6번째 칸 1번 문(6-1)" */
export const doorText = (doors) => doors.map((d) => { const [c, g] = d.split("-"); return `${c}번째 칸 ${g}번 문(${d})`; }).join(" 또는 ");

/** 경로 단계들에서 지하철 → 지하철(사이에 걷기 하나까지) 갈아타기마다 {i: 내리는 단계, to: 이어 타는 노선, doors, lift} */
export function transfersIn(table, steps) {
  const out = [];
  steps.forEach((s, i) => {
    if (s.type !== "SUBWAY") return;
    const n = steps[i + 1]?.type === "WALKING" ? steps[i + 2] : steps[i + 1];
    if (n?.type !== "SUBWAY") return;
    const g = transferOf(table, { line: s.vehicles[0], stops: s.stops }, { line: n.vehicles[0], stops: n.stops });
    if (g.doors.length || g.lift.length) out.push({ i, to: n.vehicles[0], ...g });
  });
  return out;
}

/** 경로 r 의 지하철 단계에 s.change 를 붙임. 붙은 것이 있으면 true (못 받으면 조용히 false) */
export async function addTransfers(r) {
  if (r.changed || r.steps.filter((s) => s.type === "SUBWAY").length < 2) return false;
  r.changed = true;
  try {
    const all = transfersIn(JSON.parse(await cachedText("data/files/subway_transfer.json")), r.steps);
    for (const { i, ...g } of all) r.steps[i].change = g;
    return all.length > 0;
  } catch { r.changed = false; return false; }
}
