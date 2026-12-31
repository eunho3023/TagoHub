import { test } from "node:test";
import assert from "node:assert/strict";
import { basisOf, rangeOf, orderOf, bestTags, walkSec, rideable, trainToday, trainNos, changedLates } from "../site/js/transitpick.js";

const walk = (time) => ({ type: "WALKING", time });
const bus = (o = {}) => ({ type: "BUS", time: 600, wait: 300, headway: 600, ...o });
const sub = (o = {}) => ({ type: "SUBWAY", time: 600, wait: 180, headway: 360, ...o });
const r = (steps, o = {}) => ({ steps, totalTime: steps.reduce((a, s) => a + s.time + (s.wait || 0), 0), transfers: steps.filter((s) => s.type !== "WALKING").length - 1, fare: 1500, ...o });

test("무엇으로 맞춘 시간인지", () => {
  assert.equal(basisOf(r([walk(60), bus()])), "est");
  assert.equal(basisOf(r([bus({ live: { sec: 100 } })])), "live");
  assert.equal(basisOf(r([bus({ sched: 30000 }), sub({ sched: 0 })])), "sched");   // 자정(0)도 아는 시각
  assert.equal(basisOf(r([bus({ live: { sec: 100 } }), bus()])), "mix");
  assert.equal(basisOf(r([walk(60)])), "est");
});

test("범위: 어림한 기다림만 넣고, 아는 것뿐이면 없음", () => {
  // 걷기 5분 + 기다림 5분(배차 10분) + 타기 10분 → 빠르면 15분, 늦으면 25분
  assert.deepEqual(rangeOf(r([walk(300), bus()])), [15, 25]);
  assert.equal(rangeOf(r([walk(300), bus({ live: { sec: 1 } })])), null);
  // 배차를 모르면 어림한 만큼 더
  assert.deepEqual(rangeOf(r([bus({ headway: null })])), [10, 20]);
  // 뜸한 버스(배차 100분, 어림은 30분까지만): 100분 다 기다릴 수 있음
  assert.deepEqual(rangeOf(r([bus({ headway: 6000, wait: 1800 })])), [10, 110]);
  assert.equal(rangeOf(r([bus({ headway: 120, wait: 60 })])), null);
});

test("줄 세우기와 가장 나은 점", () => {
  const a = r([walk(600), bus()], { fare: 1500 }), b = r([walk(60), bus(), sub()], { fare: null }), c = r([walk(300), bus({ time: 2400 })], { fare: 1200 });
  const all = [a, b, c];
  assert.equal(walkSec(b), 60);
  assert.deepEqual(orderOf(all, "best"), [0, 1, 2]);
  assert.deepEqual(orderOf(all, "fast"), [0, 1, 2]);
  assert.deepEqual(orderOf(all, "transfer"), [0, 2, 1]);
  assert.deepEqual(orderOf(all, "walk"), [1, 2, 0]);
  assert.deepEqual(orderOf(all, "fare"), [2, 0, 1]);   // 요금을 모르면 맨 뒤
  assert.deepEqual(bestTags(all), [["가장 빨라요", "환승이 가장 적어요"], ["가장 적게 걸어요"], ["환승이 가장 적어요"]]);   // b 요금을 모르니 싸다고 하지 않음
  assert.ok(bestTags([a, c])[1].includes("가장 싸요"));
  assert.deepEqual(bestTags([a]), [[]]);
  assert.deepEqual(bestTags([a, { ...a }]), [[], []]);
});

test("막차가 지난 경로는 목록에서 뺌", () => {
  const a = r([bus()]), b = r([bus()], { missed: true });
  assert.deepEqual(rideable([a, b]), [a]);
  assert.deepEqual(rideable([b]), []);
});

test("고친 지연이 걸리는 경로: 오늘 떠나는 기차만, 달라진 열차 번호만", () => {
  const now = Date.UTC(2026, 11, 31, 3), train = { type: "TRAIN", time: 600, vehicles: ["KTX 101"] };   // 한국 12시
  assert.equal(trainToday(r([bus()]), now), false);
  assert.equal(trainToday(r([train]), now), true);
  assert.equal(trainToday(r([train], { leaveAt: now + 11 * 3600e3 }), now), true);
  assert.equal(trainToday(r([train], { leaveAt: now + 13 * 3600e3 }), now), false);
  assert.deepEqual(trainNos(r([bus({ vehicles: ["700"] }), train])), ["101"]);
  assert.deepEqual([...changedLates({ 101: { 가: 5, 나: 3 }, 103: { 가: 1 } }, { 101: { 나: 3, 가: 5 }, 105: { 가: 0 } })].sort(), ["103", "105"]);
  assert.equal(changedLates(undefined, {}).size, 0);
});
