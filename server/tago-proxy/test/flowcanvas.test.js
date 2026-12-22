import { test } from "node:test";
import assert from "node:assert/strict";
import { worldLine, flowIndex, flowHits, screenLine, paintTile } from "../site/js/flowcanvas.js";
import { offsetRight, flowSide } from "../site/js/sideline.js";

const A = [[37.5, 127], [37.5, 127.01], [37.507, 127.012]], B = [[35.8, 127.1], [35.81, 127.1]];
const px = (p, z) => [...worldLine([p])].map((v) => v * 2 ** z);

test("소통 그림: 묶음은 한 번만 나눠 두고, 네모에 걸친 선만 찾음", () => {
  const g = { width: 3, have: 2, lines: [{ pts: A, color: "g" }, { pts: B, color: "r" }, { pts: [[37, 127]], color: "x" }] };
  assert.equal(flowIndex(g), flowIndex(g));
  const [x, y] = worldLine([[37.5, 127.005]]);
  assert.deepEqual(flowHits(g, x - 1e-4, y - 1e-4, x + 1e-4, y + 1e-4).map((i) => i.color), ["g"]);
  assert.deepEqual(flowHits(g, 0, 0, 1e-3, 1e-3), []);
});

test("소통 그림: 비키는 자리가 예전 선(offsetRight)과 0.5px 안에서 같음", () => {
  for (const z of [11, 13, 15]) {
    const m = flowSide(z, 2, 37.5), mpp = (156543.03 * Math.cos((37.5 * Math.PI) / 180)) / 2 ** z;
    const got = screenLine(worldLine(A), 2 ** z, 0, 0, m / mpp), want = offsetRight(A, m).flatMap((p) => px(p, z));
    assert.equal(got.length, want.length);
    got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.5, `z${z} ${v} ${want[i]}`));
  }
});

test("소통 그림: 1px 안 되는 꼭짓점은 빼도 양 끝은 남김", () => {
  const p = Array.from({ length: 101 }, (_, i) => [37.5, 127 + i * 1e-5]), w = worldLine(p);
  const got = screenLine(w, 2 ** 13, 0, 0, 0);
  assert.ok(got.length < 40);
  assert.equal(got[0], w[0] * 2 ** 13);
  assert.equal(got.at(-2), w.at(-2) * 2 ** 13);
});

test("소통 그림: 조각에 걸친 선만, 색마다 한 번에 그림", () => {
  let strokes = 0, moves = 0;
  const ctx = { setTransform() {}, clearRect() {}, beginPath() {}, moveTo() { moves++; }, lineTo() {}, stroke() { strokes++; } };
  const g = { width: 3, have: 2, lines: [{ pts: A, color: "g" }, { pts: A.slice().reverse(), color: "g" }, { pts: B, color: "r" }] };
  const [x, y] = px(A[1], 14);
  paintTile(ctx, [g], Math.floor(x / 512), Math.floor(y / 512), 14);
  assert.deepEqual([strokes, moves], [1, 2]);
});
