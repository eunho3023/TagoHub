// 지하철 시간표 방향: 상행·하행이 섞여 온 노선만 행선지로 다시 나눔 (site/js/subwaydirs.js)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mixedDirs, directions } from "../site/js/subwaydirs.js";

const t = (min, end, arrivalOnly = false) => ({ min, end, arrivalOnly });

test("김해경전철처럼 두 목록에 두 행선지가 반씩 섞이면 행선지별로", () => {
  const up = [t(324, "사상"), t(337, "가야대"), t(341, "사상"), t(359, "가야대")];
  const down = [t(313, "사상"), t(326, "가야대"), t(335, "사상"), t(346, "가야대")];
  assert.ok(mixedDirs(up, down));
  const d = directions(up, down);
  assert.deepEqual(d.map(([k]) => k).sort(), ["가야대 방면", "사상 방면"]);
  assert.deepEqual(d.find(([k]) => k === "사상 방면")[1].map((x) => x.min), [313, 324, 335, 341]);
});

test("보통 노선(방향마다 행선지가 다름)·짧게 도는 열차·순환선은 그대로", () => {
  const up = [t(300, "소요산"), t(310, "광운대"), t(320, "소요산")];
  const down = [t(305, "인천"), t(315, "신창"), t(325, "인천")];
  assert.ok(!mixedDirs(up, down));
  assert.deepEqual(directions(up, down).map(([k]) => k), ["상행", "하행"]);
  const ring = [t(300, "성수"), t(310, "신도림")];
  assert.deepEqual(directions(ring, ring, true).map(([k]) => k), ["상행", "하행"]);
  // 한 행선지가 대부분이면 섞였다고 보지 않음
  assert.ok(!mixedDirs([t(1, "A"), t(2, "A"), t(3, "A"), t(4, "A"), t(5, "B")], [t(1, "A"), t(2, "B")]));
});

import { parseOfficial } from "../site/js/subwayofficial.js";
test("공식 시각표 글 읽기: 36진수 분, 대문자는 종착", () => {
  const m = parseOfficial("T\tG1\t01\tU\tG2~성수|G3~신설동\t9ca 14bB\r\nS\tx\nT\tG1\t03\n");
  assert.deepEqual(m.get("G1|01|U"), [{ min: 336, end: "성수", arrivalOnly: false }, { min: 1451, end: "신설동", arrivalOnly: true }]);
  assert.equal(m.size, 1);
});
