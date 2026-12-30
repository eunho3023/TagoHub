// 교통안전공단 정류장·노선 (구례 등 52개 시군): 공단 자료 먼저, 먼 버스만 TAGO (2026-12-30)
import test from "node:test";
import assert from "node:assert/strict";
// busdata.js → core.js 가 브라우저 전역을 씀 (daejeon.test.js 와 같게)
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { tsbisArrivalList, tsbFarOnly, tsbOnly, tsbUnfinished, siblingBuses, tsbisTime } = await import("../site/js/busdata.js");

const now = tsbisTime("20261230165435");
const bus = (sec, n, at = "20261230165413") => ({ arrvTimeSeconds: sec, arrvMinutes: 9, remainStaCnt: n, remainPnodeCnt: 27, curStationNm: "사림", destinationNm: "구례공영버스터미널", procTime: at });
const rt = (id, no, buses) => ({ routeId: id, routeNm: no, routeTy: "23", routeTyNm: "일반형농어촌버스", nextStationNm: "상설시장", todayTm: "06:30~17:00", buses });

test("공단 도착: 자료 시각부터 지난 만큼 빼고, 버스 없는 노선·5분 넘은 자료는 뺌 (구례 터미널 실제 모양)", () => {
  const l = tsbisArrivalList({ success: true, data: [rt("331000061", "7-4", [bus(492, 4), bus(1458, 18, "20261230165432")]), rt("331000012", "4-6", [bus(300, 9, "20261230164000")]), rt("331000033", "2-11", [])] }, now);
  assert.deepEqual(l.map((a) => [a.routeId, a.routeNo, a.prevStops, a.arrSeconds, a.city, a.routeType]), [["TSB331000061", "7-4", 4, 470, "36330", "농어촌"], ["TSB331000061", "7-4", 18, 1455, "36330", "농어촌"]]);
  // 이미 지나간 버스는 빼고, 멀리 있는데 시간이 다 준 버스는 0초로
  assert.deepEqual(tsbisArrivalList({ success: true, data: [rt("331000061", "7-4", [bus(10, 1), bus(10, 4)])] }, now).map((a) => [a.prevStops, a.arrSeconds]), [[4, 0]]);
  assert.equal(tsbisArrivalList({ success: false, data: null }, now), null);
  assert.deepEqual(tsbisArrivalList({ success: true, data: [] }, now), []);
});

test("먼 버스만 TAGO 에서: 같은 버스를 두 번 보이지 않음", () => {
  const a = (r, sec, n) => ({ routeId: r, arrSeconds: sec, prevStops: n });
  // 부안 301: 공단 1대(1정류장), TAGO 2대(1·49정류장) → 49정류장 것만, 받은 뒤 지난 초를 뺌
  assert.deepEqual(tsbFarOnly([a("A", 74, 1)], [a("A", 3167, 49), a("A", 74, 1)], 10), [a("A", 3157, 49)]);
  // 부안 310: 공단 8정류장, TAGO 28정류장 (옛 자리의 같은 버스일 수 있음) → 더하지 않음
  assert.deepEqual(tsbFarOnly([a("B", 391, 8)], [a("B", 1002, 28)]), []);
  // 앞 버스는 이미 지나갔고 둘째 버스가 24 → 19정류장으로 온 것
  assert.deepEqual(tsbFarOnly([a("E", 1200, 19)], [a("E", 60, 1), a("E", 1500, 24)], 60), []);
  // 공단에 없는 노선: 멀면 더하고 가까우면 이미 지나간 버스로 봄
  assert.deepEqual(tsbFarOnly([], [a("C", 2791, 63), a("D", 120, 2)]), [a("C", 2791, 63)]);
  assert.deepEqual(tsbFarOnly([], [a("C", 30, 25)], 60), []);
});

test("공단 도착을 쓰는 정류장: 교통안전공단 노선만 서는 곳", () => {
  assert.equal(tsbOnly({ id: "TSB331000054", routes: ["TSB331000061"] }), true);
  assert.equal(tsbOnly({ id: "TSB331000054", routes: ["TSB331000061", "GNB100000001"] }), false);
  assert.equal(tsbOnly({ id: "TSB331000054", routes: [] }), false);
  assert.equal(tsbOnly({ id: "JUB306101044", routes: ["TSB331000061"] }), false);
});

test("마지막 정류장에 도착한 버스는 다니는 버스가 아님 (구례 4-10)", () => {
  const stops = [{ id: "a", seq: 1 }, { id: "b", seq: 2 }, { id: "a", seq: 3 }];
  assert.deepEqual(tsbUnfinished([{ ord: 3, nodeId: "a" }, { ord: 1, nodeId: "a" }, { ord: null, nodeId: "b" }], stops).map((b) => b.ord), [1, null]);
});

test("같은 번호의 다른 갈래에서 다니는 버스 (구례 7-4)", async () => {
  const saved = globalThis.fetch;
  globalThis.fetch = async (u) => ({ ok: true, status: 200, headers: new Map(), text: async () => (String(u).includes("routes_by_no") ? '{"36330":{"7-4":["TSB331000060","TSB331000061","TSB331000062"]}}' : "{}") });
  try {
    const asked = [];
    const l = await siblingBuses({ id: "TSB331000060", city: "36330", no: "7-4", type: "농어촌" }, { pos: async (x) => { asked.push(x.id); return { state: "ok", buses: x.id.endsWith("61") ? [{}, {}] : [] }; } });
    assert.deepEqual(asked, ["TSB331000061", "TSB331000062"]);
    assert.deepEqual(l.map((x) => [x.id, x.n, x.type]), [["TSB331000061", 2, "농어촌"]]);
    assert.deepEqual(await siblingBuses({ id: "JUB305000001", city: "35010", no: "7-4" }), []);
  } finally { globalThis.fetch = saved; }
});
