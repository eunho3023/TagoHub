import { test } from "node:test";
import assert from "node:assert/strict";
import { reason, checkOne, healthCron, healthDue, handleHealth, CHECKS, HEALTH_EVERY_MS, quotaService, noteQuota, clearQuota, extraChecks, kstMidnight, _resetQuotaMemo, routeChangesCheck, settleDoubts } from "../src/health.js";

test("고장 이유: 키 문제·한도 초과·제공처 오류를 사람이 읽을 말로", () => {
  assert.equal(reason(401, "Unauthorized"), "인증 실패 (키 확인 필요: HTTP 401)");
  assert.equal(reason(200, "<returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg>"), "인증 실패 (키 확인 필요: SERVICE_KEY_IS_NOT_REGISTERED_ERROR)");
  // 기관 서버 시간 초과도 returnAuthMsg 에 담겨 오지만 키 문제가 아님 (울산 도로정보, 2026-11-22)
  assert.equal(reason(504, "<cmmMsgHeader><errMsg>SERVICETIMEOUT_ERROR</errMsg><returnAuthMsg>서비스 연결실패 에러</returnAuthMsg><returnReasonCode>05</returnReasonCode></cmmMsgHeader>"),
    "제공처 기관 서버에 닿지 못함 (SERVICETIMEOUT_ERROR)");
  assert.equal(reason(200, "<cmmMsgHeader><errMsg>APPLICATION_ERROR</errMsg><returnAuthMsg>APPLICATION_ERROR</returnAuthMsg></cmmMsgHeader>"), "제공처 오류 응답 (APPLICATION_ERROR)");
  assert.equal(reason(200, "LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR"), "하루 요청 한도 초과");
  assert.equal(reason(202, '{"code":"SUCCESS"}'), null);   // 도로공사는 늘 202
  assert.equal(reason(302, ""), "HTTP 302");
  assert.equal(reason(502, ""), "제공처 서버 오류 (HTTP 502)");
  assert.equal(reason(200, '{"response":{"header":{"resultCode":"00"}}}'), null);
});

test("한 곳 확인: 정상, 내용이 다르면 실패, 연결 실패, 키는 기록에 안 남김", async () => {
  const c = CHECKS.find((x) => x.name === "seoul_bus");
  const env = { DATA_GO_KR_KEY: "SECRET+KEY/1==" };
  assert.deepEqual({ ...(await checkOne(c, env, async () => new Response('{"msgHeader":{"headerCd":"0"}}'), () => 0)), ms: 0 }, { ok: true, msg: "", ms: 0 });
  assert.equal((await checkOne(c, env, async () => new Response('{"msgHeader":{"headerCd":"7"}}'))).msg, '응답 내용이 예상과 다름: {"msgHeader":{"headerCd":"7"}}');
  assert.equal((await checkOne(c, env, async () => new Response("Unauthorized", { status: 401 }))).msg, "인증 실패 (키 확인 필요: HTTP 401)");
  const failed = await checkOne(c, env, async (u) => { throw new Error("connect to " + u); });
  assert.equal(failed.ok, false);
  assert.ok(!failed.msg.includes("SECRET") && !failed.msg.includes("SECRET%2BKEY"), failed.msg);
  assert.equal(await checkOne(c, {}, async () => new Response("")), null); // 키 없으면 건너뜀
});

