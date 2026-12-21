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

test("기점에 서 있는 버스: 출발까지 남은 분을 더하고, 모르면 빼고 셈", async () => {
  const { stopRowInfo } = await import("../site/js/routerows.js");
  const cum = [0, 2, 4];
  assert.deepEqual(stopRowInfo(cum, [0], null, 10)[2].eta, [{ n: 2, m: 14 }]);
  assert.deepEqual(stopRowInfo(cum, [0], null, null)[2].eta, []);
});
