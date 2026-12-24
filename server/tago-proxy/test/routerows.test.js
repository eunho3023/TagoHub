import { test } from "node:test";
import assert from "node:assert/strict";
test("노선 화면 정류장 줄: 첫차~막차는 기점 시각 + 걸리는 분, 오는 버스는 앞 두 대(서 있는 버스 빼고)", async () => {
  const { stopRowInfo, clockMinutes } = await import("../site/js/routerows.js");
  const cum = [0, 2.5, 5, 7.5, 10];
  const x = stopRowInfo(cum, [0, 2], [clockMinutes("05:50"), clockMinutes("22:30")]);
  assert.equal(x[0].times, "05:50~22:30");
  assert.equal(x[1].times, "05:53~22:33");   // 2.5분 반올림
  assert.deepEqual(x[2].eta.map((a) => a.n), [2]);           // 2번에 서 있는 버스는 빼고, 0번 버스만
  assert.deepEqual(x[4].eta.map((a) => a.n), [2, 4]);        // 가까운 차례
  assert.equal(x[0].eta.length, 0);
  assert.equal(stopRowInfo(cum, [], null)[1].times, null);
  assert.equal(clockMinutes("0550"), 350);
  assert.equal(stopRowInfo([0, 90], [], [clockMinutes("23:00"), clockMinutes("23:50")])[1].times, "00:30~01:20");   // 자정 넘김
});

test("첫차~막차만 예상 시간표용 걸리는 분으로, 오는 버스 남은 분은 그대로 (세종)", async () => {
  const { stopRowInfo } = await import("../site/js/routerows.js");
  const x = stopRowInfo([0, 10], [0], [360, 600], 0, null, null, [0, 5]);
  assert.equal(x[1].times, "06:05~10:05");
  assert.equal(x[1].eta[0].m, 10);
});

test("기점에 서 있는 버스: 출발까지 남은 분을 더하고, 모르면 빼고 셈", async () => {
  const { stopRowInfo } = await import("../site/js/routerows.js");
  const cum = [0, 2, 4];
  assert.deepEqual(stopRowInfo(cum, [0], null, 10)[2].eta, [{ n: 2, m: 14 }]);
  assert.deepEqual(stopRowInfo(cum, [0], null, null)[2].eta, []);
});

test("첫차~막차를 실제로 지난 시각에 맞춤: 사흘 넘게 잰 곳은 그 시각, 사이는 이어서, 앞뒤 차는 안 집음", async () => {
  const { realTimes, stopRowInfo } = await import("../site/js/routerows.js");
  const pred = [400, 410, 420, 430, 440];
  assert.deepEqual(realTimes(pred, [null, null, [424, 426, 425], null, null], 20), [400, 412.5, 425, 435, 445]);
  assert.deepEqual(realTimes(pred, [[405, 405, 405], null, [424, 425], null, null], 20), pred, "이틀은 모자라고 기점은 그대로");
  assert.deepEqual(realTimes(pred, [null, null, [431, 432, 433], null, null], 20), pred, "배차 20분이면 10분 넘게 다른 것은 다음 차");
  const down = realTimes([400, 410, 411], [null, [420, 420, 420], [411, 411, 411]]);
  assert.ok(down[2] >= down[1], "뒤 정류장이 더 이르지 않음");
  const x = stopRowInfo([0, 10], [], [411, 1373], 0, [null, [[424, 425, 426], [1390, 1391, 1392]]], null);
  assert.equal(x[1].times, "07:05~23:11");
  assert.equal(x[0].times, "06:51~22:53");
});
test("실제 첫·마지막 통과는 오늘과 같은 종류의 요일만", async () => {
  const { edgesOf } = await import("../site/js/routerows.js");
  const d = (s) => Date.parse(s) / 86400000;
  const nodes = { A: [[d("2026-12-22"), 420, 1380], [d("2026-12-20"), 480, 1300], [d("2026-12-19"), 450, 1350], [d("2026-12-25"), 490, 1290]] };
  assert.deepEqual(edgesOf([{ id: "A" }, { id: "B" }], nodes, 3), [[[420], [1380]], null]);
  assert.deepEqual(edgesOf([{ id: "A" }], nodes, 7), [[[480, 490], [1300, 1290]]]);   // 일요일과 성탄절
});
