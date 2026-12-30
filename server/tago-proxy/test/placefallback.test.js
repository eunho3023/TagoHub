import { test } from "node:test";
import assert from "node:assert/strict";
import { localPlaces, withinKm, addressLike } from "../site/js/placefallback.js";

const groups = [
  { name: "홍대입구", lat: 37.557, lng: 126.924, lines: ["2호선", "공항철도"] },
  { name: "서울역", lat: 37.553, lng: 126.97, lines: ["1호선"] },
  { name: "잠실", lat: 37.513, lng: 127.1, lines: ["2호선", "8호선"] },
  { name: "잠실새내", lat: 37.511, lng: 127.086, lines: ["2호선"] },
];
const stops = [{ name: "홍대입구역", lat: 37.5571, lng: 126.9241, no: "14001" }, { name: "잠실역", lat: 37.5132, lng: 127.1002 }];

test("역 이름은 '역'을 붙이든 말든 찾고, 역이 정류장보다 먼저", () => {
  const a = localPlaces("홍대입구역", groups, stops);
  assert.equal(a[0].name, "홍대입구역");
  assert.equal(a[0].category, "지하철역");
  assert.equal(a[0].address, "2호선 · 공항철도");
  assert.equal(a[1].category, "버스정류장");
  assert.equal(localPlaces("서울역", groups, [])[0].name, "서울역");
});

test("꼭 맞는 이름 먼저, 그다음 앞이 맞는 것", () => {
  const a = localPlaces("잠실", groups, []);
  assert.deepEqual(a.map((p) => p.name), ["잠실역", "잠실새내역"]);
});

test("withinKm: 지도 범위(가운데에서 km) 밖은 뺌, 가운데나 반경이 없으면 그대로", () => {
  const c = { lat: 35.8242, lng: 127.148 };   // 전주
  const list = [{ name: "가까운", lat: 35.826, lng: 127.15 }, { name: "서울", lat: 37.5665, lng: 126.978 }];
  assert.deepEqual(withinKm(list, c, 3).map((p) => p.name), ["가까운"]);
  assert.equal(withinKm(list, c, 500).length, 2);
  assert.equal(withinKm(list, null, 3).length, 2);
  assert.equal(withinKm(list, c, 0).length, 2);
});

test("맞는 것이 없거나 빈 검색어", () => {
  assert.deepEqual(localPlaces("스타벅스", groups, stops), []);
  assert.deepEqual(localPlaces("  ", groups, stops), []);
});

test("주소처럼 생긴 말만 주소로 물음", () => {
  for (const q of ["세종대로 110", "노송광장로10", "서노송동 568-1", "종로3가 10", "도고리 산 12", "세종대로110길 5"]) assert.equal(addressLike(q), true, q);
  for (const q of ["전주 61", "61", "강남역 3번 출구", "102번", "전주역"]) assert.equal(addressLike(q), false, q);
});
