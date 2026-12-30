import test from "node:test";
import assert from "node:assert/strict";
globalThis.location ||= { search: "", href: "http://localhost/", hash: "" };
const { liftStations, brokenLifts } = await import("../site/js/easywalk.js");
const { costOf, findRide, MAX_M, SPEED } = await import("../site/js/walkroute.js");

test("육교 적게: 육교만 멀게 치고 나머지는 걷기와 같음 (앱 EasyWalkTest 와 같은 값)", () => {
  assert.equal(costOf(32, "walk"), 1);
  assert.equal(costOf(32, "easy"), 4);
  for (const f of [0, 1, 4, 16, 64]) assert.equal(costOf(f, "easy"), costOf(f, "walk"));
  assert.equal(MAX_M.easy, MAX_M.walk); assert.equal(SPEED.easy, SPEED.walk);
});

test("고장 승강기: 수도권 1~8호선의 타고 내리는 역만, 엘리베이터·리프트만", () => {
  const seoul = [[37.49, 127.02], [37.5, 127.03]], busan = [[35.1, 129.0], [35.2, 129.0]];
  const s = (line, stops, points) => ({ type: "SUBWAY", vehicles: [line], stops, points });
  assert.deepEqual(liftStations([s("서울2호선", ["강남", "교대(법원)"], seoul), s("서울3호선<하행>", ["교대역", "양재"], seoul), s("부산1호선", ["서면", "시청"], busan), s("신분당선", ["강남", "판교"], seoul), { type: "BUS", stops: [], vehicles: [] }]), ["강남", "교대", "양재"]);
  const t = { 강남: [["EV", "3번 출구 앞", "", 0, "2"], ["ES", "가", "", 0, "2"], ["EV", "나", "", 1, "2"]], 양재: [["ES", "가", "", 0, "3"]] };
  assert.deepEqual(brokenLifts(t, ["강남", "교대", "양재"]), ["강남역 엘리베이터 1대를 지금 쓸 수 없어요 (3번 출구 앞)"]);
  assert.deepEqual(brokenLifts(null, ["강남"]), []);
});
