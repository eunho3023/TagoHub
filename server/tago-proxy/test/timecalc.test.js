import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTimes, dayKey, busFixPayload, shiftStops } from "../site/js/timecalc.js";

test("버스 시각 읽기: 여러 모양, 24시 넘는 막차, 못 읽는 조각", () => {
  assert.deepEqual(parseTimes("06:10 6:40, 0710 · 23:55 24:20 06:10"), { times: [370, 400, 430, 1435, 1460], bad: [] });
  assert.deepEqual(parseTimes("6시 07:61").bad, ["6시", "07:61"]);
  assert.equal(dayKey(3), "weekday");
  assert.equal(dayKey(6), "sat");
  assert.equal(dayKey(7), "holi");
});

test("정류장 하나에서 고친 시각 → 기점 출발 시각 (걸리는 분을 뺌), 다른 요일은 그대로", () => {
  // 기점에서 이 정류장까지 12.4분 → 12분: 07:12 → 기점 07:00
  const p = busFixPayload([432, 492], 12.4, "sat", { weekday: [360, 420], sat: [400], holi: [] });
  assert.deepEqual(p, { weekday: [360, 420], sat: [420, 480] });
  // 자정 직후 정류장 시각은 전날 기점 출발
  assert.deepEqual(busFixPayload([5], 10, "weekday", {}).weekday, [1435]);
  // 모두 지우면 그날 운행 없음
  assert.deepEqual(busFixPayload([], 10, "holi", { weekday: [360] }), { weekday: [360], holi: [], exact: true });
});

test("기차 고치기: 한 역을 바꾸면 뒤 역도 같은 만큼 (끄면 그 칸만)", () => {
  const rows = [["서울", null, 600], ["대전", 660, 662], ["부산", 750, null]];
  assert.deepEqual(shiftStops(rows, 1, 1, 665), [["서울", null, 600], ["대전", 665, 667], ["부산", 755, null]]);
  assert.deepEqual(shiftStops(rows, 1, 2, 670), [["서울", null, 600], ["대전", 660, 670], ["부산", 758, null]]);
  assert.deepEqual(shiftStops(rows, 1, 1, 665, false), [["서울", null, 600], ["대전", 665, 662], ["부산", 750, null]]);
  assert.deepEqual(rows[1], ["대전", 660, 662]);   // 원본은 그대로
});