test("예약 작업이 기록하고 /w/health 가 이름표와 함께 돌려줌", async () => {
  const rows = new Map();
  const db = {
    prepare: (sql) => ({
      run: async () => ({}),
      bind: (...a) => ({ sql, a }),
      all: async () => ({ results: [...rows.values()] }),
    }),
    batch: async (stmts) => { for (const s of stmts) { const [name, ok, msg, ms, at] = s.a; rows.set(name, { name, ok, msg, ms, at, last_ok: ok ? at : null, fail_since: ok ? null : at }); } },
  };
  const env = { DB: db, DATA_GO_KR_KEY: "k" };   // 서울 키 없음 → 그 확인은 건너뜀
  const fetcher = async (u) => new Response(u.includes("ws.bus.go.kr") ? "Unauthorized" : '{"resultCode":"00","resultCode2":0}', { status: u.includes("ws.bus.go.kr") ? 401 : 200 });
  const r = await healthCron(env, fetcher, 0);
  assert.ok(r.failed.includes("seoul_bus"));
  const j = await (await handleHealth(env)).json();
  const seoul = j.checks.find((x) => x.name === "seoul_bus");
  assert.equal(seoul.ok, false);
  assert.equal(seoul.label, "서울 버스");
  assert.equal(seoul.msg, "인증 실패 (키 확인 필요: HTTP 401)");
  assert.equal(j.checks.find((x) => x.name === "vworld").ok, null);   // 확인 안 한 곳
});

test("고장 확인은 정각이 아니어도 마지막 확인이 29분 지났으면 함 (GitHub 예약이 몇 시간씩 건너뛰어서)", async () => {
  let last = null;
  const env = { DB: { prepare: () => ({ run: async () => ({}), first: async () => ({ at: last }) }) } };
  const now = Date.UTC(2026, 10, 23, 7, 13);   // 13분: 예전 방식이면 건너뜀
  assert.equal(await healthDue(env, now), true);   // 기록 없음
  last = now - HEALTH_EVERY_MS - 1000;
  assert.equal(await healthDue(env, now), true);
  last = now - 5 * 60 * 1000;
  assert.equal(await healthDue(env, now), false);   // 5분 전에 했음
  assert.equal(await healthDue({}, now), false);   // DB 없음
});

test("오피넷은 하루 300번뿐이라 정상이면 3시간에 한 번만 확인, 고장 중이면 매번", async () => {
  const run = async (row) => {
    const asked = [];
    const stmt = { bind: () => stmt, run: async () => ({}), all: async () => ({ results: row ? [row] : [] }) };
    const env = { OPINET_KEY: "k", DB: { prepare: () => stmt, batch: async () => [] } };
    await healthCron(env, async (u) => { asked.push(String(u)); return { status: 200, text: async () => '{"RESULT":{"OIL":[]}}' }; }, -1);
    return asked.some((u) => u.includes("opinet.co.kr"));
  };
  const ago = (min) => Date.now() - min * 60000;
  assert.equal(await run(null), true);
  assert.equal(await run({ name: "opinet", at: ago(30), ok: 1, fail_since: null }), false);
  assert.equal(await run({ name: "opinet", at: ago(181), ok: 1, fail_since: null }), true);
  assert.equal(await run({ name: "opinet", at: ago(30), ok: 1, fail_since: ago(30) }), true);
  assert.equal(await run({ name: "opinet", at: ago(30), ok: 0, fail_since: ago(60) }), true);
});

test("한도 초과 서비스 이름: 공공데이터포털 주소·경로만", () => {
  assert.equal(quotaService("https://apis.data.go.kr/1613000/SubwayInfoService/getSubwaySttnAcctoSchdulList?serviceKey=x"), "1613000/SubwayInfoService");
  assert.equal(quotaService("6410000/busrouteservice/v2/getBusRouteStationListv2"), "6410000/busrouteservice");
  // 앱 중계(/h/)는 경로, 장소 찾기는 주소에서 키를 뺀 경로를 넘김
  assert.equal(quotaService("/B554035/oprt-schd-info-v2/get-oprt-schd-info-v2"), "B554035/oprt");
  assert.equal(quotaService("/B553077/api/open/sdsc2/storeListInRadius"), "B553077/api");
  assert.equal(quotaService("http://ws.bus.go.kr/api/rest/x"), null);
  assert.equal(quotaService("https://dapi.kakao.com/v2/local/search"), null);
  // 한국 자정: 11/23 16:00 UTC(= 11/24 01:00 KST) → 11/23 15:00 UTC
  assert.equal(kstMidnight(Date.UTC(2026, 10, 23, 16)), Date.UTC(2026, 10, 23, 15));
});

