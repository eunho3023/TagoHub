import { test } from "node:test";
import assert from "node:assert/strict";
import { restNear } from "../site/js/amenity.js";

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
