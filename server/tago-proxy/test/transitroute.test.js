import { test } from "node:test";
import assert from "node:assert/strict";
const T = await import("../site/js/transitroute.js");
const { cutAlong, rideLine } = await import("../site/js/transitwalk.js");

// 동서로 1km 간격 정류장 A0..A4 (버스 1번), 북쪽 B 줄 (버스 2번), A2 옆 C (지하철 S 가 C → 북쪽 멀리)
const la = 37.5, lo = 127.0, dLo = 1000 / (111320 * Math.cos(la * Math.PI / 180)), dLa = 1000 / 110574;
const tile = {
  v: 1, tile: [75, 254, 0.5],
  stops: [
    ["A0", "가", la * 1e5, lo * 1e5], ["A1", "나", la * 1e5, (lo + dLo) * 1e5], ["A2", "다", la * 1e5, (lo + 2 * dLo) * 1e5],
    ["A3", "라", la * 1e5, (lo + 3 * dLo) * 1e5], ["A4", "마", la * 1e5, (lo + 4 * dLo) * 1e5],
    ["C", "다역", (la + 0.0015) * 1e5, (lo + 2 * dLo) * 1e5], ["D", "먼역", (la + 5 * dLa) * 1e5, (lo + 2 * dLo) * 1e5],
  ].map((s) => [s[0], s[1], Math.round(s[2]), Math.round(s[3])]),
  pats: [
    ["SEB1", 0, "1", "", 600, 5 * 3600, 23 * 3600, [0, 1, 2, 3, 4], [120, 120, 120, 120]],
    ["", 3, "S선", "", 300, 5 * 3600, 24 * 3600, [5, 6], [300]],
    ["SEB9", 0, "9", "", 1200, 5 * 3600, 6 * 3600, [0, 4], [100]],   // 새벽에만 다니는 직행
  ],
};
const net = T.buildNet([tile, tile]);   // 같은 조각 두 번 → 겹친 것은 한 번만

test("대중교통: 노선망 합치기와 가까운 정류장", () => {
  assert.equal(net.id.length, 7);
  assert.equal(net.pats.length, 3);
  assert.deepEqual(T.stopsNear(net, la, lo + dLo, 200).map(([i]) => net.id[i]), ["A1"]);
});

test("대중교통: 한 번에 가는 버스, 첫차·막차 밖 노선은 뺌", () => {
  const from = { lat: la, lng: lo }, to = { lat: la, lng: lo + 4 * dLo };
  const day = T.plan(net, from, to, 12 * 3600);
  assert.equal(day[0].steps.length, 1);
  assert.equal(day[0].steps[0].vehicles[0], "1");
  assert.deepEqual(day[0].steps[0].stops, ["가", "나", "다", "라", "마"]);
  assert.equal(day[0].steps[0].routeId, "SEB1");
  assert.equal(day[0].transfers, 0);
  assert.ok(Math.abs(day[0].totalTime - (300 + 480)) < 5);   // 기다림 배차 절반 5분 + 타는 8분
  // 새벽 5시 반에는 직행 9번(기다림 10분 + 100초)이 더 빠름
  const dawn = T.plan(net, from, to, 5.5 * 3600);
  assert.equal(dawn[0].steps[0].vehicles[0], "9");
});

test("대중교통: 걸어서 갈아타기 (버스 → 지하철)", () => {
  const r = T.plan(net, { lat: la, lng: lo }, { lat: la + 5 * dLa, lng: lo + 2 * dLo }, 12 * 3600)[0];
  assert.deepEqual(r.steps.map((s) => s.type), ["BUS", "WALKING", "SUBWAY"]);
  assert.equal(r.transfers, 1);
  assert.match(r.steps[1].guidance, /다에서 다역까지 걸어서 갈아타기/);
  assert.ok(r.steps[1].rough);
});