test("실제 응답이 한도 초과면 적어 두고, 고장 확인에 중계·예약 작업·오늘 한도와 함께 보임", async () => {
  _resetQuotaMemo();
  const now = Date.UTC(2026, 10, 23, 3);   // 12:00 KST
  const quota = new Map(), meta = new Map([["cron:last", now - 30 * 1000]]);
  let relay = { at: now - 20 * 60 * 1000 };   // 20분째 소식 없음
  const DB = {
    prepare: (sql) => ({
      bind: (...a) => ({
        run: async () => { if (/INSERT INTO api_quota/.test(sql)) { const [svc, at, mid] = a; const o = quota.get(svc); quota.set(svc, { svc, at, first: o && o.at >= mid ? o.first : at }); } return {}; },
        all: async () => ({ results: [...quota.values()].filter((r) => r.at >= a[0]) }),
        first: async () => null,
      }),
      run: async () => ({}),
      first: async () => (/kr_relay/.test(sql) ? relay : /poll_meta/.test(sql) ? { v: meta.get("cron:last") } : null),
    }),
  };
  const env = { DB, RELAY_KEY: "k" };
  assert.equal(await noteQuota(env, "1613000/SubwayInfoService/getX", "<returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg>", now), true);
  assert.equal(await noteQuota(env, "1613000/SubwayInfoService/getX", "LIMITED_NUMBER_OF_SERVICE", now + 1000), false);   // 1분에 한 번만
  assert.equal(await noteQuota(env, "1613000/BusRouteInfoInqireService/getX", "<resultCode>00</resultCode>", now), false);   // 정상 응답
  const list = await extraChecks(env, now);
  const by = Object.fromEntries(list.map((c) => [c.name, c]));
  assert.equal(by.kr_relay.ok, false);
  assert.match(by.kr_relay.msg, /20분째 소식 없음/);
  assert.equal(by.cron.ok, true);
  assert.equal(by["quota:1613000/SubwayInfoService"].label, "TAGO 지하철 정보 하루 한도");
  assert.equal(by["quota:1613000/SubwayInfoService"].ok, false);
  // 다음 날이면 어제 한도 초과는 안 보임, 중계가 다시 안부하면 정상
  relay = { at: now + 86400000 - 60000 };
  meta.set("cron:last", now + 86400000 - 20 * 60 * 1000);
  const next = Object.fromEntries((await extraChecks(env, now + 86400000)).map((c) => [c.name, c]));
  assert.equal(next.kr_relay.ok, true);
  assert.equal(next.cron.ok, false);   // 20분째 안 돎
  assert.equal(Object.keys(next).some((k) => k.startsWith("quota:")), false);
});

/** node:sqlite 로 만든 D1 흉내 (실제 SQL 을 돌림) */
async function sqliteD1() {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const wrap = (sql, a = []) => ({
    bind: (...b) => wrap(sql, b),
    run: async () => { db.prepare(sql).run(...a); return {}; },
    all: async () => ({ results: db.prepare(sql).all(...a) }),
    first: async () => db.prepare(sql).get(...a) || null,
  });
  return { prepare: (sql) => wrap(sql), batch: async (st) => { for (const x of st) await x.run(); } };
}

