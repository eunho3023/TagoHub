import { test } from "node:test";
import assert from "node:assert/strict";
import { measure, stationM, FAR_M } from "../../../pipeline/build_transfer_gaps.mjs";

// 하천(동서)을 사이에 둔 두 길. 다리는 동쪽 dx 에 하나. 1° ≈ 111km(남북) · 88km(동서)
const N = (m) => 37.5 + m / 111000, E = (m) => 127 + m / 88000;
const town = (dx) => [
  { flag: 4, pts: [[N(0), E(-300)], [N(0), E(0)], [N(0), E(dx)]] },
  { flag: 4, pts: [[N(150), E(-300)], [N(150), E(0)], [N(150), E(dx)]] },
  { flag: 4, pts: [[N(0), E(dx)], [N(150), E(dx)]] },
];

const go = (links, a, b) => measure(links)(a, [[b, 100]])[0];

test("환승 걷기: 하천 건너편 정류장은 다리로 돌아가는 거리", () => {
  for (const dx of [100, 900]) assert.ok(Math.abs(go(town(dx), [N(0), E(0)], [N(150), E(0)]) - (2 * dx + 150)) < 5);
  assert.equal(go(town(5000), [N(0), E(0)], [N(150), E(0)]), FAR_M);
  // 이어지지 않은 길이거나 둘레에 길이 없으면 모름 (어림 그대로)
  assert.equal(go(town(100).slice(0, 2), [N(0), E(0)], [N(150), E(0)]), null);
  assert.equal(go([], [N(0), E(0)], [N(150), E(0)]), null);
});

test("환승 걷기: 지하차도는 고를 때만 꺼리고 거리는 실제 길이", () => {
  const links = [{ flag: 64, pts: [[N(0), E(0)], [N(150), E(0)]] }, { flag: 4, pts: [[N(-30), E(0)], [N(0), E(0)]] }, { flag: 4, pts: [[N(150), E(0)], [N(180), E(0)]] }];
  assert.ok(Math.abs(go(links, [N(-30), E(0)], [N(180), E(0)]) - 210) < 3);
});

test("환승 걷기: 인도 선과 도로 선이 몇 m 사이로 끊겨 있어도 바로 건너감", () => {
  // 정류장 옆 짧은 인도(10m 옆 큰길과 이어지지 않음)
  const m = go([...town(100), { flag: 16, pts: [[N(10), E(-20)], [N(10), E(20)]] }], [N(11), E(0)], [N(-2), E(30)]);
  assert.ok(m < 60, String(m));
});

test("환승 걷기: 지하철역은 출구에서부터, 출구를 모르면 모름", () => {
  const w = measure(town(1200)), z = [N(150), E(0)], bus = [N(0), E(0)];
  // 하천 이쪽에도 출구가 있으면 그 출구로 (역까지 150m)
  const m = stationM(w, bus, z, "S", { exits: { S: [["1", N(150), E(10)], ["2", N(5), E(20)]] } });
  assert.ok(m > 150 && m < 200, String(m));
  assert.equal(stationM(w, bus, z, "S", { exits: {} }), null);
});
