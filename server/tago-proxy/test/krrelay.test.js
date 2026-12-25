import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { upstreamFetch, handleRelay, relayUrl, _reset } from "../src/krrelay.js";
import tls from "node:tls";
import { X509Certificate } from "node:crypto";
import { MISSING_CA, addMissingCa, handle, allowedTarget, cronOnce, askUpstream, flaky, pack, retry, pacer, limited } from "../../relay/relay.mjs";
import { gunzipSync } from "node:zlib";

/** kr_relay 표 하나만 흉내 내는 D1 */
function fakeDb() {
  let row = null;
  return {
    set(r) { row = r; },
    prepare(sql) {
      const st = {
        args: [],
        bind(...a) { st.args = a; return st; },
        async run() { if (/^INSERT/.test(sql)) row = { url: st.args[0], at: st.args[1] }; return {}; },
        async first() { return row; },
      };
      return st;
    },
  };
}
const KEY = "k".repeat(64);
const DG = "https://apis.data.go.kr/1613000/X/y?serviceKey=s&a=1";

beforeEach(() => _reset());

test("중계가 켜져 있으면 공공데이터포털은 중계로", async () => {
  const db = fakeDb(); db.set({ url: "https://abc-def.trycloudflare.com", at: Date.now() });
  const seen = [];
  const fetcher = async (u, init) => { seen.push([u, init.headers["X-Relay-Key"]]); return new Response("ok", { headers: { "X-Relay-Upstream": "200" } }); };
  const r = await upstreamFetch(DG, {}, { DB: db, RELAY_KEY: KEY }, { fetcher });
  assert.equal(await r.text(), "ok");
  assert.equal(r.headers.get("X-Via"), "kr-relay");
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], "https://abc-def.trycloudflare.com/f?u=" + encodeURIComponent(DG));
  assert.equal(seen[0][1], KEY);
});

test("중계가 실패하면 바로 묻고(이유를 X-Relay-Why 에), 잇달아 3번 실패해야 잠깐 건너뜀", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  const seen = [];
  const fetcher = async (u) => { seen.push(u); if (u.includes("trycloudflare")) throw new Error("down"); return new Response("direct"); };
  const env = { DB: db, RELAY_KEY: KEY };
  const r1 = await upstreamFetch(DG, {}, env, { fetcher });
  assert.equal(await r1.text(), "direct");
  assert.equal(r1.headers.get("X-Via"), "direct");
  assert.match(r1.headers.get("X-Relay-Why"), /^error /);
  await upstreamFetch(DG, {}, env, { fetcher });          // 두 번째 실패: 아직 중계에 물음
  await upstreamFetch(DG, {}, env, { fetcher });          // 세 번째 실패: 이제 잠깐 건너뜀
  const r4 = await upstreamFetch(DG, {}, env, { fetcher });
  assert.equal(r4.headers.get("X-Relay-Why"), "down");
  // 중계 두 번(새 연결로 한 번 더) × 3 + 바로 3, 넷째는 바로만
  assert.deepEqual(seen.map((u) => u.includes("trycloudflare")), [true, true, false, true, true, false, true, true, false, false]);
});

test("중계 자체 오류(X-Relay-Upstream 없음)도 바로 묻기로", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  const fetcher = async (u) => (u.includes("trycloudflare") ? new Response("bad", { status: 502 }) : new Response("direct"));
  assert.equal(await (await upstreamFetch(DG, {}, { DB: db, RELAY_KEY: KEY }, { fetcher })).text(), "direct");
});

test("기관이 낸 오류는 중계 답 그대로", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  const fetcher = async () => new Response("limit", { status: 429, headers: { "X-Relay-Upstream": "429" } });
  const r = await upstreamFetch(DG, {}, { DB: db, RELAY_KEY: KEY }, { fetcher });
  assert.equal(r.status, 429);
});

test("다른 호스트·POST·꺼진 중계(15분 넘게 소식 없음)는 바로", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  const seen = [];
  const fetcher = async (u) => { seen.push(u); return new Response("x"); };
  const env = { DB: db, RELAY_KEY: KEY };
  await upstreamFetch("https://bus.example.kr/a", {}, env, { fetcher });
  await upstreamFetch(DG, { method: "POST" }, env, { fetcher });
  _reset(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() - 16 * 60 * 1000 });
  await upstreamFetch(DG, {}, env, { fetcher });
  assert.ok(seen.every((u) => !u.includes("trycloudflare")));
  assert.equal(await relayUrl({ DB: db }), null);   // 열쇠가 없으면 중계 안 씀
});

