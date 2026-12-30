import { test } from "node:test";
import assert from "node:assert/strict";
import { railData, dayTrains, stationsFor, railReach, railRoutes, mergeRail, takeTrain, dropSameTrains, trainKey, cloneStep, BOARD_S } from "../site/js/railroute.js";
import { retime, pickRoutes, packTransit, unpackTransit } from "../site/js/transitroute.js";
import { waitText, firstRide } from "../site/js/transitlive.js";
import { inStation } from "../site/js/transitwalk.js";
import { fareOf } from "../site/js/transitfare.js";
import { fareTable, fareIn, applyFares } from "../site/js/trainfare.js";

// 가 ─ 나 ─ 다 ─ 라 (남쪽으로 약 50km 씩), 나 에서 갈라지는 마
const ST = [["가", 37.5, 127], ["나(시청)", 37.05, 127], ["다", 36.6, 127], ["라", 36.15, 127], ["마", 37.05, 127.6]]
  .map(([n, a, o], i) => [i, n, "", a, o, 1].join("\t")).join("\n");
const line = (no, kind, days, ...s) => [no, kind, days, s.map(([n, d]) => `${n}@${d}`).join(";"), s.map(([, d, a]) => a ?? d).join(";")].join("\t");
const TT = [
  line("101", "KTX", "월화수목금토일", ["가", 600], ["다", 640, 638], ["라", 660]),
  line("1201", "무궁화호", "월화수목금토일", ["가", 595], ["나", 630, 628], ["다", 665, 663], ["라", 700]),
  line("103", "KTX", "월화수목금토일", ["가", 640], ["라", 700]),
  line("1301", "무궁화호", "월화수목금토일", ["나", 645], ["마", 680]),
  line("9999", "임시열차", "월화수목금토일", ["가", 590], ["라", 600]),
  line("105", "KTX", "월화수목금토일", ["가", 1420], ["라", 1480]),
].join("\n");
const data = railData(TT, ST), trains = dayTrains(data, 3);
const walkSec = (m) => (m * 1.25) / 1.1;
const A = [37.5, 127], Z = [36.15, 127];
const go = (now, opt = {}) => railRoutes(data, trains, opt.from || A, opt.to || Z, now, { reach: opt.reach || (() => null), walkSec, retime: (r) => retime(r, now, new Map()) });

test("기차 길찾기: 그날 열차 (임시열차 빼고, 어제 떠나 자정 넘긴 열차는 하루 뺀 시각)", () => {
  assert.ok(!trains.some((t) => t.no === "9999"));
  assert.deepEqual(trains.filter((t) => t.no === "105").map((t) => t.dep[0]), [1420 * 60, 1420 * 60 - 86400]);
});

test("기차 길찾기: 가까운 역만", () => {
  assert.deepEqual(stationsFor(data, trains, A), ["가"]);
  assert.deepEqual(stationsFor(data, trains, [40, 127]), []);
});

test("기차 길찾기: 가장 빠른 열차, 다음 열차, KTX 아닌 열차", () => {
  const r = go(580 * 60);
  assert.deepEqual(r.map((x) => x.steps[0].vehicles[0]), ["KTX 101", "KTX 103", "무궁화호 1201"]);
  assert.equal(r[0].totalTime, 80 * 60);
  assert.equal(r[0].steps[0].sched, 600 * 60);
  assert.equal(r[0].steps[0].wait, 20 * 60);
  assert.deepEqual(r[2].steps[0].stops, ["가", "나", "다", "라"]);
  assert.equal(r[0].fare, null);
});

test("기차 요금: 그 열차, 없으면 같은 종류의 싼 요금, 역까지 버스 요금과 더함", () => {
  const t = fareTable([{ no: "101", kind: "KTX", fare: 59800 }, { no: "201", kind: "KTX-산천", fare: 53000 }, { no: "1201", kind: "무궁화호", fare: 28600 }, { no: "103", kind: "KTX", fare: null }]);
  assert.equal(fareIn(t, "KTX 101"), 59800);
  assert.equal(fareIn(t, "KTX 103"), 53000);   // KTX 끼리는 가장 싼 것
  assert.equal(fareIn(t, "KTX-산천 999"), 53000);
  assert.equal(fareIn(t, "ITX-마음 1001"), null);
  assert.equal(fareIn(undefined, "KTX 101"), null);
  const r = go(580 * 60);
  assert.equal(r[0].ground, 0);   // 역까지 걸음
  applyFares(r, (k) => (k === "가>라" ? t : undefined));
  assert.deepEqual(r.map((x) => x.fare), [59800, 53000, 28600]);
  r[0].ground = null; applyFares(r, () => t);
  assert.deepEqual([r[0].fare, r[0].railFare], [null, 59800]);
  applyFares(r, () => undefined);
  assert.equal(r[1].fare, null);
});

test("기차 길찾기: 일꾼에서 건너온 경로도 늦으면 똑같이 다음 열차로", () => {
  const now = 580 * 60, deps = Object.assign([[now, ["S1", "S2"]]], { weekday: true });
  const got = { status: "OK", routes: go(now), lookup: new Map([["S1", deps], ["S9", deps]]) };
  got.routes.push({ totalTime: 60, access: 0, steps: [{ type: "SUBWAY", stopIds: ["S1", "S2"], stops: ["가", "나"], vehicles: ["1호선"], time: 60, wait: 0 }] });
  const there = unpackTransit(structuredClone(packTransit(got)));
  assert.deepEqual([...there.lookup.keys()], ["S1"]);   // 타는 역만
  assert.equal(there.lookup.get("S1").weekday, true);
  assert.ok(!Object.keys(there.routes[0].steps[0]).includes("trains"));
  const look = (r) => r.steps.map((s) => [s.type, s.vehicles, s.stops, s.wait, s.sched, s.time, s.arrive, s.points, s.weekday]);
  for (const late of [0, 25 * 60, 200 * 60]) got.routes.forEach((r, i) => {
    retime(r, now + late, got.lookup); retime(there.routes[i], now + late, there.lookup);
    assert.deepEqual(look(there.routes[i]), look(r)); assert.equal(there.routes[i].missed, r.missed); assert.equal(there.routes[i].totalTime, r.totalTime);
  });
  assert.deepEqual(packTransit({ status: "FAR", routes: [] }), { status: "FAR", routes: [] });
});

