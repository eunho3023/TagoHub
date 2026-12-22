import { test } from "node:test";
import assert from "node:assert/strict";
import { memLimiter, kindLimiter, KIND_LIMITS } from "../src/memlimit.js";

test("메모리 한도: 주소마다 분당 limit 번, 1분 지나면 다시", async () => {
  let t = 0;
  const l = memLimiter({ limit: 3, periodMs: 60_000, now: () => t });
  for (let i = 0; i < 3; i++) assert.equal((await l.limit({ key: "a" })).success, true);
  assert.equal((await l.limit({ key: "a" })).success, false);
  assert.equal((await l.limit({ key: "b" })).success, true);
  t = 60_000;
  assert.equal((await l.limit({ key: "a" })).success, true);
});

test("할 일마다 한도: AI 검색은 1분 10번까지, 화면 자료는 그대로", async () => {
  let t = 0;
  const now = () => t, l = kindLimiter(memLimiter({ limit: 3000, now }), KIND_LIMITS, { now });
  for (let i = 0; i < 10; i++) assert.equal((await l.limit({ key: "ai:1.1.1.1" })).success, true);
  assert.equal((await l.limit({ key: "ai:1.1.1.1" })).success, false);
  assert.equal((await l.limit({ key: "ai:2.2.2.2" })).success, true);
  for (let i = 0; i < 500; i++) assert.equal((await l.limit({ key: "1.1.1.1" })).success, true);
  t = 60_000;
  assert.equal((await l.limit({ key: "ai:1.1.1.1" })).success, true);
});