test("주소 알리기: 열쇠·주소 모양을 봄, 상태에는 주소를 내보내지 않음", async () => {
  const db = fakeDb();
  const env = { DB: db, RELAY_KEY: KEY };
  const post = (key, url) => handleRelay(new Request("https://t/w/relay/register", { method: "POST", headers: key ? { "X-Relay-Key": key } : {}, body: JSON.stringify({ url }) }), new URL("https://t/w/relay/register"), env);
  assert.equal((await post("wrong", "https://a.trycloudflare.com")).status, 403);
  assert.equal((await post(null, "https://a.trycloudflare.com")).status, 403);
  assert.equal((await post(KEY, "https://evil.example.com")).status, 400);
  assert.equal((await post(KEY, "https://a-b.trycloudflare.com/")).status, 200);
  assert.equal(await relayUrl(env), "https://a-b.trycloudflare.com");
  const st = await (await handleRelay(new Request("https://t/w/relay/status"), new URL("https://t/w/relay/status"), env)).json();
  assert.equal(st.on, true);
  assert.equal(JSON.stringify(st).includes("trycloudflare"), false);
});

test("PC 중계: 열쇠·허락한 호스트만, 기관 답에 X-Relay-Upstream", async () => {
  const req = (u, key) => ({ url: "/f?u=" + encodeURIComponent(u), method: "GET", headers: key ? { "x-relay-key": key } : {} });
  const fetcher = async () => new Response("<ok/>", { status: 200, headers: { "content-type": "application/xml" } });
  assert.equal((await handle(req(DG, "nope"), KEY, fetcher)).status, 403);
  assert.equal((await handle(req("https://evil.example.com/x", KEY), KEY, fetcher)).status, 400);
  assert.equal((await handle(req("http://apis.data.go.kr/x", KEY), KEY, fetcher)).status, 400);
  const ok = await handle(req(DG, KEY), KEY, fetcher);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["X-Relay-Upstream"], "200");
  assert.equal(ok.body.toString(), "<ok/>");
  const fail = await handle(req(DG, KEY), KEY, async () => { throw new Error("x"); });
  assert.equal(fail.status, 424);   // 502 는 Cloudflare 터널이 제 오류 화면으로 바꿔 머리글이 사라짐
  assert.equal(fail.headers["X-Relay-Error"], "connect");
  assert.equal(fail.headers["X-Relay-Upstream"], "0");   // 중계는 살아 있음 (기관 쪽 문제)
  assert.equal(allowedTarget("https://apis.data.go.kr:8443/x"), false);
});

test("중계가 늦으면 4초 뒤 중계에 한 번 더 묻고 빠른 답을 씀", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  let n = 0;
  const fetcher = async (u, init) => {
    const i = n++;
    await new Promise((r, j) => { const t = setTimeout(r, i === 0 ? 2000 : 5); init.signal.addEventListener("abort", () => { clearTimeout(t); j(new Error("abort")); }); });
    return new Response("n" + i, { headers: { "X-Relay-Upstream": "200" } });
  };
  const r = await upstreamFetch(DG, {}, { DB: db, RELAY_KEY: KEY }, { fetcher, hedgeMs: 30, totalMs: 1000 });
  assert.equal(await r.text(), "n1");
  assert.equal(r.headers.get("X-Via"), "kr-relay");
});

test("중계가 기관 오류(X-Relay-Upstream 0)를 내도 중계는 살아 있는 것으로", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  const seen = [];
  const fetcher = async (u) => { seen.push(u); return new Response("x", { status: 504, headers: { "X-Relay-Upstream": "0" } }); };
  const env = { DB: db, RELAY_KEY: KEY };
  assert.equal((await upstreamFetch(DG, {}, env, { fetcher, hedgeMs: 10 })).status, 504);
  await upstreamFetch(DG, {}, env, { fetcher, hedgeMs: 10 });
  assert.ok(seen.every((u) => u.includes("trycloudflare")));   // 바로 묻기로 넘어가지 않음
});

test("기관 접속이 안 되면(424 connect) 이번만 바로 묻고, 중계는 계속 씀", async () => {
  _reset();
  const db = fakeDb();
  db.set({ url: "https://abc-def.trycloudflare.com", at: Date.now() });
  const env = { DB: db, RELAY_KEY: KEY };
  let relayAsked = 0;
  const fetcher = async (u) => {
    if (!u.includes("trycloudflare")) return new Response("direct");
    relayAsked++;
    return new Response("x", { status: 424, headers: { "X-Relay-Upstream": "0", "X-Relay-Error": "connect" } });
  };
  for (let i = 0; i < 6; i++) {
    const r = await upstreamFetch(DG, {}, env, { fetcher, hedgeMs: 10 });
    assert.equal(await r.text(), "direct");
    assert.equal(r.headers.get("X-Relay-Why"), "upstream connect");
  }
  assert.equal(relayAsked, 6);   // 예전엔 세 번 뒤 30초 동안 중계를 건너뜀
  const late = async (u) => { assert.ok(u.includes("trycloudflare")); return new Response("x", { status: 424, headers: { "X-Relay-Upstream": "0", "X-Relay-Error": "timeout" } }); };
  assert.equal((await upstreamFetch(DG, {}, env, { fetcher: late, hedgeMs: 10 })).status, 504);
});

