import { test } from "node:test";
import assert from "node:assert/strict";
import { addWalks, walkHint, coachRoads, walkSteps, isBrokenWay } from "../site/js/transitwalk.js";

const bus = (no, stops, points) => ({ type: "BUS", guidance: null, distance: 1000, time: 300, stops, vehicles: [no], points });
const from = { name: "영생고", lat: 35.8160, lng: 127.0933 }, to = { name: "동암고등학교", lat: 35.8060, lng: 127.1012 };

test("탈것 구간 앞뒤 걷기: 출발→타는 정류장, 내린 정류장→도착", () => {
  const steps = addWalks([bus("6002", ["전주대사대부고", "데시앙아이린정문"], [[35.8150, 127.0940], [35.8070, 127.0990]])], from, to);
  assert.deepEqual(steps.map((s) => s.type), ["WALKING", "BUS", "WALKING"]);
  assert.equal(steps[0].guidance, "영생고에서 전주대사대부고 정류장까지");
  assert.equal(steps[2].guidance, "데시앙아이린정문 정류장에서 내려 동암고등학교까지");
  assert.deepEqual(steps[2].points, [[35.8070, 127.0990], [to.lat, to.lng]]);
  assert.ok(steps[2].rough && steps[2].distance > 200 && steps[2].time > 0);
});

test("갈아타는 정류장이 다르면 걷기, 30m 안이면 걷기 없음", () => {
  const near = { ...to, lat: 35.8070, lng: 127.09901 };
  const steps = addWalks([
    bus("1", ["가", "나"], [[35.8160, 127.0933], [35.8100, 127.0950]]),
    bus("2", ["다", "라"], [[35.8110, 127.0960], [35.8070, 127.0990]]),
  ], from, near);
  assert.deepEqual(steps.map((s) => s.type), ["BUS", "WALKING", "BUS"]);
  assert.equal(steps[1].guidance, "나 정류장에서 다 정류장까지 걸어서 갈아타기");
});

test("이미 걷기 단계가 있으면 겹쳐 넣지 않음", () => {
  const w = { type: "WALKING", distance: 100, time: 90, stops: [], vehicles: [], points: [[35.8160, 127.0933], [35.8150, 127.0940]] };
  const steps = addWalks([w, bus("6002", ["가", "나"], [[35.8150, 127.0940], [35.8070, 127.0990]])], from, to);
  assert.deepEqual(steps.map((s) => s.type), ["WALKING", "BUS", "WALKING"]);
});

test("walkHint: 걷기가 빠르거나 비슷하면 안내, 멀면 안 함", () => {
  assert.equal(walkHint(null, 20), null);
  assert.equal(walkHint(45, 60), null);            // 걷기 40분 넘음
  assert.equal(walkHint(30, 20), null);            // 대중교통이 훨씬 빠름
  assert.deepEqual(walkHint(18, 24), { text: "걸어서 약 18분 · 대중교통(24분)보다 빨라요", faster: true });
  assert.equal(walkHint(22, 20).faster, false);    // 3분 안: 비슷
  assert.equal(walkHint(26, 26).text, "걸어서 약 26분 · 대중교통과 비슷해요");
  assert.equal(walkHint(10, null).text, "걸어서 약 10분이면 가요");   // 대중교통 경로 없음
});

test("시외버스 구간은 도로를 따라 잇고, 못 찾거나 너무 돌아가면 직선 그대로", async () => {
  const A = [35.87, 127.07], R = [36.57, 127.12], C = [36.82, 127.15], N = [36.821, 127.151];
  const asked = [];
  const drive = async (a, b, opt, base, rest) => { asked.push(rest); return a === A ? { m: 90000, pts: [[36, 127.1], [36.3, 127.2]] } : { m: 900000, pts: [[1, 1]] }; };
  const s = bus("시외", ["전주", "정안(상행)<휴게소>[공주]", "천안", "천안역"], [A, R, C, N]);
  const city = { ...bus("1", ["가", "나"], [A, C]), onRoad: true };
  const r = { steps: [s, city] };
  assert.equal(await coachRoads(r, "", drive), true);
  assert.deepEqual(s.points, [A, [36, 127.1], [36.3, 127.2], R, C, N]);
  assert.deepEqual(asked, [[false, true], [true, false]]);   // 1km 안(천안→천안역)은 묻지 않음
  assert.deepEqual(city.points, [A, C]);
  assert.equal(await coachRoads(r, "", drive), false);       // 한 번만
});