test("대중교통: 갈아탈 정류장이 하천·선로 건너편이면 실제로 걷는 거리로 (멀면 다른 곳에서 갈아탐)", () => {
  const from = { lat: la, lng: lo }, to = { lat: la + 5 * dLa, lng: lo + 2 * dLo };
  // 직선 166m 지만 실제로는 900m
  const r = T.plan(T.buildNet([{ ...tile, far: [5, 2, 900] }]), from, to, 12 * 3600)[0];
  assert.equal(r.steps[1].distance, 900);
  assert.equal(r.steps[1].time, 810);
  // 라 옆에 조금 더 돌아가는 S2선이 있으면 그쪽으로
  const two = (far) => T.plan(T.buildNet([{ ...tile, far, stops: [...tile.stops, ["E", "라역", Math.round((la + 0.0015) * 1e5), Math.round((lo + 3 * dLo) * 1e5)]],
    pats: [...tile.pats, ["", 3, "S2선", "", 300, 5 * 3600, 24 * 3600, [7, 6], [360]]] }]), from, to, 12 * 3600)[0].steps[2].vehicles[0];
  assert.equal(two([]), "S선");
  assert.equal(two([2, 5, 900]), "S2선");
});

test("대중교통: 근처에 정류장이 없으면 없음, 조각 고르기", () => {
  assert.deepEqual(T.plan(net, { lat: 36, lng: 127 }, { lat: la, lng: lo }, null), []);
  assert.deepEqual(T.tilesFor({ lat: 37.55, lng: 126.97 }, { lat: 37.49, lng: 127.02 }).sort(), ["74_253", "74_254", "75_253", "75_254"]);
  // 거꾸로 가도 같은 조각 (전에는 남서쪽으로 가면 끝 칸이 빠짐)
  for (const [a, b] of [[[37.5045, 127.049], [37.266, 127.001]], [[37.5048, 127.0049], [37.5216, 126.9243]]]) {
    const p = (x) => ({ lat: x[0], lng: x[1] }), go = T.tilesFor(p(a), p(b)).sort();
    assert.deepEqual(go, T.tilesFor(p(b), p(a)).sort());
    assert.ok(go.includes("74_253") && go.includes("75_253") && go.includes("75_254"), go.join());
  }
  assert.deepEqual(T.tilesFor({ lat: 37.55, lng: 126.97 }, { lat: 35.11, lng: 129.04 }).sort(), ["70_258", "75_253"]);
  assert.equal(T.runs({ cum: [0, 100], first: 3600, last: 7200, head: 600 }, 1, 3700 + 100), true);
  assert.equal(T.runs({ cum: [0, 100], first: 3600, last: 7200, head: 600 }, 1, 9000), false);
  assert.equal(T.runs({ cum: [0], first: 86400 + 600, last: 86400 + 1800, head: 600 }, 0, 900), true);   // 24:10 = 새벽 0:10
});

test("대중교통: 막차가 지나면 못 타고, 첫차 전이면 첫차까지 기다림", () => {
  const p = { cum: [0, 100], first: 3600, last: 7200, head: 1200 };
  assert.equal(T.runs(p, 0, 7200), true);
  assert.equal(T.runs(p, 0, 7201), false);             // 전에는 막차 뒤 15분까지 탈 수 있다고 함
  assert.deepEqual(T.hoursWait(3600, 7200, 5000, 600), [600, false]);
  assert.deepEqual(T.hoursWait(3600, 7200, 7000, 600), [200, false]);   // 막차까지만 기다림
  assert.deepEqual(T.hoursWait(5.5 * 3600, 23 * 3600, 4 * 3600, 300), [5400, true]);
  assert.equal(T.hoursWait(5.5 * 3600, 23 * 3600, 2 * 3600, 300), null);   // 3시간 넘게 남음
  assert.deepEqual(T.hoursWait(19200, 82800, 96000, 300), [9600, true]);   // 전날 밤에 떠나 새벽 2:40 에 닿음 → 5:20 첫차
  assert.deepEqual(T.hoursWait(5.5 * 3600, 24.5 * 3600, 900, 300), [300, false]);   // 새벽 0:15, 막차 24:30
});

test("대중교통: 걷는 시간이 바뀌면 첫차 기다림도 다시, 막차를 놓치면 표시", () => {
  const bus = (hours, wait) => ({ type: "BUS", time: 600, wait, est: 300, headway: 600, hours, stops: [], vehicles: ["1"] });
  const r = { totalTime: 1800 + 600, access: 0, steps: [{ type: "WALKING", time: 300 }, bus([20000, 80000], 1500)] };
  T.retime(r, 20000 - 1500, null);
  assert.equal(r.steps[1].wait, 1200);
  assert.equal(r.steps[1].sched, 20000);
  T.retime(r, 40000, null);
  assert.equal(r.steps[1].wait, 300);
  assert.equal(r.steps[1].sched, undefined);
  T.retime(r, 79800, null);
  assert.equal(r.missed, true);
});