test("제주 버스정보가 빼고 보내는 중간 인증서: Node 가 믿는 루트로 서명됨, 기본 인증서는 그대로 두고 더함", () => {
  const c = new X509Certificate(MISSING_CA);
  const root = tls.rootCertificates.map((p) => new X509Certificate(p)).find((r) => r.subject === c.issuer);
  assert.ok(root && c.verify(root.publicKey) && c.ca);
  assert.ok(new Date(c.validTo) > new Date("2036-01-01"));
  let set = null;
  assert.equal(addMissingCa({ getCACertificates: () => ["a", "b"], setDefaultCACertificates: (v) => { set = v; } }), true);
  assert.deepEqual(set, ["a", "b", MISSING_CA]);
  assert.equal(addMissingCa({}), false);
});

test("중계가 전혀 답이 없으면 504 로 끝냄 (바로 묻기로 더 기다리지 않음)", async () => {
  const db = fakeDb(); db.set({ url: "https://abc.trycloudflare.com", at: Date.now() });
  const seen = [];
  const fetcher = (u, init) => { seen.push(u); return new Promise((r, j) => init.signal.addEventListener("abort", () => j(new Error("abort")))); };
  const env = { DB: db, RELAY_KEY: KEY };
  const r = await upstreamFetch(DG, {}, env, { fetcher, hedgeMs: 10, totalMs: 60 });
  assert.equal(r.status, 504);
  assert.ok(seen.every((u) => u.includes("trycloudflare")));
  const fast = async (u) => { seen.push(u); return new Response("direct"); };
  assert.equal(await (await upstreamFetch(DG, {}, env, { fetcher: fast })).text(), "direct");
});

test("노트북 중계가 타볼까 예약 작업을 부름 (POST /w/cron, X-Cron-Key)", async () => {
  let seen = null;
  const st = await cronOnce("ck", async (u, init) => { seen = { u, init }; return new Response("{}", { status: 200 }); });
  assert.equal(st, 200);
  assert.equal(seen.u, "https://tabolkka.pages.dev/w/cron");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers["X-Cron-Key"], "ck");
  assert.equal(await cronOnce("bad", async () => new Response("forbidden", { status: 403 })), 403);
  assert.equal(await cronOnce("ck", async () => { throw new TypeError("fetch failed"); }), "error");
});

test("브이월드도 국내 중계로 (Cloudflare 에서 막힘), 다른 곳은 안 됨", async () => {
  const { RELAY_HOSTS } = await import("../src/krrelay.js");
  assert.ok(RELAY_HOSTS.has("api.vworld.kr"));
  assert.ok(RELAY_HOSTS.has("bus.jeju.go.kr"));
  assert.ok(RELAY_HOSTS.has("www.utic.go.kr"));   // 제주 버스정보도 Cloudflare 에서 504
  assert.equal(allowedTarget("https://bus.jeju.go.kr/data/schedule/downScheduleExcel?gscheduleId=1"), true);
  assert.equal(allowedTarget("https://api.vworld.kr/req/search?x=1"), true);
  assert.equal(allowedTarget("https://www.utic.go.kr/guide/imsOpenData.do?key=x"), true);   // 도시교통정보센터: 등록한 IP(집)에서만
  assert.equal(allowedTarget("http://www.utic.go.kr/guide/imsOpenData.do?key=x"), false);
  assert.equal(allowedTarget("https://www.opinet.co.kr/api/aroundAll.do"), false);
});

/** 시험용 기관: 차례마다 [지연ms, 본문] (끊기면 abort 오류) */
function slowUpstream(plan, seen = []) {
  return (u, init) => {
    const i = seen.length;
    seen.push(u);
    const [ms, body, status = 200] = plan[Math.min(i, plan.length - 1)];
    return new Promise((r, j) => {
      const t = setTimeout(() => r(new Response(body, { status, headers: { "content-type": "application/json" } })), ms);
      init.signal.addEventListener("abort", () => { clearTimeout(t); j(Object.assign(new Error("abort"), { name: "AbortError" })); });
    });
  };
}
const BAD = '{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"HTTP_ERROR","returnReasonCode":"04"}}}';

