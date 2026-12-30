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

const ask = (list, state = "ok") => ({ stopAt: async (id) => ({ id, no: "12-345" }), arrivals: async () => ({ state, list }) });
const live = (r, list) => L.refineWaits([r], ask(list), null, 36000);

test("실시간: 걸어서 닿은 뒤 오는 첫 버스로 기다림을 고침", async () => {
  const r = route();
  // 2분 뒤 버스는 걸어가는 4분 안에 지나가서 못 탐 → 9분 뒤 버스 (기다림 5분)
  assert.equal(await live(r, [
    { routeId: "SEB100100409", routeNo: "421", arrSeconds: 120, prevStops: 1 },
    { routeId: "SEB100100409", routeNo: "421", arrSeconds: 540, prevStops: 4, towards: "시청" },
    { routeId: "SEB100100410", routeNo: "402", arrSeconds: 250 },
  ]), true);
  assert.equal(r.steps[1].wait, 300);
  assert.equal(r.totalTime, 1800);
  assert.equal(r.steps[1].live.sec, 540);
  assert.equal(r.steps[1].live.towards, "시청");
  assert.equal(r.steps[1].stopNo, "12-345");
  const at = r.steps[1].live.at;
  assert.equal(L.waitText(r.steps[1], at), "9분 뒤 도착 · 4정거장 전 (실시간)");
  // 화면에 두면 지난 만큼 줄고, 2분 넘으면 몇 분 전 자료인지 붙음
  assert.equal(L.waitText(r.steps[1], at + 900), "9분 뒤 도착 · 4정거장 전 (실시간)");   // 1초 안은 그대로
  assert.equal(L.waitText(r.steps[1], at + 60e3), "8분 뒤 도착 · 4정거장 전 (실시간)");
  assert.equal(L.waitText(r.steps[1], at + 200e3), "5분 뒤 도착 (3분 전 실시간 자료)");
  assert.equal(L.waitText(r.steps[1], at + 600e3), "곧 도착 (10분 전 실시간 자료)");
});

test("실시간: 기점에 서 있는 버스는 출발 시각표로 센 시간, 모르면 어림 그대로", async () => {
  // 전주 61번 (2026-12-24): 4정거장 앞 기점에 서 있고 7분 뒤 출발, 달리는 데 5분 37초
  const r = route();
  assert.equal(await live(r, [{ routeId: "SEB100100409", arrSeconds: 746, prevStops: 4, departing: true, departInSec: 409, departMin: 700 }]), true);
  assert.equal(r.steps[1].wait, 506);
  const at = r.steps[1].live.at;
  assert.equal(L.waitText(r.steps[1], at), "12분 뒤 도착 · 기점에서 11:40쯤 출발 (7분 후)");
  assert.equal(L.waitText(r.steps[1], at + 400e3), "5분 뒤 도착 · 기점에서 곧 출발 (11:40 예정)");
  assert.match(L.timeNote(r), /기점에 서 있는 버스는 출발 시각표로 맞췄어요/);
  // 언제 떠날지 모르면 그 버스는 빼고 다음에 달려오는 버스로, 없으면 어림 그대로
  const r2 = route(), r3 = route(), still = { routeId: "SEB100100409", arrSeconds: 337, prevStops: 4, departing: true };
  assert.equal(await live(r2, [still]), false);
  assert.equal(await live(r3, [still, { routeId: "SEB100100409", arrSeconds: 900, prevStops: 12 }]), true);
  assert.equal(r3.steps[1].live.sec, 900);
});

test("실시간: 보고 있는 경로는 새로 받은 도착으로 기다림·걸리는 시간까지, 떠난 버스는 그대로", async () => {
  const r = route(), id = "SEB100100409";
  await live(r, [{ routeId: id, arrSeconds: 746, prevStops: 4 }]);
  assert.equal(r.totalTime, 1500 + 506);
  assert.equal(await L.freshenLive(r, ask([{ routeId: id, arrSeconds: 60, prevStops: 1 }, { routeId: id, arrSeconds: 330, prevStops: 3 }])), true);   // 1분 뒤 것은 걸어가면 못 탐
  assert.equal(L.waitText(r.steps[1], r.steps[1].live.at), "5분 뒤 도착 · 3정거장 전 (실시간)");
  assert.equal(r.totalTime, 1500 + 90);
  assert.equal(await L.freshenLive(r, ask([], "failed")), false);
  assert.equal(r.steps[1].live.sec, 330);
  // 5분 30초가 지나 그 버스가 떠났고 다음 버스는 10분 뒤: 탄 것으로 보고 그대로
  r.t0 -= 400e3; r.steps[1].live.dep -= 400e3; r.steps[1].lives.at -= 400e3; r.steps[1].live.at -= 400e3;
  await L.freshenLive(r, ask([{ routeId: id, arrSeconds: 600, prevStops: 8 }]));
  assert.equal(r.steps[1].gone, true);
  assert.equal(r.totalTime, 1500 + 90);
  assert.match(L.waitText(r.steps[1]), /^\d\d:\d\d에 떠났어요 \(실시간\)$/);
  assert.equal(L.departWhen(3900, 700), "11:40쯤 출발 (1시간 5분 후)");
});

