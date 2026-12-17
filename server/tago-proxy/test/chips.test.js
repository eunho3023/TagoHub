import { test } from "node:test";
import assert from "node:assert/strict";
import { CHIPS, CHIP_KEYS, CHIP_MAIN, chipsHtml, chipZoom } from "../site/js/chips.js";

test("지도 분류 단추: 앞 다섯 개는 줄에, 나머지는 「⋯」 안", () => {
  assert.deepEqual(CHIPS.slice(0, CHIP_MAIN).map((c) => c[1]), ["음식점", "카페", "편의점", "주유소", "주차장"]);
  for (const k of ["gas", "park", "rest", "pl:toilet", "st:CS2"]) assert.ok(CHIP_KEYS.has(k));
  assert.ok(!CHIP_KEYS.has("pl:buslane") && !CHIP_KEYS.has("river"));
  const closed = chipsHtml(null, false);
  assert.match(closed, /음식점/);
  assert.doesNotMatch(closed, /공중화장실/);                     // 닫혀 있으면 안 보임
  assert.match(chipsHtml(null, true), /chipmore[\s\S]*공중화장실/);
  assert.match(chipsHtml("rest", false), /chipscroll"><button type="button" class="chip on" data-chip="rest"/);   // 「⋯」 안 것을 켜면 줄 맨 앞에
  assert.equal(chipZoom("gas"), 14);
  assert.equal(chipZoom("없음"), 0);
});
