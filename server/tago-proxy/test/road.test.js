import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
globalThis.location ??= { href: "http://localhost/", search: "" };
const { burstLines, jamLines, signalHtml, freshJams } = await import("../site/js/road.js");
const read = (f) => readFileSync(new URL("../site/js/" + f, import.meta.url), "utf8");

test("고속도로 돌발·정체 카드 줄", () => {
  assert.deepEqual(burstLines({ kind: "사고", road: "경부선", dir: "부산", text: "추돌사고", place: "기흥", jam: 2500, status: "처리중", time: "2026.12.22 10:20" }),
    ["사고 · 경부선 · 부산", "추돌사고", "기흥 · 정체 2.5km · 처리중", "2026.12.22 10:20 · 한국도로공사"]);
  assert.deepEqual(jamLines({ route: "경부선", zone: "기흥-수원", speed: 0, dir: "기점 방향", time: "10:20" }), ["경부선 기흥-수원", "지금 0km/h · 기점 방향", "10:20 기준 · 한국도로공사"]);
});
test("고속도로 정체: 측정한 지 20분 넘은 것은 빼고, 모두 오래됐으면 못 받은 것으로", () => {
  const now = Date.UTC(2026, 11, 24, 8, 55), r = (h) => ({ stdDate: "20261224", stdHour: h });
  assert.deepEqual(freshJams([r("1606"), r("1750")], now), [r("1750")]);
  assert.throws(() => freshJams([r("1606")], now), /old/);
  assert.deepEqual(freshJams([], now), []);
});
test("실시간 신호: 남은 시간은 지난 만큼 줄고 0 밑으로 안 감, 이름은 그대로 글자로", () => {
  const now = [{ dir: "nt", kind: "St", color: "green", remainMs: 9000 }, { dir: "et", kind: "Pd", color: "red", remainMs: 1000 }];
  const h = signalHtml("<b>네거리", now, 4000);
  assert.match(h, /북쪽 직진 · 녹색 <b[^>]*>5초/);
  assert.match(h, /동쪽 보행자 · 적색 <b[^>]*>0초/);
  assert.ok(h.includes("&lt;b&gt;네거리"));
  assert.match(signalHtml("가", null, 0), /불러오는 중/);
  assert.match(signalHtml("가", [], 0), /신호 정보가 없어요/);
  assert.match(signalHtml("가", null, 0, true), /받지 못했어요/);
  assert.match(signalHtml("가", now, 4000, true), /녹색/);             // 잠깐 못 받은 것은 이어서 셈
  assert.match(signalHtml("가", now, 11000, true), /받지 못했어요/);   // 옛 신호를 지금 것처럼 두지 않음
});
test("도로 화면은 없애고 레이어에 있음", () => {
  const topis = read("topis.js");
  for (const k of ["burst", "jam", "signal", "rest", "event"]) assert.equal([...topis.matchAll(new RegExp(`\\["${k}", "[가-힣]`, "g"))].length, 1, k);   // 이름이 붙은 줄만 (묶음 정의 LAYER_GROUPS 의 열쇠는 빼고)
  // 누른 점이 카드로 이어지게 지도·노선 화면 둘 다 새 점 이름을 앎
  for (const f of ["app.js", "bus.js"]) assert.match(read(f), /\^\(acc\|ev\|bu\|jm\|sl\|/);
  assert.ok(!read("more.js").includes('["road",'));
});