test("기차 길찾기: 타는 여유가 모자라면 다음 열차, 3시간 넘게 기다리면 없음", () => {
  assert.equal(go(600 * 60 - BOARD_S + 1)[0].steps[0].vehicles[0], "KTX 103");
  assert.equal(go(700 * 60).length, 0);
});

test("기차 길찾기: 기차끼리 갈아타기는 여유가 있을 때만", () => {
  const got = railReach(trains, new Map([["가", 580 * 60]]));
  assert.deepEqual(got.get("마").legs.map((l) => l.train.no), ["1201", "1301"]);
  const tight = dayTrains(railData(TT.replace("나@645", "나@635"), ST), 3);
  assert.equal(railReach(tight, new Map([["가", 580 * 60]])).has("마"), false);
});

test("기차 길찾기: 역까지 버스를 타고, 버스가 늦으면 다음 열차로 다시 맞춤", () => {
  const from = [37.6, 127];
  const reach = (a, b) => (a === from ? { totalTime: 900, access: 100, steps: [{ type: "BUS", time: 700, wait: 100, distance: 9000, stops: ["집앞", "가역앞"], vehicles: ["1"], points: [from, [37.501, 127]], stopIds: [] }] } : null);
  const now = 570 * 60, [r] = go(now, { from, reach });
  assert.deepEqual(r.steps.map((s) => s.type), ["BUS", "WALKING", "TRAIN"]);
  assert.equal(r.steps[2].vehicles[0], "KTX 101");
  assert.equal(now + r.totalTime, 660 * 60);
  r.steps[0].wait += 1200; r.totalTime += 1200;
  assert.equal(retime(r, now, new Map()), true);
  assert.equal(r.steps[2].vehicles[0], "KTX 103");
  assert.equal(now + r.totalTime, 700 * 60);
  // 다시 맞춰도 그대로
  assert.equal(retime(r, now, new Map()), false);
  assert.equal(now + r.totalTime, 700 * 60);
});

test("기차 길찾기: 다음 날로 넘어간 구간은 하루 더한 시각표로", () => {
  const s = go(580 * 60)[0].steps[0];
  assert.equal(takeTrain(s, 86400 + 590 * 60), 86400 + 600 * 60);
  assert.equal(takeTrain(s, 800 * 60), null);
});

test("기차 길찾기: 같은 기차 경로는 하나만, 기차 아닌 경로도 하나는 남김", () => {
  const r = go(580 * 60), bus = (t) => ({ totalTime: t, transfers: 0, steps: [{ type: "BUS", stops: [], vehicles: ["9"] }] });
  const list = [r[0], bus(9000), r[0], bus(9000)];
  assert.equal(dropSameTrains(list).length, 3);
  assert.equal(trainKey(bus(1)), null);
  const m = mergeRail(r, [bus(14000), bus(14100)], pickRoutes);
  assert.equal(m.filter((x) => x.steps[0].type === "BUS").length, 1);
  assert.equal(m[0].steps[0].vehicles[0], "KTX 101");
  // 버스가 훨씬 빠르면 기차는 뺌
  assert.deepEqual(mergeRail(r, [bus(1200)], pickRoutes).map((x) => x.steps[0].type), ["BUS"]);
});

test("기차 길찾기: 글자와 요금", () => {
  const r = go(580 * 60)[0];
  assert.equal(firstRide(r), 0);
  assert.equal(waitText(r.steps[0]), "10:00 출발 → 11:00 도착 (열차 시간표)");
  assert.equal(fareOf(r), null);
});

test("기차 길찾기: 역이 2~3km 면 버스가 없을 때 걸어서, 단계 복사는 열차 목록까지", () => {
  const near = [37.5 + 2500 / 110574, 127], now = 540 * 60;
  const r = go(now, { from: near });
  assert.equal(r[0].steps.at(-1).type, "TRAIN");
  // 터무니없이 도는 버스보다 걷기
  assert.equal(go(now, { from: near, reach: (a) => (a === near ? { totalTime: 9000, access: 0, steps: [{ type: "BUS", time: 9000, wait: 0, distance: 1, stops: ["x", "y"], vehicles: ["1"], points: [near, A], stopIds: [] }] } : null) })[0].steps.some((s) => s.type === "BUS"), false);
  const c = cloneStep(r[0].steps.at(-1)), old = r[0].steps.at(-1).vehicles[0];
  assert.equal(takeTrain(c, 620 * 60), 640 * 60);
  assert.equal(c.vehicles[0], "KTX 103");
  assert.equal(r[0].steps.at(-1).vehicles[0], old);
});

test("기차 길찾기: 떨어진 지하철역까지는 역 안 통로가 아님", () => {
  const w = (m) => [{ type: "TRAIN" }, { type: "WALKING", from: A, to: [A[0] + m / 110574, A[1]] }, { type: "SUBWAY" }];
  assert.equal(inStation(w(200), 1), true);
  assert.equal(inStation(w(800), 1), false);
});
