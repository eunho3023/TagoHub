import { test } from "node:test";
import assert from "node:assert/strict";
import { avoidJam, applyLive } from "../site/js/carlive.js";
import { buildGraph, route } from "../site/js/carroute.js";
import { lane } from "../site/js/routecalc.js";
import { eventsOn, eventsOnLegs, eventCount, mayBlock } from "../site/js/onway.js";

// 출발 1 → 2 → 3 도착: 곧은 길(1>2>3)과 북쪽으로 도는 길(1>4>3)
const N = { 1: [37, 127], 2: [37, 127.05], 3: [37, 127.1], 4: [37.02, 127.05], 0: [37, 126.99], 9: [37, 127.11] };
const link = (a, b, name) => ({ a, b, spd: 80, rank: 3, ramp: false, toll: false, name, pts: [N[a], N[b]] });
const graph = () => buildGraph([{ nodes: new Map(Object.entries(N).map(([k, v]) => [+k, v])), turns: [],
  links: [link(0, 1, "곧은길"), link(1, 2, "곧은길"), link(2, 3, "곧은길"), link(1, 4, "도는길"), link(4, 3, "도는길"), link(3, 9, "곧은길")] }]);
const A = [37, 126.995], B = [37, 127.105], names = (r) => [...new Set(r.parts.map((p) => p.name))];

test("막혀서 늦어지면 아는 속도로 다시 찾아 더 빠른 길로, 바꾼 만큼 알려 줌", async () => {
  const g = graph(), jam = { "1>2": 8, "2>3": 8 };
  const live = async (r) => applyLive(r, r.parts.map((p) => jam[p.a + ">" + p.b] || 60));
  const first = route(g, A, B);
  assert.deepEqual(names(first), ["곧은길"]);
  const r = await live(first), best = await avoidJam(r, async (known) => route(g, A, B, "recommend", undefined, known), live);
  assert.ok(names(best).includes("도는길"));
  assert.equal(best.saved, r.sec - best.sec);
  assert.ok(best.saved > 120);
});

test("막히지 않았거나, 돌아가도 막혔거나, 다시 찾기에 실패하면 그대로", async () => {
  const g = graph(), find = async (known) => route(g, A, B, "recommend", undefined, known);
  const all = (v) => async (r) => applyLive(r, r.parts.map(() => v));
  let asked = 0;
  const clear = await all(70)(route(g, A, B));
  assert.equal(await avoidJam(clear, async (k) => { asked++; return find(k); }, all(70)), clear);
  assert.equal(asked, 0);
  const stuck = await all(8)(route(g, A, B));
  assert.equal(await avoidJam(stuck, find, all(8)), stuck);
  assert.equal(await avoidJam(stuck, async () => { throw new Error("x"); }, all(8)), stuck);
  const none = route(g, A, B);
  assert.equal(await avoidJam(none, find, all(8)), none);   // 지금 속도를 못 받음
});

test("일꾼: 답·오류를 제 일에 돌려주고, 멈추거나 못 만들면 여기서 계산", async () => {
  let w;
  const run = lane(() => (w = { postMessage(m) { this.sent = [...(this.sent || []), m]; } }));
  const a = run("f", [1], async () => "여기"), b = run("f", [2], async () => "여기");
  w.onmessage({ data: { id: 2, value: "둘" } });
  w.onmessage({ data: { id: 1, error: "못 찾음" } });
  assert.equal(await b, "둘");
  await assert.rejects(a, /못 찾음/);
  const c = run("f", [3], async (x) => "여기" + x);
  w.onerror();
  assert.equal(await c, "여기3");
  assert.equal(await run("f", [4], async (x) => "여기" + x), "여기4");
  assert.equal(await lane(() => { throw new Error("없음"); })("f", [5], async (x) => x), 5);
});

test("가는 길의 사고·공사: 길 위 것만 가는 차례로, 끝난 것·옆 고속도로 것·같은 것은 빼고", () => {
  const now = Date.UTC(2026, 11, 30, 12), parts = route(graph(), A, B).parts;
  const ev = (lng, o = {}) => ({ lat: 37.0001, lng, kind: "공사", road: "국도 1호선", msg: "작업 " + lng, from: "2026-12-30 09:00", ...o });
  const got = eventsOn(parts, [ev(127.08), ev(127.02, { kind: "교통사고", msg: "추돌" }), ev(127.02, { kind: "교통사고", msg: "추돌" }), ev(127.03, { road: "고속도로 경부선" }),
    ev(127.04, { to: "2026-12-29 10:00" }), ev(127.05, { lat: 37.002 }), ev(127.06, { road: "", kind: "통제", msg: "전면통제" })], now);
  assert.deepEqual(got.map((x) => x.kind), ["교통사고", "통제", "공사"]);
  assert.ok(Math.abs(got[0].at - 0.025 * 111000 * Math.cos((37 * Math.PI) / 180)) < 30);
  assert.equal(eventCount(got), "통제 1곳 · 사고 1곳 · 공사 1곳");
  assert.deepEqual(got.map(mayBlock), [false, true, false]);
  assert.deepEqual(eventsOn(undefined, got), []);
  assert.equal(mayBlock({ msg: "지하차도 전면통제(지상통행 가능)" }), false);
  assert.equal(eventsOn(parts, [ev(127.02), ev(127.0202, { msg: "같은 공사, 다른 기관", from: "2026-12-30 07:00" })], now).length, 1);
  // 도시고속도로는 "올림픽대로"처럼 이름만 와도, 고속국도 위에서는 옆 일반도로 것을 뺌
  const rank = (n) => eventsOn(parts.map((p) => ({ ...p, rank: n })), [ev(127.02, { road: "올림픽대로" }), ev(127.03, { road: "고속도로 강변북로" })], now).length;
  assert.deepEqual([1, 2, 3].map(rank), [1, 2, 1]);
  const legs = eventsOnLegs([{ m: 4000 }, { m: 9000, parts }], [ev(127.02)], now);
  assert.equal(legs[0].at, eventsOn(parts, [ev(127.02)], now)[0].at + 4000);
});
