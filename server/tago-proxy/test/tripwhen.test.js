import { test } from "node:test";
import assert from "node:assert/strict";
import * as W from "../site/js/tripwhen.js";
import { retime } from "../site/js/transitroute.js";
import { officialWaits } from "../site/js/transitlive.js";

const at = (s) => W.fromInput(s);
const now = at("2026-12-30T10:00");

test("시각 글 ↔ 값은 한국 시각", () => {
  assert.equal(now, Date.parse("2026-12-30T01:00:00Z"));
  assert.equal(W.toInput(now), "2026-12-30T10:00");
  assert.ok(Number.isNaN(W.fromInput("")));
  assert.equal(W.daySec(at("2026-12-30T00:30")), 1800);
  assert.equal(W.dayStart(at("2026-12-30T00:00")), at("2026-12-30T00:00"));
});
test("단추 글", () => {
  assert.equal(W.whenText(W.NOW, now), "지금 출발");
  assert.equal(W.whenText({ kind: "dep", at: at("2026-12-30T14:30") }, now), "오늘 14:30 출발");
  assert.equal(W.whenText({ kind: "arr", at: at("2026-12-31T09:00") }, now), "내일 09:00까지 도착");
  assert.equal(W.whenText({ kind: "dep", at: at("2027-01-02T00:05") }, now), "1월 2일(토) 00:05 출발");
});
test("지난 시각·너무 먼 시각은 고를 수 없음", () => {
  assert.match(W.whenError(now - 120e3, now), /지난 시각/);
  assert.equal(W.whenError(now, now), null);
  assert.match(W.whenError(now + 31 * 86400e3, now), /30일/);
  assert.match(W.whenError(NaN, now), /골라/);
  assert.ok(W.isPast({ kind: "dep", at: now - 120e3 }, now)); assert.ok(!W.isPast(W.NOW, now));
});
test("지금 도로 속도는 곧 떠날 때만", () => {
  assert.ok(W.nearNow(W.NOW, now)); assert.ok(W.nearNow({ kind: "dep", at: now + 20 * 60e3 }, 0, now));
  assert.ok(!W.nearNow({ kind: "dep", at: now + 3600e3 }, 9999, now)); assert.ok(W.nearNow({ kind: "arr", at: now + 5 * 3600e3 }, 17400, now)); assert.ok(!W.nearNow({ kind: "arr", at: now + 85 * 60e3 }, 600, now));
  assert.equal(W.toInput(NaN), "");
});
test("자동차·도보: 나갈 때와 닿을 때", () => {
  assert.deepEqual(W.spanOf({ kind: "dep", at: now + 3600e3 }, 1800, now), { leave: now + 3600e3, arrive: now + 5400e3, late: false });
  assert.deepEqual(W.spanOf({ kind: "arr", at: now + 3600e3 }, 1830, now), { leave: now + 29 * 60e3, arrive: now + 29 * 60e3 + 1830e3, late: false });
  assert.equal(W.spanOf({ kind: "arr", at: now + 600e3 }, 1800, now).late, true);
  assert.equal(W.spanOf(W.NOW, 1800, now), null);
});

// 걸어서 5분 → 버스(시간표) 20분 → 걷기 1분
const bus = (times) => ({ pub: true, access: 0, transfers: 0, totalTime: 300 + 600 + 1200 + 60, steps: [
  { type: "WALKING", time: 300, stops: [], vehicles: [] },
  { type: "BUS", time: 1200, wait: 600, headway: 1200, routeId: "JJB1", stopIds: ["S1"], stops: ["가", "나"], vehicles: ["61"], times },
  { type: "WALKING", time: 60, stops: [], vehicles: [] }] });
const total = (r) => (s) => { retime(r, s, null); return r.missed ? null : r.totalTime; };

test("도착 시각: 그때까지 닿는 마지막 차를 타는 가장 늦은 출발", () => {
  const r = bus([8 * 60, 8 * 60 + 20, 8 * 60 + 40]), day = at("2026-12-31T00:00");
  const s = W.latestStart(total(r), 500, at("2026-12-31T08:45"), day, now);
  assert.equal(W.toInput(s), "2026-12-31T08:15");          // 08:20 차 → 08:41 도착
  assert.equal(W.toInput(s + r.totalTime * 1000), "2026-12-31T08:41");
  assert.equal(r.steps[1].sched, 8 * 3600 + 1200);
  assert.equal(W.toInput(W.latestStart(total(r), 500, at("2026-12-31T08:41"), day, now)), "2026-12-31T08:15");   // 딱 맞게
  assert.equal(W.toInput(W.latestStart(total(r), 500, at("2026-12-31T08:40"), day, now)), "2026-12-31T07:55");
  assert.equal(W.latestStart(total(r), 500, at("2026-12-31T08:10"), day, now), null);   // 첫차로도 늦음
});
test("도착 시각: 지금보다 앞선 출발은 내지 않음", () => {
  const r = bus([600, 640]), day = at("2026-12-30T00:00");
  assert.equal(W.latestStart(total(r), 500, at("2026-12-30T10:22"), day, now), null);
  assert.equal(W.toInput(W.latestStart(total(r), 500, at("2026-12-30T11:05"), day, now)), "2026-12-30T10:35");
});
test("도착 시각: 배차로 어림한 버스는 걸리는 시간만큼 앞", () => {
  assert.equal(W.toInput(W.latestStart(total(bus(null)), 500, at("2026-12-31T09:00"), at("2026-12-31T00:00"), now)), "2026-12-31T08:24");
});
test("버스 공식 시간표 붙이기: 같은 정류장·노선은 한 번만", async () => {
  const a = bus(null), b = bus(null); let n = 0;
  await officialWaits([a, b], async () => { n++; return [500]; });
  assert.equal(n, 1); assert.deepEqual(b.steps[1].times, [500]);
});
