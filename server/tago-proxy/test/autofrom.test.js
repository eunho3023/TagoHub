import { test } from "node:test";
import assert from "node:assert/strict";
import { autoFrom, MY_PLACE } from "../site/js/autofrom.js";

const to = { name: "전주역", lat: 35.85, lng: 127.16 };
const state = (o = {}) => ({ from: null, to, vias: [], editing: null, ...o });

test("도착만 정하면 출발은 내 위치", async () => {
  const d = state();
  let n = 0;
  const p = autoFrom(d, async () => [35.8, 127.1], () => n++);
  assert.equal(d.locating, "wait");
  assert.equal(await p, true);
  assert.deepEqual(d.from, { name: MY_PLACE, lat: 35.8, lng: 127.1, address: null });
  assert.deepEqual([d.locating, d.editing, n], [null, null, 1]);
});

test("출발이 이미 있거나 도착이 없으면 위치를 묻지 않음", async () => {
  const never = () => { throw new Error("물으면 안 됨"); };
  const d = state({ from: { name: "집", lat: 1, lng: 2 } });
  assert.equal(await autoFrom(d, never, never), false);
  assert.equal(d.from.name, "집");
  assert.equal(await autoFrom(state({ to: null }), never, never), false);
});

test("위치를 못 받으면 출발을 고르게", async () => {
  for (const locate of [async () => null, async () => { throw new Error("막힘"); }]) {
    const d = state();
    assert.equal(await autoFrom(d, locate, () => {}), false);
    assert.deepEqual([d.from, d.locating, d.editing], [null, "fail", "from"]);
  }
});

test("받는 사이 출발을 고르거나 칸을 열었으면 그대로 둠", async () => {
  const a = state();
  await Promise.all([autoFrom(a, async () => [1, 2], () => assert.fail()), (async () => { a.from = { name: "집" }; })()]);
  assert.equal(a.from.name, "집");
  const b = state();
  await Promise.all([autoFrom(b, async () => [1, 2], () => assert.fail()), (async () => { b.editing = "from"; })()]);
  assert.deepEqual([b.from, b.editing, b.locating], [null, "from", null]);
});
