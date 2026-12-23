import { test } from "node:test";
import assert from "node:assert/strict";

// core.js 는 브라우저 전역(location·document·window)을 씀: 최소한으로 흉내
const listeners = { doc: {}, win: {} };
const target = (bag) => ({
  addEventListener: (t, f) => (bag[t] ??= new Set()).add(f),
  removeEventListener: (t, f) => bag[t]?.delete(f),
  fire: (t) => [...(bag[t] || [])].forEach((f) => f()),
  count: (t) => bag[t]?.size || 0,
});
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...target(listeners.doc) };
globalThis.window = target(listeners.win);
const { livePoll, onReturn } = await import("../site/js/core.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("livePoll: 실패하면 2·4·6초 간격(여기선 20·40·60ms)으로 다시, 마지막 시도에만 lastTry", async (t) => {
  const calls = [];
  const p = livePoll(async ({ lastTry }) => { calls.push(lastTry); return false; }, 100000, { stepMs: 20 });
  t.after(() => p.stop()); // 시험이 틀려도 타이머를 꺼야 끝남
  await wait(200);
  p.stop();
  assert.deepEqual(calls, [false, false, false, true]); // 처음 + 다시 3번, 넷째가 마지막
  assert.equal(listeners.doc.visibilitychange?.size || 0, 0); // stop 하면 듣기도 끝
});

test("livePoll: 돌아오면(보이게 됨) 바로 다시, 성공 직후(5초 안)는 건너뜀", async (t) => {
  let n = 0;
  const p = livePoll(async () => { n++; return true; }, 100000, { minGapMs: 400 });
  t.after(() => p.stop()); // 시험이 틀려도 타이머를 꺼야 끝남
  await wait(5);
  assert.equal(n, 1);
  document.fire("visibilitychange"); // 방금 받았으니 건너뜀
  await wait(5);
  assert.equal(n, 1);
  await wait(450);
  document.fire("visibilitychange");
  await wait(5);
  assert.equal(n, 2);
  window.fire("online");
  await wait(450);
  window.fire("online");
  await wait(5);
  assert.equal(n, 3);
  p.stop();
});

test("livePoll: 가려져 있으면 주기 실행을 건너뜀", async (t) => {
  let n = 0;
  const p = livePoll(async () => { n++; return true; }, 15);
  t.after(() => p.stop()); // 시험이 틀려도 타이머를 꺼야 끝남
  await wait(5);
  document.hidden = true;
  const before = n;
  await wait(60);
  assert.equal(n, before);
  document.hidden = false;
  await wait(40);
  assert.ok(n > before);
  p.stop();
});

test("onReturn: 보이게 되거나 인터넷이 켜지면, 가려진 채면 안 부름, 해제하면 끝", () => {
  let n = 0;
  const off = onReturn(() => n++);
  document.fire("visibilitychange");
  window.fire("pageshow");
  window.fire("online");
  assert.equal(n, 3);
  document.hidden = true;
  document.fire("visibilitychange");
  assert.equal(n, 3);
  document.hidden = false;
  off();
  window.fire("online");
  assert.equal(n, 3);
});

test("xmlRows: 공공데이터포털이 바쁠 때 JSON 으로 오는 오류 99 는 빈 목록이 아니라 오류", async () => {
  const { xmlRows } = await import("../site/js/core.js");
  assert.throws(() => xmlRows('{"response":{"header":{"resultCode":99,"resultMsg":"가용한 세션이 존재하지 않습니다"}}}'), /오류 99/);
  assert.throws(() => xmlRows("{깨진 JSON"), /오류/);
  assert.deepEqual(xmlRows('{"response":{"header":{"resultCode":"00"},"body":{}}}'), []);
});

test("livePoll: 받는 중에 새로고침(now)하면 끝나는 대로 한 번 더 받고, 그 두 번째가 끝날 때 now() 도 끝남", async (t) => {
  let n = 0, done = 0;
  const p = livePoll(async () => { n++; await wait(40); done++; return true; }, 100000);
  t.after(() => p.stop()); // 시험이 틀려도 타이머를 꺼야 끝남
  await wait(5);              // 첫 번째 받는 중
  const t0 = Date.now();
  await p.now();              // 예전엔 첫 번째가 끝나면 그냥 끝(다시 안 받음)
  p.stop();
  assert.equal(n, 2);
  assert.equal(done, 2);
  assert.ok(Date.now() - t0 >= 60);
});