test("실시간: 기다림이 늘거나 줄면 걸리는 시간도", async () => {
  const r = route();
  await live(r, [{ routeNo: "421", arrSeconds: 1500 }]);   // ID 없이 번호로, 25분 뒤 도착 → 기다림 1260초
  assert.equal(r.steps[1].wait, 1260);
  assert.equal(r.totalTime, 1800 + 960);
  const r2 = route();
  await live(r2, [{ routeId: "SEB100100409", arrSeconds: 230 }]);   // 30초 여유 안: 닿자마자 탐
  assert.equal(r2.steps[1].wait, 0);
  assert.equal(r2.totalTime, 1500);
});

test("실시간: 그 노선 도착이 없으면 어림 그대로", async () => {
  const r = route();
  assert.equal(await live(r, [{ routeId: "X", routeNo: "1", arrSeconds: 600 }]), false);
  assert.equal(r.totalTime, 1800);
  assert.equal(L.waitText(r.steps[1]), "배차 약 10분");
  assert.equal(L.sameRoute({ routeId: "ICB165000012" }, { routeId: "ICB365000012", vehicles: [] }), true);
});

test("실시간: 오는 버스가 모두 닿기 전에 지나가면 마지막 버스에서 배차만큼 뒤로 어림", async () => {
  const r = route();
  assert.equal(await live(r, [{ routeId: "SEB100100409", arrSeconds: 30 }, { routeId: "SEB100100409", arrSeconds: 100 }]), true);
  assert.equal(r.steps[1].wait, 100 + 600 - 240);   // 배차 10분
  assert.equal(r.totalTime, 1500 + 460);
  assert.equal(r.steps[1].live, undefined);
  assert.match(L.waitText(r.steps[1]), /지나가요 · 그다음은 \d\d:\d\d쯤 \(실시간 \+ 배차 10분 어림\)$/);
});

