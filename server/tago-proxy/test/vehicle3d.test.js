// 지도 위 달리는 차량 그림의 계산 (site/js/vehicle3d.js): 방향·크기·색
import test from "node:test";
import assert from "node:assert/strict";
import { norm360, turnBy, shade, halfHeight, headingOf, pickDir, zoomBand, vehicleScale, isSign, kindOf, boxOf, SPEC, drawVehicle, phraseNow, phraseTick, setPhrases, busCar, metroCar, railCar, coachCar, carTarget, vehicleCar, turnStep, wish, WISHES } from "../site/js/vehicle3d.js";
import { adjacency, placeTrain, trainDir, followTrack } from "../site/js/trainpos.js";

const at = (s) => Date.parse(s + "+09:00");
const car = (id, kind) => ({ _v: { id, kind }, dataset: {} });

test("새해 글: 한국 시각 1월 1일 0시부터 하루만, 켜 둔 지도도 그 순간에", (t) => {
  assert.deepEqual(["2026-12-31T23:59:59", "2027-01-01T00:00:00", "2027-01-01T23:59:59", "2027-01-02T00:00:00"].map((s) => !!phraseNow("bus", at(s))), [false, true, true, false]);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: at("2026-12-31T23:59:00") });
  const cars = [car("a", "bus"), car("b", "rail")], el = { querySelectorAll: () => cars };
  phraseTick(el);
  assert.equal(cars[0].dataset.wish, undefined);
  t.mock.timers.tick(60100);
  assert.ok(WISHES.includes(cars[0].dataset.wish) && cars[0].dataset.wish !== cars[1].dataset.wish);
  t.mock.timers.tick(86400000);
  assert.equal(cars[0].dataset.wish, undefined);
});

test("차 열쇠: 어느 화면에서 골라도 같은 차, 번호를 모르면 없음", () => {
  assert.deepEqual(busCar("JUB305001753", "110", "전북70자 1234"), { keys: ["bus|전북70자1234", "bus|305001753|1234"], name: "110번 버스 전북70자1234" });
  // 초정밀 자료의 내부 번호는 끝 4자리가 번호판과 같음: 지도와 노선 화면이 이어짐
  assert.ok(busCar("MPB324000012", "1", "전남70아1265").keys.includes(busCar("MPB324000012", "1", "324031265").keys[0]));
  assert.deepEqual(busCar(null, "7-5", "1021").keys, ["bus|7-5|1021"]);
  for (const v of [null, "", "undefined"]) assert.equal(busCar("JUB1", "110", v), null);
  assert.deepEqual(metroCar("1002", "02345", "2호선"), { keys: ["metro|1002|2345"], name: "2호선 02345 열차" });
  assert.equal(metroCar("1002", "", "2호선"), null);
  assert.deepEqual(railCar(["00388", "398"], "KTX"), { keys: ["rail|388", "rail|398"], name: "KTX 388·398" });
  assert.deepEqual(coachCar(3, 9, 600, 840, "서울 → 부산 10:00 버스").keys, ["coach|3|9|600|840"]);
  assert.deepEqual(carTarget("car:rail|388#KTX 388"), { keys: ["rail|388"], name: "KTX 388" });
  for (const t of ["bus", null, "car:rail|388", "car:#x"]) assert.equal(carTarget(t), null);
});

test("고른 차에만: 다른 예약보다 먼저, 붙어 가는 열차도, 차가 바뀌면 글도. 처음부터 든 글을 지우면 안 나옴", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: at("2027-01-01T10:00:00") });
  const a = car("a", "rail"), b = car("b", "rail"), el = { querySelectorAll: () => [a, b] };
  a._v.car = railCar(["388", "398"], "KTX"); b._v.car = railCar(["101"], "KTX");
  phraseTick(el);
  const day = { start: at("2027-01-01T09:00:00"), end: at("2027-01-01T12:00:00") };
  setPhrases([{ id: 1, ...day, target: "car:rail|397,rail|398#KTX 397·398", texts: ["생일 축하해요"] }, { id: 2, start: day.start + 60000, end: day.end, target: "rail", texts: ["모두에게"] }]);
  assert.deepEqual([a.dataset.wish, b.dataset.wish], ["생일 축하해요", "모두에게"]);
  vehicleCar(a, railCar(["388"], "KTX"));
  assert.equal(a.dataset.wish, "모두에게");
  setPhrases([{ id: 3, ...day, target: "off", texts: ["지움"] }]);
  assert.deepEqual([a.dataset.wish, b.dataset.wish], [undefined, undefined]);
  setPhrases([]);
  assert.ok(WISHES.includes(b.dataset.wish));
});

test("예약한 문구: 대상만, 켜 둔 지도에 바로, 새해 글보다 먼저, 겹치면 늦게 시작한 것", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: at("2027-01-01T10:00:00") });
  const cars = [car("a", "bus"), car("b", "metro")], el = { querySelectorAll: () => cars };
  phraseTick(el);
  setPhrases([{ id: 1, start: at("2027-01-01T09:00:00"), end: at("2027-01-01T12:00:00"), target: "bus", texts: ["안전 운전"] },
    { id: 2, start: at("2027-01-01T11:00:00"), end: at("2027-01-01T11:30:00"), target: "all", texts: ["점심 맛있게"] }, { id: 3, start: 5, end: 1, texts: ["틀림"] }, null]);
  assert.equal(cars[0].dataset.wish, "안전 운전");
  assert.ok(WISHES.includes(cars[1].dataset.wish));
  t.mock.timers.tick(3600100);
  assert.deepEqual(cars.map((c) => c.dataset.wish), ["점심 맛있게", "점심 맛있게"]);
  t.mock.timers.tick(1800000);
  assert.equal(cars[0].dataset.wish, "안전 운전");
  setPhrases(null);
  assert.ok(WISHES.includes(cars[0].dataset.wish));
});

