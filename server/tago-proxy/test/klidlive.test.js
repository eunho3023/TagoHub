import { test } from "node:test";
import assert from "node:assert/strict";
import { lineOf, project, follow, pointAt, noseAt, cornersBetween, liveTracker, LEAD_MAX_S, STOP_GAP_M } from "../site/js/klidlive.js";
import { glidePath } from "../site/js/mapdiff.js";

// 동쪽으로 1km 갔다가 같은 길로 돌아오는 왕복 노선 (위도 35.5, 경도 0.011° ≈ 1km)
const E = 0.011;
const line = lineOf([[35.5, 129], [35.5, 129 + E], [35.5001, 129 + E], [35.5001, 129]]);

test("선에 붙이기: 왕복 노선은 진행 방향이 맞는 쪽, 멀면 null", () => {
  const p = [35.50005, 129 + E / 2];
  const go = project(line, p, 90), back = project(line, p, 270);
  assert.ok(Math.abs(go - line.cum[1] / 2) < 5);
  assert.ok(back > line.cum[2] && Math.abs(back - (line.cum[2] + (line.len - line.cum[2]) / 2)) < 5);
  assert.equal(project(line, [35.51, 129.005], 90), null);
  const q = pointAt(line, line.cum[1] / 2);
  assert.ok(Math.abs(q.lng - (129 + E / 2)) < 1e-6 && Math.abs(q.dir - 90) < 1);
});

test("이어 가기: 조금 뒤로 고쳐져도 반대편 차로로 가지 않고, 종점에서 새로 떠난 차는 처음으로", () => {
  const e = 5000 / (111320 * Math.cos(35.8 * Math.PI / 180)), l = lineOf([[35.8, 127.1], [35.8, 127.1 + e], [35.80005, 127.1 + e], [35.80005, 127.1]]);
  const at = (m) => [35.80003, 127.1 + e * m / 5000], near = (a, b) => assert.ok(Math.abs(a - b) < 15, `${a} ${b}`);
  near(follow(l, at(3800), 90, 4000), 3800);
  near(follow(l, at(4400), 90, 4000), 4400);
  near(follow(l, at(4600), 270, 4900), 5400);     // 종점을 돌아 나오는 차는 이어서
  near(follow(l, at(200), 90, 9900), 200);
  assert.equal(follow(l, [35.9, 127.1], 90, 4000), null);
});

test("움직이는 버스: 지난 시간 × 속도만큼 선 따라 앞, 오래되면 멈춤, 서 있으면 그대로", () => {
  const t = liveTracker(), at = 1_000_000;
  t.update("a", { lat: 35.5, lng: 129, at, spd: 36, dir: 90 });   // 36km/h = 10m/s
  let p10; for (let k = 0; k <= 10; k++) p10 = t.pos("a", line, at + k * 1000);   // 1초마다 그림
  assert.ok(Math.abs(p10.lng - 129 - E * 100 / line.cum[1]) < 1e-6);
  const pFar = t.pos("a", line, at + 600_000);
  const pCap = t.pos("a", line, at + LEAD_MAX_S * 1000);
  assert.deepEqual(pFar, pCap);
  t.update("b", { lat: 35.5, lng: 129 + E / 2, at, spd: 0, dir: 90 });
  t.pos("b", line, at);
  const pb = t.pos("b", line, at + 30_000);
  assert.ok(Math.abs(pb.lng - (129 + E / 2)) < 1e-6);
  // 선이 아직 없으면 받은 자리 그대로
  assert.deepEqual(t.pos("b", null, at), { lat: 35.5, lng: 129 + E / 2, dir: 90 });
});

test("새 위치가 뒤면 기다렸다 따라가고, 앞이면 몇 초에 걸쳐 따라감, 속도는 실제로 간 평균", () => {
  const t = liveTracker(), at = 1_000_000;
  t.update("a", { lat: 35.5, lng: 129, at, spd: 36, dir: 90 });
  for (let k = 0; k <= 59; k++) t.pos("a", line, at + k * 1000);
  const before = t.pos("a", line, at + 60_000);                  // 10m/s 로 600m 앞까지 그림
  t.update("a", { lat: 35.5, lng: 129 + E * 0.5, at: at + 60_000, spd: 0, dir: 90 });   // 실제로는 약 500m (평균 8.3m/s), 받은 순간은 정차
  const now = t.pos("a", line, at + 61_000);
  assert.ok(Math.abs(now.lng - before.lng) < 1e-9);              // 뒤로 가지 않고 그 자리에서 기다림
  let p; for (let k = 62; k <= 75; k++) p = t.pos("a", line, at + k * 1000);
  assert.ok(p.lng > before.lng);                                 // 순간 속도 0 이어도 평균 속도로: 500 + 8.3 × 15 ≈ 625m

  const u = liveTracker();
  u.update("b", { lat: 35.5, lng: 129, at, spd: 0, dir: 90 });
  for (let k = 0; k <= 60; k++) u.pos("b", line, at + k * 1000);
  u.update("b", { lat: 35.5, lng: 129 + E * 0.5, at: at + 60_000, spd: 0, dir: 90 });   // 500m 앞으로 옴
  const step = u.pos("b", line, at + 61_000);
  assert.ok(step.lng > 129 && step.lng < 129 + E * 0.5);         // 한 번에 뛰지 않음
  let q; for (let k = 62; k <= 77; k++) q = u.pos("b", line, at + k * 1000);
  assert.ok(q.lng >= 129 + E * 0.5 && q.lng < 129 + E * 0.7);   // 15초 안에 따라잡고 평균 속도로 계속 앞으로
});

