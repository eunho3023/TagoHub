// 홈 아래 시트 (site/js/sheet.js): 세 자리 높이와 놓았을 때 갈 자리
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapHeights, pickSnap, PEEK_PX } from "../site/js/sheet.js";

test("시트 자리: 조금·절반·전체 높이", () => {
  const s = snapHeights(700, 70);
  assert.equal(s.peek, PEEK_PX);
  assert.equal(s.half, 350);
  assert.equal(s.full, 630);
  // 아주 낮은 화면이어도 조금 ≤ 절반 ≤ 전체
  const t = snapHeights(200, 70);
  assert.ok(t.peek <= t.half && t.half <= t.full);
});

test("시트 놓기: 천천히면 가까운 자리, 튕기면 그 방향 다음 자리", () => {
  const s = snapHeights(700, 70);
  assert.equal(pickSnap(330, 0, s), "half");
  assert.equal(pickSnap(200, 0.1, s), "peek");
  assert.equal(pickSnap(600, -0.1, s), "full");
  assert.equal(pickSnap(360, 1.2, s), "full");    // 절반에서 위로 튕김
  assert.equal(pickSnap(340, -1.2, s), "peek");   // 절반에서 아래로 튕김
  assert.equal(pickSnap(640, 2, s), "full");      // 맨 위에서 더 위로
  assert.equal(pickSnap(170, -2, s), "peek");
});