test("노트북 중계: 공공데이터포털이 늦으면 하나 더 물어 먼저 온 좋은 답 (HTTP_ERROR 는 건너뜀)", async () => {
  assert.equal(flaky(200, Buffer.from(BAD)), true);
  assert.equal(flaky(200, Buffer.from('{"response":{"header":{"resultCode":"00"}}}')), false);
  assert.equal(flaky(502, Buffer.from("x")), true);
  assert.equal(flaky(200, Buffer.from('{"response":{"header":{"resultCode":99,"resultMsg":"가용한 세션이 존재하지 않습니다. (30/30)"}}}')), true);
  assert.equal(flaky(200, Buffer.from("<header><resultCode>99</resultCode>")), true);
  assert.equal(flaky(200, Buffer.from("<header><resultCode>00</resultCode>")), false);

  // 첫 요청은 늦게 HTTP_ERROR, 둘째는 빨리 정상 → 둘째 답
  let seen = [];
  let r = await askUpstream(DG, {}, slowUpstream([[300, BAD], [5, "ok2"]], seen), { hedgeMs: 20, tries: 3, totalMs: 1000 });
  assert.equal(r.body.toString(), "ok2");
  assert.equal(r.tries, 2);

  // HTTP_ERROR 가 빨리 와도 다음 요청을 바로 보냄
  seen = [];
  r = await askUpstream(DG, {}, slowUpstream([[5, BAD], [5, BAD], [5, "ok3"]], seen), { hedgeMs: 500, tries: 3, totalMs: 1000 });
  assert.equal(r.body.toString(), "ok3");
  assert.equal(seen.length, 3);

  // 모두 탈 나면 마지막 답 그대로 (예전처럼 HTTP_ERROR 를 돌려줌)
  r = await askUpstream(DG, {}, slowUpstream([[5, BAD]]), { hedgeMs: 5, tries: 3, totalMs: 1000 });
  assert.equal(flaky(r.status, r.body), true);
  assert.equal(r.tries, 3);

  // 빠른 정상 답이면 한 번만
  seen = [];
  r = await askUpstream(DG, {}, slowUpstream([[5, "ok"]], seen), { hedgeMs: 200, tries: 3, totalMs: 1000 });
  assert.equal(seen.length, 1);

  // 브이월드는 겹쳐 묻지 않음
  seen = [];
  await askUpstream("https://api.vworld.kr/req/search?x=1", {}, slowUpstream([[60, "v"]], seen), { hedgeMs: 5, tries: 3, totalMs: 1000 });
  assert.equal(seen.length, 1);

  // 아무 답도 없으면 TimeoutError → handle 은 504
  const never = (u, init) => new Promise((_, j) => init.signal.addEventListener("abort", () => j(new Error("abort"))));
  await assert.rejects(askUpstream(DG, {}, never, { hedgeMs: 5, tries: 2, totalMs: 40 }), (e) => e.name === "TimeoutError");
  const req = { url: "/f?u=" + encodeURIComponent(DG), method: "GET", headers: { "x-relay-key": KEY } };
  assert.equal((await handle(req, KEY, never, { hedgeMs: 5, tries: 2, totalMs: 40 })).headers["X-Relay-Error"], "timeout");
  const ok = await handle(req, KEY, slowUpstream([[300, BAD], [5, "fine"]]), { hedgeMs: 20, tries: 3, totalMs: 1000 });
  assert.equal(ok.body.toString(), "fine");
  assert.equal(ok.headers["X-Relay-Tries"], "2");
});

test("D1 이 막혀도 중계 알림은 받고(200), 상태는 오류 없이 답함", async () => {
  const { handleRelay } = await import("../src/krrelay.js");
  const boom = { prepare: () => { throw new Error("D1_ERROR: exceeded daily row read limit"); } };
  const env = { DB: boom, RELAY_KEY: "k" };
  const reg = await handleRelay(new Request("https://x.dev/w/relay/register", { method: "POST", headers: { "X-Relay-Key": "k" }, body: JSON.stringify({ url: "https://abc-def.trycloudflare.com" }) }), new URL("https://x.dev/w/relay/register"), env);
  assert.equal(reg.status, 200);
  const st = await handleRelay(new Request("https://x.dev/w/relay/status"), new URL("https://x.dev/w/relay/status"), env);
  assert.equal(st.status, 200);
});

test("중계: 국가교통정보센터는 웹·앱이 쓰는 길(9443)만", () => {
  assert.equal(allowedTarget("https://openapi.its.go.kr:9443/cctvInfo?apiKey=x"), true);
  assert.equal(allowedTarget("https://openapi.its.go.kr:9443/eventInfo?apiKey=x"), true);
  assert.equal(allowedTarget("https://openapi.its.go.kr:9443/trafficInfo?apiKey=x"), true);
  assert.equal(allowedTarget("https://openapi.its.go.kr:9443/other?apiKey=x"), false);
  assert.equal(allowedTarget("https://openapi.its.go.kr/cctvInfo"), false);
  assert.equal(allowedTarget("http://openapi.its.go.kr:9443/cctvInfo"), false);
  assert.equal(allowedTarget("https://apis.data.go.kr:9443/1613000/x"), false);
});

