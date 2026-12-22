// 전국 길찾기 점검(tools/route_check.mjs)의 판정: 경로 없음·걷기보다 느림·너무 빠름·돌아감·갈아타기
import test from "node:test";
import assert from "node:assert/strict";
import { tooManyWarns, judge, CASES, LIMITS, townCases } from "../tools/route_check.mjs";

const A = [37.5663, 126.9779], B = [37.4979, 127.0276];   // 직선 약 8.7km
const route = (min, extra = {}) => ({
  status: "OK",
  routes: [{ totalTime: min * 60, totalDistance: 11000, transfers: 0, steps: [{ type: "BUS", vehicles: ["470"] }], ...extra }],
});

test("정상 경로는 OK", () => {
  const r = judge(A, B, route(39));
  assert.equal(r.level, "OK");
  assert.equal(r.rides, "470");
  assert.ok(Math.abs(r.km - 8.7) < 0.2);
});

test("경로 없음은 FAIL", () => {
  assert.equal(judge(A, B, { status: "NO_RESULTS", routes: [] }).level, "FAIL");
  assert.equal(judge(A, B, null).level, "FAIL");
});

test("걷기보다 훨씬 느리면 FAIL, 조금 느리면 WARN", () => {
  // 8.7km 걷기 어림 ≈ 163분
  assert.equal(judge(A, B, route(260)).level, "FAIL");
  assert.equal(judge(A, B, route(170)).level, "WARN");
  // 짧은 구간(2km 미만)은 많이 느려도 WARN
  const near = [37.5663, 126.9879];   // 약 0.9km
  assert.equal(judge(A, near, route(40)).level, "WARN");
});

test("너무 빠르면 FAIL", () => {
  assert.equal(judge(A, B, route(5)).level, "FAIL");   // 직선 시속 100km
});

test("크게 돌아가거나 갈아타기·걷기가 많으면 WARN", () => {
  assert.equal(judge(A, B, route(40, { totalDistance: 30000 })).level, "WARN");
  assert.equal(judge(A, B, route(40, { transfers: 4 })).level, "WARN");
  const walk = route(40, { steps: [{ type: "BUS", vehicles: ["1"] }, { type: "WALKING", distance: 800 }, { type: "BUS", vehicles: ["2"] }] });
  const r = judge(A, B, walk);
  assert.equal(r.level, "WARN");
  assert.equal(r.rides, "1 → 2");
});

test("점검 구간: 17개 시도 모두 있고 좌표가 한국 안", () => {
  const sido = new Set(CASES.map((c) => c[0]));
  assert.equal(sido.size, 17);
  for (const [, , a, b] of CASES) for (const [la, lo] of [a, b]) assert.ok(la > 33 && la < 39 && lo > 124 && lo < 132);
  assert.ok(LIMITS.maxKmh > 30);
});

test("시·군 구간(route_cases.json): 100곳 넘고, 좌표가 한국 안, 2~15km", () => {
  const t = townCases();
  assert.ok(t.length >= 100);
  for (const [sido, name, a, b] of t) {
    assert.ok(sido && name);
    for (const [la, lo] of [a, b]) assert.ok(la > 33 && la < 39 && lo > 124 && lo < 132);
    const km = Math.hypot((a[0] - b[0]) * 110.574, (a[1] - b[1]) * 111.32 * Math.cos((a[0] * Math.PI) / 180));
    assert.ok(km >= 1.9 && km <= 15.1, name);
  }
});

test("주의가 6%를 넘으면 실패로 알림", () => {
  assert.equal(tooManyWarns(2, 170), false);
  assert.equal(tooManyWarns(11, 170), true);
});
