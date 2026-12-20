import { test } from "node:test";
import assert from "node:assert/strict";
import { marqSeconds, marqDelay, MARQ_DELAY_S, MARQ_SEL } from "../site/js/marquee.js";

test("잘린 이름 흘리기: 길수록 천천히 오래, 최소 6초", () => {
  assert.equal(marqSeconds(10), 6);
  assert.ok(marqSeconds(300) > marqSeconds(100));
  assert.ok(MARQ_SEL.includes(".bar-title b") && MARQ_SEL.includes(".rname"));
});

test("다시 그려도 흐르던 자리에서 이어서: 처음엔 멈춤 그대로, 지나면 한 바퀴 안의 자리", () => {
  assert.equal(marqDelay(0, 8), MARQ_DELAY_S);
  assert.ok(Math.abs(marqDelay(MARQ_DELAY_S + 3, 8) - (MARQ_DELAY_S - (MARQ_DELAY_S + 3))) < 1e-9);
  assert.ok(Math.abs(marqDelay(MARQ_DELAY_S + 8 + 3, 8) - marqDelay(MARQ_DELAY_S + 3, 8)) < 1e-9);
});