test("대중교통: 노선 선에서 탄 구간만 자르기", () => {
  const line = [[0, 0], [0, 0.001], [0, 0.002], [0, 0.003], [0, 0.004]];
  const cut = cutAlong(line, [[0, 0.001], [0, 0.003]]);
  assert.deepEqual(cut, [[0, 0.001], [0, 0.001], [0, 0.002], [0, 0.003], [0, 0.003]]);
  assert.equal(cutAlong(line, [[1, 1], [0, 0.003]]), null);
});

test("대중교통: 곧은 길은 점이 드물어도 선 옆 정류장이면 자르고, 돌아오는 길에서 타면 돌아오는 쪽만 (전주 버스 직선)", () => {
  const line = [[35.8, 127.1], [35.8, 127.12], [35.81, 127.12]];
  const cut = cutAlong(line, [[35.8001, 127.108], [35.7999, 127.114], [35.805, 127.1201]]);
  assert.equal(cut.length, 5);
  assert.ok(Math.abs(cut[1][1] - 127.108) < 1e-6 && Math.abs(cut[1][0] - 35.8) < 1e-9);
  assert.deepEqual(cut[2], line[1]);
  const loop = [[35.8, 127.1], [35.8, 127.13], [35.8, 127.1]];
  const back = cutAlong(loop, [[35.8, 127.12], [35.8, 127.115], [35.8, 127.11]]);
  assert.ok(back.every((p) => p[1] <= 127.1201 && p[1] >= 127.1099), JSON.stringify(back));
  // 모양이 노선보다 짧으면 맞는 부분만 따라가고 나머지는 정류장끼리
  const far = [35.83, 127.12], part = rideLine(line, [[35.8, 127.105], [35.8, 127.115], [35.805, 127.12], far]);
  assert.deepEqual(part.at(-1), far);
  assert.ok(part.some((p) => p[0] === 35.8 && p[1] === 127.12), JSON.stringify(part));
  assert.equal(rideLine(line, [[35.8, 127.105], far, [35.84, 127.12], [35.85, 127.12]]), null);
});

test("대중교통: 지하철 시간표로 기다림 (내릴 역에 서는 열차만, 자정 넘김, 막차)", () => {
  // S선 C → D. 시간표: 12:03 급행(D 안 섬, E 로), 12:07 완행(D 섬), 24:10(=새벽 0:10)
  const sub = { v: 2, ids: ["C", "D", "E"], seqs: [[0, 2], [0, 1]], d: { C: [723, 0, 727, 1, 1450, 1] } };
  const lookup = T.subLookup([sub]);
  const from = { lat: la + 0.0015, lng: lo + 2 * dLo }, to = { lat: la + 5 * dLa, lng: lo + 2 * dLo };
  const r = T.plan(net, from, to, 12 * 3600, (x) => T.subwayTimes(x, lookup, 12 * 3600))[0];
  const s = r.steps.find((x) => x.type === "SUBWAY");
  assert.equal(s.sched, 727 * 60);
  assert.equal(s.wait, 727 * 60 - 12 * 3600 - r.access);
  // 23:59: 0:10 열차
  const late = T.plan(net, from, to, 23 * 3600 + 3540, (x) => T.subwayTimes(x, lookup, 23 * 3600 + 3540))[0];
  assert.equal(late.steps.find((x) => x.type === "SUBWAY").sched, 600);
  // 시간표에 없는 역이면 배차 어림 그대로
  const none = T.plan(net, from, to, 12 * 3600, (x) => T.subwayTimes(x, new Map(), 12 * 3600))[0];
  assert.equal(none.steps.find((x) => x.type === "SUBWAY").sched, undefined);
  // 막차 뒤(3시간 안에 열차 없음): 표시
  const x = { access: 0, totalTime: 900, steps: [{ type: "SUBWAY", stopIds: ["C", "D"], time: 300, wait: 150, stops: [], vehicles: [], points: [] }] };
  assert.equal(T.subwayTimes(x, T.subLookup([{ v: 2, ids: ["C", "D"], seqs: [[0, 1]], d: { C: [400, 0] } }]), 13 * 3600), false);
  assert.equal(x.missed, true);
  // 모두 막차가 지났으면 길은 주되 표시함 (화면은 rideable 로 빼고 다음 차를 찾음)
  const old = T.subLookup([{ v: 2, ids: ["C", "D"], seqs: [[0, 1]], d: { C: [400, 0] } }]);
  const gone = T.plan(net, from, to, 13 * 3600, (y) => T.subwayTimes(y, old, 13 * 3600));
  assert.ok(gone.length && gone.every((y) => y.missed));
});

