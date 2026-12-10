// 교차로 신호 운영계획 (경찰청·도로교통공단 UTIC 「신호 개방 데이터」 PlanCrossRoadInfoService, 하루 한 번 갱신) — 앱 SignalPlans.kt 를 옮김.
// 교차로 위치는 앱과 같은 표(data/files/utic_signals.tsv: 지역코드 교차로번호 이름 위도 경도, 인천 L02·대구 L29).
// 서버 /w/utic/sigplan 이 세 가지(시간대별 주기·현시 / 요일 계획 / 특수일 계획) 중 이 교차로 줄만 줌 (src/index.js).
// 실시간 신호가 아니라 계획이라 감응·점멸 제어 등으로 실제와 다를 수 있고, 현시가 어느 방향인지는 이 자료에 없음
import { cachedText, getJson } from "./core.js";

export const SIGNAL_REGIONS = { L02: "인천", L29: "대구" };

/** 표 → [{id:"L02:1001", r, no, name, lat, lng}] */
export function parseIntersections(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const f = line.split("\t");
    if (f.length < 5 || !f[0].trim() || !f[1].trim()) continue;
    const lat = parseFloat(f[3]), lng = parseFloat(f[4]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    out.push({ id: f[0].trim() + ":" + f[1].trim(), r: f[0].trim(), no: f[1].trim(), name: f[2].trim() || "교차로", lat, lng });
  }
  return out;
}
let allP = null;
/** 교차로 표 (한 번만 받음) */
export function intersections() {
  if (!allP) allP = cachedText("data/files/utic_signals.tsv").then(parseIntersections).catch(() => { allP = null; return []; });
  return allP;
}

const int = (v) => { const n = parseFloat(String(v ?? "").trim()); return Number.isFinite(n) ? Math.trunc(n) : null; };
const ring = (m, r) => { const a = []; for (let i = 1; i <= 8; i++) a.push(int(m[`${r}_RING_${i}_PHASE_VAL`]) || 0); while (a.length && a[a.length - 1] <= 0) a.pop(); return a; };

/**
 * 시간대별 계획 줄 → [{planNo, startMin, cycle, offset, ringA, ringB}] (계획 번호, 시작 시각 순).
 * 주기 0 인 줄은 빈 칸이라 뺌 (실제 자료: 신광4거리 계획 1번에 00:00 주기 0 줄이 9개 붙어 옴, 2026-12-10)
 */
export function parseSlots(rows) {
  return (rows || []).map((m) => {
    const plan = int(m.INT_PLAN_NO), hh = int(m.OPER_PLAN_HH);
    if (plan == null || hh == null || !(int(m.INT_OPER_CYCLE_VAL) > 0)) return null;
    return { planNo: plan, startMin: hh * 60 + (int(m.OPER_PLAN_MI) || 0), cycle: int(m.INT_OPER_CYCLE_VAL) || 0, offset: int(m.INT_OPER_OFFSET_VAL) || 0, ringA: ring(m, "A"), ringB: ring(m, "B") };
  }).filter(Boolean).sort((a, b) => a.planNo - b.planNo || a.startMin - b.startMin);
}
/** 요일 줄 → {요일 코드: 계획 번호} */
export function parseWeekdays(rows) {
  const out = {};
  for (const m of rows || []) { const d = int(m.PLAN_DY), p = int(m.INT_PLAN_NO); if (d != null && p != null) out[d] = p; }
  return out;
}
/** 특수일 줄 → {"월-일": 계획 번호} (0 이나 빈 날짜는 뺌) */
export function parseHolidays(rows) {
  const out = {};
  for (const m of rows || []) {
    const mm = int(m.HOLY_PLAN_MM), dd = int(m.HOLY_PLAN_DD), p = int(m.INT_PLAN_NO);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && p > 0) out[mm + "-" + dd] = p;
  }
  return out;
}
/**
 * 요일 코드: 명세서 코드표는 1=월요일이지만 실제 자료는 1=일요일 … 7=토요일 (앱 2026-11 확인: 1번 요일 계획이 특수일 계획과 같고 2~6번이 같은 평일 계획).
 * d: {y, m, d, dow(0 일요일)}
 */
export const dayCode = (d) => d.dow + 1;
/** 오늘 쓰는 계획 번호 [번호, 특수일인지]. 특수일이면 그 계획, 아니면 요일 계획. 없으면 null */
export function planFor(d, weekdays, holidays) {
  const h = holidays[d.m + "-" + d.d];
  if (h) return [h, true];
  const w = weekdays[dayCode(d)];
  return w > 0 ? [w, false] : null;
}
/** 그 계획의 시간대 중 지금(하루 중 분) 쓰는 것과 다음 것. 자정 뒤 첫 시간대 전이면 전날 마지막 시간대가 이어짐 */
export function today(slots, planNo, holiday, minute) {
  const mine = slots.filter((s) => s.planNo === planNo).sort((a, b) => a.startMin - b.startMin);
  const current = [...mine].reverse().find((s) => s.startMin <= minute) || mine[mine.length - 1] || null;
  const next = mine.find((s) => s.startMin > minute) || null;
  return { planNo, holiday, slots: mine, current, next };
}
/** 한국 시각 지금 {y, m, d, dow, minute} */
export function kstNow(ms = Date.now()) {
  const t = new Date(ms + 9 * 3600000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay(), minute: t.getUTCHours() * 60 + t.getUTCMinutes() };
}
/** 서버 답 {op, wd, hd} → 오늘 계획 (없으면 null) */
export function todayPlan(j, now = kstNow()) {
  if (!j) return null;
  const pf = planFor(now, parseWeekdays(j.wd), parseHolidays(j.hd));
  if (!pf) return null;
  const t = today(parseSlots(j.op), pf[0], pf[1], now.minute);
  return t.slots.length ? t : null;
}
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const phases = (r) => r.map((v, i) => (v > 0 ? `${i + 1}현시 ${v}초` : null)).filter(Boolean).join(" · ");
/** 오늘 계획 → 카드 줄 */
export function planLines(p) {
  if (!p) return ["이 교차로의 신호 계획을 받지 못했어요. 잠시 뒤에 다시 열어 주세요."];
  const out = [`오늘 ${p.holiday ? "특수일 " : ""}계획 ${p.planNo}번`];
  const s = p.current;
  if (s) {
    out.push(`지금 시간대 ${hhmm(s.startMin)} ~ ${p.next ? hhmm(p.next.startMin) : "다음 날"} · 주기 ${s.cycle}초 · 옵셋 ${s.offset}초`);
    if (s.ringA.length || s.ringB.length) {
      if (!s.ringB.length || s.ringA.join() === s.ringB.join()) out.push(phases(s.ringA));
      else out.push("A링 " + phases(s.ringA), "B링 " + phases(s.ringB));
    }
  }
  if (p.slots.length > 1) out.push("오늘 주기: " + p.slots.map((x) => `${hhmm(x.startMin)} ${x.cycle}초`).join(" · "));
  return out;
}
const memo = new Map();
/** 교차로 하나의 오늘 계획 (페이지에 있는 동안 기억). x: intersections() 한 건 */
export function loadPlan(x) {
  if (!memo.has(x.id)) {
    memo.set(x.id, getJson("w/utic/sigplan", { r: x.r, n: x.name, no: x.no }).then((j) => todayPlan(j)).catch(() => { memo.delete(x.id); return null; }));
  }
  return memo.get(x.id);
}
