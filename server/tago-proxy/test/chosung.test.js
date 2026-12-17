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
