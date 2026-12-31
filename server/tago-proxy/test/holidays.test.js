import { test } from "node:test";
import assert from "node:assert/strict";
import { isHoliday, scheduleIso } from "../site/js/holidays.js";
import { clockKST, metroClock } from "../site/js/railtrains.js";

const kst = (iso) => Date.parse(iso + "+09:00");

test("공휴일·대체공휴일은 휴일, 보통 평일은 아님", () => {
  assert.equal(isHoliday(2026, 9, 25), true);    // 추석
  assert.equal(isHoliday(2026, 10, 5), true);    // 개천절 대체공휴일
  assert.equal(isHoliday(2027, 2, 9), true);     // 설날 대체공휴일
  assert.equal(isHoliday(2028, 5, 1), true);     // 노동절(월)
  assert.equal(isHoliday(2028, 7, 17), true);    // 제헌절(월)
  assert.equal(isHoliday(2027, 5, 3), true);     // 노동절(토) 대체공휴일
  assert.equal(isHoliday(2027, 7, 19), true);    // 제헌절(토) 대체공휴일
  assert.equal(isHoliday(2026, 12, 16), false);
  assert.equal(scheduleIso(2026, 9, 25, 5), 7);  // 금요일이지만 일요일 시간표
  assert.equal(scheduleIso(2026, 12, 16, 3), 3);
});

test("지하철 시간표 열차: 평일 공휴일은 휴일(9), 새벽은 전날 운행일로", () => {
  assert.equal(metroClock(clockKST(kst("2026-09-25T12:00:00"))).day, "9");   // 추석(금)
  assert.equal(metroClock(clockKST(kst("2026-09-26T01:00:00"))).day, "9");   // 토 새벽 1시 = 25일(추석·금) 운행일
  assert.equal(metroClock(clockKST(kst("2026-12-17T01:00:00"))).day, "8");   // 목 새벽 1시 = 16일(수) 운행일
  assert.equal(metroClock(clockKST(kst("2026-12-16T12:00:00"))).day, "8");
  assert.equal(metroClock({ iso: 5, sec: 43200 }).day, "8");                   // 날짜를 모르면 요일만
});

test("지하철 역 시간표 요일: 새벽 3시 전은 전날 운행일 (버스는 그대로, 앱 HolidaysTest 와 같음)", async () => {
  // core.js 가 브라우저 전역을 씀: 최소한으로 흉내
  const noop = { addEventListener() {}, removeEventListener() {} };
  globalThis.location ||= { search: "", href: "http://localhost/" };
  globalThis.document ||= { hidden: false, ...noop };
  globalThis.window ||= noop;
  const { serviceDay, scheduleDay } = await import("../site/js/core.js");
  const at = (y, m, d, h, dow) => ({ y, m, d, h, mi: 30, dow });
  assert.equal(serviceDay(at(2027, 1, 1, 0, 5)), 4);    // 신정(금) 00:30 = 12/31(목) 운행
  assert.equal(serviceDay(at(2027, 1, 1, 3, 5)), 7);    // 03:30 부터 신정(휴일)
  assert.equal(serviceDay(at(2027, 1, 4, 1, 1)), 7);    // 월 01:30 = 일요일 운행
  assert.equal(serviceDay(at(2026, 12, 19, 2, 6)), 5);  // 토 02:30 = 금요일 운행
  assert.equal(scheduleDay(at(2027, 1, 1, 0, 5)), 7);
});
