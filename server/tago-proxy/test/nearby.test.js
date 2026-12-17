import { test } from "node:test";
import assert from "node:assert/strict";

test("고른 자리 주변 시설: 찾는 거리 안, 가까운 순, 수 제한, 펼침 상자", async () => {
  const { closest, nearbyHtml, nearbyLine } = await import("../site/js/nearbytext.js");
  const list = [
    { name: "먼 곳", lat: 37.52, lng: 127.0 },
    { name: "가까운 곳", lat: 37.5005, lng: 127.0 },
    { name: "중간", lat: 37.503, lng: 127.0 },
    { name: "좌표 없음", lat: NaN, lng: 127.0 },
  ];
  const got = closest(list, 37.5, 127.0, 800, 5);
  assert.deepEqual(got.map((v) => v.x.name), ["가까운 곳", "중간"]);
  assert.equal(closest(list, 37.5, 127.0, 800, 1).length, 1);
  assert.equal(nearbyHtml("park", []), "");
  const html = nearbyHtml("gas", [{ x: { name: "<주유소>", brand: "SK", price: 1650 }, m: 420 }]);
  assert.match(html, /주변 주유소 1곳/);
  assert.match(html, /&lt;주유소&gt;/);
  assert.match(html, /420m/);
  assert.match(html, /휘발유 1,650원/);
  assert.deepEqual(nearbyLine("park", { kind: "공영", spaces: 30, fee: "유료" }), ["공영", "30면", "유료"]);
});

test("지도 탭 레이어에서 주유소·주차장·화장실·휴게소를 뺌 (도로 화면은 그대로)", async () => {
  const { MOVED_TO_PICK } = await import("../site/js/nearbytext.js");
  for (const k of ["gas", "park", "rest", "pl:toilet"]) assert.ok(MOVED_TO_PICK.has(k));
  assert.ok(!MOVED_TO_PICK.has("pl:buslane") && !MOVED_TO_PICK.has("river"));
});