test("중계: UTIC 신호 계획은 http 이 길만", () => {
  assert.equal(allowedTarget("http://tsihub.utic.go.kr/tsi/api/PlanCrossRoadInfoService/getPlanCROPInfo?serviceKey=x"), true);
  assert.equal(allowedTarget("https://tsihub.utic.go.kr/tsi/api/PlanCrossRoadInfoService/getPlanCROPInfo"), false);
  assert.equal(allowedTarget("http://tsihub.utic.go.kr/tsi/admin"), false);
  assert.equal(allowedTarget("http://tsihub.utic.go.kr:8080/tsi/api/PlanCrossRoadInfoService/x"), false);
  assert.equal(allowedTarget("http://www.utic.go.kr/guide/imsOpenData.do"), false);
});

test("중계 /itsflow: 국가교통정보센터 소통을 칸만 받아 2분 저장, 고속도로는 받아 둔 칸에서, 열쇠·주소 확인", async () => {
  const { compactItsFlow, _resetFlow, _ageFlow } = await import("../../relay/relay.mjs");
  const { itsFlowUrl } = await import("../src/proxy.js");
  _resetFlow();
  const body = JSON.stringify({ header: { resultCode: 0 }, body: { items: [
    { roadName: "경부고속도로", roadDrcType: "1", linkNo: "1", linkId: "1220012300", startNodeId: "1", endNodeId: "2", speed: "87.4", travelTime: "10", createdDate: "20261218140500" },
    { roadName: "중앙로", linkId: "2000000001", speed: "30", createdDate: "20261218140500" },
    { roadName: "서울외곽순환고속도로", linkId: 1230000001, speed: 22, createdDate: "20261218140500" },
  ] } });
  assert.deepEqual(compactItsFlow(body), { t: "202612181405", s: { 1220012300: 87, 1230000001: 22 } });
  const u = itsFlowUrl("abc");
  assert.ok(u.startsWith("https://openapi.its.go.kr:9443/trafficInfo?") && u.includes("type=all"));
  assert.equal(itsFlowUrl(""), null);
  const { _setRoadIds, parseRoadIds, tileTarget } = await import("../../relay/relay.mjs");
  const ids = parseRoadIds("254_71\t2000000001\n255_71\t9\n256_71\t8\n");
  _setRoadIds(ids);
  const box = new URL(tileTarget(u, "254_71")).searchParams;
  assert.deepEqual(["minX", "maxX", "minY", "maxY", "apiKey"].map((k) => box.get(k)), ["127", "127.5", "35.5", "36", "abc"]);
  const asked = [];
  const fetcher = async (x) => { asked.push(new URL(x).searchParams.get("minX")); return new Response(body, { status: 200 }); };
  const req = (target, key, tile) => ({ url: "/itsflow?u=" + encodeURIComponent(target) + (tile ? "&tile=" + tile : ""), method: "GET", headers: key ? { "x-relay-key": key } : {} });
  const T = "254_71", hw = { 1220012300: 87, 1230000001: 22 };
  const get = async (f, tile) => JSON.parse((await handle(req(u, KEY, tile), KEY, f)).body);
  assert.equal((await handle(req(u, "nope", T), KEY, fetcher)).status, 403);
  assert.equal((await handle(req("https://openapi.its.go.kr:9443/cctvInfo?x=1", KEY, T), KEY, fetcher)).status, 400);
  assert.equal((await handle(req("https://evil.example.com/trafficInfo", KEY, T), KEY, fetcher)).status, 400);
  // 고속도로 전국은 새로 받지 않고 받아 둔 칸에서만
  assert.deepEqual(await get(fetcher), { t: null, s: {} });
  assert.equal(asked.length, 0);
  const [a, b] = await Promise.all([get(fetcher, T), get(fetcher, T)]);
  assert.deepEqual(a, { t: "202612181405", s: { 2000000001: 30 }, h: hw });
  assert.deepEqual(b, a);
  await get(fetcher, T);
  assert.deepEqual(asked, ["127"]);   // 같이 온 요청·2분 안 요청은 한 번만, 그 칸만 받음
  assert.deepEqual((await get(fetcher)).s, hw);
  // 도로가 없는 칸은 묻지 않음
  assert.deepEqual((await get(fetcher, "250_60")).s, {});
  assert.equal(asked.length, 1);
  // 2분 지난 것은 바로 주고 뒤에서 새로 받음
  _ageFlow(3 * 60 * 1000);
  let release;
  const slow = async () => { asked.push("slow"); await new Promise((r) => { release = r; }); return new Response(body.replace("87.4", "40.2"), { status: 200 }); };
  assert.equal((await get(slow, T)).h[1220012300], 87);
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await get(fetcher, T)).h[1220012300], 40);
  assert.equal(asked.length, 2);
  // 10분 넘게 묵었으면 기다렸다 새것 (웹·앱이 20분 넘은 색을 버려 한동안 안 본 지역이 비어 보였음, 2026-12-23). 새로 못 받으면 받아 둔 것
  _ageFlow(12 * 60 * 1000);
  assert.equal((await get(async () => new Response("x", { status: 500 }), T)).h[1220012300], 40);
  assert.equal((await get(fetcher, T)).h[1220012300], 87);
  assert.equal(asked.length, 3);
  // 30분 넘게 묵었으면 고속도로 모음에서 빼고, 칸은 기다렸다 새것
  _ageFlow(40 * 60 * 1000);
  assert.deepEqual((await get(fetcher)).s, {});
  assert.equal((await get(fetcher, T)).h[1220012300], 87);
  // 받아 둔 게 없고 실패하면 502, 그다음 물음은 다시 받음
  _resetFlow(); _setRoadIds(ids);
  assert.equal((await handle(req(u, KEY, T), KEY, async () => new Response("x", { status: 500 }))).status, 502);
  assert.equal((await get(fetcher, T)).h[1220012300], 87);
  // 한 번에 두 칸까지만 받음
  _resetFlow(); _setRoadIds(ids);
  let now = 0, most = 0;
  const count = async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 10)); now--; return new Response(body, { status: 200 }); };
  await Promise.all(["254_71", "255_71", "256_71"].map((t) => get(count, t)));
  assert.equal(most, 2);
  _resetFlow();
});