test("선 차는 천천히 뒤로, 화면을 막 열었을 때 선을 받으면 바로 예측 자리", () => {
  const t = liveTracker(), at = 1_000_000;
  t.update("a", { lat: 35.5, lng: 129, at, spd: 36, dir: 90 });
  for (let k = 0; k <= 60; k++) t.pos("a", line, at + k * 1000);   // 600m 앞까지 그림
  t.update("a", { lat: 35.5, lng: 129, at: at + 60_000, spd: 0, dir: 90 });   // 실제로는 그대로 서 있었음 (평균 0)
  const a1 = t.pos("a", line, at + 61_000), a2 = t.pos("a", line, at + 62_000);
  assert.ok(a2.lng < a1.lng && a1.lng > 129 + E * 0.4);           // 뛰지 않고 뒤로 미끄러짐
  let z; for (let k = 63; k <= 80; k++) z = t.pos("a", line, at + k * 1000);
  assert.ok(Math.abs(z.lng - 129) < 1e-6);                         // 15초쯤에 제자리

  const u = liveTracker();
  u.update("b", { lat: 35.5, lng: 129, at, spd: 36, dir: 90 });
  u.pos("b", null, at + 30_000);                                   // 선 없이 받은 자리에 그림
  const first = u.pos("b", line, at + 31_000);                     // 1초 뒤 선을 받음: 바로 310m 앞
  assert.ok(Math.abs(first.lng - 129 - E * 310 / line.cum[1]) < 1e-6);
});

test("정류장을 아는 노선 화면: 속도 없는 버스도 다음 정류장 15m 앞까지 움직이고 거기서 기다림, 오래된 자료는 그대로", () => {
  const t = liveTracker(), at = 2_000_000, L1 = line.cum[1];
  const stops = [0, L1 * 0.3, L1 * 0.8];   // 정류장 셋 (선 처음부터 m)
  t.update("s", { lat: 35.5, lng: 129, at });   // 속도·방향 없음 (TAGO: 정류장 자리)
  let p; for (let k = 0; k <= 20; k++) p = t.pos("s", line, at + k * 1000, stops);
  const s20 = (p.lng - 129) / E * L1;
  assert.ok(Math.abs(s20 - 100) < 2, "처음 보는 버스는 약 5m/s: " + s20);
  for (let k = 21; k <= 200; k++) p = t.pos("s", line, at + k * 1000, stops);
  const sWait = (p.lng - 129) / E * L1;
  assert.ok(Math.abs(sWait - (L1 * 0.3 - 15)) < 2, "다음 정류장 앞에서 기다림: " + sWait);
  // 3분 전 자료로 처음 본 버스는 빠르기를 몰라 받은 자리 그대로
  t.update("o", { lat: 35.5, lng: 129, at });
  const po = t.pos("o", line, at + 180_000, stops);
  assert.ok(Math.abs(po.lng - 129) < 1e-9);
});

test("정류장 구간: 목록이 지난 정류장이라 하면 GPS 가 늦어도 그 정류장부터, 다음 정류장 앞까지만 (2026-12-21 전주 2번)", () => {
  const t = liveTracker(), at = 1_000_000, go = line.cum[1];
  const stops = [0, go * 0.3, go * 0.6, go * 0.9];
  // GPS 는 0.2 지점(첫 정류장 다음)인데 목록은 0.3 정류장에 있다고 함 → 지도도 0.3 정류장부터
  t.update("w", { lat: 35.5, lng: 129 + E * 0.2, at, spd: 0, dir: 90 });
  const win = { lo: stops[1], hi: stops[2] - STOP_GAP_M };
  const p0 = t.pos("w", line, at, stops, win);
  assert.ok(p0.s >= stops[1] - 1 && p0.s <= win.hi + 1, `s=${p0.s}`);
  // 오래 지나도 다음 정류장 앞을 넘지 않음
  let p; for (let k = 1; k <= 300; k++) p = t.pos("w", line, at + k * 1000, stops, win);
  assert.ok(p.s <= win.hi + 1);
  // 돌아오는 길(같은 길)에 붙지 않음: 구간이 가는 길이면 가는 길 위
  assert.ok(p.s < go);
});