test("길을 못 찾아 직선으로 둔 구간은 표시 (화면이 어림이라고 알림)", async () => {
  const s = bus("고속", ["가", "나"], [[36, 127], [36.5, 127]]);
  assert.equal(await coachRoads({ steps: [s] }, "", async () => null), true);
  assert.equal(s.straight, true);
  const near = bus("시내", ["가", "나"], [[36, 127], [36.005, 127]]);
  assert.equal(await coachRoads({ steps: [near] }, "", async () => null), false);
  assert.equal(near.straight, undefined);
  // 도로망 조각을 못 받음 → 직선 그대로
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("offline"); };
  try {
    const r = { steps: addWalks([bus("1", ["가", "나"], [[35.8150, 127.0940], [35.8070, 127.0990]])], from, to) };
    assert.equal(await walkSteps(r, "http://localhost/"), true);
    assert.ok(r.steps.filter((x) => x.type === "WALKING").every((x) => x.straight));
  } finally { globalThis.fetch = real; }
});

test("걷기를 실제 길로 바꾸면 총 시간·거리도 달라진 만큼 고침, 역 안 환승은 그대로", async () => {
  const steps = addWalks([bus("604", ["가", "나"], [[35.8150, 127.0940], [35.8070, 127.0990]])], from, to);
  const est = steps[0].time + steps[2].time, m = steps[0].distance + steps[2].distance;
  const r = { totalTime: 300 + est, totalDistance: 1000 + m, steps };
  assert.equal(await walkSteps(r, "", async () => ({ pts: [[1, 1], [2, 2]], gaps: [], m: 1400, sec: 1260 })), true);
  assert.equal(r.totalTime, 300 + 2520);
  assert.equal(r.totalDistance, 1000 + 2800);
  assert.equal(steps[0].detour, true);
  // 가까운 지하철역이 멀리 돌아야 하는 것으로 나오면 출구·통로가 없는 자료라 어림 그대로
  const near = { totalTime: 900, steps: addWalks([{ ...bus("4호선", ["서울역", "명동"], [[35.8150, 127.0940], [to.lat, to.lng]]), type: "SUBWAY" }], from, to) };
  await walkSteps(near, "", async () => ({ pts: [[1, 1], [2, 2]], gaps: [], m: 1400, sec: 1260 }));
  assert.equal(near.totalTime, 900);
  assert.equal(near.steps[0].passage, true);
  const sub = (a, b) => ({ ...bus("1호선", ["가", "나"], [a, b]), type: "SUBWAY" });
  const t = { totalTime: 900, steps: addWalks([sub([from.lat, from.lng], [35.8100, 127.0950]), sub([35.8110, 127.0960], [to.lat, to.lng])], from, to) };
  assert.equal(await walkSteps(t, "", async () => assert.fail("역 안은 묻지 않음")), false);
  assert.equal(t.totalTime, 900);
});

test("갈아타는 걷기: 바로 옆 정류장인데 멀리 도는 길은 끊긴 선 탓으로 보고 어림 그대로", async () => {
  assert.equal(isBrokenWay(4597, 9), true);
  assert.equal(isBrokenWay(300, 50), false);
  assert.equal(isBrokenWay(900, 166), false);   // 하천 건너편은 실제 길로
  for (const [north, m] of [[35.8151, 14], [35.8165, 4597]]) {
    const a = [35.8150, 127.0940], b = [north, 127.0940], find = async () => ({ pts: [a, b], gaps: [], m: 4597, sec: 4137 });
    const s = { type: "WALKING", distance: 14, time: 13, stops: [], vehicles: [], points: [a, b], from: a, to: b, rough: true };
    const r = { totalTime: 600, steps: [bus("1", ["가", "나"], [[35.8, 127], a]), s, bus("2", ["다", "라"], [b, [35.9, 127]])] };
    await walkSteps(r, "", find);
    assert.equal(r.steps[1].distance, m);
    assert.equal(r.totalTime, m === 14 ? 600 : 600 + 4137 - 13);
  }
});