test("고장 표시는 두 번 이어서 실패해야 (한 번 실패는 다시 물어 보고, 그래도 실패면 기록만)", async () => {
  const env = { DB: await sqliteD1(), DATA_GO_KR_KEY: "k" };
  const tago = (j) => j.checks.find((x) => x.name === "tago_route");
  let mode = "ok", calls = 0;
  const fetcher = async (u) => {
    if (u.includes("getRouteInfoIem")) { calls++; if (mode === "bad" || (mode === "flaky" && calls % 2 === 1)) return new Response('{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"HTTP_ERROR"}}}'); }
    return new Response('{"resultCode":"00"}');
  };
  await healthCron(env, fetcher, 0);
  assert.equal(tago(await (await handleHealth(env)).json()).ok, true);
  mode = "flaky"; calls = 0;                 // 한 번 실패 → 바로 다시 물어 됨
  await healthCron(env, fetcher, 0);
  let t = tago(await (await handleHealth(env)).json());
  assert.equal(t.ok, true); assert.equal(t.failSince, null);
  mode = "bad";                               // 처음 실패: 아직 정상 표시, 실패 시각만
  await healthCron(env, fetcher, 0);
  t = tago(await (await handleHealth(env)).json());
  assert.equal(t.ok, true); assert.ok(t.failSince > 0); assert.ok(t.msg.length > 0);
  await healthCron(env, fetcher, 0);          // 두 번째 실패: 고장
  assert.equal(tago(await (await handleHealth(env)).json()).ok, false);
  mode = "ok";
  await healthCron(env, fetcher, 0);
  t = tago(await (await handleHealth(env)).json());
  assert.equal(t.ok, true); assert.equal(t.failSince, null);
});

test("한도 초과로 적은 서비스가 다시 정상으로 답하면 그 줄을 지움 (진짜 하루 한도면 자정 전엔 정상 답이 없음)", async () => {
  _resetQuotaMemo();
  const env = { DB: await sqliteD1() };
  const now = Date.UTC(2026, 10, 25, 22, 20);   // 11/26 07:20 KST
  const svc = "1613000/BusLcInfoInqireService/getRouteAcctoBusLcList";
  const names = async (t) => (await extraChecks(env, t)).map((c) => c.name).filter((n) => n.startsWith("quota:"));
  assert.equal(await clearQuota(env, svc, now - 1000), false);   // 표가 아직 없어도 조용히
  _resetQuotaMemo();
  assert.equal(await noteQuota(env, svc, "<errMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</errMsg>", now), true);
  assert.equal(await noteQuota(env, "1613000/BusRouteInfoInqireService/getX", "<errMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</errMsg>", now), true);
  assert.deepEqual((await names(now)).sort(), ["quota:1613000/BusLcInfoInqireService", "quota:1613000/BusRouteInfoInqireService"]);
  // 7분 뒤 버스 위치가 정상으로 옴 → 버스 위치 줄만 지움
  assert.equal(await clearQuota(env, "https://apis.data.go.kr/" + svc + "?cityCode=1", now + 7 * 60000), true);
  assert.equal(await clearQuota(env, svc, now + 7 * 60000 + 1000), false);   // 1분에 한 번만
  assert.deepEqual(await names(now + 8 * 60000), ["quota:1613000/BusRouteInfoInqireService"]);
  // 기관 주소가 아니면 아무것도 안 함
  assert.equal(await clearQuota(env, "https://dapi.kakao.com/v2/local", now + 9 * 60000), false);
});

test("이번 주 노선 바뀜: 웹 자료 manifest 의 routeChanges 를 한 줄로, 한꺼번에 많이 없어지면 확인 필요", async () => {
  const env = (ch) => ({ ASSETS: { fetch: async () => new Response(JSON.stringify({ built: 1000, routeChanges: ch })) } });
  const a = await routeChangesCheck(env({ 서울: { routes: 720, changed: 12, added: 3, removed: 2 }, 부산: { routes: 300, changed: 0, added: 0, removed: 0 } }));
  assert.equal(a.ok, true);
  assert.equal(a.msg, "서울 순서 12·새 3·없어짐 2");
  const b = await routeChangesCheck(env({ 경기: { routes: 3000, changed: 900, added: 2, removed: 3800 } }));
  assert.equal(b.ok, false);
  assert.match(b.msg, /^확인 필요: 경기/);
  assert.equal(await routeChangesCheck(env({})), null);
  assert.equal(await routeChangesCheck({}), null);
});

