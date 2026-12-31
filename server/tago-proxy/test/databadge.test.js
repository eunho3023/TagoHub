import { test } from "node:test";
import assert from "node:assert/strict";
import { agoText, liveKind, dataBadge, refreshBadge, installBadges, HELP, KINDS } from "../site/js/databadge.js";

const NOW = 1_700_000_000_000;

test("agoText: 방금 · 초 · 분 · 시간", () => {
  assert.equal(agoText(NOW - 3000, NOW), "방금");
  assert.equal(agoText(NOW - 20000, NOW), "20초 전");
  assert.equal(agoText(NOW - 180000, NOW), "3분 전");
  assert.equal(agoText(NOW - 7300000, NOW), "2시간 전");
  assert.equal(agoText(null, NOW), "");
  assert.equal(agoText(NOW + 5000, NOW), "방금");
});

test("liveKind: 1분이 넘으면 지난 자료, 2분 넘게 새로 못 받으면 연결 지연", () => {
  assert.equal(liveKind(NOW - 60000, NOW), "live");
  assert.equal(liveKind(NOW - 61000, NOW), "old");
  assert.equal(liveKind(NOW - 120000, NOW), "old");
  assert.equal(liveKind(NOW - 121000, NOW), "late");
  assert.equal(liveKind(undefined, NOW), "live");
  // 방금 받았어도 기관이 자료를 만든 지 오래면 지난 자료 (연결은 되고 있으니 연결 지연은 아님)
  assert.equal(liveKind(NOW - 300000, NOW, NOW - 5000), "old");
  assert.equal(liveKind(NOW - 300000, NOW, NOW - 121000), "late");
});

test("dataBadge: 종류별 문구, 시간표·추정은 시각 없음, 모르는 종류는 빈 문자열", () => {
  assert.match(dataBadge("live", NOW - 20000, NOW), /class="dbadge live" data-at="\d+">실시간 · 20초 전</);
  assert.match(dataBadge("late", NOW - 300000, NOW), /연결 지연 · 5분 전/);
  assert.equal(dataBadge("sched", NOW - 20000, NOW), `<span class="dbadge sched">${KINDS.sched}</span>`);
  assert.equal(dataBadge("est", NOW, NOW), `<span class="dbadge est">추정 위치</span>`);
  assert.equal(dataBadge("nope", NOW, NOW), "");
});

test("refreshBadge: 화면을 다시 그리지 않아도 1분이 지나면 지난 자료, 2분이 지나면 연결 지연으로 바뀜", () => {
  const el = { dataset: { at: String(NOW - 5000) }, className: "dbadge live", textContent: "실시간 · 방금" };
  assert.equal(refreshBadge(el, NOW), false);                 // 그대로면 건드리지 않음
  assert.equal(refreshBadge(el, NOW + 60000), true);          // 1분 넘음: 초록 실시간이 아님
  assert.equal(el.textContent, "1분 전 자료");
  assert.equal(el.className, "dbadge old");
  assert.equal(refreshBadge(el, NOW + 200000), true);         // 3분 넘음: 연결 지연
  assert.equal(el.className, "dbadge late");
  assert.match(el.textContent, /^연결 지연 · 3분 전$/);
  assert.equal(refreshBadge({ dataset: {}, className: "dbadge sched", textContent: "시간표" }, NOW), false);  // 시각 없는 배지는 그대로
});

test("뜻 풀이는 네 종류 모두 있고, installBadges 는 document 가 없으면 아무 일도 안 함", () => {
  for (const k of Object.keys(KINDS)) assert.ok(HELP[k] && HELP[k].length > 10, k);
  assert.doesNotThrow(() => installBadges());
});

test("레이어 받은 때 한 줄 (앱 LayerGot.note 와 같음)", async () => {
  const { layerNote } = await import("../site/js/databadge.js");
  assert.equal(layerNote({ at: 1000 }, 20000), "방금 받음");
  assert.equal(layerNote({ at: 1000 }, 1000 + 180000), "3분 전 받음");
  assert.equal(layerNote({ at: 1000, failed: true }, 1000 + 720000), "연결 지연 · 12분 전");
  assert.equal(layerNote({ failed: true }), "받지 못했어요");
  assert.equal(layerNote({ at: 1000, failed: true, late: true }, 20000), "기관 자료가 늦어지고 있어요");   // 도로공사가 옛 정체만 줌 (2026-12-26)
  assert.equal(layerNote(null), "");
});

