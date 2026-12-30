import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { batchable as serverBatchable, BATCH_MAX } from "../src/index.js";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "https://tabolkka.pages.dev/" };
globalThis.document = { hidden: false, visibilityState: "visible", ...noop };
globalThis.window = noop;
const realFetch = globalThis.fetch;
const core = await import("../site/js/core.js");

test("묶어 묻기: 버스·공공데이터포털 GET 길만, 서버·화면 규칙이 같음", () => {
  for (const [p, ok] of [["/w/bus/daejeon/pos/30300039", true], ["/w/dg/1613000/X/y?cityCode=25&routeId=DJB1", true],
    ["/w/tsbis/vehicles/331000061", true], ["/w/batch?p=x", false], ["/w/edits", false], ["/w/bus/../edits", false], ["/w/utic/risk", false], ["https://x/w/bus/a", false]]) {
    assert.equal(serverBatchable(p), ok, p);
    assert.equal(core.batchable(p), ok, p);
  }
  assert.equal(core.BATCH_MAX, BATCH_MAX);
});

test("서버 /w/batch: 길마다 따로 처리해 [{s, t}] 로, 허락하지 않은 길·너무 많으면 400", async () => {
  const ctx = { waitUntil() {} };
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const go = (q) => worker.fetch(new Request("https://tabolkka.pages.dev/w/batch?" + q), {}, ctx);
  assert.equal((await go("p=/w/edits")).status, 400);
  assert.equal((await go(Array.from({ length: BATCH_MAX + 1 }, () => "p=/w/bus/seoul/pos/1").join("&"))).status, 400);
  // 키가 없는 서버: 하나하나는 따로 물을 때와 같은 상태(키 없음 등)로
  const r = await go("p=" + encodeURIComponent("/w/bus/seoul/pos/1") + "&p=" + encodeURIComponent("/w/bus/nowhere/pos/1"));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.length, 2);
  for (const x of j) assert.ok(typeof x.s === "number" && x.s >= 400, JSON.stringify(x));
  delete globalThis.caches;
});

test("화면 getText: 같은 순간 묻는 버스 위치를 한 번에, 같은 주소는 한 번만", async () => {
  const calls = [];
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    const ps = new URL(u).searchParams.getAll("p");
    return new Response(JSON.stringify(ps.map((p) => (p.endsWith("/bad") ? { s: 502, t: "x" } : { s: 200, t: "ok:" + p }))));
  };
  try {
    const [a, b, a2, bad] = await Promise.allSettled([core.getText("w/bus/daejeon/pos/1"), core.getText("w/dg/1613000/S/op", { cityCode: 25 }),
      core.getText("w/bus/daejeon/pos/1"), core.getText("w/bus/x/bad")]);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /\/w\/batch\?p=/);
    assert.equal(a.value, "ok:/w/bus/daejeon/pos/1");
    assert.equal(a2.value, a.value);
    assert.equal(b.value, "ok:/w/dg/1613000/S/op?cityCode=25");
    assert.equal(bad.status, "rejected");
    assert.match(bad.reason.message, /HTTP 502/);
  } finally { globalThis.fetch = realFetch; }
});

test("화면 getText: 하나만이면 그대로, 묶음이 안 되면(예전 서버) 하나씩, 서버 안 실패(s: 0)는 그것만 다시", async () => {
  const calls = [];
  globalThis.fetch = async (u) => {
    u = String(u); calls.push(u);
    if (u.includes("/w/batch")) return new Response(JSON.stringify([{ s: 0, t: "" }, { s: 200, t: "B" }]));
    return new Response("alone:" + new URL(u).pathname);
  };
  try {
    assert.equal(await core.getText("w/bus/one/pos/1"), "alone:/w/bus/one/pos/1");
    assert.deepEqual(calls, ["https://tabolkka.pages.dev/w/bus/one/pos/1"]);
    calls.length = 0;
    const [x, y] = await Promise.all([core.getText("w/bus/a/pos/1"), core.getText("w/bus/b/pos/1")]);
    assert.equal(x, "alone:/w/bus/a/pos/1");
    assert.equal(y, "B");
    assert.equal(calls.length, 2);
    // 묶음 길이 없는 서버: 하나씩
    calls.length = 0;
    globalThis.fetch = async (u) => { u = String(u); calls.push(u); return u.includes("/w/batch") ? new Response("nf", { status: 404 }) : new Response("one"); };
    assert.deepEqual(await Promise.all([core.getText("w/bus/c/pos/1"), core.getText("w/bus/d/pos/1")]), ["one", "one"]);
    assert.equal(calls.filter((u) => !u.includes("/w/batch")).length, 2);
  } finally { globalThis.fetch = realFetch; }
});
