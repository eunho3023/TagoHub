import { test } from "node:test";
import assert from "node:assert/strict";
import { rough, roughRange, cellSpots, sortPlaces, cellStores, meters, baseSpot, tripSpot } from "../site/js/rough.js";
import { pubRequest } from "../src/pubgeo.js";

test("보내는 자리는 약 1km 칸: 같은 칸이면 어디서 물어도 같은 값", () => {
  assert.deepEqual(rough({ lat: 35.82412, lng: 127.14788 }), { lat: 35.82, lng: 127.15 });
  assert.deepEqual(rough({ lat: 35.8163, lng: 127.1532 }), rough({ lat: 35.8242, lng: 127.1468 }));
  assert.equal(rough(null), null);
  assert.equal(rough({ lat: NaN, lng: 1 }), null);
  assert.deepEqual(roughRange({ lat: 35.82412, lng: 127.14788 }, "1.5"), { lat: 35.824, lng: 127.148, r: "1.6" });
  assert.equal(roughRange({ lat: 35, lng: 127 }, "20.0").r, "20.0");
});

test("가까운 순의 기준: 내가 보이는 지도 안이거나 20km 안이면 내 위치, 다른 도시를 보면 지도 가운데", () => {
  const me = [36.3504, 127.3845], wide = { s: 33, w: 124, n: 39, e: 131 };
  assert.deepEqual(baseSpot(me, [35.82, 127.15]), { lat: 36.3504, lng: 127.3845, mine: true });             // 기본은 내 위치
  assert.deepEqual(baseSpot(me, [35.82, 127.15], "map"), { lat: 35.82, lng: 127.15, mine: false });
  assert.equal(baseSpot(null, [35.82, 127.15]).mine, false);                                                // 내 위치를 모르면 지도 가운데
  assert.equal(baseSpot(me, null, "map").mine, true);
  assert.equal(baseSpot(null, null, null), null);
});

test("길찾기: 도착은 정해 둔 출발에서 가까운 순 (전주역 → 전북대학교가 익산 캠퍼스 먼저 나오지 않게)", () => {
  const me = { lat: 37.5, lng: 127, mine: true }, mid = { lat: 36, lng: 127, mine: false }, jeonju = { name: "전주역", lat: 35.8497, lng: 127.1617 };
  const s = tripSpot(me, "me", "to", jeonju, null);
  assert.deepEqual([s.lat, s.mine, s.label], [35.8497, false, "출발 「전주역」"]);
  const uni = [{ name: "전북대학교", address: "익산", lat: 35.967, lng: 126.957 }, { name: "전북대학교", address: "전주", lat: 35.8468, lng: 127.1294 }];
  assert.equal(sortPlaces(uni, "전북대학교", s)[0].address, "전주");
  assert.equal(tripSpot(me, "me", "via", jeonju, null).label, "출발 「전주역」");
  assert.equal(tripSpot(me, "map", "to", jeonju, null), me);                                   // 지도 중심을 고르면 그대로
  assert.equal(tripSpot(me, "me", "to", { ...jeonju, name: "내 위치" }, null), me);
  assert.equal(tripSpot(me, "me", "from", null, jeonju), me);                                  // 출발은 내 위치부터
  assert.equal(tripSpot(mid, "me", "from", null, jeonju).label, "도착 「전주역」");
  assert.equal(tripSpot(null, "me", "to", null, null), null);
});