test("중계 /itsflow?tile=: 국도·지방도 링크 목록에 든 링크만 칸별로, 고속도로 답은 그대로", async () => {
  const { compactItsFlow, parseRoadIds, _setRoadIds, _resetFlow } = await import("../../relay/relay.mjs");
  const ids = parseRoadIds("254_71\t2000000001,2000000002\n253_70\t3000000001\nbad\t1\n");
  assert.equal(ids.size, 3);
  assert.equal(ids.get("3000000001"), "253_70");
  const body = JSON.stringify({ body: { items: [
    { roadName: "경부고속도로", linkId: "1220012300", speed: "87.4", createdDate: "20261221110000" },
    { roadName: "호남로", linkId: "2000000001", speed: "52.6", createdDate: "20261221110000" },
    { roadName: "모악로", linkId: "3000000001", speed: "18", createdDate: "20261221110000" },
    { roadName: "우림로", linkId: "4000000001", speed: "30", createdDate: "20261221110000" },
  ] } });
  assert.deepEqual(compactItsFlow(body, ids), { t: "202612211100", s: { 1220012300: 87 }, r: { "254_71": { 2000000001: 53 }, "253_70": { 3000000001: 18 } } });
  assert.deepEqual(compactItsFlow(body), { t: "202612211100", s: { 1220012300: 87 } });
  _resetFlow();
  _setRoadIds(ids);
  const u = (await import("../src/proxy.js")).itsFlowUrl("abc");
  const fetcher = async () => new Response(body, { status: 200 });
  const req = (q) => ({ url: "/itsflow?u=" + encodeURIComponent(u) + q, method: "GET", headers: { "x-relay-key": KEY } });
  const t = await handle(req("&tile=254_71"), KEY, fetcher);
  assert.equal(t.status, 200);
  assert.deepEqual(JSON.parse(t.body), { t: "202612211100", s: { 2000000001: 53 }, h: { 1220012300: 87 } });
  assert.deepEqual(JSON.parse((await handle(req("&tile=255_72"), KEY, fetcher)).body).s, {});
  assert.deepEqual(JSON.parse((await handle(req(""), KEY, fetcher)).body), { t: "202612211100", s: { 1220012300: 87 } });   // 칸 없으면 예전처럼 고속도로만 (r 은 안 보냄)
  assert.equal((await handle(req("&tile=../x"), KEY, fetcher)).status, 400);
  // 시내 도로(시군도)는 따로 물을 때만
  _resetFlow();
  _setRoadIds(parseRoadIds("254_71\t4000000001\n", "c", parseRoadIds("254_71\t2000000001\n")));
  assert.deepEqual(JSON.parse((await handle(req("&tile=254_71"), KEY, fetcher)).body).s, { 2000000001: 53 });
  assert.deepEqual(JSON.parse((await handle(req("&tile=254_71&city=1"), KEY, fetcher)).body), { t: "202612211100", s: { 4000000001: 30 } });
  _resetFlow();
});

test("중계 답 압축: gzip 을 받고 1KB 넘으면 압축, 작은 답·이미 압축된 답·gzip 못 받는 쪽은 그대로", () => {
  const big = JSON.stringify({ body: { items: Array.from({ length: 200 }, (_, i) => ({ bizesNm: "가게" + i, lat: 37.5, lon: 127 })) } });
  const out = pack("gzip, br", { status: 200, headers: { "Content-Type": "application/json" }, body: big });
  assert.equal(out.headers["Content-Encoding"], "gzip");
  assert.equal(out.headers["Content-Type"], "application/json");
  assert.equal(gunzipSync(out.body).toString(), big);
  assert.ok(out.packed[1] < out.packed[0] / 5);
  assert.equal(pack("gzip", { status: 200, headers: {}, body: "ok" }).headers["Content-Encoding"], undefined);
  assert.equal(pack("br", { status: 200, headers: {}, body: big }).body, big);
  assert.equal(pack(undefined, { status: 200, headers: {}, body: big }).body, big);
  const pre = pack("gzip", { status: 200, headers: { "content-encoding": "br" }, body: big });
  assert.equal(pre.body, big);
  const buf = pack("gzip", { status: 200, headers: {}, body: Buffer.from(big) });
  assert.equal(gunzipSync(buf.body).toString(), big);
});

