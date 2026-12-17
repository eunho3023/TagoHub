import { test } from "node:test";
import assert from "node:assert/strict";
import { pollCron, badWhy, pruneMeta } from "../src/poll.js";
import { hitsFromBusLc } from "../src/log.js";

const xml = (ord, node) => `<response><header><resultCode>00</resultCode></header><body><items><item><vehicleno>70자1234</vehicleno><nodeord>${ord}</nodeord><nodeid>${node}</nodeid><gpslati>35.87</gpslati><gpslong>128.6</gpslong></item></items></body></response>`;
function memCache() {
  const store = new Map();
  return { match: async (k) => (store.has(k.url) ? new Response(store.get(k.url)) : undefined), put: async (k, r) => { store.set(k.url, await r.text()); } };
}

test("사이 정류장도 두 응답 사이 시각을 나눠 매김 (순번이 맞을 때만)", async () => {
  const written = [];
  const db = { prepare: (sql) => ({ bind: (...a) => ({ sql, a }), run: async () => {} }), batch: async (s) => { written.push(...s.map((x) => x.a)); } };
  const cache = memCache();
  const ords = new Map([[10, "N10"], [11, "N11"], [12, "N12"], [13, "N13"]]);
  const t0 = 1_800_000_000_000 - (1_800_000_000_000 % 60000);
  await hitsFromBusLc(db, cache, "R1", xml(10, "N10"), t0, ords);
  assert.equal(await hitsFromBusLc(db, cache, "R1", xml(13, "N13"), t0 + 180000, ords), 3);
  assert.deepEqual(written.map((w) => [w[1], w[2] - t0 / 60000]), [["N11", 1], ["N12", 2], ["N13", 3]]);
});

test("예약 작업: 관심 노선을 2분 간격으로, 하루 한도 안에서만, 밤에는 쉼", async () => {
  globalThis.caches = { default: memCache() };
  const interest = [{ route_id: "DGB3000402001", city: "22", polled: 0 }];
  const meta = new Map();
  const db = {
    prepare: (sql) => ({
      run: async () => {},
      bind: (...a) => ({
        first: async () => (sql.startsWith("SELECT v FROM poll_meta") ? (meta.has(a[0]) ? { v: meta.get(a[0]) } : null) : null),
        all: async () => ({ results: interest }),
        run: async () => {
          if (sql.startsWith("UPDATE route_interest SET polled")) interest[0].polled = a[0];
          if (sql.startsWith("INSERT INTO poll_meta")) meta.set(a[0], (meta.get(a[0]) || 0) + a[1]);
        },
      }),
    }),
    batch: async () => {},
  };
  const env = { DB: db, DATA_GO_KR_KEY: "k", POLL_PER_DAY: "2", ASSETS: { fetch: async () => ({ ok: false }) } };
  const asked = [];
  const fetcher = async (u) => { asked.push(u); return { status: 200, text: async () => xml(10, "N10") }; };
  const noon = Date.UTC(2026, 10, 9, 3, 0);   // 한국 12시
  assert.deepEqual(await pollCron(env, fetcher, Date.UTC(2026, 10, 9, 17, 0)), { skip: "night" });   // 한국 새벽 2시
  assert.equal((await pollCron(env, fetcher, noon)).polled, 1);
  assert.ok(asked[0].includes("getRouteAcctoBusLcList") && asked[0].includes("routeId=DGB3000402001"));
  assert.equal((await pollCron(env, fetcher, noon + 60000)).polled, 0);   // 2분 안 됨
  assert.equal((await pollCron(env, fetcher, noon + 120000)).polled, 1);
  assert.equal((await pollCron(env, fetcher, noon + 240000)).skip, "daily limit");   // 하루 2번 한도
});

test("실패 까닭 이름: 한도·키·잠시 바쁨(99)·HTTP 상태", () => {
  assert.equal(badWhy(200, "<returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg>"), "quota");
  assert.equal(badWhy(200, "SERVICE_KEY_IS_NOT_REGISTERED_ERROR"), "key");
  assert.equal(badWhy(200, "<resultCode>99</resultCode>"), "busy99");
  assert.equal(badWhy(200, '{"response":{"header":{"resultCode":99}}}'), "busy99");
  assert.equal(badWhy(522, "error code: 522"), "http522");
  assert.equal(badWhy(200, "<resultCode>995</resultCode>"), "code995");
  // 200 안에 적어 보낸 오류 이름을 그대로 (예전엔 모두 other)
  assert.equal(badWhy(200, '<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>HTTP_ERROR</errMsg><returnAuthMsg>HTTP 에러</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>'), "http_error");
  assert.equal(badWhy(200, '{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"SERVICETIMEOUT_ERROR"}}}'), "servicetimeout_error");
  assert.equal(badWhy(200, "<html>bad gateway</html>"), "other");
});

