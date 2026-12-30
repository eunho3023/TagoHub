import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { parseWeekday, weekdayTrips, groupTerminals, idsOf, codePairs, inTago, mergeTrips, reachable, noTimetable, weekdayVias, weekdayNote } from "../site/js/coachweekday.js";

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

test("같은 이름·시·도 터미널은 하나로 묶고, 고속과 시외는 따로", () => {
  const rows = ["NAEK600", "NAEK601", "NAEK602"].map((id) => ({ id, name: "전주", region: "전북", lat: 35.83, lng: 127.13 }))
    .concat([{ id: "NAEK609", name: "전주시외", region: "전북" }, { id: "NAI5493301", name: "전주", region: "전북" }, { id: "NAEK700", name: "부산", region: "부산" }]);
  const g = groupTerminals(rows);
  assert.deepEqual(g.map((x) => [x.name, x.ids]), [["전주", ["NAEK600", "NAEK601", "NAEK602"]], ["전주시외", ["NAEK609"]], ["전주", ["NAI5493301"]], ["부산", ["NAEK700"]]]);
  assert.equal(g[0].id, "NAEK600");
  // 예전에 저장한 최근 조회(ids 없음)도 묶음으로
  assert.deepEqual(idsOf({ id: "NAEK602", name: "전주" }, g), ["NAEK600", "NAEK601", "NAEK602"]);
  assert.deepEqual(idsOf({ id: "NAX1" }, g), ["NAX1"]);
  assert.deepEqual(codePairs(["A", "B"], ["B", "C"]), [["A", "B"], ["A", "C"], ["B", "C"]]);
  assert.equal(codePairs(["a", "b", "c", "d", "e", "f"], ["1", "2", "3", "4", "5", "6"]).length, 30);
});

test("조합마다 받은 편 합치기: 같은 시각·등급은 하나(요금 있는 것), 시각 차례", () => {
  const m = mergeTrips([[{ depMin: 600, arrMin: 780, grade: "우등", fare: null }, { depMin: 420, arrMin: 600, grade: "일반", fare: 18000 }],
    [], [{ depMin: 600, arrMin: 780, grade: "우등", fare: 27000 }, { depMin: 600, arrMin: 780, grade: "일반", fare: 18000 }]]);
  assert.deepEqual(m.map((x) => [x.depMin, x.grade, x.fare]), [[420, "일반", 18000], [600, "우등", 27000], [600, "일반", 18000]]);
});

test("이어지는 터미널: 출발에서 갈 수 있는 곳 / 도착으로 올 수 있는 곳, 표에 없으면 null", () => {
  const db = parseWeekday(["V\t1", "M\tA\t1", "M\tB\t2", "M\tC\t3", "M\tD\t4", "M\tE\t5", "T\tr1\t1@600@600;2@650@640;3@700@700", "T\tr2\t4@600@600;2@700@690", "T\tr3\t5@600@600;1@700@700"].join("\n"));
  assert.deepEqual([...reachable(db, ["A"])].sort(), ["B", "C"]);
  assert.deepEqual([...reachable(db, ["B"])].sort(), ["C"]);
  assert.deepEqual([...reachable(db, ["B"], false)].sort(), ["A", "D"]);
  assert.deepEqual([...reachable(db, ["A"], false)].sort(), ["E"]);
  assert.equal(reachable(db, ["Z"]), null);
  // 표보다 나중에 생긴 노선(L)은 양쪽 방향으로 이어짐: 전주역 ↔ 부산
  const d2 = parseWeekday("M\tA\t1\nM\tB\t2\nL\tN\tA\nT\tr\t1@600@600;2@650@640");
  assert.deepEqual([...reachable(d2, ["N"])], ["A"]);
  assert.deepEqual([...reachable(d2, ["A"])].sort(), ["B", "N"]);
  assert.deepEqual([...reachable(d2, ["A"], false)], ["N"]);
  assert.equal(noTimetable(d2, ["N"]), false);
  // 표에 번호가 없거나, 번호는 있어도 서는 편이 없으면 시간표를 모르는 곳
  db.term.set("X", new Set([99]));
  assert.deepEqual([["A"], ["C"], ["Z", "C"], ["Z"], ["X"]].map((x) => noTimetable(db, x)), [false, false, false, true, true]);
});

test("사이에 서는 곳: 가장 많은 편의 차례, 휴게소 표시", () => {
  const db = parseWeekday(["V\t1", "M\tA\t1", "M\tA2\t9", "M\tB\t2", "S\t5\t35.87,127.07", "S\t6\t36.57,127.11\tR", "T\tr\t1@600@600;5@0@0;2@700@700",
    "T\tr\t1@610@610;5@0@0;6@0@0;2@710@710", "T\tr\t7@600@600;1@620@620;5@0@0;6@0@0;2@720@720;8@730@730", "T\tr\t2@600@600;1@700@700"].join("\n"));
  assert.deepEqual(weekdayVias(db, ["A", "A2"], ["B"]), [{ lat: 35.87, lng: 127.07, rest: false }, { lat: 36.57, lng: 127.11, rest: true }]);
  assert.deepEqual(weekdayVias(db, ["B"], ["A"]), []);
  assert.deepEqual(weekdayVias(db, ["없음"], ["A"]), []);
});

test("NAG 로 시작하는 정류소는 평일표에만 있어 국토교통부에 묻지 않음", () => {
  assert.deepEqual(["NAEK010", "NAI5042301", "NAG32070410"].map(inTago), [true, true, false]);
});

test("목록 위 안내: 못 받음과 없음, 오늘과 다른 날, 쉬는 날을 다르게", () => {
  assert.match(weekdayNote({ day: 1, suburb: true }), /^국토교통부 시간표에 오늘 편이 없어 국가교통DB 2025년 3월 평일 시간표를/);
  assert.doesNotMatch(weekdayNote({ day: 1 }), /이 날은/);
  assert.match(weekdayNote({ failed: true }), /^국토교통부 시간표를 받지 못해/);
  assert.match(weekdayNote({ day: 6, later: true, suburb: true }), /^시외버스는 당일 시간표만 공개돼서.*토요일/);
  assert.match(weekdayNote({ day: 7, later: true }), /^국토교통부 시간표에서 이 날 편을 찾지 못해.*일요일·공휴일/);
});
