import { test } from "node:test";
import assert from "node:assert/strict";
import { agoText, liveKind, dataBadge, KINDS } from "../site/js/databadge.js";

const NOW = 1_700_000_000_000;

test("agoText: 방금 · 초 · 분 · 시간", () => {
  assert.equal(agoText(NOW - 3000, NOW), "방금");
  assert.equal(agoText(NOW - 20000, NOW), "20초 전");
  assert.equal(agoText(NOW - 180000, NOW), "3분 전");
  assert.equal(agoText(NOW - 7300000, NOW), "2시간 전");
  assert.equal(agoText(null, NOW), "");
  assert.equal(agoText(NOW + 5000, NOW), "방금");
});

test("liveKind: 2분이 넘으면 연결 지연", () => {
  assert.equal(liveKind(NOW - 60000, NOW), "live");
  assert.equal(liveKind(NOW - 121000, NOW), "late");
  assert.equal(liveKind(undefined, NOW), "live");
});

test("dataBadge: 종류별 문구, 시간표·추정은 시각 없음, 모르는 종류는 빈 문자열", () => {
  assert.match(dataBadge("live", NOW - 20000, NOW), /class="dbadge live">실시간 · 20초 전</);
  assert.match(dataBadge("late", NOW - 300000, NOW), /연결 지연 · 5분 전/);
  assert.equal(dataBadge("sched", NOW - 20000, NOW), `<span class="dbadge sched">${KINDS.sched}</span>`);
  assert.equal(dataBadge("est", NOW, NOW), `<span class="dbadge est">추정 위치</span>`);
  assert.equal(dataBadge("nope", NOW, NOW), "");
});