test("날짜별 숫자는 7일 지난 것만 지움 (cron:last 는 그대로)", async () => {
  const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
  if (!DatabaseSync) return;   // node:sqlite 가 없는 Node 에서는 건너뜀
  const mem = new DatabaseSync(":memory:");
  mem.exec("CREATE TABLE poll_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  for (const k of ["cron:last", "day:2026-11-10", "why:2026-11-10:http522", "ok:2026-11-16", "bad:2026-11-17", "day:2026-11-23"]) mem.prepare("INSERT INTO poll_meta VALUES (?, 1)").run(k);
  const db = { prepare: (sql) => ({ bind: (...a) => ({ run: async () => mem.prepare(sql).run(...a) }) }) };
  await pruneMeta(db, Date.UTC(2026, 10, 23, 3));   // 한국 11/23 12시 → 11/16 이전 지움
  assert.deepEqual(mem.prepare("SELECT k FROM poll_meta ORDER BY k").all().map((r) => r.k), ["bad:2026-11-17", "cron:last", "day:2026-11-23", "ok:2026-11-16"]);
});

import { sweepRun, resetSweepList, SWEEP_GROUP, SWEEP_ROUNDS } from "../src/poll.js";
test("전국 노선 돌기: 6개씩 2분 간격 5번 보고 다음 6개, 하루 한도·기관 한도면 멈춤, 날이 바뀌면 다시", async () => {
  globalThis.caches = { default: memCache() };
  resetSweepList();
  const list = Array.from({ length: 14 }, (_, i) => ["R" + i, "22"]);
  const state = new Map();
  const db = {
    prepare: (sql) => ({
      run: async () => {},
      bind: (...a) => ({
        first: async () => (sql.startsWith("SELECT v FROM sweep_state") ? (state.has(a[0]) ? { v: state.get(a[0]) } : null) : null),
        all: async () => ({ results: [] }),
        run: async () => { if (sql.startsWith("INSERT INTO sweep_state")) state.set(a[0], a[1]); },
      }),
    }),
    batch: async () => {},
  };
  const asked = [];
  let quota = false;
  const fetcher = async (u) => { asked.push(new URL(u).searchParams.get("routeId")); return new Response(quota ? "<resultCode>22</resultCode>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR" : xml(5, "N5")); };
  const env = { DB: db, DATA_GO_KR_KEY: "k", POLL_SPACING_MS: 0, ASSETS: { fetch: async (req) => new Response(req.url.endsWith("/data/sweep.json") ? JSON.stringify(list) : "{}", { status: req.url.endsWith("/data/sweep.json") ? 200 : 404 }) } };
  const t0 = 1_800_000_000_000;
  // 1분마다 부름: 묶음 6개를 3개씩 번갈아 → 노선마다 2분 간격
  for (let m = 0; m < 2 * SWEEP_ROUNDS; m++) await sweepRun(env, fetcher, t0 + m * 60000, "2026-12-17");
  assert.equal(asked.length, SWEEP_GROUP * SWEEP_ROUNDS);
  assert.deepEqual([...new Set(asked)].sort(), ["R0", "R1", "R2", "R3", "R4", "R5"]);
  // 다음 묶음
  const r = await sweepRun(env, fetcher, t0 + 12 * 60000, "2026-12-17");
  assert.equal(r.pos, 12);
  assert.ok(asked.slice(-3).every((id) => ["R6", "R7", "R8"].includes(id)));
  // 하루 한도
  const lim = await sweepRun({ ...env, SWEEP_PER_DAY: "3" }, fetcher, t0 + 20 * 60000, "2026-12-17");
  assert.equal(lim.skip, "daily limit");
  // 기관 하루 한도: 그날은 멈춤, 다음 날 다시
  quota = true;
  await sweepRun(env, fetcher, t0 + 30 * 60000, "2026-12-17");
  const n = asked.length;
  assert.equal((await sweepRun(env, fetcher, t0 + 40 * 60000, "2026-12-17")).skip, "quota");
  assert.equal(asked.length, n);
  quota = false;
  assert.ok((await sweepRun(env, fetcher, t0 + 86400000, "2026-12-18")).asked > 0);
  // 끄기
  assert.equal((await sweepRun({ ...env, SWEEP_PER_DAY: "0" }, fetcher, t0, "2026-12-18")).skip, "off");
});

test("예약 작업: 기관에 잇달아 물을 때 사이를 띄움 (초당 한도)", async () => {
  globalThis.caches = { default: memCache() };
  resetSweepList();
  const state = new Map();
  const db = { prepare: (sql) => ({ run: async () => {}, bind: (...a) => ({ first: async () => (state.has(a[0]) && sql.startsWith("SELECT v FROM sweep_state") ? { v: state.get(a[0]) } : null), all: async () => ({ results: [] }), run: async () => { if (sql.startsWith("INSERT INTO sweep_state")) state.set(a[0], a[1]); } }) }), batch: async () => {} };
  const at = [];
  const env = { DB: db, DATA_GO_KR_KEY: "k", POLL_SPACING_MS: 50, ASSETS: { fetch: async () => new Response(JSON.stringify([["A", "22"], ["B", "22"], ["C", "22"]])) } };
  await sweepRun(env, async () => { at.push(Date.now()); return new Response(xml(5, "N5")); }, 1_800_000_000_000, "2026-12-17");
  assert.equal(at.length, 3);
  assert.ok(at[1] - at[0] >= 45 && at[2] - at[1] >= 45);
});
