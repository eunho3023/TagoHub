import { test } from "node:test";
import assert from "node:assert/strict";

// cartoll.js → core.js 가 브라우저 전역을 씀: 최소한으로 흉내
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const { parseTolls, tollRuns, tollFare, sumTolls } = await import("../site/js/cartoll.js");
const { build, pack, sums } = await import("../../../pipeline/build_tolls.mjs");

// 가(본선, 표의 거리가 5km 더 김) — 나 — 다, 개방식 라
const link = (a, b, lng, ramp = false) => ({ a, b, ramp, toll: true, pts: [[36, lng], [36, lng + 0.001]] });
const links = [link(1, 2, 127.0), link(3, 4, 127.2, true), link(5, 6, 127.4, true), link(7, 8, 127.6)];
const place = (unitCode, unitName, x) => ({ unitCode: unitCode + " ", unitName, xValue: String(x), yValue: "36.0001" });
const places = [place("101", "가", 127.0005), place("102", "나", 127.2005), place("103", "다", 127.4005), place("011", "라", 127.6005), place("104", "마휴게소", 127.2)];
const row = (a, b, won, km, op = "00") => [a, "", b, "", op, "", String(won), "0", "0", String(km), "0", "1"];
const rows = [row("101", "102", 2000, 25), row("101", "103", 3000, 40), row("101", "103", 600, 5, "01"), row("101", "103", 600, 5, "01"), row("103", "102", 1500, 20),
  row("101", "101", 3300, 45), row("011", "011", 900, 17), ...["901", "902", "903"].flatMap((v) => ["101", "102", "103"].map((c) => row(c, v, 1000, 9)))];
const b = build(places, rows, links);
b.gates.find((g) => g.name === "가").more = 5;
const t = parseTolls(pack(b, "2026-12-27"));
const p = (a, b2, km, toll = true) => ({ a, b: b2, m: km * 1000, toll });

test("요금표: 운영사 몫을 더하고, 휴게소는 빼고, 오가는 요금은 같게", () => {
  assert.deepEqual(sums(rows).get("101|103"), [3600, 45]);
  assert.deepEqual(t.gates.map((g) => [g.name, g.open]), [["라", 900], ["가", 0], ["나", 0], ["다", 0]]);
  assert.deepEqual([t.pair(1, 3), t.pair(3, 1), t.pair(2, 3), t.pair(0, 1), t.pair(1, 1)], [[3600, 45], [3600, 45], [1500, 20], null, null]);
});

test("오가는 요금이 다른 짝은 모름으로", () => {
  const u = parseTolls(pack(build(places, [...rows, row("102", "101", 900, 25)], links), ""));
  assert.deepEqual([u.pair(1, 2), u.pair(1, 3)], [null, [3600, 45]]);
});

test("들어간 요금소와 나온 요금소로 셈하고, 사이의 짧은 무료 틈은 잇는다", () => {
  const parts = [p(90, 91, 3, false), p(1, 2, 0.2), p(20, 21, 19), p(3, 4, 0.2), p(21, 22, 1, false), p(22, 23, 19.7), p(5, 6, 0.2)];
  assert.equal(tollRuns(t, parts).length, 1);
  assert.deepEqual(tollFare(t, parts), { won: 3600, more: false });
});

test("표의 길과 거리가 다르면 모른다고 한다", () => {
  assert.equal(tollFare(t, [p(1, 2, 0.2), p(20, 21, 25), p(5, 6, 0.2)]), null);
  assert.equal(tollFare(t, [p(1, 2, 0.2), p(20, 21, 25)]), null);
});

test("개방식 요금소는 지날 때마다, 표에 없는 유료도로는 따로 있다고만", () => {
  assert.deepEqual(tollFare(t, [p(7, 8, 1), p(30, 31, 10, false), p(3, 4, 0.2), p(20, 21, 20), p(5, 6, 0.2)]), { won: 2400, more: false });
  assert.deepEqual(tollFare(t, [p(7, 8, 1), p(30, 31, 10, false), p(50, 51, 2)]), { won: 900, more: true });
  assert.deepEqual(tollFare(t, [p(7, 8, 1), p(30, 31, 26), p(3, 4, 0.2), p(20, 21, 20), p(5, 6, 0.2)]), { won: 2400, more: true });
  assert.equal(tollFare(t, [p(50, 51, 2)]), null);
  assert.equal(tollFare(t, [p(50, 51, 2, false)]), null);
});

test("경유지가 있으면 구간을 더하고, 모르는 구간이 있으면 알려 주지 않는다", () => {
  const a = { toll: true, fare: { won: 900, more: false } }, none = { toll: false }, c = { toll: true, fare: { won: 100, more: true } };
  assert.deepEqual(sumTolls([a, none, c]), { won: 1000, more: true });
  assert.equal(sumTolls([a, { toll: true, fare: null }]), null);
  assert.equal(sumTolls([none]), null);
});