test("중계: 새 터널 주소 알림이 실패하면 몇 번 더 (될 때 멈춤, 끝내 안 되면 false)", async () => {
  const waits = [];
  const wait = async (ms) => { waits.push(ms); };
  let n = 0;
  assert.equal(await retry(async () => ++n >= 3, 4, 15000, wait), true);
  assert.equal(n, 3);
  assert.deepEqual(waits, [15000, 15000]);
  n = 0; waits.length = 0;
  assert.equal(await retry(async () => { n++; return false; }, 4, 15000, wait), false);
  assert.equal(n, 4);
  assert.equal(waits.length, 3);
});

test("터널 주소가 두 조각으로 나뉘어 와도 알아봄 (잘린 주소·cloudflared 쪽 주소는 안 씀)", async () => {
  const { tunnelFinder } = await import("../../relay/relay.mjs");
  const find = tunnelFinder();
  assert.equal(find("INF Requesting new quick Tunnel on trycloudflare.com...\n"), null);
  assert.equal(find("INF |  https://source-equip"), null);
  assert.equal(find("ment-has.trycloudflare.com"), null);          // 아직 더 올 수 있음
  assert.equal(find("   |\n"), "https://source-equipment-has.trycloudflare.com");
  assert.equal(find("INF Registered tunnel connection\n"), "https://source-equipment-has.trycloudflare.com");
  assert.equal(tunnelFinder()('failed: Post "https://api.trycloudflare.com/tunnel": timeout\n'), null);
});

test("중계 고속도로 모음: 받은 지 10분 넘은 칸은 섞지 않음 (시각을 하나만 주므로)", async () => {
  const { flowHighways } = await import("../../relay/relay.mjs");
  const now = 1e12, tile = (min, t, h) => ({ at: now - min * 60000, out: { t, s: {}, h } });
  const got = flowHighways(now, new Map([["a", tile(11, "202612220900", { 1: 50 })], ["b", tile(2, "202612220925", { 2: 80 })], ["c", tile(8, "202612220918", { 2: 60, 3: 90 })]]));
  assert.deepEqual(got, { t: "202612220925", s: { 2: 80, 3: 90 } });
  assert.deepEqual(flowHighways(now, new Map([["a", tile(11, "x", { 1: 50 })]])), { t: null, s: {} });
});

test("D1 에 적히지 않으면 이유를 답하고, 오래된 줄만 있어도 임시 저장의 주소를 씀", async () => {
  const db = fakeDb(); db.set({ url: "https://old.trycloudflare.com", at: Date.now() - 9 * 3600 * 1000 });
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => { const st = prepare(sql); if (/^INSERT/.test(sql)) st.run = async () => { throw new Error("D1_ERROR: full"); }; return st; };
  const box = new Map(), before = globalThis.caches;
  globalThis.caches = { default: { match: async (r) => box.get(r.url)?.clone(), put: async (r, v) => { box.set(r.url, v); } } };
  try {
    const env = { DB: db, RELAY_KEY: KEY }, url = new URL("https://t/w/relay/register");
    const r = await handleRelay(new Request(url, { method: "POST", headers: { "X-Relay-Key": KEY }, body: '{"url":"https://new.trycloudflare.com"}' }), url, env);
    assert.deepEqual(await r.json(), { ok: true, saved: false, why: "D1_ERROR: full" });
    _reset();   // 다른 서버 실행 단위
    assert.equal(await relayUrl(env), "https://new.trycloudflare.com");
    const s = new URL("https://t/w/relay/status");
    assert.equal((await (await handleRelay(new Request(s), s, env)).json()).on, true);
  } finally { globalThis.caches = before; }
});

test("새 터널 주소가 DNS 에 늦게 올라와도 다시 띄우지 않고 기다림", async () => {
  const { waitOpen } = await import("../../relay/relay.mjs");
  let t = 0, asked = 0, health = 0;
  const o = { now: () => t, wait: async (ms) => { t += ms; }, resolves: async () => { asked++; if (t < 600000) throw new Error("ENOTFOUND"); return true; }, healthy: async () => { health++; return t >= 620000; } };
  assert.equal(await waitOpen("a.trycloudflare.com", o), true);
  assert.equal(t, 620000);
  assert.equal(asked, 61, "한 번 찾은 뒤에는 다시 묻지 않음");
  assert.equal(health, 3, "주소가 생기기 전에는 /health 를 묻지 않음");
  t = 0;
  assert.equal(await waitOpen("a", { ...o, resolves: async () => false, maxMs: 60000 }), false);
  assert.equal(await waitOpen("a", { ...o, stop: () => true }), false);
});

