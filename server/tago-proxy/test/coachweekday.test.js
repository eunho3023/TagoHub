import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { parseWeekday, weekdayTrips } from "../site/js/coachweekday.js";

const SAMPLE = [
  "V\t202503",
  "M\tNAI_A\t0",
  "M\tNAI_B\t2,3",
  "M\tNAI_C\t1",
  "T\tA-B\t0@425@425;1@460@455;2@504@504",
  "T\tA-B\t0@425@425;1@460@455;2@504@504",   // 같은 편이 두 번 → 하나만
  "T\tB-A\t2@600@600;0@680@680",             // 반대 방향 → 안 나옴
  "T\t심야\t0@1450@1450;3@1530@1530",         // 자정 넘은 출발 → 0시 기준으로
  "T\tC 경유\t4@300@300;0@330@330;3@400@400",
].join("\n");

test("평일 기준: 출발 터미널 다음에 도착 터미널이 오는 편만, 출발 순", () => {
  const db = parseWeekday(SAMPLE);
  assert.equal(db.version, "202503");
  assert.deepEqual(weekdayTrips(db, "NAI_A", "NAI_B"), [
    { depMin: 10, arrMin: 90, route: "심야" },
    { depMin: 330, arrMin: 400, route: "C 경유" },
    { depMin: 425, arrMin: 504, route: "A-B" },
  ]);
  assert.deepEqual(weekdayTrips(db, "NAI_C", "NAI_B").map((x) => x.depMin), [460]);
  assert.deepEqual(weekdayTrips(db, "NAI_A", "없음"), []);
});

test("실제 자료: 전주시외터미널 → 유성복합 (국토교통부 API 에 없는 구간)", { skip: !existsSync(new URL("../../../app/src/main/assets/coach_weekday.tsv", import.meta.url)) }, () => {
  const db = parseWeekday(readFileSync(new URL("../../../app/src/main/assets/coach_weekday.tsv", import.meta.url), "utf8"));
  const t = weekdayTrips(db, "NAI5493301", "NAI3417501");
  assert.ok(t.length >= 20, `${t.length}편`);
  assert.equal(t[0].depMin, 7 * 60 + 5);
  assert.ok(t.every((x) => x.arrMin > x.depMin && x.arrMin - x.depMin < 180));
  assert.ok(weekdayTrips(db, "NAEK020", "NAEK600").length >= 50);   // 센트럴시티 → 전주 고속
});
