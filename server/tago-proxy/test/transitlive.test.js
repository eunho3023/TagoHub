import { test } from "node:test";
import assert from "node:assert/strict";
const L = await import("../site/js/transitlive.js");

const route = () => ({
  pub: true, totalTime: 1800, transfers: 0,
  steps: [
    { type: "WALKING", time: 240, points: [[0, 0], [0, 0.001]], stops: [], vehicles: [] },
    { type: "BUS", time: 900, wait: 300, headway: 600, routeId: "SEB100100409", vehicles: ["421"], stops: ["가", "나"], stopIds: ["S1", "S2"], points: [[0, 0.001], [0, 0.01]] },
    { type: "WALKING", time: 60, points: [], stops: [], vehicles: [] },
  ],
});

test("실시간: 걸어서 닿은 뒤 오는 첫 버스로 기다림을 고침", () => {
  const r = route();
  // 2분 뒤 버스는 걸어가는 4분 안에 지나가서 못 탐 → 9분 뒤 버스 (기다림 5분)
  const ok = L.applyLive(r, [
    { routeId: "SEB100100409", routeNo: "421", arrSeconds: 120, prevStops: 1 },
    { routeId: "SEB100100409", routeNo: "421", arrSeconds: 540, prevStops: 4 },
    { routeId: "SEB100100410", routeNo: "402", arrSeconds: 250 },
  ]);
  assert.equal(ok, true);
  assert.equal(r.steps[1].wait, 300);
  assert.equal(r.totalTime, 1800);
  assert.equal(r.steps[1].live.sec, 540);
  assert.equal(L.waitText(r.steps[1]), "9분 뒤 도착 · 4정거장 전 (실시간)");
  // 화면에 두면 지난 만큼 줄고, 2분 넘으면 몇 분 전 자료인지 붙음
  const at = r.steps[1].live.at;
  assert.equal(L.waitText(r.steps[1], at + 900), "9분 뒤 도착 · 4정거장 전 (실시간)");   // 1초 안은 그대로
  assert.equal(L.waitText(r.steps[1], at + 60e3), "8분 뒤 도착 · 4정거장 전 (실시간)");
  assert.equal(L.waitText(r.steps[1], at + 200e3), "5분 뒤 도착 (3분 전 실시간 자료)");
  assert.equal(L.waitText(r.steps[1], at + 600e3), "곧 도착 (10분 전 실시간 자료)");
  // 두 번 고치지 않음
  assert.equal(L.applyLive(r, [{ routeId: "SEB100100409", arrSeconds: 260 }]), false);
});

test("실시간: 기다림이 늘거나 줄면 걸리는 시간도", () => {
  const r = route();
  L.applyLive(r, [{ routeNo: "421", arrSeconds: 1500 }]);   // ID 없이 번호로, 21분 뒤 도착 → 기다림 1260초
  assert.equal(r.steps[1].wait, 1260);
  assert.equal(r.totalTime, 1800 + 960);
  const r2 = route();
  L.applyLive(r2, [{ routeId: "SEB100100409", arrSeconds: 230 }]);   // 30초 여유 안: 닿자마자 탐
  assert.equal(r2.steps[1].wait, 0);
  assert.equal(r2.totalTime, 1500);
});

test("실시간: 그 노선 도착이 없거나 지하철이면 어림 그대로", () => {
  const r = route();
  assert.equal(L.applyLive(r, [{ routeId: "X", routeNo: "1", arrSeconds: 600 }]), false);
  assert.equal(r.totalTime, 1800);
  assert.equal(L.waitText(r.steps[1]), "배차 약 10분");
  const sub = route(); sub.steps[1].type = "SUBWAY";
  assert.equal(L.applyLive(sub, [{ routeNo: "421", arrSeconds: 600 }]), false);
  assert.equal(L.sameRoute({ routeId: "ICB165000012" }, { routeId: "ICB365000012", vehicles: [] }), true);
});

test("실시간: 같은 정류장은 한 번만 묻고 경로마다 고침", async () => {
  const a = route(), b = route(), asked = [];
  b.steps[1].vehicles = ["402"]; b.steps[1].routeId = "SEB100100410";
  const ch = await L.refineWaits([a, b, { pub: false, steps: [] }], {
    stopAt: async (id) => ({ id }),
    arrivals: async (s) => { asked.push(s.id); return { state: "ok", list: [{ routeId: "SEB100100409", arrSeconds: 600 }, { routeId: "SEB100100410", arrSeconds: 300 }] }; },
  });
  assert.equal(ch, true);
  assert.deepEqual(asked, ["S1"]);
  assert.equal(a.steps[1].wait, 360);
  assert.equal(b.steps[1].wait, 60);
  // 실시간을 못 받으면 그대로
  const c = route();
  assert.equal(await L.refineWaits([c], { stopAt: async () => ({}), arrivals: async () => { throw new Error("x"); } }), false);
});
