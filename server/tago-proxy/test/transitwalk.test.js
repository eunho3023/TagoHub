import { test } from "node:test";
import assert from "node:assert/strict";
import { addWalks } from "../site/js/transitwalk.js";

const bus = (no, stops, points) => ({ type: "BUS", guidance: null, distance: 1000, time: 300, stops, vehicles: [no], points });
const from = { name: "영생고", lat: 35.8160, lng: 127.0933 }, to = { name: "동암고등학교", lat: 35.8060, lng: 127.1012 };

test("카카오가 빼먹은 걷기: 출발→타는 정류장, 내린 정류장→도착", () => {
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