// 2026-12-24 전국 점검: 버스 위치는 초당 한도를 한 번 넘기면 60초 동안 전국이 막힘
test("버스 위치 한 줄로 세우기: 간격을 지키고, 같은 주소는 나눠 쓰고, 막히면 쉼", async () => {
  let t = 0;
  const sent = [], opts = { gapMs: 300, maxWaitMs: 1000, retryMs: 1000, blockMs: 60000 };
  // 시계는 기다린 만큼만 감 (기다림이 짧은 것부터 깨움)
  const sleepers = [];
  const io = { now: () => t, wait: (ms) => new Promise((r) => { sleepers.push([t + ms, r]); }) };
  const settle = () => new Promise((r) => setImmediate(r));
  const run = async () => { for (;;) { await settle(); if (!sleepers.length) return; sleepers.sort((a, b) => a[0] - b[0]); const [at, r] = sleepers.shift(); t = Math.max(t, at); r(); } };
  const good = { status: 200, body: Buffer.from("ok") }, bad = { status: 429, body: Buffer.from("x") };
  let reply = () => good;
  const p = pacer(opts, io), ask = (k) => p(k, async () => { sent.push([k, t]); return reply(); });

  let got = Promise.all(["a", "b", "a", "c", "d", "e"].map(ask));
  await run();
  assert.deepEqual(sent, [["a", 0], ["b", 300], ["c", 600], ["d", 900]]);   // a 는 한 번만, e 는 줄이 1초보다 길어 바로 busy
  assert.deepEqual((await got).map((r) => r.status), [200, 200, 200, 200, 200, 429]);

  // 한 번만 거절되면 1초 뒤 다시 물어 받음
  t = 5000; sent.length = 0;
  let n = 0; reply = () => (n++ ? good : bad);
  got = ask("a"); await run();
  assert.equal((await got).status, 200);
  assert.deepEqual(sent, [["a", 5000], ["a", 6000]]);

  // 또 거절되면 처음 거절된 때부터 60초 동안 묻지 않음
  t = 10000; sent.length = 0; reply = () => bad;
  got = ask("a"); await run();
  assert.equal((await got).status, 429);
  t = 69000; got = ask("b"); await run();
  assert.equal((await got).status, 429);
  assert.equal(sent.length, 2);
  reply = () => good; t = 70001; got = ask("b"); await run();
  assert.equal((await got).status, 200);
});

test("초당 한도 답인지", () => {
  assert.equal(limited(200, Buffer.from("<returnReasonCode>23</returnReasonCode>")), true);
  assert.equal(limited(429, Buffer.from("")), true);
  assert.equal(limited(200, Buffer.from("<resultCode>00</resultCode>")), false);
});

test("버스 위치 겹쳐 묻기도 간격을 지킴", async () => {
  const sent = [], u = "https://apis.data.go.kr/1613000/BusLcInfoInqireService/x?routeId=";
  const slow = slowUpstream([[400, "늦음"]], []);
  const fetcher = (t, i) => { sent.push(Date.now()); return slow(t, i); };
  const req = (id) => ({ method: "GET", url: "/f?u=" + encodeURIComponent(u + id), headers: { "x-relay-key": KEY } });
  const rs = await Promise.all(["1", "2", "3"].map((id) => handle(req(id), KEY, fetcher, { hedgeMs: 50, tries: 2, totalMs: 5000 })));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
  assert.ok(sent.length > 3);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i] - sent[i - 1] >= 270, `${sent[i] - sent[i - 1]}ms`);
});

test("중계: 가장 새 링크보다 20분 넘게 뒤처진 링크와 미래 시각은 빼고 줄임 (2026-12-25)", async () => {
  const { compactItsFlow } = await import("../../relay/relay.mjs");
  const now = Date.UTC(2026, 11, 25, 13, 20);   // 한국 22:20
  const it = (id, h, speed) => ({ roadName: "경부고속도로", linkId: id, speed, createdDate: "20261225" + h + "00" });
  const f = (items) => compactItsFlow(JSON.stringify({ body: { items } }), null, now);
  assert.deepEqual(f([it("1", "1000", "15"), it("2", "2215", "90"), it("3", "2156", "80"), it("4", "2359", "5")]), { t: "202612252215", s: { 2: 90, 3: 80 } });
  assert.deepEqual(f([it("1", "1000", "15"), it("2", "1005", "20")]), { t: "202612251005", s: { 1: 15, 2: 20 } });   // 모두 늦으면 시각으로 화면이 판단
});