test("지하철 공식 환승 시간: 좌표가 300m 넘게 떨어진 잠실 2↔8호선도 표의 시간으로 갈아탐", async () => {
  const { transfersOf } = await import("../site/js/transferwalk.js"), P = "RS_ACC1_S-1-";
  const far = T.buildNet([{ stops: [["X", "가", 3750000, 12700000], [P + "0216", "잠실", 3750000, 12705000], [P + "2815", "잠실", 3750500, 12705000], ["Y", "나", 3755000, 12705000]],
    pats: [["", 3, "서울2호선", "", 300, 18000, 86400, [0, 1], [300], ""], ["", 3, "서울8호선", "", 300, 18000, 86400, [2, 3], [300], ""]] }]);
  const r = T.plan(far, { lat: 37.5, lng: 127 }, { lat: 37.55, lng: 127.05 }, 12 * 3600)[0];
  assert.deepEqual(r.steps.map((s) => s.type), ["SUBWAY", "WALKING", "SUBWAY"]);
  const sec = transfersOf(P + "0216").find(([id]) => id === P + "2815")[1];
  assert.ok(Math.abs(r.steps[1].time - sec) <= 2, `${r.steps[1].time} ${sec}`);
  assert.equal(transfersOf(P + "2815").find(([id]) => id === P + "0216")[1], sec);   // 양방향
});

test("서지 않는 지점(가상·미정차)에서는 타거나 내리지 않음", () => {
  for (const [n, v] of [["한남대교(가상)", true], ["금산IC(미정차)", true], ["(가상)양산JC", true], ["달전(무정차)", true], ["제주버스터미널(가상정류소)", false], ["가상리창고", false], ["안현JC(경유)", false]]) assert.equal(T.passOnly(n), v, n);
  const mk = (n) => T.buildNet([{ stops: [["A", "가", 3750000, 12700000], ["B", n, 3750000, 12702000], ["C", "다", 3750000, 12705000]], pats: [["R", 0, "1", "", 600, 0, 86400, [0, 1, 2], [300, 300], ""]] }]);
  const near = { lat: 37.5, lng: 127.0201 }, far = { lat: 37.5, lng: 127.05 };
  const from = (net) => T.raptor(net, near, far, 36000)[0]?.legs.find((l) => l.p != null)?.i;
  assert.equal(from(mk("나")), 1);
  assert.notEqual(from(mk("나(가상)")), 1);
});

test("요일: 새벽 2시까지는 전날, 공휴일은 일요일, 토·일 배차와 시간표를 씀", async () => {
  const R = await import("../site/js/transitroute.js");
  const ms = (t) => Date.parse(t + "+09:00");
  assert.deepEqual(["2026-12-30T12:00", "2027-01-01T12:00", "2027-01-01T01:30", "2027-01-02T12:00", "2027-01-03T12:00", "2027-01-04T01:00"].map((t) => R.dayKind(ms(t + ":00"))), [0, 2, 0, 1, 2, 2]);
  assert.equal(R.dayKind(ms("2027-01-04T02:30:00")), 0);   // 월요일 첫차를 기다림
  const tile = { stops: [["A", "가", 3750000, 12700000], ["B", "나", 3751000, 12700000]], pats: [["R", 0, "1", "", 600, 20000, 80000, [0, 1], [120], "", [1200, 0]]] };
  assert.deepEqual([0, 1, 2].map((d) => R.buildNet([tile], d).pats[0].head), [600, 1200, 600]);
  const f = { ids: ["A", "B"], seqs: [[0, 1]], d: { A: [600, 0], B: [601, 0] }, wk: ["B"] };
  assert.deepEqual([...R.subLookup([f])].map(([k, v]) => [k, !!v.weekday]), [["A", false], ["B", true]]);
  assert.equal(R.subLookup([{ ...f, allWeekday: true }]).get("A").weekday, true);
});
