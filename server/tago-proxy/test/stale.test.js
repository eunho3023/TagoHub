// 기관이 안 될 때 지난 자료 (국내 중계가 꺼져 공공데이터포털에 바로 묻다 막힘 등, src/index.js putLast·getLast)
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { lastTtl, lastKey, relayOff } from "../src/proxy.js";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "https://tabolkka.pages.dev/" };
globalThis.document = { hidden: false, visibilityState: "visible", ...noop };
globalThis.window = noop;
const core = await import("../site/js/core.js");

test("지난 자료 저장 시간: 실시간(1분 미만)은 안 둠, 12배·하루까지", () => {
  assert.equal(lastTtl(5), 0);
  assert.equal(lastTtl(60), 720);
  assert.equal(lastTtl(300), 3600);
  assert.equal(lastTtl(86400), 86400);
  assert.equal(lastKey("https://cache.tagohub/B554035/x?a=1"), "https://cache.tagohub/last/B554035/x?a=1");
  assert.equal(relayOff(new Response("", { headers: { "X-Relay-Why": "nourl" } })), true);
  assert.equal(relayOff(new Response("", { headers: { "X-Relay-Why": "status 502" } })), false);
  assert.equal(relayOff(new Response("")), false);
});

function fakeCache() {
  const m = new Map();
  return { m, default: { match: async (r) => { const x = m.get(r.url); return x ? x.clone() : undefined; }, put: async (r, res) => { m.set(r.url, res.clone()); } } };
}

test("웹 공공데이터 길: 기관이 안 되면 지난 자료(STALE, 몇 초 전), 실시간은 지난 자료 없음", async () => {
  const realFetch = globalThis.fetch;
  const c = fakeCache();
  globalThis.caches = c;
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const env = { DATA_GO_KR_KEY: "k" };
  const ferry = "https://tabolkka.pages.dev/w/dg/B554035/oprt-schd-info-v2/get-oprt-schd-info-v2?rlvtYmd=20261220";
  let up = 200;
  globalThis.fetch = async () => (up === 200 ? new Response('{"response":{"header":{"resultCode":"200"},"body":{"items":{"item":[{"a":1}]}}}}') : new Response("bad", { status: up }));
  try {
    const first = await worker.fetch(new Request(ferry), env, ctx);
    assert.equal(first.status, 200);
    await Promise.all(waits);
    assert.ok([...c.m.keys()].some((k) => k.startsWith("https://cache.tagohub/last/B554035/")));
    // 저장(5분)이 지났다고 치고 원래 저장은 지움 → 기관이 502
    for (const k of [...c.m.keys()]) if (!k.includes("/last/")) c.m.delete(k);
    up = 502;
    const stale = await worker.fetch(new Request(ferry), env, ctx);
    assert.equal(stale.status, 200);
    assert.equal(stale.headers.get("X-Cache"), "STALE");
    assert.ok(+stale.headers.get("X-Stale-Age") >= 0);
    assert.equal(stale.headers.get("Cache-Control"), "public, max-age=60");
    assert.match(await stale.text(), /"a":1/);
    // 버스 도착(5초 저장)은 지난 자료를 두지 않음 → 오류 그대로
    up = 200;
    const arr = "https://tabolkka.pages.dev/w/dg/1613000/ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList?cityCode=25&nodeId=DJB1";
    await worker.fetch(new Request(arr), env, ctx);
    await Promise.all(waits);
    assert.ok(![...c.m.keys()].some((k) => k.startsWith("https://cache.tagohub/last/1613000/ArvlInfo")));
  } finally { globalThis.fetch = realFetch; delete globalThis.caches; }
});

test("화면: 중계가 꺼졌다는 답을 받은 뒤 실패 문구는 몇 분 뒤로, 지난 자료 알림 문구", async () => {
  assert.equal(core.tryLater(), "잠시 뒤 다시 시도해 주세요.");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("x", { status: 504, headers: { "X-Relay-Why": "nourl" } });
  try { await assert.rejects(core.getText("w/relaytest")); } finally { globalThis.fetch = realFetch; }
  assert.equal(core.tryLater(), "공공데이터 연결이 잠시 불안정해요. 몇 분 뒤 다시 시도해 주세요.");
  assert.equal(core.staleText(20), "공공데이터 연결이 불안정해 조금 전 자료를 보여 주고 있어요");
  assert.equal(core.staleText(600), "공공데이터 연결이 불안정해 10분 전 자료를 보여 주고 있어요");
  assert.equal(core.staleText(7200), "공공데이터 연결이 불안정해 2시간 전 자료를 보여 주고 있어요");
});

test("앱 중계(/h/): 기관이 안 되면 지난 자료, 저장 이름에는 키 자리표시만", async () => {
  const realFetch = globalThis.fetch;
  const c = fakeCache();
  globalThis.caches = c;
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const env = { APP_TOKEN: "t", TAGO_SERVICE_KEY: "realkey" };
  const u = "https://tabolkka.pages.dev/h/https/apis.data.go.kr/B554035/oprt-schd-info-v2/get-oprt-schd-info-v2?serviceKey=TAGOHUB_TAGO_SERVICE_KEY&rlvtYmd=20261220&dataType=JSON";
  const ask = () => worker.fetch(new Request(u, { headers: { "X-TagoHub-Token": "t" } }), env, ctx);
  let up = 200;
  globalThis.fetch = async () => (up === 200 ? new Response('{"ok":1}') : new Response("bad", { status: up }));
  try {
    assert.equal((await ask()).status, 200);
    await Promise.all(waits);
    const keys = [...c.m.keys()];
    assert.ok(keys.some((k) => k.includes("/last/https/apis.data.go.kr/B554035/")), keys.join(","));
    assert.ok(!keys.some((k) => k.includes("realkey")));
    for (const k of keys) if (!k.includes("/last/")) c.m.delete(k);
    up = 500;
    const r = await ask();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("X-Cache"), "STALE");
    assert.equal(await r.text(), '{"ok":1}');
  } finally { globalThis.fetch = realFetch; delete globalThis.caches; }
});