test("새로 못 받은 채 오래된 레이어: 자료마다 다른 때에 지도에서 뺌 (앱 LayerGot 과 같음)", async () => {
  const { layerNote, dropMs, refNote } = await import("../site/js/databadge.js");
  assert.deepEqual(["event", "bike", "dam", "river", "warn", "ferry", "risk"].map((k) => dropMs(k) / 60000), [30, 30, 60, 60, 60, 60, 180]);
  const got = { at: 1000, failed: true };
  assert.equal(layerNote(got, 1000 + 1800000, dropMs("event")), "연결 지연 · 30분 전");
  assert.equal(layerNote(got, 1000 + 1860000, dropMs("event")), "새로 받지 못해 지도에서 뺐어요 · 31분 전 자료");
  assert.equal(layerNote(got, 1000 + 1860000, dropMs("dam")), "연결 지연 · 31분 전");
  assert.equal(layerNote({ at: 1000 }, 1000 + 7200000, dropMs("dam")), "2시간 전 받음");   // 실패하지 않았으면 그대로
  assert.equal(refNote("2026-10-30"), "2026.10.30까지 모은 자료예요. 그 뒤 없어졌거나 바뀌었을 수 있어요");
  assert.equal(refNote(""), "그사이 없어졌거나 바뀌었을 수 있어요");
});

test("정류장 기준: 받은 때를 붙이고, 오래되면 연결 지연으로", async () => {
  const { dataBadge, refreshBadge } = await import("../site/js/databadge.js");
  const now = 1e12;
  assert.match(dataBadge("stop", now - 20000, now), /dbadge stop.*정류장 기준 · 20초 전/);
  const el = { dataset: { at: String(now - 20000) }, className: "dbadge stop", textContent: "" };
  refreshBadge(el, now);
  assert.equal(el.className, "dbadge stop");
  refreshBadge(el, now + 60000);
  assert.equal(el.className, "dbadge old");
  refreshBadge(el, now + 5 * 60000);
  assert.equal(el.className, "dbadge late");
});

test("배지의 때: 기관이 알려 준 자료 시각 (받은 때보다 뒤면 받은 때), 받은 때는 따로 둠", async () => {
  const { dataTime } = await import("../site/js/databadge.js");
  assert.equal(dataTime(NOW, []), NOW);
  assert.equal(dataTime(NOW, [null, undefined, 0, NaN]), NOW);
  assert.equal(dataTime(NOW, [NOW - 90000, NOW - 70000, null]), NOW - 70000);
  assert.equal(dataTime(NOW, [NOW + 5000]), NOW);
  const html = dataBadge("old", NOW - 90000, NOW, NOW - 2000);
  assert.equal(html, `<span class="dbadge old" data-at="${NOW - 90000}" data-got="${NOW - 2000}">1분 전 자료</span>`);
  const el = { dataset: { at: String(NOW - 130000), got: String(NOW - 2000) }, className: "dbadge old", textContent: "" };
  refreshBadge(el, NOW);
  assert.equal(el.textContent, "2분 전 자료");               // 새로 받고 있으니 연결 지연이 아님
  const failed = { dataset: { at: String(NOW - 20000) }, className: "dbadge late", textContent: "" };
  refreshBadge(failed, NOW);
  assert.equal(failed.className, "dbadge late");             // 새로고침이 실패한 배지가 실시간으로 되돌아가지 않음
});

test("지도 버스 이름표 앞말: 정류장 기준·지난 위치 (앱 LiveBadgeTest 와 같음)", async () => {
  const { vehicleNote } = await import("../site/js/databadge.js");
  assert.equal(vehicleNote(true, NOW, NOW), "정류장 기준");
  assert.equal(vehicleNote(false, NOW - 60000, NOW), null);
  assert.equal(vehicleNote(false, NOW - 200000, NOW), "3분 전 위치");
  assert.equal(vehicleNote(false, null, NOW), null);
});
