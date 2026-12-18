import { test } from "node:test";
import assert from "node:assert/strict";
const { tbnNear, tbnAppUrl, tbnWebUrl } = await import("../site/js/radio.js");

test("TBN 주파수: 위치에서 가까운 방송국·주파수", () => {
  const at = (la, lo) => { const r = tbnNear(la, lo); return `${r.name} ${r.mhz}`; };
  assert.equal(at(35.8242, 127.148), "전북 102.5");     // 전주
  assert.equal(at(37.5665, 126.978), "경인 100.5");     // 서울시청 (95.1 TBS 는 뺌)
  assert.equal(at(33.4996, 126.5312), "제주 105.5");
  assert.equal(at(37.7519, 128.8761), "강원 105.5");    // 강릉 중계
  assert.equal(at(35.5384, 129.3114), "울산 104.1");
  assert.equal(at(36.6424, 127.489), "충북 103.3");     // 청주
  assert.equal(at(35.1796, 129.0756), "부산 94.9");
  assert.equal(at(34.9506, 127.4872), "전남광주 103.5"); // 순천 중계
  assert.equal(tbnNear(NaN, 1), null);
});

test("TBN 앱·누리집 주소", () => {
  assert.match(tbnAppUrl("Mozilla/5.0 (Linux; Android 14)"), /^intent:\/\/#Intent;package=com\.mtelo\.tbn;/);
  assert.match(tbnAppUrl("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)"), /apps\.apple\.com\/kr\/app\/id969867489/);
  assert.equal(tbnWebUrl(8), "https://www.tbn.or.kr/main.tbn?area_code=8");
});
