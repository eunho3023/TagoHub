import { test } from "node:test";
import assert from "node:assert/strict";
import { fareOf, capitalExtra, sinbundangExtra } from "../site/js/transitfare.js";

const bus = (cate, km, kind = 0, name = "x") => ({ type: "BUS", cate, kind, distance: km * 1000, vehicles: [name] });
const sbd = (from, to, km) => ({ type: "SUBWAY", vehicles: ["신분당선"], distance: km * 1000, stops: [from, "가운데", to] });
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

test("공항철도: 청라국제도시를 지나 공항 쪽으로 가면 따로 정한 운임이라 모름", () => {
  const arex = (from, to) => ({ type: "SUBWAY", vehicles: ["공항철도"], distance: 40000, stops: [from, to] });
  for (const n of ["영종", "운서", "공항화물청사", "인천공항1터미널", "인천공항2터미널"]) assert.equal(fareOf(R(arex("서울", n))), null, n);
  assert.equal(fareOf(R(arex("서울", "청라국제도시"))), 1550 + 600);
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

test("울산: 일반·직행좌석(시계외)·리무진·지선, 갈아타면 비싼 쪽", () => {
  assert.equal(fareOf(R(bus("2600_03", 8))), 1500);
  assert.equal(fareOf(R(bus("2600_02", 20, 0, "1114"))), 2300);
  assert.equal(fareOf(R(bus("2600_02", 30, 0, "1214"))), 2900);
  assert.equal(fareOf(R(bus("2600_01", 30, 0, "5003"))), 3900);
  assert.equal(fareOf(R(bus("2600_04", 3), bus("2600_03", 6))), 1500);
  assert.equal(fareOf(R(bus("2600_05", 2))), 1000);
});

test("신분당선: 수도권 기본 + 거리 + 구간 별도운임 (신분당선 운임 안내)", () => {
  assert.equal(sinbundangExtra("신사(신분당선)", "강남(신분당선)"), 700);
  assert.equal(sinbundangExtra("강남", "판교"), 1000);
  assert.equal(sinbundangExtra("미금", "광교"), 1000);
  assert.equal(sinbundangExtra("광교중앙", "양재"), 1500);
  assert.equal(sinbundangExtra("신논현", "정자"), 1700);
  assert.equal(sinbundangExtra("신사", "광교"), 2200);
  assert.equal(sinbundangExtra("정자", "판교"), 1000);
  assert.equal(sinbundangExtra("서울역", "광교"), null);
  // 강남→판교 약 18km: 1,550 + 200 + 1,000
  assert.equal(fareOf(R(sbd("강남(신분당선)", "판교(신분당선)", 18))), 2750);
  // 2호선 6km 갈아타 강남→정자 약 21km (합 27km): 1,550 + 400 + 1,000
  assert.equal(fareOf(R(sub("서울2호선", 6), sbd("강남", "정자역", 21))), 2950);
  assert.equal(fareOf(R(sbd("어디", "광교", 10))), null);
});