test("D1 이 막혀도 상태 화면은 열림: 저장소 한도 초과 줄 하나 (예전엔 오류 1101)", async () => {
  const boom = { prepare: () => { throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit"); } };
  const res = await handleHealth({ DB: boom });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.checks[0].name, "d1");
  assert.equal(j.checks[0].ok, false);
  assert.match(j.checks[0].msg, /한도 초과/);
});

test("고장 확인은 중계가 죽고 모든 곳이 실패해도 바깥 요청 한도(50) 안, 요청 한도에 걸린 것은 고장으로 적지 않음", async () => {
  const { healthAll } = await import("../src/index.js");
  const { _reset } = await import("../src/krrelay.js");
  const db = await sqliteD1();
  const env = { DB: db, RELAY_KEY: "r", DATA_GO_KR_KEY: "k", SEOUL_SUBWAY_KEY: "k", VWORLD_KEY: "k", SGIS_KEY: "k", SGIS_SECRET: "k", OPINET_KEY: "k", EX_API_KEY: "k", ITS_API_KEY: "k" };
  await db.prepare("CREATE TABLE kr_relay (id INTEGER PRIMARY KEY, url TEXT NOT NULL, at INTEGER NOT NULL)").run();
  await db.prepare("INSERT INTO kr_relay VALUES (1, ?, ?)").bind("https://a-b.trycloudflare.com", Date.now()).run();
  _reset();
  let n = 0;
  await healthAll(env, null, async () => { n++; return new Response("", { status: 530 }); });
  const rows = async () => (await db.prepare("SELECT name, ok, msg, fail_since FROM api_health").all()).results;
  assert.equal((await rows()).length, CHECKS.length);
  assert.ok(n >= CHECKS.length && n <= 42, `바깥 요청 ${n}번`);
  await db.prepare("DELETE FROM api_health").run();
  _reset();
  await healthAll(env, null, async () => { throw new Error("Too many subrequests by single Worker invocation."); });
  assert.deepEqual(await rows(), []);
  _reset();
});

test("새벽에 오는 지하철이 없다는 답(INFO-200)은 고장이 아님", async () => {
  const c = CHECKS.find((x) => x.name === "seoul_subway");
  const say = (code) => checkOne(c, { SEOUL_SUBWAY_KEY: "k" }, async () => new Response(`{"status":500,"code":"${code}","message":"x"}`));
  assert.equal((await say("INFO-200")).ok, true);
  assert.equal((await say("INFO-100")).ok, false);
});

test("정체 구간이 몇 건뿐이어도 고속도로 소통이 같이 멈췄으면 고장으로 (2026-12-26)", async () => {
  const now = Date.UTC(2026, 11, 26, 12, 32);   // 한국 21:32
  const body = (n, h) => JSON.stringify({ code: "SUCCESS", list: Array(n).fill({ vdsId: "0010VDE00100", stdDate: "20261226", stdHour: h, speed: "30" }) });
  const both = async (flow, jam) => {
    const names = ["ex_flow", "ex_jam"], say = { ex_flow: flow, ex_jam: jam };
    const got = await Promise.all(names.map(async (n) => { const c = CHECKS.find((x) => x.name === n); return [c, await checkOne(c, { EX_API_KEY: "exkey" }, async () => say[n], () => now)]; }));
    return Object.fromEntries(settleDoubts(got).map(([c, r]) => [c.name, r]));
  };
  const R = (b, s = 202) => new Response(b, { status: s });
  const stuck = await both(R(body(5, "1941")), R(body(2, "1942")));   // 실제로 이렇게 왔음
  assert.equal(stuck.ex_flow.ok, false);
  assert.equal(stuck.ex_jam.ok, false);
  assert.equal(stuck.ex_jam.msg, "옛 자료를 계속 줌 (110분 전 것에서 멈춤)");
  assert.equal((await both(R(body(5, "1941")), R(body(0, "")))).ex_jam.ok, false);   // 멈춘 날 빈 답도 믿지 않음
  assert.equal((await both(R(body(50, "2115")), R(body(1, "0800")))).ex_jam.ok, true);   // 소통은 새것: 멈춘 검지기 하나만 남은 것
  assert.equal((await both(R(body(50, "2115")), R(body(0, "")))).ex_jam.ok, true);       // 막히는 곳이 없음
  assert.equal((await both(R(body(5, "1941")), R(body(2, "2120")))).ex_jam.ok, true);    // 정체는 새것
  assert.equal((await both(R("", 502), R(body(2, "1942")))).ex_jam.ok, true);            // 소통을 못 받아 견줄 수 없음
});

test("예약 점검이 정체 구간 고장까지 기록함", async () => {
  const wrote = {};
  const stmt = (sql) => ({ sql, bind: (...a) => ({ a }), run: async () => ({}), all: async () => ({ results: [] }) });
  const env = { EX_API_KEY: "exkey", DB: { prepare: stmt, batch: async (l) => { for (const { a } of l) wrote[a[0]] = a; } } };
  const t = new Date(Date.now() + 9 * 3600000 - 2 * 3600000 - 60000).toISOString().replace(/\D/g, "");
  const r = await healthCron(env, async () => new Response(JSON.stringify({ code: "SUCCESS", list: [{ vdsId: "1", stdDate: t.slice(0, 8), stdHour: t.slice(8, 12), speed: "30" }] }), { status: 202 }), 0);
  assert.deepEqual(r.failed.filter((n) => n.startsWith("ex_")).sort(), ["ex_flow", "ex_jam"]);
  assert.equal(wrote.ex_jam[1], 0);
  assert.match(wrote.ex_jam[2], /^옛 자료를 계속 줌 \(2시간/);
});

test("우리나라 밖 위치 알아보기 (지도가 바다에 멈추지 않게)", async () => {
  const { inKorea } = await import("../site/js/geo.js");
  for (const [a, b] of [[37.57, 126.98], [33.25, 126.56], [37.24, 131.87], [38.6, 128.35]]) assert.ok(inKorea(a, b));
  for (const [a, b] of [[37.42, -122.08], [35.68, 139.69], [0, 0]]) assert.ok(!inKorea(a, b));
});

test("답은 정상인데 옛 자료를 계속 주면 고장으로 (도로공사·국가교통정보센터, 2026-12-25)", async () => {
  const env = { EX_API_KEY: "exkey", ITS_API_KEY: "itskey" }, now = Date.UTC(2026, 11, 25, 13, 20);   // 한국 22:20
  const run = async (name, body) => checkOne(CHECKS.find((c) => c.name === name), env, async () => new Response(typeof body === "string" ? body : JSON.stringify(body)), () => now);
  const ex = (h) => ({ code: "SUCCESS", list: [{ vdsId: "0010VDE00100", stdDate: "20261225", stdHour: h, speed: "90" }] });
  const many = (r) => ({ code: "SUCCESS", list: Array(10).fill(r) });
  assert.equal((await run("ex_flow", ex("2200"))).ok, true);
  assert.equal((await run("ex_jam", ex("0800"))).ok, true);   // 멈춘 검지기 하나만 남은 새벽
  const old = await run("ex_flow", ex("2010"));
  assert.equal(old.ok, false);
  assert.equal(old.msg, "옛 자료를 계속 줌 (2시간 전 것에서 멈춤)");
  assert.equal((await run("ex_jam", many(ex("2130").list[0]))).msg, "옛 자료를 계속 줌 (50분 전 것에서 멈춤)");
  assert.equal((await run("ex_jam", { code: "SUCCESS", list: [] })).ok, true);          // 막히는 곳이 없음
  assert.equal((await run("ex_flow", { code: "SUCCESS", list: [] })).ok, false);        // 전국 소통이 비는 일은 없음
  assert.equal((await run("ex_jam", many({ vdsId: "1", speed: "20" }))).msg, "자료의 측정 시각을 읽지 못함");
  assert.equal((await run("its_flow", { body: { items: [{ linkId: "1", speed: "50", createdDate: "20261225221500" }] } })).ok, true);
  assert.equal((await run("its_flow", { body: { items: [{ linkId: "1", speed: "50", createdDate: "20261225180000" }] } })).ok, false);
  assert.equal(await checkOne(CHECKS.find((c) => c.name === "its_flow"), {}, async () => new Response("")), null);
});