test("차 글: 차마다 다르고 같은 차는 그대로, 짧게", () => {
  assert.equal(new Set(WISHES).size, WISHES.length);
  assert.ok(WISHES.every((w) => w.length <= 16));
  const first = WISHES.map((_, i) => wish("v" + i));
  assert.equal(new Set(first).size, WISHES.length);
  assert.equal(wish("v3"), first[3]);
});

test("사거리에서 휙 돌지 않고 조금씩: 한 번에 5도 넘게 안 돌고, 0도를 지나는 가까운 쪽, 끝에는 딱 맞음", () => {
  let d = 350, n = 0;
  while (d !== 80 && n++ < 400) { const x = turnStep(d, 80, 16); assert.ok(turnBy(d, x) > 0 && turnBy(d, x) < 5); d = x; }
  assert.equal(d, 80);
  assert.ok(n > 40 && n < 120, "프레임 " + n);
});

test("차 머리는 가까운 쪽으로 돎", () => {
  assert.equal(norm360(-10), 350);
  assert.equal(turnBy(350, 10), 20);
  assert.equal(turnBy(10, 350), -20);
  assert.equal(turnBy(90, 90), 0);
});

test("움직이는 방향: 동서남북, 너무 가까우면 모름, 자료 방향과 크게 다르면 자료 쪽", () => {
  assert.ok(Math.abs(headingOf([37.5, 127], [37.501, 127])) < 1);
  assert.ok(Math.abs(headingOf([37.5, 127], [37.5, 127.001]) - 90) < 1);
  assert.ok(Math.abs(headingOf([37.5, 127], [37.499, 127]) - 180) < 1);
  assert.equal(headingOf([37.5, 127], [37.5, 127]), null);
  assert.equal(pickDir(90, 100), 100);      // 길을 따라 도는 중
  assert.equal(pickDir(90, 270), 90);       // 자리를 바로잡느라 뒤로 미끄러질 때 뒤돌지 않음
  assert.equal(pickDir(null, 270), 270);
  assert.equal(pickDir(90, null), 90);
});

test("색·크기·이름", () => {
  assert.equal(shade("#808080", 0.5), "#404040");
  assert.equal(shade("#fff", 0.5), "#808080");
  assert.equal(shade("#000000", 1.5), "#808080");
  assert.equal(shade("red", 0.5), "red");
  for (const k of Object.keys(SPEC)) {
    assert.ok(halfHeight(k, 0) > halfHeight(k, 90));
    for (let d = 0; d < 360; d += 15) assert.ok(halfHeight(k, d) <= boxOf(k) / 2, k + d);
  }
  assert.deepEqual([8, 11, 14, 17].map(zoomBand), ["far", "mid", "near", "close"]);
  // 확대할 때마다 커지고 축소할 때마다 작아짐 (앱 VehicleLookTest 와 같은 값)
  for (let z = 8; z <= 19; z++) assert.ok(vehicleScale(z) > vehicleScale(z - 1) * 1.05, "z" + z);
  // 차 너비(20px)가 그 축척의 왕복 6차로(25m)쯤을 넘지 않음
  for (const z of [15, 16, 17, 18]) assert.ok(20 * vehicleScale(z) * (156543 * Math.cos(36 * Math.PI / 180) / 2 ** z) < 40, "너비 z" + z);
  assert.deepEqual([5, 13, 14, 17, 22].map((z) => +vehicleScale(z).toFixed(3)), [0.22, 0.4, 0.44, 0.76, 1.4]);
  assert.deepEqual(["402", "1711", "9401-1", "마을1", "19:20", "센트럴시티", "정안휴게"].map(isSign), [false, false, true, false, true, true, true]);
  assert.deepEqual([{ rail: true }, { train: true }, { no: "1" }].map(kindOf), ["rail", "metro", "bus"]);
});

test("앞뒤를 모르는 차는 전조등·앞유리를 그리지 않음", () => {
  const count = (known) => {
    let arcs = 0;
    const c = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === "createLinearGradient" ? () => ({ addColorStop() {} }) : k === "arc" ? () => { arcs++; } : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
    for (const kind of Object.keys(SPEC)) drawVehicle(c, { kind, color: "#2563eb", deg: 30, known });
    return arcs;
  };
  assert.equal(count(false), 0);
  assert.equal(count(true), 6);
});

test("서울 지하철은 달리는 선로의 방향을 봄 (자료에 방향이 없음)", () => {
  const line = { stations: [["가", 37.5, 127], ["나", 37.5, 127.01], ["다", 37.51, 127.01]], edges: [[0, 1], [1, 2]] }, adj = adjacency(line);
  const row = (st, s, to) => ({ statnNm: st, trainSttus: s, statnTnm: to, trainNo: "1" });
  assert.ok(Math.abs(trainDir(line, placeTrain(line, adj, row("가", "2", "다"))) - 90) < 1);    // 동쪽
  assert.ok(trainDir(line, placeTrain(line, adj, row("다", "2", "가"))) > 179);                 // 남쪽
  const stop = followTrack(line, adj, null, placeTrain(line, adj, row("나", "1", "다")), 0);     // 역에 서 있음 → 다음 역 쪽
  assert.ok(trainDir(line, stop) != null);
  assert.equal(trainDir(line, placeTrain(line, adj, row("나", "1", "모름"))), null);
});
