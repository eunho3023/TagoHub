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

// 가 –20km– 나 –20km– 다 (표의 가~다는 30km 짜리 다른 길), 가 –40km– 경계 –30km– 민자끝(기본요금 없음). 앱 CarTollTest.kt 와 같은 자료·같은 답
const s = parseTolls('{"v":1,"date":"","nobase":"3-4","gates":[["가",0,"1-2",0,"10"],["나",0,"3-4",0,"20"],["다",0,"5-6",0,"30"],["경계",0,"-",0,"40",2],["민자끝",0,"7-8",0,"50",1]],"fare":"0I0K0K0U0R0e00000I0K0000000000000o0o0U0U"}');
const q = (a, b2, km, { ramp = false, toll = true, name = "" } = {}) => ({ a, b: b2, m: km * 1000, ramp, toll, name });
const R = { ramp: true };

test("표의 길과 다르면 지나친 나들목에서 나눠 잇고, 기본요금은 한 번만", () => {
  assert.deepEqual(tollFare(s, [q(1, 2, 0.2, R), q(10, 20, 20), q(20, 30, 20), q(5, 6, 0.2, R)]), { won: 2700, more: false });
  assert.deepEqual(tollFare(s, [q(1, 2, 0.2, R), q(10, 30, 30), q(5, 6, 0.2, R)]), { won: 2000, more: false });
  assert.deepEqual(tollFare(s, [q(1, 2, 0.2, R), q(10, 40, 40), q(40, 50, 30), q(7, 8, 0.2, R)]), { won: 5700, more: false });
  // 나눌 나들목을 안 지나면 모름
  assert.equal(tollFare(s, [q(1, 2, 0.2, R), q(10, 60, 20), q(60, 30, 20), q(5, 6, 0.2, R)]), null);
});

test("요금소 링크를 못 알아봐도 연결로가 붙는 곳으로 알고, 분기점까지 무료로 표시된 곳은 더 가 본다", () => {
  const F = { toll: false, name: "가나고속도로" }, out = { ramp: true, toll: false };
  assert.deepEqual(tollFare(s, [q(90, 10, 0.3, out), q(10, 20, 20), q(20, 91, 0.3, out)]), { won: 1800, more: false });
  assert.deepEqual(tollFare(s, [q(90, 10, 0.3, out), q(10, 11, 3, F), q(11, 20, 17), q(20, 91, 0.3, out)]), { won: 1800, more: false });
  // 고속도로가 시내 도로로 바로 이어지는 끝 (울산)
  assert.deepEqual(tollFare(s, [q(90, 10, 0.3, out), q(10, 20, 20), q(20, 21, 2), q(21, 92, 1, { toll: false })]), { won: 1800, more: false });
  assert.equal(tollFare(s, [q(90, 10, 0.3, out), q(10, 11, 3, { toll: false, name: "국도" }), q(11, 20, 17), q(20, 91, 0.3, out)]), null);
});

test("틀린 요금보다 모름: 휴게소에서 끝남·바깥 유료 구간이 김, 나갔다 다시 들어오면 두 번 냄", () => {
  const G = [1, 2, 0.2, R], out = { ramp: true, toll: false }, F = { toll: false, name: "가나고속도로" };
  assert.equal(tollFare(s, [q(...G), q(10, 20, 20), q(20, 21, 2)]), null);
  assert.equal(tollFare(s, [q(...G), q(10, 20, 20), q(3, 4, 0.2, R), q(20, 25, 60), q(25, 92, 1, { toll: false })]), null);
  assert.deepEqual(tollFare(s, [q(...G), q(10, 20, 20), q(3, 4, 0.2, R), q(91, 92, 1, { toll: false }), q(3, 4, 0.2, R), q(20, 30, 20), q(5, 6, 0.2, R)]), { won: 3600, more: false });
  // 끝 요금소를 바깥에서 찾았으면 지나친 나들목(나)을 끝으로 보지 않음
  assert.deepEqual(tollFare(s, [q(...G), q(10, 20, 20), q(20, 21, 1), q(21, 30, 9), q(5, 6, 0.2, out)]), { won: 2000, more: false });
  assert.deepEqual(tollFare(s, [q(...G), q(10, 20, 22), q(20, 21, 2), q(21, 30, 6, F), q(30, 92, 0.2, out)]), { won: 2000, more: false });
});

test("경유지가 있으면 구간을 더하고, 모르는 구간이 있으면 알려 주지 않는다", () => {
  const a = { toll: true, fare: { won: 900, more: false } }, none = { toll: false }, c = { toll: true, fare: { won: 100, more: true } };
  assert.deepEqual(sumTolls([a, none, c]), { won: 1000, more: true });
  assert.equal(sumTolls([a, { toll: true, fare: null }]), null);
  assert.equal(sumTolls([none]), null);
});
