import { test } from "node:test";
import assert from "node:assert/strict";
import { sigPlanUrl, sigPlanRows } from "../src/proxy.js";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const { parseIntersections, parseSlots, parseWeekdays, parseHolidays, planFor, today, todayPlan, planLines, kstNow } = await import("../site/js/sigplan.js");

test("신호 계획 주소: http, 인천·대구만, 이름은 UTF-8 로, 키가 없으면 null", () => {
  const u = sigPlanUrl("a b", "op", "L02", "신광4거리", 2);
  assert.match(u, /^http:\/\/tsihub\.utic\.go\.kr\/tsi\/api\/PlanCrossRoadInfoService\/getPlanCROPInfo\?serviceKey=a%20b&type=json&srchCTId=L02&srchCRNm=%EC%8B%A0%EA%B4%914%EA%B1%B0%EB%A6%AC&pageNo=2&numOfRows=100$/);
  assert.match(sigPlanUrl("x%2B", "hd", "L29", "a"), /getPlanCRHDInfo\?serviceKey=x%2B&/);
  assert.equal(sigPlanUrl("", "op", "L02", "a"), null);
  assert.equal(sigPlanUrl("k", "op", "L01", "a"), null);
  assert.equal(sigPlanUrl("k", "zz", "L02", "a"), null);
  assert.equal(sigPlanUrl("k", "op", "L02", ""), null);
});

test("신호 계획 답: 이 교차로 줄만, 필요한 칸만, 오류면 null", () => {
  const head = { totCount: "160", resultCode: "0", totPage: "2" };
  const r = sigPlanRows(JSON.stringify([head, { INT_NO: "1001", INT_NM: "x", INT_PLAN_NO: "1", A_RING_1_PHASE_VAL: "63", COLLCT_DTIME: "t" }, { INT_NO: "1002", INT_PLAN_NO: "2" }]), "1001");
  assert.deepEqual(r, { pages: 2, rows: [{ INT_PLAN_NO: "1", A_RING_1_PHASE_VAL: "63" }] });
  assert.equal(sigPlanRows(JSON.stringify([{ resultCode: "30" }]), "1"), null);
  assert.equal(sigPlanRows("<html>", "1"), null);
});

test("교차로 표 읽기", () => {
  assert.deepEqual(parseIntersections("L02\t1001\t신광4거리\t37.46\t126.63\r\nbad\nL29\t5\t\t35.8\t128.6\nL02\t\tx\t1\t2"), [
    { id: "L02:1001", r: "L02", no: "1001", name: "신광4거리", lat: 37.46, lng: 126.63 },
    { id: "L29:5", r: "L29", no: "5", name: "교차로", lat: 35.8, lng: 128.6 },
  ]);
});

const slot = (plan, hh, cyc, a) => ({ INT_PLAN_NO: String(plan), OPER_PLAN_HH: String(hh), OPER_PLAN_MI: "0", INT_OPER_CYCLE_VAL: String(cyc), INT_OPER_OFFSET_VAL: "10",
  ...Object.fromEntries(a.map((v, i) => ["A_RING_" + (i + 1) + "_PHASE_VAL", String(v)])), ...Object.fromEntries(a.map((v, i) => ["B_RING_" + (i + 1) + "_PHASE_VAL", String(v)])) });

test("신호 계획: 요일(1=일요일)·특수일로 오늘 계획, 지금 시간대와 다음", () => {
  const slots = parseSlots([slot(1, 22, 120, [60, 60]), slot(1, 6, 160, [63, 45, 52, 0]), slot(2, 0, 100, [50, 50]), slot(1, 0, 0, [0, 0])]);
  assert.deepEqual(slots.map((s) => [s.planNo, s.startMin, s.ringA]), [[1, 360, [63, 45, 52]], [1, 1320, [60, 60]], [2, 0, [50, 50]]]);
  const wd = parseWeekdays([{ PLAN_DY: "1", INT_PLAN_NO: "2" }, { PLAN_DY: "4", INT_PLAN_NO: "1" }]);
  const hd = parseHolidays([{ HOLY_PLAN_MM: "12", HOLY_PLAN_DD: "25", INT_PLAN_NO: "2" }, { HOLY_PLAN_MM: "0", HOLY_PLAN_DD: "0", INT_PLAN_NO: "3" }]);
  assert.deepEqual(hd, { "12-25": 2 });
  // 2026-12-09 수요일(dow 3) → 요일 코드 4 → 계획 1
  assert.deepEqual(planFor({ m: 12, d: 9, dow: 3 }, wd, hd), [1, false]);
  assert.deepEqual(planFor({ m: 12, d: 25, dow: 5 }, wd, hd), [2, true]);
  assert.deepEqual(planFor({ m: 12, d: 13, dow: 0 }, wd, hd), [2, false]);
  assert.equal(planFor({ m: 12, d: 10, dow: 4 }, wd, hd), null);
  const t = today(slots, 1, false, 7 * 60);
  assert.deepEqual([t.current.startMin, t.next.startMin], [360, 1320]);
  // 자정 뒤 첫 시간대 전이면 전날 마지막 시간대
  const early = today(slots, 1, false, 3 * 60);
  assert.deepEqual([early.current.startMin, early.next.startMin], [1320, 360]);
});

test("신호 계획 카드 줄", () => {
  const j = { op: [slot(1, 6, 160, [63, 45, 52]), slot(1, 22, 120, [60, 60])], wd: [{ PLAN_DY: "4", INT_PLAN_NO: "1" }], hd: [] };
  const p = todayPlan(j, { m: 12, d: 9, dow: 3, minute: 7 * 60 });
  assert.deepEqual(planLines(p), ["오늘 계획 1번", "지금 시간대 06:00 ~ 22:00 · 주기 160초 · 옵셋 10초", "1현시 63초 · 2현시 45초 · 3현시 52초", "오늘 주기: 06:00 160초 · 22:00 120초"]);
  assert.equal(todayPlan({ op: [], wd: [], hd: [] }), null);
  assert.match(planLines(null)[0], /받지 못했어요/);
  assert.deepEqual(kstNow(Date.UTC(2026, 11, 9, 16, 30)), { y: 2026, m: 12, d: 10, dow: 4, minute: 90 });
});
