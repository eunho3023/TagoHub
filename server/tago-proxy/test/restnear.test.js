import { test } from "node:test";
import assert from "node:assert/strict";
import { restNear, roadsideStop, addressOnly } from "../site/js/amenity.js";

const list = [
  { id: "a", name: "가나(부산)휴게소", lat: 36.5, lng: 127.3 },
  { id: "b", name: "가나(서울)휴게소", lat: 36.5, lng: 127.302 },   // 길 건너 약 179m
];

test("휴게소 자리를 누르면 가까운 쪽 휴게소", () => {
  assert.equal(restNear(list, 36.5001, 127.3002).id, "a");
  assert.equal(restNear(list, 36.5001, 127.3018).id, "b");
});
test("이름에 방향이 있으면 그 방향 휴게소", () => {
  assert.equal(restNear(list, 36.5001, 127.3002, "가나휴게소(서울방향)").id, "b");
});
test("휴게소가 아닌 곳은 없음, 이름이 휴게소면 조금 멀어도 찾음", () => {
  const p = [36.5025, 127.3];   // 약 276m
  assert.equal(restNear(list, ...p, "충청북도 어딘가 12-3"), null);
  assert.equal(restNear(list, ...p, "가나휴게소").id, "a");
  assert.equal(restNear(null, 36.5, 127.3), null);
});
test("이름 자리에 주소만 있는지", () => {
  for (const n of ["지도에서 고른 곳", "충청남도 공주시 정안면 논산천안고속도로 57", "충청북도 충주시 중앙탑면 용전리 산 56-20", "전북특별자치도 남원시 광주대구고속도로 51 (화정동)", "경기도 이천시 신둔면 서이천로853번길 346-151"]) assert.ok(addressOnly(n), n);
  for (const n of ["정안알밤(논산)휴게소", "내 위치", "승주(하)휴게실", "전주시청", "", null]) assert.ok(!addressOnly(n), String(n));
});
test("길찾기: 주소뿐이어도 휴게소 자리면 휴게소, 옆 마을은 아님", () => {
  const at = (m, name, address) => roadsideStop(list, { lat: 36.5 - m / 110540, lng: 127.3, name, address })?.id ?? null;
  assert.equal(at(140, "가나빌딩 별관"), null);          // 주소 꼴이 아니면 100m
  assert.equal(at(140, "충청북도 음성군 금왕읍 용계리 190-3"), "a");
  assert.equal(at(170, "충청북도 음성군 금왕읍 용계리 190-3"), null);
  assert.equal(at(170, "충청북도 음성군 금왕읍 평택제천고속도로 69"), "a");
  assert.equal(at(170, "가나빌딩", "금왕읍 평택제천고속도로 69"), "a");
  assert.equal(at(90, "내 위치"), "a");
  assert.equal(at(120, "내 위치"), null);
  assert.equal(at(300, "가나주유소"), null);                    // 휴게소 밖의 동네 주유소
  assert.equal(at(300, "가나휴게소"), "a");
});