test("실시간: 갈아타는 버스·지하철도 그곳에 닿은 뒤 오는 차로, 앞이 늦어지면 다시 고름", async () => {
  const mk = () => { const r = route(); r.steps.push({ type: "SUBWAY", time: 300, wait: 200, headway: 400, vehicles: ["서울2호선"], stops: ["충정로(2호선)", "시청(2호선)"], stopIds: ["A", "B"], points: [[1, 1], [1, 2]] }); r.totalTime = 1500 + 60 + 200 + 300; return r; };
  // 4분 걷고 5분 뒤 버스 → 15분 타고 1분 걷고 갈아타기 1분: 22분(1320초)에 역
  const deps = (bus) => ({ ...ask([{ routeId: "SEB100100409", arrSeconds: bus }]), trains: async () => "T", pick: (s, x) => (assert.equal(x, "T"), [{ sec: 600 }, { sec: 1500, prev: 9 }, { sec: 2100 }]) });
  const r = mk();
  await L.refineWaits([r], deps(300), null, 36000);
  assert.equal(r.steps[3].wait, 180);
  assert.equal(r.steps[3].live.sec, 1500);
  assert.equal(r.totalTime, 300 + 900 + 60 + 60 + 180 + 300);
  assert.match(L.waitText(r.steps[3], r.steps[3].live.at), /^\d\d:\d\d쯤 오는 열차 · 25분 뒤 도착 · 9역 전 \(실시간\)$/);
  assert.match(L.timeNote(r), /버스·지하철은 실시간 도착으로 맞췄어요/);
  await L.freshenLive(r, deps(700));
  assert.equal(r.steps[3].live.sec, 2100);
  // 실시간에 탈 열차가 없게 되면 배차 어림으로
  await L.freshenLive(r, deps(1500));
  assert.equal(r.steps[3].live, undefined);
  assert.equal(r.steps[3].wait, 200);
  assert.equal(r.totalTime, 1500 + 900 + 60 + 60 + 200 + 300);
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

test("갈아타는 버스는 공식 시간표로, 앞 버스가 실시간으로 바뀌면 뒤 환승도 다시", async () => {
  const T = await import("../site/js/transitroute.js");
  const mk = () => { const r = route(); r.steps.splice(2, 0, { type: "BUS", time: 600, wait: 1800, headway: 3600, routeId: "GNB1", vehicles: ["9"], stops: ["나", "다"], stopIds: ["S2", "S3"], points: [[0, 0.01], [0, 0.02]] }); r.totalTime = 240 + 300 + 900 + 60 + 1800 + 600 + 60; return r; };
  const at = 10 * 3600;   // 10:00. 첫 버스 어림이면 10:25 에 내림 → 10:40 차
  const deps = (arr) => ({ stopAt: async (id) => ({ id }), arrivals: async () => ({ state: "ok", list: arr }), timesAt: async (s) => (s.routeId === "GNB1" ? [9 * 60, 10 * 60 + 40, 11 * 60 + 40] : null) });
  const a = mk();
  assert.equal(await L.refineWaits([a], deps([]), null, at), true);
  assert.equal(a.steps[2].sched, 38400);
  assert.equal(a.totalTime, 2400 + 600 + 60);
  assert.equal(L.waitText(a.steps[2]), "10:40쯤 도착 (배차시간표)");
  assert.match(L.timeNote(a), /버스는 지자체 배차시간표로 맞췄고/);
  // 첫 버스가 30분 뒤 오면 10:40 차를 놓치고 11:40 차
  const b = mk();
  await L.refineWaits([b], deps([{ routeId: "SEB100100409", arrSeconds: 1800 }]), null, at);
  assert.equal(b.steps[2].sched, 42000);
  assert.equal(b.totalTime, 6000 + 600 + 60);
  assert.equal(b.missed, false);
  // 3시간 안에 차가 없으면 막차가 지난 것
  const c = mk();
  await L.refineWaits([c], deps([]), null, 20 * 3600);
  assert.equal(c.missed, true);
  // 드문 노선: 갈아탈 때는 배차 절반을 1시간까지, 처음 탈 때는 15분까지
  assert.equal(T.waitOf({ head: 7200 }), 900);
  assert.equal(T.waitOf({ head: 7200 }, true), 3600);
  assert.match(L.waitText({ type: "BUS", headway: 7200 }), /드물게/);
});

test("갈아탈 때 오래 기다리는 경로 안내: 시간표로 아는 것 먼저, 배차가 뜸하면 놓칠 수 있다고", () => {
  const ride = (no, o) => ({ type: "BUS", vehicles: [no], ...o }), first = ride("1", { headway: 7200, wait: 900 }), walk = { type: "WALKING" };
  assert.equal(L.longWait({ steps: [walk, first, walk] }), null);
  assert.equal(L.longWait({ steps: [first, ride("10", { sched: 30000, wait: 600, headway: 7200 })] }), null);
  assert.match(L.tightWait({ steps: [first, ride("10", { sched: 30000, wait: 60, headway: 1800 })] }), /^10 갈아탈 시간이 빠듯해요. 놓치면 다음 차까지 약 30분/);
  assert.equal(L.tightWait({ steps: [ride("10", { sched: 30000, wait: 60, headway: 1800 })] }), null);   // 첫 차
  assert.equal(L.tightWait({ steps: [first, ride("10", { wait: 60, headway: 1800 })] }), null);   // 시각을 모름
  assert.equal(L.tightWait({ steps: [first, ride("10", { sched: 30000, wait: 60, headway: 300 })] }), null);   // 자주 다님
  assert.equal(L.longWait({ steps: [first, walk, ride("10", { sched: 30000, wait: 1500 })] }), "10 갈아탈 때 약 25분 기다려요");
  assert.equal(L.longWait({ steps: [first, ride("10", { headway: 3600, wait: 1800 })] }), "10 배차가 약 60분이라, 갈아탈 때 놓치면 오래 기다릴 수 있어요");
});

test("고속·시외버스 구간: 지자체 시간표라고 하지 않고 2025년 3월 평일이라고, 주의 글", () => {
  const r = route(), bus = r.steps[1];
  assert.equal(L.coachNote(r), null);
  Object.assign(bus, { kind: 1, sched: 7 * 3600, vehicles: ["시외·고속 전주-서울"] });
  assert.equal(L.waitText(bus), "07:00쯤 출발 (2025년 3월 평일 시간표)");
  assert.match(L.timeNote(r), /고속·시외버스는 2025년 3월 평일 시간표로 맞췄어요/);
  assert.doesNotMatch(L.timeNote(r), /지자체/);
  assert.match(L.coachNote(r), /터미널에서 확인/);
  assert.match(L.coachNote(r, true), /쉬는 날/);
});
