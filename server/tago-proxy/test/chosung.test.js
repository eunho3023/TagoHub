// 초성 검색 (site/js/busdata.js choIndexOf·choFile, pipeline/build_web_data.py cho_keys 와 같은 파일 이름)
import { test } from "node:test";
import assert from "node:assert/strict";
// busdata.js → core.js 가 브라우저 전역을 씀: 최소한으로 흉내 (crowd.test.js 와 같게)
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { choIndexOf, choFile, hasInitials } = await import("../site/js/busdata.js");
const { localPlaces } = await import("../site/js/placefallback.js");
const { matchStations } = await import("../site/js/stations.js");

test("초성만, 섞어서, 띄어쓰기 무시", () => {
  assert.equal(choIndexOf("강남역", "ㄱㄴㅇ"), 0);
  assert.equal(choIndexOf("강남역", "강ㄴ"), 0);
  assert.equal(choIndexOf("신논현역 강남", "ㄱㄴ"), 4);   // 띄어쓰기 뺀 자리
  assert.equal(choIndexOf("강남역", "ㄱㄷ"), -1);
  assert.equal(choIndexOf("까치산", "ㄱㅊ"), -1);   // 된소리는 따로
  assert.equal(choIndexOf("까치산", "ㄲㅊ"), 0);
});

test("검색 파일: 앞 두 글자의 초성", () => {
  assert.equal(choFile("ㄱㄴㅇ"), "data/names/cho/0_2.json");
  assert.equal(choFile("강ㄴ"), "data/names/cho/0_2.json");
  assert.equal(choFile("ㄷㅇㄱ"), "data/names/cho/3_11.json");
  assert.equal(choFile("ㄱ"), null);
  assert.ok(hasInitials("ㄱㄴ") && !hasInitials("강남"));
});


test("노선 번호 검색: '-' 가 있으면 '-' 까지 맞아야 함 (3-1 → 31번 안 나옴)", async () => {
  const { routeMatch } = await import("../site/js/busdata.js");
  assert.equal(routeMatch("31", "3-1"), -1);
  assert.equal(routeMatch("3-1", "3-1"), 0);
  assert.equal(routeMatch("3-1(고산)", "3-1"), 1);
  assert.equal(routeMatch("13-1", "3-1"), -1);
  assert.equal(routeMatch("M4108", "m 4108"), 0);
  assert.equal(routeMatch("3-1", "31"), 0);   // '-' 없이 쳐도 3-1 은 나옴
  assert.equal(routeMatch("310", "31"), 1);
});

test("앞에 지역 이름이 붙은 정류장 검색: 대전시청 → 대전의 시청 (앱 CityPrefixTest 와 같은 값)", async () => {
  const { cityPrefix } = await import("../site/js/busdata.js");
  const names = { 25: "대전광역시", 24: "광주광역시", 31250: "경기도 광주시", 37010: "경상북도 포항시" };
  assert.deepEqual(cityPrefix("대전시청", names), [{ code: "25", rest: "시청" }]);
  assert.deepEqual(cityPrefix("대전광역시청", names), [{ code: "25", rest: "시청" }]);
  assert.deepEqual(cityPrefix("광주시청", names).map((x) => x.code), ["24", "31250"]);
  assert.deepEqual(cityPrefix("대전역", names), []);
  assert.deepEqual(cityPrefix("포항", names), []);
});

test("초성으로 역·정류장 고르기: 역 먼저, 꼭 맞는 이름 먼저", () => {
  const p = (name, lat, lng) => ({ name, lat, lng });
  const st = [p("강남", 37.498, 127.027), p("강남구청", 37.517, 127.041), p("신강남", 37.5, 127.0), { ...p("전주", 35.85, 127.16), train: true }];
  const bs = [p("강남역", 37.4981, 127.0271), p("구남역", 35.2, 129.0)];
  const names = (q) => localPlaces(q, st, bs, null, 15, choIndexOf).map((x) => x.name);
  assert.equal(names("ㄱㄴㅇ")[0], "강남역");
  assert.deepEqual(names("ㄱㄴ"), ["강남역", "강남구청역", "신강남역", "강남역", "구남역"]);
  assert.deepEqual(names("ㅈㅈㅇ"), ["전주역"]);
  assert.equal(localPlaces("ㅈㅈㅇ", st, bs, null, 15, choIndexOf)[0].category, "기차역");
  assert.deepEqual(names("ㅋㅋ"), []);
});

test("홈 검색의 지하철역: 이름·역 붙인 이름·초성, 꼭 맞는 이름 먼저", () => {
  const g = (name, lat = 37.5, lng = 127) => ({ name, lat, lng, lines: ["2호선"] });
  const all = [g("강남구청"), g("강남"), g("신강남"), g("시청", 37.5, 127), g("시청", 35.2, 129)];
  assert.deepEqual(matchStations(all, "강남역", choIndexOf).map((x) => x.name), ["강남", "강남구청", "신강남"]);
  assert.deepEqual(matchStations(all, "ㄱㄴㅇ", choIndexOf).map((x) => x.name), ["강남", "신강남"]);
  assert.equal(matchStations(all, "시청", choIndexOf, { lat: 35.1, lng: 129 })[0].lat, 35.2);
  assert.deepEqual(matchStations(all, "강", choIndexOf), []);
});
