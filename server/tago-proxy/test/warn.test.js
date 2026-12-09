import test from "node:test";
import assert from "node:assert/strict";
import { zoneKeys, splitAreas, parseWarn, warnLines, warnColor } from "../site/js/warn.js";
import { webRequest, ttlFor } from "../src/proxy.js";

test("기상특보: 공공데이터포털 웹 길은 질의 없이 JSON, 5분 저장", () => {
  const r = webRequest("/w/dg/1360000/WthrWrnInfoService/getPwnStatus", "?x=1");
  assert.equal(r.path, "1360000/WthrWrnInfoService/getPwnStatus");
  assert.match(r.search, /dataType=JSON/);
  assert.doesNotMatch(r.search, /x=1/);
  assert.equal(ttlFor(r.path), 300);
});

test("기상특보 구역 이름 → 시·도·바다 구역", () => {
  assert.deepEqual(zoneKeys("강원도"), ["gangwon"]);
  assert.deepEqual(zoneKeys("전남광주통합시"), ["jeonnam"]);
  assert.deepEqual(zoneKeys("울릉도.독도"), ["ulleung"]);
  assert.deepEqual(zoneKeys("제주도"), ["jeju"]);
  assert.deepEqual(zoneKeys("제주도남동쪽안쪽먼바다"), ["sea-jj"]);
  assert.deepEqual(zoneKeys("남해동부앞바다"), ["sea-se"]);
  assert.deepEqual(zoneKeys("동해전해상"), ["sea-ec", "sea-es"]);
  assert.deepEqual(zoneKeys("서해중부북쪽바깥먼바다"), ["sea-wc"]);
  assert.deepEqual(zoneKeys("서해5도"), ["w5"]);
  assert.deepEqual(zoneKeys("어딘가"), []);
  assert.deepEqual(splitAreas("강원도(삼척산지, 고성산지), 울릉도.독도"), [["강원도", "삼척산지, 고성산지"], ["울릉도.독도", ""]]);
});

test("기상특보 글 나누기: 발효(경보·주의보)와 예비특보를 구역마다", () => {
  const item = {
    t6: "o 강풍주의보 : 전남광주통합시(거문도.초도), 울릉도.독도\r\no 풍랑주의보 : 동해전해상, 남해동부앞바다(부산앞바다, 거제시동부앞바다)\r\no 대설경보 : 강원도(삼척산지, 고성산지)\r\no 대설주의보 : 강원도(태백)\r\n",
    t7: "(1) 대설 예비특보\r\no 12월 09일 밤(18시~24시) : 경상북도(봉화산지)\r\n(2) 풍랑 예비특보\r\no 12월 10일 오전(06시~12시) : 서해중부북쪽바깥먼바다\r\n",
    other: "o 없음", tmFc: "202612092200",
  };
  const w = parseWarn(JSON.stringify({ response: { header: { resultCode: "00" }, body: { items: { item: [item] } } } }));
  assert.equal(w.at, "12-09 22:00");
  assert.deepEqual(w.unknown, []);
  const z = Object.fromEntries(w.zones.map((x) => [x.key, x]));
  assert.equal(z.gangwon.level, 2);
  assert.deepEqual(z.gangwon.now, [{ kind: "대설경보", sub: "삼척산지, 고성산지" }, { kind: "대설주의보", sub: "태백" }]);
  assert.equal(z.jeonnam.level, 1);
  assert.equal(z.jeonnam.now[0].sub, "거문도.초도");
  assert.equal(z["sea-ec"].now[0].sub, "동해전해상");
  assert.equal(z["sea-se"].now[0].sub, "부산앞바다, 거제시동부앞바다");
  assert.equal(z.gyeongbuk.level, 0);
  assert.deepEqual(z.gyeongbuk.pre, [{ kind: "대설 예비특보", when: "12월 09일 밤(18시~24시)", sub: "봉화산지" }]);
  assert.equal(z["sea-wc"].pre[0].sub, "서해중부북쪽바깥먼바다");
  assert.deepEqual(warnLines(z.gyeongbuk, w.at), ["경상북도 기상특보", "지금 발효 중인 특보 없음", "예비 대설 · 12월 09일 밤(18시~24시) · 봉화산지", "12-09 22:00 발표"]);
  assert.equal(warnColor(2), "#dc2626");
  assert.equal(parseWarn("x"), null);
});
