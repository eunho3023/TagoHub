import { test } from "node:test";
import assert from "node:assert/strict";
import { memLimiter } from "../src/memlimit.js";

test("메모리 한도: 주소마다 분당 limit 번, 1분 지나면 다시", async () => {
  let t = 0;
  const l = memLimiter({ limit: 3, periodMs: 60_000, now: () => t });
  for (let i = 0; i < 3; i++) assert.equal((await l.limit({ key: "a" })).success, true);
  assert.equal((await l.limit({ key: "a" })).success, false);
  assert.equal((await l.limit({ key: "b" })).success, true);
  t = 60_000;
  assert.equal((await l.limit({ key: "a" })).success, true);
});
