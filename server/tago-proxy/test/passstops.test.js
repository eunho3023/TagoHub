import { test } from "node:test";
import assert from "node:assert/strict";
// site/js 가 브라우저 것(주소·문서·창·타이머)을 씀 (crowd.test.js 와 같은 흉내)
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { passStops, toSeg, dist } = await import("../site/js/edits.js");

// 전주 104번 송천동종점 (2026-11-26): 동부대로 선(위도 35.86998~35.87007)에서 35m 아래에 찍힌 정류장
const road = [[35.86998, 127.11138], [35.87007, 127.10926], [35.87005, 127.10873]];
const stop = { lat: 35.86974, lng: 127.10925 };

test("길에서 떨어진 정류장은 선 위 가장 가까운 자리를 넣어 선이 꺾이지 않음", () => {
  const out = passStops(road, [stop]);
  // 넣은(또는 옮긴) 점이 모두 원래 길 선 위 (3m 안)
  for (const p of out) {
    const d = Math.min(...road.slice(0, -1).map((a, i) => toSeg(p, a, road[i + 1]).d));
    assert.ok(d < 3, `선 밖 점 ${p} (${d.toFixed(1)}m)`);
  }
  // 정류장 좌표 그대로는 들어가지 않음
  assert.ok(!out.some((p) => dist(p, [stop.lat, stop.lng]) < 3));
});

test("선 위(3m 안)에 있는 정류장은 정류장 좌표로 붙임", () => {
  const line = [[35.0, 127.0], [35.0, 127.01]];
  const out = passStops(line, [{ lat: 35.00001, lng: 127.005 }]);
  assert.equal(out.length, 3);
  assert.deepEqual(out[1], [35.00001, 127.005]);
});

test("80m 넘게 떨어진 정류장은 넣지 않음", () => {
  const line = [[35.0, 127.0], [35.0, 127.01]];
  assert.equal(passStops(line, [{ lat: 35.001, lng: 127.005 }]).length, 2);
});

test("길가 정류장도 선 위의 점에 붙은 것으로 알려 줌 (회색으로 남지 않게)", () => {
  const line = [[35.0, 127.0], [35.0, 127.01]], at = new Map();
  // 15m 옆, 바로 옆자리 정류장(같은 점으로 합쳐짐), 80m 밖
  const out = passStops(line, [{ lat: 35.00013, lng: 127.005 }, { lat: 35.00013, lng: 127.00501 }, { lat: null }, { lat: 35.002, lng: 127.008 }], 80, at);
  assert.deepEqual([...at.keys()], [0, 1]);
  for (const q of at.values()) assert.ok(out.includes(q), "돌려준 선 안의 점");
  assert.equal(at.get(0), at.get(1));
});

test("순서가 어긋난 정류장은 선 전체에서 다시 찾음", () => {
  const line = [[35.0, 127.0], [35.0, 127.01]], at = new Map();
  const out = passStops(line, [127.008, 127.002, 127.009].map((lng) => ({ lat: 35.0001, lng })), 80, at);
  assert.equal(at.size, 3);
  assert.deepEqual(out.map((q) => +q[1].toFixed(4)), [127, 127.002, 127.008, 127.009, 127.01]);
  assert.equal(out.indexOf(at.get(1)), 1);
});

test("길 양쪽 정류장은 각자 가까운 차로에 붙음 (먼저 지나는 차로 한 곳에 몰리지 않게)", () => {
  // 임실 201번 병무청: 위쪽 차로로 내려갔다가 돌아 아래쪽 차로(20m 아래)로 올라옴
  const line = [[35.0002, 127.0], [35.0002, 127.01], [35.0, 127.01], [35.0, 127.0]], at = new Map();
  passStops(line, [{ lat: 35.00025, lng: 127.005 }, { lat: 34.99995, lng: 127.0051 }], 80, at);
  assert.equal(at.get(0)[0], 35.0002);
  assert.equal(at.get(1)[0], 35.0);
});
