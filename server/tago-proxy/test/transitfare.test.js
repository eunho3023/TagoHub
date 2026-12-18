import { test } from "node:test";
import assert from "node:assert/strict";
import { fareOf, capitalExtra } from "../site/js/transitfare.js";

const bus = (cate, km, kind = 0) => ({ type: "BUS", cate, kind, distance: km * 1000, vehicles: ["x"] });
const sub = (name, km) => ({ type: "SUBWAY", vehicles: [name], distance: km * 1000 });
const walk = { type: "WALKING", distance: 300, vehicles: [] };
const R = (...steps) => ({ steps });

test("수도권 거리 추가", () => {
  assert.equal(capitalExtra(9), 0);
  assert.equal(capitalExtra(10), 0);
  assert.equal(capitalExtra(12), 100);
  assert.equal(capitalExtra(20), 200);
  assert.equal(capitalExtra(50), 800);
  assert.equal(capitalExtra(58), 900);
  assert.equal(capitalExtra(35, 30), 100);
});

test("서울 버스 하나는 거리와 상관없이 기본요금", () => {
  assert.equal(fareOf(R(walk, bus("1100_1", 25), walk)), 1500);
  assert.equal(fareOf(R(bus("1100_6", 3))), 1200);
});

test("수도권 환승: 비싼 기본요금 + 합친 거리 추가", () => {
  assert.equal(fareOf(R(bus("1100_2", 4), sub("서울2호선", 14))), 1550 + 200);
  assert.equal(fareOf(R(bus("3100_01", 6), bus("1100_1", 3))), 1650);
  assert.equal(fareOf(R(bus("1100_4", 20), bus("1100_1", 15))), 3000 + 100);
});

test("지하철만: 10km 넘으면 5km마다 100원", () => {
  assert.equal(fareOf(R(sub("서울2호선", 8))), 1550);
  assert.equal(fareOf(R(sub("서울2호선", 18))), 1750);
});

test("부산·대구·대전: 무료 환승, 도시철도는 10km 기준 구간", () => {
  assert.equal(fareOf(R(bus("2100_1", 5), sub("부산1호선", 12))), 1800);
  assert.equal(fareOf(R(sub("부산2호선", 6))), 1600);
  assert.equal(fareOf(R(bus("2200_4", 5), sub("대구2호선", 9))), 1500);
  assert.equal(fareOf(R(bus("2200_1", 5))), 1950);
  assert.equal(fareOf(R(sub("대전1호선", 11))), 1650);
});

test("모르는 노선이나 권역이 섞이면 요금을 보이지 않음", () => {
  assert.equal(fareOf(R(bus("3100_05", 3))), null);
  assert.equal(fareOf(R(sub("신분당선", 10))), null);
  assert.equal(fareOf(R(bus("", 3))), null);
  assert.equal(fareOf(R(bus("1100_1", 3, 2))), null);
  assert.equal(fareOf(R(bus("2100_1", 3), bus("1100_1", 3))), null);
  assert.equal(fareOf(R(walk)), null);
});
