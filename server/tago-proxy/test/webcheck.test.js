// 자동차·도보·자전거·검색·자료 점검(tools/web_check.mjs)의 판정
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeWay, ageDays, metroCounts, missingTrains, airValid } from "../tools/web_check.mjs";

test("점검: 길이 말이 되는지", () => {
  assert.equal(judgeWay("walk", 1000, { m: 1300, sec: 1170 }), null);
  assert.match(judgeWay("walk", 1000, null), /찾지 못함/);
  assert.match(judgeWay("walk", 1000, { m: 3100, sec: 2800 }), /돌아감/);
  assert.match(judgeWay("car", 5000, { m: 4000, sec: 600 }), /짧음/);
  assert.match(judgeWay("car", 5000, { m: 6000, sec: 100 }), /빠르기/);
});
test("점검: 열차 시간표에 빠진 번호, 항공 시간표가 지났는지", () => {
  assert.deepEqual(missingTrains(["1", "17", "999"], "1\tKTX\n17\tKTX\n"), ["999"]);
  const row = (from, to) => ["D", "JJA", "7C101", "GMP", "CJU", "06:25", "07:40", "월", from, to].join("\t");
  assert.equal(airValid([row("2026-10-25", "2027-03-27"), row("2026-03-29", "2026-10-24"), ""].join("\n"), "20261230"), 0.5);
  assert.equal(airValid("", "20261230"), 0);
});
test("점검: 자료 나이와 도시철도 열차 수", () => {
  assert.equal(ageDays("202612272139", Date.parse("2026-12-30T21:39:00+09:00")), 3);
  assert.equal(ageDays("", 0), null);
  assert.deepEqual(metroCounts("P\tBS\t1\nT\tBS\t1\t8\tD001\t\nT\tBS\t1\t7\tD001\t\nT\tDG\t2\t8\t1\t"), { BS: 1, DG: 1 });
});
