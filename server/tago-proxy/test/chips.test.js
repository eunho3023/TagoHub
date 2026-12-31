import { test } from "node:test";
import assert from "node:assert/strict";
import { CHIPS, CHIP_KEYS, CHIP_MAIN, chipsHtml, chipZoom, chipNote } from "../site/js/chips.js";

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

test("분류 결과: 받지 못한 것을 없다고 하지 않음", () => {
  const c = (o) => chipNote({ items: [], far: false, state: "wait", ...o });
  assert.match(c({}), /찾는 중/);
  assert.match(c({ state: "ok" }), /찾지 못했어요/);
  assert.equal(c({ state: "fail" }), "받지 못했어요");
  assert.match(c({ state: "fail", items: [1, 2] }), /일부를 받지 못했어요 · 받은 2곳/);
  assert.match(c({ state: "ok", items: [1] }), /지도 안 1곳/);
  assert.match(c({ state: "fail", far: true }), /확대하면/);
});

test("주차장·편의시설: 못 받으면 빈 목록에 failed 를 붙이고 다음에 다시 물음", async () => {
  const { parkingIn, parkingRef } = await import("../site/js/parking.js");
  const { placesIn, placeRef } = await import("../site/js/amenity.js");
  const b = { s: 37.01, n: 37.02, w: 127.01, e: 127.02 }, had = globalThis.fetch;
  let up = false;
  globalThis.fetch = async (u) => (!up ? { ok: false, status: 503 } : { ok: true, json: async () => (/index/.test(u) ? { tiles: ["185_635"], ref: "2026-10-30" } : [["가", 37.015, 127.015, 1, "공영", "", "", ""]]) });
  try {
    assert.equal((await parkingIn(b)).failed, true);
    assert.equal((await placesIn("toilet", b)).failed, true);
    up = true;
    const p = await parkingIn(b);
    assert.deepEqual([p.length, p.failed, parkingRef()], [1, undefined, "2026-10-30"]);
    const t = await placesIn("toilet", b);
    assert.deepEqual([t.length, t.failed, placeRef("toilet")], [1, undefined, "2026-10-30"]);
    assert.deepEqual([(await parkingIn({ s: 35.01, n: 35.02, w: 128.01, e: 128.02 })).length], [0]);   // 정말 없는 칸
  } finally { globalThis.fetch = had; }
});