test("자리와 함께 선 조각 번호·거리도 줌", () => {
  const q = pointAt(line, line.cum[1] + 5);
  assert.equal(q.seg, 1);
  assert.ok(Math.abs(q.s - (line.cum[1] + 5)) < 1e-9);
});

test("정류장 자리만 오는 버스(전주): 정류장을 지난 때부터 움직이고, 다시 열어도 같은 자리, 다음 정류장 앞에서 기다림", () => {
  const go = line.cum[1], stops = [0, go * 0.3, go * 0.6, go * 0.9];
  const arrived = 1_000_000, win = { lo: stops[1], hi: stops[2] - 50, assume: true };
  const fix = { lat: 35.5, lng: 129 + E * 0.3, at: arrived };
  const a = liveTracker(); a.update("j", fix);
  const pa = a.pos("j", line, arrived + 20_000, stops, win);
  // 화면을 다시 열면(새 추적기) 같은 시각엔 같은 자리 (예전엔 정류장으로 돌아갔음)
  const b = liveTracker(); b.update("j", fix);
  const pb = b.pos("j", line, arrived + 20_000, stops, win);
  assert.ok(Math.abs(pa.s - pb.s) < 1 && pa.s > stops[1] + 50, `${pa.s} ${pb.s}`);
  let p; for (let k = 21; k <= 400; k++) p = a.pos("j", line, arrived + k * 1000, stops, win);
  assert.ok(Math.abs(p.s - win.hi) < 1);
});

test("GPS 가 오는 버스: 자료가 늦어도 다음 정류장 앞까지 밀지 않고, 서 있으면 그 자리 (사용자 신고 2026-12-30 구례 7-5)", () => {
  const go = line.cum[1], stops = [0, go * 0.95], at = 1_000_000, win = { lo: 0, hi: stops[1] - STOP_GAP_M, gps: true, mps: 3 };
  const run = (spd) => {
    const t = liveTracker();
    t.update("g", { lat: 35.5, lng: 129 + E * 0.1, at, spd, dir: 90 });
    let p; for (let k = 0; k <= 280; k++) p = t.pos("g", line, at + k * 1000, stops, win);
    return p.s - go * 0.1;
  };
  assert.ok(Math.abs(run(50) - 720) < 5, `${run(50)}`);       // 시속 50km 로 달리던 버스: 목록 빠르기의 2배로 2분까지만 (전에는 정류장 앞까지 약 835m)
  assert.ok(Math.abs(run(2)) < 1);                             // 서 있던 버스: 그대로
});
test("정류장 자리만 오는 버스는 목록의 걸리는 시간에 맞춰 감", () => {
  const go = line.cum[1], stops = [0, go * 0.9], arrived = 1_000_000, mps = (go * 0.9) / 300, t = liveTracker();   // 다음 정류장까지 5분
  const win = { lo: 0, hi: go * 0.9 - 80, assume: true, mps };
  t.update("j", { lat: 35.5, lng: 129, at: arrived });
  let p; for (let k = 0; k <= 150; k++) p = t.pos("j", line, arrived + k * 1000, stops, win);
  assert.ok(Math.abs(p.s - go * 0.45) < 20, `${p.s}`);         // 절반이 지나면 절반 자리
});

test("길 따라 꺾기: 모퉁이에서 방향이 이어서 바뀌고 남은 길을 앎",()=>{
  const l=lineOf([[37.5,127],[37.5,127.002],[37.502,127.002]]),c=l.cum[1];
  let last=noseAt(l,c-30);assert.ok(Math.abs(last-90)<1);
  for(let s=c-30;s<=c+30;s++){const d=noseAt(l,s);assert.ok(Math.abs(((d-last+540)%360)-180)<12,s+" "+last+" "+d);last=d}
  assert.ok(last<1||last>359);
  assert.equal(noseAt(lineOf([[37,127],[37,127]]),0),null);
  assert.deepEqual(cornersBetween(l,10,l.len-5),[[37.5,127.002]]);
  assert.ok(project(l,[37.5,127.001],90)>80);
  const at=glidePath([37.5,127],[37.502,127.002],[[37.5,127.002]]);
  assert.ok(Math.abs(at.m-l.len)<5);assert.equal(at.rest(0.1).length,2);assert.equal(at.rest(0.9).length,1);
});
