import { test } from "node:test";
import assert from "node:assert/strict";
import { floorOrder, floorName, floorGroups, shopsHtml, bldgDots } from "../site/js/shops.js";

test("건물 가게 층: 지하·지상 차례, 모르는 층은 null", () => {
  assert.equal(floorOrder("B1"), -1); assert.equal(floorOrder("지하2"), -2); assert.equal(floorOrder("지1"), -1);
  assert.equal(floorOrder("-3"), -3); assert.equal(floorOrder("2"), 2); assert.equal(floorOrder("2층"), 2);
  assert.equal(floorOrder(""), null); assert.equal(floorOrder(null), null); assert.equal(floorOrder("옥상"), null);
  assert.equal(floorName(-1), "지하 1층"); assert.equal(floorName(3), "3층"); assert.equal(floorName(null), "층 정보 없음");
});

test("건물 가게 층별 묶기: 지하부터 위로, 층 모르는 가게는 맨 뒤", () => {
  const g = floorGroups([{ name: "a", floor: "2" }, { name: "b", floor: null }, { name: "c", floor: "B1" }, { name: "d", floor: "1" }, { name: "e", floor: "2" }]);
  assert.deepEqual(g.map(([f, v]) => [f, v.map((x) => x.name)]), [["지하 1층", ["c"]], ["1층", ["d"]], ["2층", ["a", "e"]], ["층 정보 없음", ["b"]]]);
  assert.equal(shopsHtml([], "x"), "");
  assert.match(shopsHtml([{ name: "<카페>", category: "카페", floor: "1" }], "가게 1곳"), /&lt;카페&gt;.*<i>카페<\/i>/);
});

test("건물 점: 화면 안만, 가게 2곳 이상이면 수", () => {
  const b = { s: 37, n: 38, w: 127, e: 128 };
  const d = bldgDots([{ bldg: "1", lat: 37.5, lng: 127.5, count: 12 }, { bldg: "2", lat: 37.5, lng: 127.5, count: 1 }, { bldg: "3", lat: 36, lng: 127.5, count: 5 }], b);
  assert.deepEqual(d.map((x) => [x.id, x.label]), [["bd:1", "12"], ["bd:2", null]]);
});
