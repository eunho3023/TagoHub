// 지도 위 달리는 차량 그림의 계산 (site/js/vehicle3d.js): 방향·크기·색
import test from "node:test";
import assert from "node:assert/strict";
import { norm360, turnBy, shade, halfHeight, headingOf, pickDir, zoomBand, vehicleScale, isSign, kindOf, boxOf, SPEC, drawVehicle, isNewYear, newYear, wish, WISHES } from "../site/js/vehicle3d.js";
import { adjacency, placeTrain, trainDir, followTrack } from "../site/js/trainpos.js";

test("새해 인사: 한국 시각 1월 1일 0시부터 하루만, 켜 둔 지도도 그 순간에", (t) => {
  const at = (s) => Date.parse(s + "+09:00");
  assert.deepEqual(["2026-12-31T23:59:59", "2027-01-01T00:00:00", "2027-01-01T23:59:59", "2027-01-02T00:00:00"].map((s) => isNewYear(at(s))), [false, true, true, false]);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: at("2026-12-31T23:59:00") });
  const el = { dataset: {} };
  newYear(el);
  assert.equal(el.dataset.ny, undefined);
  t.mock.timers.tick(60100);
  assert.equal(el.dataset.ny, "1");
  t.mock.timers.tick(86400000);
  assert.equal(el.dataset.ny, undefined);
});

test("새해 글: 차마다 다르고 같은 차는 그대로, 짧게", () => {
  assert.equal(new Set(WISHES).size, WISHES.length);
  assert.ok(WISHES.every((w) => w.length <= 16));
  const first = WISHES.map((_, i) => wish("v" + i));
  assert.equal(new Set(first).size, WISHES.length);
  assert.equal(wish("v3"), first[3]);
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
  assert.deepEqual([5, 13, 14, 17, 22].map((z) => +vehicleScale(z).toFixed(3)), [0.22, 0.64, 0.795, 1.3, 1.6]);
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