test("장소를 정확한 자리에서 다시 줄 세움: 꼭 맞는 이름, 가까운 곳, 먼 곳", () => {
  const at = { lat: 35.8241, lng: 127.1478 };
  const l = [{ name: "하이마트 군산점", lat: 35.97, lng: 126.7 }, { name: "롯데하이마트 나", lat: 35.83, lng: 127.15 }, { name: "롯데하이마트 가", lat: 35.8242, lng: 127.148 }, { name: "하이마트", lat: 37.5, lng: 127 }];
  assert.deepEqual(sortPlaces(l, "하이마트", at).map((p) => p.name), ["하이마트", "롯데하이마트 가", "롯데하이마트 나", "하이마트 군산점"]);
  // 딸린 자리는 그곳 뒤로, 조금 더 멀어도 검색어로 시작하는 곳 먼저. 주차장을 찾으면 그대로
  const h = [{ name: "시청 주차장", lat: 35.8242, lng: 127.148 }, { name: "구시청", lat: 35.8242, lng: 127.148 }, { name: "시청별관", lat: 35.829, lng: 127.148 }];
  assert.deepEqual(sortPlaces(h, "시청", at).map((p) => p.name), ["시청별관", "구시청", "시청 주차장"]);
  assert.equal(sortPlaces(h, "시청 주차장", at)[0].name, "시청 주차장");
  assert.equal(sortPlaces(l, "하이마트", null), l);
  assert.equal(sortPlaces([...l, { name: "세종대로 110", lat: 37.56, lng: 126.97, addr: true }], "하이마트", at)[0].addr, true);   // 주소는 늘 앞
  assert.equal(sortPlaces(l, "ㅎㅇㅁㅌ", at), l);
});

test("가게: 칸 가운데에서 45곳이 안 차면 한 번만, 차면 아홉 자리로. 보내는 자리는 칸에서만 나옴", async () => {
  const c = rough({ lat: 35.82412, lng: 127.14788 }), one = (n) => Array.from({ length: n }, (_, i) => ({ name: "g" + i, lat: 35.82, lng: 127.15 }));
  let asked = [];
  let r = await cellStores("CS2", c, async (k, p) => { asked.push(p); return one(10); });
  assert.equal(asked.length, 1); assert.equal(r.list.length, 10); assert.equal(r.whole, true);
  asked = [];
  r = await cellStores("CS2", c, async (k, p) => { asked.push(p); if (asked.length === 4) throw new Error("x"); return one(45); });
  assert.equal(asked.length, 10); assert.equal(r.list.length, 45 * 9); assert.equal(r.whole, false);
  assert.deepEqual(asked.slice(1), cellSpots(c));
  asked = [];
  await cellStores("BK9", c, async (k, p) => { asked.push(p); return one(45); });
  assert.equal(asked.length, 1);
});

test("칸을 나눈 아홉 자리의 300m 원이 1km 칸을 다 덮음", () => {
  const c = { lat: 37.5, lng: 127.03 }, spots = cellSpots(c);
  for (let a = -5; a <= 5; a++) for (let o = -5; o <= 5; o++) {
    const la = c.lat + a / 1000, lo = c.lng + o / 1000;
    assert.ok(Math.min(...spots.map((s) => meters(la, lo, s.lat, s.lng))) < 300);
  }
  assert.equal(pubRequest("/w/pub/store", "?cat=FD6&lat=37.4965&lng=127.0265&n=all").cacheKey, "store3?cat=FD6&lat=37.4965&lng=127.0265&n=all");
});

test("서버: 옛 앱이 정확한 자리를 보내도 약 1km 로 (범위 검색은 그대로)", () => {
  assert.equal(pubRequest("/w/pub/place", "?q=a&x=127.14788&y=35.82412").cacheKey, "place5?q=a&y=35.82&x=127.15");
  assert.match(pubRequest("/w/pub/place", "?q=a&x=127.148&y=35.824&r=1.6").cacheKey, /y=35\.824&x=127\.148&r=1\.6/);
});

test("흔한 말은 이름이 꼭 맞아도 20km 밖이면 가까운 곳 뒤로", () => {
  const at = { lat: 37.4979, lng: 127.0276 }, far = { name: "약국", lat: 36.3, lng: 128.8 }, near = { name: "강남약국", lat: 37.5, lng: 127.03 };
  assert.deepEqual(sortPlaces([far, near], "약국", at).map((p) => p.name), ["강남약국", "약국"]);
  assert.equal(sortPlaces([{ ...near, name: "서울역약국" }, { ...far, name: "서울역" }], "서울역", at)[0].name, "서울역");
});
