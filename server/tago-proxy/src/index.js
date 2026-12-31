// TagoHub 공공데이터 중계 서버 (Cloudflare Workers, 무료 요금제로 운영).
// - 공공데이터포털 키를 앱 대신 서버(비밀 값 DATA_GO_KR_KEY)에 둠 → 앱을 뜯어봐도 키가 없음
// - 같은 요청은 잠시 저장해 두고 나눠 줌 → 모든 사용자가 키 하나를 같이 써도 호출이 덜 나감
// - 앱은 X-TagoHub-Token 헤더(비밀 값 APP_TOKEN)를 보내야 함 → 아무나 이 서버를 키 대신 쓰지 못하게
import { liveSources, shapeLive } from "./liveinfo.js";
import { RELAY_ONLY, cacheKey, cacheable, lastTtl, lastKey, relayOff, fillKeys, hideKeys, safeError, HOST_KEYS, hostTarget, ttlFor, upstreamPath, upstreamUrl, webRequest, exWebRequest, exUrl, exFlowCompact, itsFlowUrl, seoulWebRequest, seoulArrivalUrl, seoulPositionRequest, seoulPositionUrl, kacWebRequest, ovWebRequest, cctvRows, cctvFreshRequest, pickCctvUrl, itsEventRequest, itsEvents, mergeEvents, uticRequest, uticEvents, uticRisks, sigPlanUrl, sigPlanRows, SIGNAL_OPS, hrfcoRequests, damMerge, riverMerge, encodeKey, signalWebRequest, busWebRequest, icnWebRequest, klidWebRequest, tsbisWebRequest } from "./proxy.js";
import { handleLog, handleWebLog, handleSegs, handleEdges, hitsFromBusLc, prevStore } from "./log.js";
import { handleShape, shapeCron } from "./shape.js";
import { recordGps, gpsInfo } from "./gps.js";
import { storeKey, getStored, putStored, DAY_MS } from "./tagostore.js";
import { handleSeoulTraffic } from "./seoultraffic.js";
import { handlePub } from "./pubgeo.js";
import { handleAiPlace } from "./aisearch.js";
import { noteInterest, pollCron, pollStatus } from "./poll.js";
import { handleJeonjuTime, handleBusTime } from "./timetable.js";
import { handleReport } from "./report.js";
import { handleEdits } from "./edits.js";
import { handleTimefix } from "./timefix.js";
import { handleNotices } from "./notices.js";
import { handlePhrases } from "./phrases.js";
import { handleCandidates, newsDue, newsCron } from "./newsalert.js";
import { handleAuth } from "./auth.js";
import { GLOBAL_LIMIT, cleanHits } from "./globallimit.js";
import { coverageStep, handleCoverage } from "./coverage.js";
import { handleAppShape } from "./appshape.js";
import { healthCron, healthDue, handleHealth, noteQuota, clearQuota, isQuotaBody, isPerSecondBody, PER_SECOND_RETRIES, perSecondWait } from "./health.js";
import { noteUse, useReport } from "./usage.js";
import { upstreamFetch, handleRelay, relayUrl } from "./krrelay.js";
import { countingDb, flushReads, roomToWrite } from "./d1count.js";
import { soonFile } from "./soon.js";

/** 서버 코드가 받는 길 (나머지는 화면·자료 파일). pages/_routes.json 과 같음 */
export const API_PREFIXES = ["/health", "/w/", "/log/", "/appshape/", "/h/", "/dg/"];
export const isApiPath = (p) => API_PREFIXES.some((x) => (x.endsWith("/") ? p.startsWith(x) : p === x));

/**
 * 예약 작업 한 번 (1분에 한 번 부름). 마지막 고장 확인이 29분 넘게 지났으면 그 번엔 자료 제공처 고장 확인만 (src/health.js):
 * 한 번 실행의 외부 요청 수 한도(50번)를 다른 작업과 나누지 않게.
 * 그 밖에는 관심 노선 버스 위치 모으기(정류장 시간표, src/poll.js) → 노선 모양 하나 만들기(src/shape.js).
 * 부르는 곳: 집 노트북 국내 중계가 1분마다(server/relay/relay.mjs, CRON_KEY 있을 때), 예비로 GitHub Actions(.github/workflows/server-cron.yml, 실제로는 몇 시간에 한 번꼴)
 */
export async function runCron(env, now = Date.now(), { fetcher = fetch } = {}) {
  // 예약 작업의 바깥 요청은 모두 실제 요청처럼 국내 중계를 거침 (공공데이터포털은 Cloudflare 에서 바로 물으면 매달리거나 막힘).
  // upstreamFetch 는 apis.data.go.kr 만 중계로 보내고 나머지는 바로 물음
  const viaRelay = fetcher === fetch ? (u, i) => upstreamFetch(u, i || {}, env) : fetcher;
  if (env.DB && Math.floor(now / 60000) % 10 === 0) await cleanHits(env.DB, now);
  if (await healthDue(env, now).catch(() => false)) return { health: await healthAll(env, fetcher === fetch ? null : fetcher).catch(() => null) != null };
  // 뉴스 공지 후보 → 관리자 텔레그램 알림 (src/newsalert.js, 30분에 한 번, 그 번엔 이것만: 바깥 요청 15번 남짓)
  if (await newsDue(env, now).catch(() => false)) return { news: await newsCron(env, fetcher, now).catch((e) => ({ error: safeError(e) })) };
  // 버스 위치 모으기·노선 모양 만들기도 중계를 거침: 바로 물어서 실패가 성공보다 많았음 (2026-11-23 bad 250, hits 240)
  await pollCron(env, viaRelay).catch(() => null);
  await shapeCron(env, viaRelay).catch(() => null);
  // 시도별 자료 점검: 국도·지방도 소통 한 칸 (src/coverage.js, 바깥 요청 1번)
  const cov = await coverageStep(env, async (t) => {
    const r = await roadFlowWeb(new URL("https://x/w/its/roadflow?tile=" + t), env, { waitUntil: (p) => p && p.catch && p.catch(() => 0) });
    if (!r.ok) return null;
    return { s: (await r.json()).s, pending: r.headers.get("X-Relay-Pending") === "1" };
  }, now).catch(() => null);
  return { poll: true, shape: true, cov };
}

/**
 * 고장 확인 (src/health.js): 바깥 요청 수를 세어 한 번 불릴 때의 한도(50) 안에 들게 함.
 * 예전엔 중계가 느리면 한 곳에 최대 5번(중계 2 + 바로 3), 다시 물어 10번까지 물어 16곳이 한도를 넘었고,
 * 멀쩡한 8곳이 "Too many subrequests" 로 고장처럼 적혔음 (2026-12-25 00:55)
 */
export async function healthAll(env, fake = null, base = fetch) {
  if (fake) return healthCron(env, fake);
  let used = 0;
  const count = (u, i) => { used++; return base(u, i); };
  await relayUrl(env).catch(() => null);   // 중계 주소를 미리 한 번만 찾음 (안 그러면 곳마다 저장소를 따로 물음)
  return healthCron(env, (u, i) => upstreamFetch(u, i || {}, env, { fetcher: count, tries: 1, directTries: 1 }), 2000, () => used);
}

/** 두 글자가 같은지 (걸린 시간으로 맞힐 수 없게 끝까지 비교) */
function sameText(a, b) {
  a = String(a || ""); b = String(b || "");
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0 && a.length > 0;
}

export default {
  async fetch(request, env, ctx) {
    // D1 읽은 줄 수 세기 (src/d1count.js → /w/health "서버 저장소 오늘 읽기")
    const rawDb = env && env.DB;
    if (rawDb && !rawDb.__counted) env = { ...env, DB: countingDb(rawDb) };
    // 우리 점검 도구(tools/arrival_check.mjs)가 묻는 버스 위치는 운행 기록에 쌓지 않음: 저장소 하루 쓰기 한도를 다 썼음 (2026-12-22)
    if (request.headers.get("X-TagoHub-Check")) env = { ...env, NO_LOG: true };
    // Pages 에는 Rate Limiting 바인딩이 없음 → 메모리 + 저장소(D1)로 셈 (src/memlimit.js, globallimit.js)
    if (env && !env.WEB_LIMIT) env = { ...env, WEB_LIMIT: GLOBAL_LIMIT(env.DB) };
    try {
      return await route(request, env, ctx);
    } catch (e) {
      // 처리 못 한 오류도 JSON 으로 (D1 하루 한도 초과처럼 저장소가 막힐 때 Cloudflare 오류 1101 화면 대신, 2026-12-02)
      const why = String((e && e.message) || e).slice(0, 160);
      return new Response(JSON.stringify({ error: /D1|limit|exceeded|SQLITE/i.test(why) ? "storage" : "server", detail: why }),
        { status: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
    } finally {
      if (rawDb && ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(flushReads(rawDb).catch(() => 0));
    }
  },
};

async function route(request, env, ctx) {
  {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    const soon = await soonFile(url, env);   // 곧 여는 길 (src/soon.js)
    if (soon) return soon;
    if (url.pathname.startsWith("/w/")) return web(request, url, env, ctx);
    if (!env.APP_TOKEN || request.headers.get("X-TagoHub-Token") !== env.APP_TOKEN) {
      return new Response("forbidden", { status: 403 });
    }
    // 앱 공통 토큰은 APK 안에 있어 뽑아낼 수 있음 (2026-12-21 진단) → 토큰이 맞아도 주소(IP)마다 분당 한도
    if (env.WEB_LIMIT) {
      const { success } = await env.WEB_LIMIT.limit({ key: "app:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return new Response("too many requests", { status: 429, headers: { "Retry-After": "60" } });
    }
    if (url.pathname.startsWith("/log/")) {
      // 기록 올리기는 더 작은 한도 (누가 토큰을 뽑아 가짜 운행 기록을 쏟아 넣지 못하게, src/memlimit.js)
      if (request.method === "POST" && env.WEB_LIMIT && !(await env.WEB_LIMIT.limit({ key: "log:" + (request.headers.get("CF-Connecting-IP") || "unknown") })).success) {
        return new Response("too many requests", { status: 429, headers: { "Retry-After": "60" } });
      }
      return handleLog(request, url, env, ctx);
    }
    // 앱이 만든 노선 모양 나눠 쓰기 (src/appshape.js)
    if (url.pathname.startsWith("/appshape/")) return handleAppShape(request, url, env);
    if (request.method !== "GET") return new Response("GET only", { status: 405 });
    if (url.pathname.startsWith("/h/")) return relay(request, url, env, ctx);
    const path = upstreamPath(url.pathname);
    if (!path) return new Response("not allowed", { status: 404 });
    if (!env.DATA_GO_KR_KEY) return new Response("server key missing", { status: 500 });

    return dataGo(path, url.search, request.headers.get("Accept"), env, ctx, {}, "app");
  }
}

/** 묶어 묻기 (/w/batch): 한 번에 이만큼까지. 하나가 바깥에 2~4번(저장소 확인·중계·저장) 물어서 한 요청의 바깥 요청 한도(50) 안에 들게 */
export const BATCH_MAX = 8;
/** 묶어 물어도 되는 길: 버스 도착·위치(/w/bus/·/w/tsbis/)와 공공데이터포털(/w/dg/) GET 만 */
export const batchable = (p) => typeof p === "string" && /^\/w\/(bus|dg|tsbis)\/[^?#]*(\?[^#]*)?$/.test(p) && !p.includes("..");
/**
 * 웹 묶어 묻기 (/w/batch?p=/w/bus/…&p=/w/dg/…, 화면 core.js getText): 지도에 보이는 노선 40개 버스 위치를 15초마다 하나씩 물어
 * 대전 지도를 가만히 둬도 20초에 52번 요청했음 (2026-12-10). 같은 서버 길을 안에서 차례로 불러 [{s: 상태, t: 글}] 로 돌려줌.
 * 하나하나는 따로 물을 때와 똑같이 처리(주소마다 분당 한도·저장 포함). 안에서 예외가 나면 s: 0 (화면이 그것만 따로 다시 물음)
 */
async function webBatch(request, url, env, ctx) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...WEB_HEADERS };
  const ps = url.searchParams.getAll("p");
  if (!ps.length || ps.length > BATCH_MAX || !ps.every(batchable)) return new Response(JSON.stringify({ message: "bad" }), { status: 400, headers });
  const out = await Promise.all(ps.map(async (p) => {
    try {
      const sub = new Request(url.origin + p, { headers: request.headers });
      const res = await web(sub, new URL(sub.url), env, ctx);
      // o: 국내 중계가 꺼져 바로 물었음, a: 지난 자료(몇 초 전) — 웹 core.js 가 안내 문구에 씀
      const x = { s: res.status, t: await res.text() };
      if (relayOff(res)) x.o = 1;
      if (res.headers.get("X-Cache") === "STALE") x.a = +res.headers.get("X-Stale-Age") || 0;
      return x;
    } catch (e) {
      return { s: 0, t: "" };
    }
  }));
  return new Response(JSON.stringify(out), { headers });
}

const WEB_HEADERS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type, X-TagoHub-Admin, Authorization" };

/** 웹 버전: 토큰 없이 실시간 버스 도착·위치만 (proxy.js webRequest), 주소(IP)마다 분당 요청 수 제한 */
async function web(request, url, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: WEB_HEADERS });
  // 예약 작업 (GitHub Actions 가 1분마다, 비밀 값 CRON_KEY). 끝날 때까지 기다렸다 답함
  if (url.pathname === "/w/cron") {
    if (request.method !== "POST" || !sameText(request.headers.get("X-Cron-Key"), env.CRON_KEY)) return new Response("forbidden", { status: 403 });
    const r = await runCron(env).catch((e) => ({ error: String(e && e.message || e) }));
    return new Response(JSON.stringify(r), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  // 국내 중계(집 노트북)가 지금 주소를 알림·켜져 있는지 (src/krrelay.js)
  if (url.pathname.startsWith("/w/relay/")) return handleRelay(request, url, env);
  // 앱 제보 (POST, 주소마다 분당 요청 수 제한을 같이 씀) — src/report.js
  if (url.pathname === "/w/report") {
    if (env.WEB_LIMIT) {
      const { success } = await env.WEB_LIMIT.limit({ key: "report:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
    }
    return handleReport(request, env, ctx);
  }
  // 지도 고치기 (노선 모양·정류장·역 위치, src/edits.js). 저장(POST)은 주소마다 분당 제한
  // 아이디 회원 (src/auth.js)
  if (url.pathname.startsWith("/w/auth/")) return handleAuth(request, url, env, ctx);
  if (url.pathname === "/w/edits" || url.pathname === "/w/edits/check") {
    if ((request.method === "POST" || url.pathname === "/w/edits/check") && env.WEB_LIMIT) {
      const { success } = await env.WEB_LIMIT.limit({ key: "edit:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
    }
    return handleEdits(request, env, ctx, url.pathname);
  }
  // 시간표 고치기 제안 (src/timefix.js): 아무나 제안, 관리자가 승인. 보내기(POST)는 주소마다 분당 제한
  if (url.pathname === "/w/timefix" || url.pathname === "/w/timefix/review") {
    if (request.method === "POST" && env.WEB_LIMIT) {
      const { success } = await env.WEB_LIMIT.limit({ key: "timefix:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
    }
    return handleTimefix(request, env, ctx, url.pathname);
  }
  // 공지 후보 (src/newsalert.js): 관리자만, 뉴스에서 찾은 교통 파업·운행 중단
  if (url.pathname === "/w/notices/candidates") return handleCandidates(request, env, ctx);
  // 공지사항 (src/notices.js): 관리자가 웹에서 쓰고 고침. 쓰기(POST)는 주소마다 분당 제한
  if (url.pathname === "/w/notices") {
    if (request.method === "POST" && env.WEB_LIMIT) {
      const { success } = await env.WEB_LIMIT.limit({ key: "notice:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
    }
    return handleNotices(request, env);
  }
  // 차량 문구 예약 (src/phrases.js): 관리자가 웹 설정에서. 쓰기(POST)는 주소마다 분당 제한
  if (url.pathname === "/w/phrases") {
    if (request.method === "POST" && env.WEB_LIMIT) {
      const { success } = await env.WEB_LIMIT.limit({ key: "phrase:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
      if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
    }
    return handlePhrases(request, env);
  }
  if (request.method !== "GET") return new Response("GET only", { status: 405, headers: WEB_HEADERS });
  if (url.pathname === "/w/batch") return webBatch(request, url, env, ctx);
  // 자료 제공처 연결 상태 (src/health.js, 30분마다 확인한 기록)
  if (url.pathname === "/w/health") return handleHealth(env);
  if (url.pathname === "/w/coverage") return handleCoverage(env);
  if (env.WEB_LIMIT && (url.pathname.startsWith("/w/shape/") || url.pathname.startsWith("/w/log/") || url.pathname.startsWith("/w/poll/") || url.pathname.startsWith("/w/gps/") || url.pathname.startsWith("/w/topis/"))) {
    // 서울 교통은 화면 하나에 작은 요청을 30~40개씩 한꺼번에 보내서, 다른 기능(노선 모양 등)과 한도를 나누지 않게 따로 셈
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.WEB_LIMIT.limit({ key: url.pathname.startsWith("/w/topis/") ? "topis:" + ip : ip });
    if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
  }
  // 노선 모양: 정류장 목록(전주 버스·TAGO = 공공데이터포털)은 국내 중계로 (바로 물으면 자주 20초 매달려 처음 여는 노선이 45~60초 걸렸음, 2026-11-24).
  // 다른 곳은 그대로 한 번만
  if (url.pathname.startsWith("/w/shape/")) return handleShape(request, url, env, ctx, (u, i) => (/^https:\/\/apis\.data\.go\.kr\//.test(String(u)) ? upstreamFetch(u, i || {}, env) : fetch(u, i)));
  // 정류장 지난 운행 기록 (정류장 시간표, src/log.js)
  if (url.pathname === "/w/log/stop") {
    // 시간표 어림을 맞추는 데 쓰는 기록(days)은 6시간 저장해 둔 답으로 (D1 읽기 한도)
    const c = url.searchParams.has("days") && typeof caches !== "undefined" ? caches.default : null, key = c && new Request("https://cache.tagohub/passes" + url.search);
    const hit = c && await c.match(key).catch(() => null);
    if (hit) return hit;
    const res = await handleWebLog(url, env);
    if (c && res.ok) ctx.waitUntil(c.put(key, res.clone()).catch(() => {}));
    return res;
  }
  if (url.pathname === "/w/log/segs") return handleSegs(url, env);
  // 정류장마다 실제 첫·마지막 통과 (노선 화면 첫차~막차). 같은 노선은 6시간 저장해 둔 답으로
  if (url.pathname === "/w/log/edges") {
    const c = typeof caches !== "undefined" ? caches.default : null, key = new Request("https://cache.tagohub/edges/" + encodeURIComponent(url.searchParams.get("route") || ""));
    const hit = c && await c.match(key).catch(() => null);
    if (hit) return hit;
    const res = await handleEdges(url, env);
    if (c && res.ok) ctx.waitUntil(c.put(key, res.clone()).catch(() => {}));
    return res;
  }
  if (url.pathname.startsWith("/w/gps/")) return new Response(JSON.stringify(await gpsInfo(env.DB, decodeURIComponent(url.pathname.slice("/w/gps/".length))).catch(() => null)), { headers: { ...WEB_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  // 공공데이터포털 서비스별·시간대별·쓴 곳별 실제 요청 수 (src/usage.js). ?day=YYYY-MM-DD, 없으면 오늘(한국 시각)
  if (url.pathname === "/w/use") {
    const q = url.searchParams.get("day") || "", day = /^20\d\d-\d\d-\d\d$/.test(q) ? q : new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const body = env.DB ? await useReport(env.DB, day).catch(() => null) : null;
    return new Response(JSON.stringify(body), { headers: { ...WEB_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (url.pathname === "/w/poll/status") return new Response(JSON.stringify(await pollStatus(env)), { headers: { ...WEB_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  if (url.pathname === "/w/ex/flow") return exFlowWeb(env, ctx);
  if (url.pathname === "/w/its/roadflow") return roadFlowWeb(url, env, ctx);
  if (url.pathname.startsWith("/w/ex/")) return exWeb(request, url, env, ctx);
  // 서울시 교통정보(TOPIS): 실시간 도로 소통·돌발·교통량 (src/seoultraffic.js)
  if (url.pathname.startsWith("/w/topis/")) return handleSeoulTraffic(url, env, ctx);
  if (url.pathname.startsWith("/w/seoul/")) return seoulWeb(request, url, env, ctx);
  // AI 장소 검색 (src/aisearch.js): 말을 Cloudflare Workers AI 가 검색어로 바꾸고 공공 장소 검색으로 찾음. 주소마다 분당 제한
  if (url.pathname === "/w/ai/place") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (env.WEB_LIMIT && !(await env.WEB_LIMIT.limit({ key: "ai:" + ip })).success) return new Response(JSON.stringify({ error: "busy" }), { status: 429, headers: { ...WEB_HEADERS, "Content-Type": "application/json; charset=utf-8" } });
    const searchPlace = async (q, x, y, r) => {
      const u = new URL("https://tabolkka.local/w/pub/place");
      u.searchParams.set("q", q);
      if (x != null && y != null) { u.searchParams.set("x", String(x)); u.searchParams.set("y", String(y)); }
      if (r) u.searchParams.set("r", String(r));
      const res = await handlePub(new Request(u), u, env, ctx, { fetcher: (a, i) => upstreamFetch(a, i || {}, env) });
      return res.ok ? ((await res.json()).places || []) : [];
    };
    return handleAiPlace(url, env, ctx, searchPlace);
  }
  // 공공기관 장소·주소·주유소 (src/pubgeo.js, 브이월드·오피넷): 카카오 대신. 저장에 없을 때만 주소마다 분당 제한
  if (url.pathname.startsWith("/w/pub/")) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    return handlePub(request, url, env, ctx, { fetcher: (u, i) => upstreamFetch(u, i || {}, env), limit: env.WEB_LIMIT ? async () => (await env.WEB_LIMIT.limit({ key: "pub:" + ip })).success : null });
  }
  if (url.pathname === "/w/ov/cctv/fresh") return cctvFresh(request, url, env, ctx);
  if (url.pathname === "/w/its/event") return itsEventWeb(request, env, ctx);
  if (url.pathname === "/w/utic/risk") return uticRiskWeb(env, ctx);
  if (url.pathname === "/w/utic/sigplan") return sigPlanWeb(url, env, ctx);
  if (url.pathname === "/w/dam") return hrfcoWeb(env, ctx, "dam", damMerge);
  if (url.pathname === "/w/river") return hrfcoWeb(env, ctx, "waterlevel", riverMerge);
  if (url.pathname.startsWith("/w/ov/")) return ovWeb(request, url, env, ctx);
  if (url.pathname.startsWith("/w/kac/")) return kacWeb(request, url, env, ctx);
  if (url.pathname.startsWith("/w/signal/")) return signalWeb(request, url, env, ctx);
  if (url.pathname.startsWith("/w/klid/")) return klidWeb(request, url, env, ctx);
  if (url.pathname.startsWith("/w/tsbis/")) return tsbisWeb(request, url, env, ctx);
  // 지자체 공식 배차시간표 (전주·울산·천안·창원·대구·제주·진주·구미 버스정보 사이트, src/timetable.js)
  if (url.pathname.startsWith("/w/bus/jeonju/time/")) return handleJeonjuTime(url.pathname.slice("/w/bus/jeonju/time/".length), ctx);
  if (url.pathname.startsWith("/w/bus/time/")) { const [area, id] = url.pathname.slice("/w/bus/time/".length).split("/"); return handleBusTime(area, id, ctx, area === "jeju" ? (u, i) => upstreamFetch(u, i || {}, env) : fetch, url.searchParams.get("no")); }   // 제주만 국내 중계로 (Cloudflare 에서 바로 물으면 504)
  if (url.pathname.startsWith("/w/bus/")) return busWeb(request, url, env, ctx);
  if (url.pathname.startsWith("/w/icn/")) return icnWeb(request, url, env, ctx);
  if (url.pathname.startsWith("/w/live/")) return liveWeb(request, url, env, ctx);
  const r = webRequest(url.pathname, url.search);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  if (env.WEB_LIMIT) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.WEB_LIMIT.limit({ key: ip });
    if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
  }
  if (!env.DATA_GO_KR_KEY) return new Response("server key missing", { status: 500, headers: WEB_HEADERS });
  return dataGo(r.path, r.search, "application/xml", env, ctx, WEB_HEADERS, "web");
}

/** 공공데이터포털에 서버 키로 묻고, 정상 응답은 잠시 저장해 같은 요청에 나눠 줌. [extra] 는 응답에 덧붙일 헤더, [src] 는 요청 수 셀 때 쓴 곳 (src/usage.js) */
async function dataGo(path, search, accept, env, ctx, extra, src = "web") {
  const cache = caches.default;
  const key = new Request(cacheKey(path, search));
  const hit = await cache.match(key);
  if (hit) {
    const r = new Response(hit.body, hit);
    r.headers.set("X-Cache", "HIT");
    for (const [k, v] of Object.entries(extra)) r.headers.set(k, v);
    return r;
  }

  // TAGO 노선 정보는 D1 에 저장해 둔 것(하루 안)을 먼저: 하루 요청 한도를 아낌 (src/tagostore.js)
  const sk = env.DB ? storeKey(path, search) : null;
  const fresh = sk ? await getStored(env.DB, sk, DAY_MS) : null;
  if (fresh) {
    const stored = new Response(fresh, { status: 200, headers: { "Content-Type": "application/xml; charset=utf-8", "X-Cache": "STORE", "Cache-Control": `public, max-age=${ttlFor(path)}` } });
    ctx.waitUntil(cache.put(key, stored.clone()));
    const out = new Response(stored.body, stored);
    for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
    return out;
  }

  // 국내 중계(집 노트북) 먼저, 안 되면 바로 묻되 3초마다 새 연결로 (Cloudflare → 공공데이터포털 연결이 자주 매달림, src/krrelay.js)
  // 초당 요청 한도(TAGO 버스 위치 등)에 걸리면 잠깐 쉬고 두 번까지 다시 물음: 예전엔 그 오류를 그대로 보내
  // 웹 노선 화면에 버스 위치가 "가끔" 안 떴음 (2026-11-26 전주 풍남중, 바로 다시 물으면 받아졌음)
  let upstream, body;
  for (let i = 0; ; i++) {
    upstream = await upstreamFetch(upstreamUrl(path, search, env.DATA_GO_KR_KEY), {
      headers: { Accept: accept || "application/xml, text/xml;q=0.9, */*;q=0.8" },
    }, env);
    body = await upstream.text();
    // 기관에 실제로 물은 수 (/w/use, src/usage.js): 하루 한도를 무엇이 쓰는지 보려고
    if (env.DB) ctx.waitUntil(noteUse(env.DB, path, src).catch(() => false));
    if (i >= PER_SECOND_RETRIES || !isPerSecondBody(body)) break;
    await new Promise((ok) => setTimeout(ok, perSecondWait(i)));
  }
  // 하루 한도 초과면 서비스별로 적어 둠 (/w/health 에 보임, src/health.js)
  if (env.DB && isQuotaBody(body)) ctx.waitUntil(noteQuota(env, path, body));
  const headers = {
    "Content-Type": upstream.headers.get("Content-Type") || "application/xml; charset=utf-8",
    "X-Cache": "MISS",
    "X-Tries": upstream.headers.get("X-Tries") || "1",
    "X-Via": upstream.headers.get("X-Via") || "direct",
    ...(upstream.headers.get("X-Relay-Why") ? { "X-Relay-Why": upstream.headers.get("X-Relay-Why") } : {}),
  };
  if (cacheable(upstream.status, body)) {
    const ttl = ttlFor(path);
    const stored = new Response(body, { status: 200, headers: { ...headers, "Cache-Control": `public, max-age=${ttl}` } });
    ctx.waitUntil(cache.put(key, stored.clone()));
    ctx.waitUntil(putLast(cache, key.url, body, headers, ttl));
    if (sk) ctx.waitUntil(putStored(env.DB, sk, body));
    // 다시 정상으로 답함 → 오늘 적어 둔 한도 초과는 하루 한도가 아니었음
    if (env.DB) ctx.waitUntil(clearQuota(env, path));
    // 노선별 버스 위치(GPS)는 노선 모양 자료로 모음 (src/gps.js, 차량 번호·시각은 저장하지 않음)
    const log = env.DB && !env.NO_LOG && roomToWrite();
    if (log && /getRouteAcctoBusLcList/.test(path)) {
      const q = new URLSearchParams(search);
      ctx.waitUntil(recordGps(env.DB, q.get("routeId"), q.get("cityCode"), body).catch(() => 0));
      // 정류장을 옮겨 간 버스 → 지난 운행 기록 (정류장 시간표)
      ctx.waitUntil(hitsFromBusLc(env.DB, prevStore(env.DB), q.get("routeId"), body).catch(() => 0));
      // 이 노선을 보는 사람이 있음 → 예약 작업이 스스로 모을 노선 후보
      ctx.waitUntil(noteInterest(env.DB, q.get("routeId"), q.get("cityCode")).catch(() => null));
    }
    // 부산 위치는 부산 BIMS 로 물음 (웹 busdata.js): TAGO 위치를 묻지 않아도 예약 작업이 모을 노선 후보에는 넣음
    if (log && /BusanBIMS\/busInfoByRouteId/.test(path)) {
      ctx.waitUntil(noteInterest(env.DB, "BSB" + new URLSearchParams(search).get("lineid"), "21").catch(() => null));
    }
    // 광주도 같음 (광주 BIS)
    if (log && /gj_bis\/busLocationInfo/.test(path)) {
      ctx.waitUntil(noteInterest(env.DB, "KJB" + new URLSearchParams(search).get("LINE_ID"), "24").catch(() => null));
    }
    const out = new Response(stored.body, stored);
    for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
    return out;
  }
  // 공공데이터가 한도 초과 등으로 실패: 저장해 둔 지난 응답(30일 안)이 있으면 그것 (노선 정류장은 거의 안 바뀜)
  const stale = sk ? await getStored(env.DB, sk, 30 * DAY_MS) : null;
  if (stale) return new Response(stale, { status: 200, headers: { "Content-Type": "application/xml; charset=utf-8", "X-Cache": "STALE", "Cache-Control": "public, max-age=600", ...extra } });
  const last = await getLast(cache, key.url, ttlFor(path), extra);
  if (last) return last;
  return new Response(body, { status: upstream.status, headers: { ...headers, ...extra } });
}

/** 정상 응답을 지난 자료로도 둠 (proxy.js lastTtl: 실시간은 안 둠) */
async function putLast(cache, cacheUrl, body, headers, ttl) {
  const keep = lastTtl(ttl);
  if (!keep) return;
  await cache.put(new Request(lastKey(cacheUrl)), new Response(body, { status: 200, headers: { ...headers, "X-Saved-At": String(Date.now()), "Cache-Control": "public, max-age=" + keep } })).catch(() => null);
}
/**
 * 기관이 안 될 때 지난 자료 (없으면 null). X-Cache: STALE, X-Stale-Age: 몇 초 전 자료인지.
 * 1분만 저장하게 해서 기관이 돌아오면 곧 새 자료로
 */
async function getLast(cache, cacheUrl, ttl, extra = {}) {
  if (!lastTtl(ttl)) return null;
  const hit = await cache.match(new Request(lastKey(cacheUrl))).catch(() => null);
  if (!hit) return null;
  const out = new Response(hit.body, hit);
  const at = +hit.headers.get("X-Saved-At") || 0;
  out.headers.set("X-Cache", "STALE");
  if (at) out.headers.set("X-Stale-Age", String(Math.max(0, Math.round((Date.now() - at) / 1000))));
  out.headers.set("Cache-Control", "public, max-age=60");
  out.headers.delete("X-Saved-At");
  for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
  return out;
}

/** 여러 기관 중계: 자리표시를 키로 바꿔 원래 호스트에 묻고, 정상 응답은 잠시 저장 */
async function relay(request, url, env, ctx) {
  const t = hostTarget(url.pathname);
  if (!t) return new Response("not allowed", { status: 404 });
  // 저장 이름은 자리표시가 든 그대로 (진짜 키가 저장 이름에 들어가지 않게)
  const key = new Request(`https://cache.tagohub/${t.scheme}/${t.host}${t.path}${url.search}`);
  const auth = request.headers.get("Authorization");
  // Authorization 헤더도 자리표시만 들어 있어서 모든 사용자가 같음 → 같은 요청이면 저장한 것을 나눠 줘도 됨
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) {
    const r = new Response(hit.body, hit);
    r.headers.set("X-Cache", "HIT");
    return r;
  }
  let target, headers;
  try {
    const keys = HOST_KEYS[t.host] || [];
    target = `${RELAY_ONLY[t.host] || `${t.scheme}://${t.host}`}${fillKeys(t.path, env, false, keys)}${fillKeys(url.search, env, true, keys)}`;
    headers = { Accept: request.headers.get("Accept") || "*/*", "User-Agent": "TagoHub" };
    if (auth) headers.Authorization = fillKeys(auth, env, false, keys);
    for (const h of ["Content-Type", "KA"]) { const v = request.headers.get(h); if (v) headers[h] = v; }
  } catch (e) {
    return new Response("server key missing: " + e.message.replace("missing ", ""), { status: 500 });
  }
  const upstream = await upstreamFetch(target, { headers }, env);
  if (RELAY_ONLY[t.host] && upstream.headers.get("X-Via") !== "kr-relay") {
    return await getLast(cache, key.url, ttlFor(t.path)) || new Response("relay off", { status: 502 });
  }
  // 앱이 공공데이터포털에 물은 수도 셈 (/w/use). 예전엔 웹 길(/w/dg)만 세서 앱이 쓴 한도가 안 보였음 (2026-12-18 여객선 한도 초과)
  if (env.DB && t.host === "apis.data.go.kr") ctx.waitUntil(noteUse(env.DB, t.path, "app").catch(() => false));
  const body = await upstream.arrayBuffer();
  const text = new TextDecoder().decode(body.slice(0, 4000));
  if (env.DB && isQuotaBody(text)) ctx.waitUntil(noteQuota(env, target, text));
  const out = { "Content-Type": upstream.headers.get("Content-Type") || "application/octet-stream", "X-Cache": "MISS", "X-Tries": upstream.headers.get("X-Tries") || "1", "X-Via": upstream.headers.get("X-Via") || "direct", ...(upstream.headers.get("X-Relay-Why") ? { "X-Relay-Why": upstream.headers.get("X-Relay-Why") } : {}) };
  if (upstream.status === 200 && cacheable(200, text)) {
    const ttl = ttlFor(t.path);
    const stored = new Response(body, { status: 200, headers: { ...out, "Cache-Control": `public, max-age=${ttl}` } });
    ctx.waitUntil(cache.put(key, stored.clone()));
    ctx.waitUntil(putLast(cache, key.url, body, out, ttl));
    if (env.DB) ctx.waitUntil(clearQuota(env, target));
    return stored;
  }
  // 기관이 안 됨(중계가 꺼져 바로 묻다 막힘·한도 초과 등): 지난 자료가 있으면 그것
  const last = await getLast(cache, key.url, ttlFor(t.path));
  if (last) return last;
  // 기관의 오류 화면이 요청 주소(키가 든)를 되돌려 적었으면 그 글은 내보내지 않음
  const plain = new TextDecoder("latin1").decode(body);
  if (hideKeys(plain, env, HOST_KEYS[t.host]) !== plain) return new Response("upstream error", { status: upstream.status === 200 ? 502 : upstream.status, headers: { ...out, "Content-Type": "text/plain" } });
  return new Response(body, { status: upstream.status, headers: out });
}

const MOBILE_UA = "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36";

/**
 * 웹 버전 JSON 중계 공통: 저장해 둔 것이 있으면 바로, 없으면 주소마다 분당 제한을 지나 [upstream] 에 묻고
 * [ok] 를 통과한 응답만 [ttl] 초 저장. 키가 든 주소는 응답·오류에 내보내지 않음
 */
async function cachedJson(request, env, ctx, cacheUrl, upstream, ttl, ok, extraHeaders = {}, allowXml = false, post = null) {
  const cache = caches.default;
  const key = new Request(cacheUrl);
  const hit = await cache.match(key);
  if (hit) {
    const out = new Response(hit.body, hit);
    out.headers.set("X-Cache", "HIT");
    for (const [k, v] of Object.entries(WEB_HEADERS)) out.headers.set(k, v);
    return out;
  }
  // 하루씩 두는 자료(경기 노선 정류장·정류장 경유 노선, 전주 노선 등)는 D1 에도 저장: Cloudflare 임시 저장은 곳마다 따로라 금방 비고,
  // 공공데이터포털 하루 한도가 차면 "받지 못했어요"가 떴음 (2026-11-22 경기 노선 정류장). 하루 안 것은 바로, 실패하면 30일 안 것
  const sk = env.DB && ttl >= 3600 && !post ? "web:" + cacheUrl.replace(/^https:\/\/cache\.tagohub\//, "") : null;
  const storedResponse = (body, tag) => new Response(body, { status: 200, headers: { "Content-Type": body.trimStart().startsWith("<") ? "application/xml; charset=utf-8" : "application/json; charset=utf-8", "X-Cache": tag, "Cache-Control": "public, max-age=" + (tag === "STORE" ? ttl : 600), ...WEB_HEADERS } });
  const fresh = sk ? await getStored(env.DB, sk, DAY_MS) : null;
  if (fresh) { const r = storedResponse(fresh, "STORE"); ctx.waitUntil(cache.put(key, r.clone())); return r; }
  if (env.WEB_LIMIT) {
    const { success } = await env.WEB_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
    if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
  }
  if (!upstream) return new Response("server key missing", { status: 500, headers: WEB_HEADERS });
  const headers = { "Content-Type": "application/json; charset=utf-8", "X-Cache": "MISS", ...WEB_HEADERS };
  let res, body;
  try {
    // post: 폼 내용을 POST 로 (제주 누리집 노선 정보처럼 GET 으로는 답하지 않는 곳)
    res = await upstreamFetch(upstream, post == null ? { headers: { "User-Agent": MOBILE_UA, Accept: "application/json", ...extraHeaders } }
      : { method: "POST", body: post, headers: { "User-Agent": MOBILE_UA, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", ...extraHeaders } }, env);
    body = await res.text();
    headers["X-Tries"] = res.headers.get("X-Tries") || "1";
    headers["X-Via"] = res.headers.get("X-Via") || "direct";
    if (res.headers.get("X-Relay-Why")) headers["X-Relay-Why"] = res.headers.get("X-Relay-Why");
  } catch {
    const stale = sk ? await getStored(env.DB, sk, 30 * DAY_MS) : null;
    if (stale) return storedResponse(stale, "STALE");
    const last = sk ? null : await getLast(cache, cacheUrl, ttl, WEB_HEADERS);
    if (last) return last;
    return new Response("{\"code\":\"ERROR\",\"message\":\"upstream fetch failed\"}", { status: 502, headers });
  }
  // allowXml: XML 로만 답하는 기관(전주시 버스)은 XML 도 그대로 저장·전달
  const json = /^[[{]/.test(body.trimStart()) || (allowXml && body.trimStart().startsWith("<"));
  if (!res.ok || !json || !ok(body)) {
    const quota = isQuotaBody(body);
    if (quota && env.DB) ctx.waitUntil(noteQuota(env, upstream, body));
    const stale = sk ? await getStored(env.DB, sk, 30 * DAY_MS) : null;
    if (stale) return storedResponse(stale, "STALE");
    const last = sk ? null : await getLast(cache, cacheUrl, ttl, WEB_HEADERS);
    if (last) return last;
    // 하루 한도 초과는 XML 로 와서 예전엔 "upstream 200" 만 보냈음 → 웹이 "밤 12시 뒤" 안내를 하도록 이름을 그대로 (site/js/core.js tryLater)
    if (quota) return new Response("{\"code\":\"LIMITED_NUMBER_OF_SERVICE\",\"message\":\"daily quota exceeded\"}", { status: 502, headers });
    return new Response(json ? body : "{\"code\":\"ERROR\",\"message\":\"upstream " + res.status + "\"}", { status: 502, headers });
  }
  const stored = new Response(body, { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + ttl } });
  ctx.waitUntil(cache.put(key, stored.clone()));
  // 하루씩 두는 것은 D1 에 지난 자료가 있으니 그보다 짧은 것만
  if (!sk) ctx.waitUntil(putLast(cache, cacheUrl, body, headers, ttl));
  if (sk) ctx.waitUntil(putStored(env.DB, sk, body));
  if (env.DB) ctx.waitUntil(clearQuota(env, upstream));
  return stored;
}

/**
 * 국가교통정보센터 고속도로 링크 속도 (국내 중계 /itsflow, 2026-12-18). 9443 포트라 중계로만. 못 받으면 null.
 * 중계가 최근 30분 안에 받은 칸들에서 모은 것만 줘서 (2026-12-22) 전국이 다 있지는 않음. 나머지는 도로공사 검지기로
 */
async function itsFlow(env) {
  const u = itsFlowUrl(env.ITS_API_KEY);
  const base = u && env.RELAY_KEY ? await relayUrl(env).catch(() => null) : null;
  if (!base) return null;
  try {
    const r = await fetch(base + "/itsflow?u=" + encodeURIComponent(u), { headers: { "X-Relay-Key": env.RELAY_KEY }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.s && Object.keys(j.s).length ? { t: j.t || null, s: j.s, src: "its" } : null;
  } catch {
    return null;
  }
}

/**
 * 웹 고속도로 소통 2분 저장: 국가교통정보센터 링크 속도 먼저 (한국도로공사 실시간 소통이 2026-12-08 부터 16건에서 멈춤),
 * 못 받으면 예전처럼 한국도로공사 구간 소통을 검지기별 등급·속도로 줄여서 (proxy.js exFlowCompact).
 * 둘 다 받으면 같이 줌 {t, s, src: "its", v, vt}: 국가교통정보센터는 고속도로 본선의 42% 남짓만 속도를 줘서 (2026-12-21 전국 점검)
 * 웹이 나머지 링크를 붙여 둔 검지기(ex_links.json 다섯째 값)의 도로공사 등급으로 칠함
 */
async function exFlowWeb(env, ctx) {
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  const cache = caches.default, key = new Request("https://cache.tagohub/ex/flow");
  const hit = await cache.match(key);
  if (hit) { const out = new Response(hit.body, hit); out.headers.set("X-Cache", "HIT"); return out; }
  const exFlow = () => upstreamFetch(exUrl("odtraffic/trafficAmountByRealtime", "1", env.EX_API_KEY), { headers: { "User-Agent": MOBILE_UA, Accept: "application/json" } }, env)
    .then((r) => r.text()).then(exFlowCompact);
  const [its, ex] = await Promise.all([itsFlow(env), env.EX_API_KEY ? exFlow().catch(() => null) : null]);
  if (!its && !env.EX_API_KEY) return new Response("server key missing", { status: 500, headers });
  try {
    // 도로공사 자료는 검지기가 열 개 넘게 올 때만 (멈췄을 때 16건만 왔음)
    const exOk = ex && Object.keys(ex.v || {}).length > 10 ? ex : null;
    const body = its ? JSON.stringify(exOk ? { ...its, v: exOk.v, vt: exOk.t } : its)
      : JSON.stringify(exOk || exFlowCompact(await (await upstreamFetch(exUrl("odtraffic/trafficAmountByRealtime", "1", env.EX_API_KEY), { headers: { "User-Agent": MOBILE_UA, Accept: "application/json" } }, env)).text()));
    const out = new Response(body, { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=120", "X-Cache": "MISS" } });
    ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch {
    return new Response("{\"code\":\"ERROR\",\"message\":\"upstream fetch failed\"}", { status: 502, headers });
  }
}

/**
 * 웹 국도·지방도 소통 (2026-12-21): 0.5도 칸 하나의 링크 속도 {t, s: {링크: 시속}, h: {고속도로 링크: 시속}} (국내 중계 /itsflow?tile= 가 그 칸만 받아 줌).
 * 칸마다 2분 저장. 중계가 아직 링크 목록 없이 받은 소통뿐이면(X-Relay-Pending) 빈 칸을 저장하지 않음
 */
async function roadFlowWeb(url, env, ctx) {
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  const tile = url.searchParams.get("tile") || "";
  if (!/^\d{3}_\d{2}$/.test(tile)) return new Response("bad tile", { status: 400, headers });
  const city = url.searchParams.get("city") === "1";   // 시내 도로(시군도)만: 많이 확대했을 때 (2026-12-22)
  const cache = caches.default, key = new Request("https://cache.tagohub/its/roadflow/" + tile + (city ? "/city" : ""));
  const hit = await cache.match(key);
  if (hit) { const out = new Response(hit.body, hit); out.headers.set("X-Cache", "HIT"); return out; }
  const u = itsFlowUrl(env.ITS_API_KEY);
  const base = u && env.RELAY_KEY ? await relayUrl(env).catch(() => null) : null;
  if (!base) return new Response("{\"code\":\"ERROR\",\"message\":\"relay unavailable\"}", { status: 502, headers });
  try {
    const r = await fetch(base + "/itsflow?tile=" + tile + (city ? "&city=1" : "") + "&u=" + encodeURIComponent(u), { headers: { "X-Relay-Key": env.RELAY_KEY }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const body = await r.text();
    const pending = r.headers.get("X-Relay-Pending") === "1";
    const out = new Response(body, { status: 200, headers: { ...headers, "Cache-Control": `public, max-age=${pending ? 20 : 120}`, "X-Cache": "MISS", ...(pending ? { "X-Relay-Pending": "1" } : {}) } });
    if (!pending) ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch {
    return new Response("{\"code\":\"ERROR\",\"message\":\"upstream fetch failed\"}", { status: 502, headers });
  }
}

/** 웹 버전 한국도로공사: 허락한 기능만, 서버 키로 묻고 잠시 저장 (proxy.js exWebRequest) */
async function exWeb(request, url, env, ctx) {
  const r = exWebRequest(url.pathname, url.search);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  return cachedJson(request, env, ctx, "https://cache.tagohub/ex/" + r.path + "?pageNo=" + r.page + r.extra,
    env.EX_API_KEY ? exUrl(r.path, r.page, env.EX_API_KEY, r.extra) : null, r.ttl, (b) => /"code"\s*:\s*"SUCCESS"/i.test(b));
}

/** 웹 버전 서울 실시간 지하철 역 도착 (proxy.js seoulWebRequest). "데이터 없음"(INFO-200)도 정상으로 저장 */
async function seoulWeb(request, url, env, ctx) {
  const pr = seoulPositionRequest(url.pathname);
  if (pr) {
    return cachedJson(request, env, ctx, "https://cache.tagohub/seoul/position/" + encodeURIComponent(pr.line),
      env.SEOUL_SUBWAY_KEY ? seoulPositionUrl(pr.line, env.SEOUL_SUBWAY_KEY) : null, pr.ttl, (b) => /"code"\s*:\s*"INFO-(000|200)"/.test(b));
  }
  const r = seoulWebRequest(url.pathname);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  return cachedJson(request, env, ctx, "https://cache.tagohub/seoul/arrival/" + encodeURIComponent(r.name),
    env.SEOUL_SUBWAY_KEY ? seoulArrivalUrl(r.name, env.SEOUL_SUBWAY_KEY) : null, r.ttl, (b) => /"code"\s*:\s*"INFO-(000|200)"/.test(b));
}

/** 웹 CCTV 재생 직전 새 영상 주소 (proxy.js cctvFreshRequest): 국내 중계로 국가교통정보센터에 물어 {url} 을 5분 저장 */
async function cctvFresh(request, url, env, ctx) {
  const r = cctvFreshRequest(url.search, env.ITS_API_KEY);
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  if (!r) return new Response(JSON.stringify({ url: null }), { status: 400, headers });
  const cache = caches.default, key = new Request("https://cache.tagohub/" + r.cacheKey + "?" + encodeURIComponent(r.name));
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  if (env.WEB_LIMIT) {
    const { success } = await env.WEB_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
    if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
  }
  try {
    const res = await upstreamFetch(r.url, {}, env);
    const u = res.ok ? pickCctvUrl(await res.text(), r.name, r.lat, r.lng) : null;
    if (!u) throw new Error("HTTP " + res.status);
    const out = new Response(JSON.stringify({ url: u }), { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + r.ttl } });
    ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch (e) {
    return new Response(JSON.stringify({ url: null, message: safeError(e) }), { status: 502, headers });
  }
}

/**
 * 웹 지도 공사·사고·통제 (proxy.js itsEventRequest·itsEvents): 국내 중계로 국가교통정보센터 돌발상황을 전국 한 번에 받아
 * {at, items:[…]} 로 5분 저장. 지도 범위는 화면이 거름 (전국 300건 남짓이라 나눠 묻는 것보다 한 번이 싸다)
 */
async function itsEventWeb(request, env, ctx) {
  const r = itsEventRequest(env.ITS_API_KEY), u = uticRequest(env.UTIC_API_KEY, "incidents");
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  if (!r && !u) return new Response(JSON.stringify({ at: null, items: [] }), { status: 503, headers });
  const cache = caches.default, key = new Request("https://cache.tagohub/its/event/all5");
  // 새로 받는 데 3~4초 걸려서, 때가 지난 답(15분 안)이 있으면 그것부터 주고 뒤에서 새로 받음 (2026-12-23 "교통정보 제공이 좀 늦는데")
  const hit = await cache.match(key);
  if (hit) {
    const age = Date.now() - +(hit.headers.get("X-At") || 0), keep = +(hit.headers.get("X-Keep") || 300) * 1000;
    if (age > keep) ctx.waitUntil(itsEventFresh(r, u, env, ctx, cache, key, headers).catch(() => null));
    const out = new Response(hit.body, hit);
    out.headers.set("Cache-Control", "public, max-age=" + Math.max(20, Math.round((keep - age) / 1000)));
    return out;
  }
  return itsEventFresh(r, u, env, ctx, cache, key, headers);
}
async function itsEventFresh(r, u, env, ctx, cache, key, headers) {
  // 국가교통정보센터(고속도로·국도·일부 시군도) + UTIC 돌발정보(경찰청·지자체 시내 도로, 2026-12-10). 하나만 돼도 씀
  const get = async (req, parse) => {
    if (!req) return null;
    const res = await upstreamFetch(req.url, {}, env);
    const items = res.ok ? parse(await res.text()) : null;
    if (!items) throw new Error("HTTP " + res.status);
    return items;
  };
  const [its, utic] = await Promise.allSettled([get(r, itsEvents), get(u, uticEvents)]);
  const items = mergeEvents(its.status === "fulfilled" && its.value ? its.value : [], utic.status === "fulfilled" && utic.value ? utic.value : [], Date.now());
  const bad = (x) => (x.status === "rejected" ? String(x.reason && x.reason.message || x.reason).slice(0, 60) : null);
  const got = { its: its.status === "fulfilled" && its.value ? its.value.length : bad(its), utic: utic.status === "fulfilled" && utic.value ? utic.value.length : bad(utic) };
  if (!items.length) return new Response(JSON.stringify({ at: null, items: [], got }), { status: 502, headers });
  // 한쪽이 안 됐으면 1분만 저장 (곧 다시 물음)
  const ttl = typeof got.its === "number" && (!u || typeof got.utic === "number") ? 300 : 60;
  const out = new Response(JSON.stringify({ at: Date.now(), items, got }), { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + ttl } });
  const saved = new Response(out.clone().body, { headers: { ...headers, "Cache-Control": "public, max-age=900", "X-At": String(Date.now()), "X-Keep": String(ttl) } });
  ctx.waitUntil(cache.put(key, saved));
  return out;
}

/** 웹 지도 도로 위험 (/w/utic/risk, proxy.js uticRisks): UTIC 도로위험상황예보 전국을 30분 저장 */
async function uticRiskWeb(env, ctx) {
  const u = uticRequest(env.UTIC_API_KEY, "risk");
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  if (!u) return new Response(JSON.stringify({ at: null, items: [] }), { status: 503, headers });
  const cache = caches.default, key = new Request("https://cache.tagohub/utic/risk3");
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  try {
    const res = await upstreamFetch(u.url, {}, env);
    const items = res.ok ? uticRisks(await res.text()) : null;
    // 빈 목록도 실패로 (저장하지 않음): 중계를 못 거치면 UTIC 가 "허용된 IP 아님"을 결과 없음처럼 줘서 30분 동안 빈 레이어였음 (2026-12-10)
    // 국내 중계(등록한 IP)로 물어서 빈 것은 정말 위험한 곳이 없는 것 (맑은 날, 2026-12-24): 예전엔 맑은 날마다 "받지 못함"이었음. 10분만 저장
    const none = items && !items.length;
    if (!items || (none && res.headers.get("X-Via") !== "kr-relay")) throw new Error(items ? "empty" : "HTTP " + res.status);
    const out = new Response(JSON.stringify({ at: Date.now(), items }), { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + (none ? 600 : u.ttl) } });
    ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch (e) {
    // 키가 주소 안에 있어 오류 글에 주소는 쓰지 않음
    return new Response(JSON.stringify({ at: null, items: [], message: safeError(e) }), { status: 502, headers });
  }
}

/**
 * 웹 지도 교차로 신호 계획 (/w/utic/sigplan?r=L02&n=교차로이름&no=교차로번호, proxy.js sigPlanUrl·sigPlanRows, 화면 sigplan.js):
 * 세 가지(시간대별 주기·현시, 요일 계획, 특수일 계획)를 이름으로 찾고 번호가 같은 줄만 {op, wd, hd} 로 6시간 저장 (UTIC 가 하루 한 번 갱신).
 * 한 쪽 100줄까지라 쪽이 더 있으면 4쪽까지 더 받음. UTIC 는 등록한 IP 만 받아서 국내 중계로
 */
async function sigPlanWeb(url, env, ctx) {
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  const r = url.searchParams.get("r") || "", n = (url.searchParams.get("n") || "").trim(), no = (url.searchParams.get("no") || "").trim();
  if (!/^\d{1,6}$/.test(no) || !sigPlanUrl(env.UTIC_API_KEY, "op", r, n)) return new Response(JSON.stringify({ message: "bad" }), { status: env.UTIC_API_KEY ? 400 : 503, headers });
  const cache = caches.default, key = new Request(`https://cache.tagohub/utic/sigplan/${r}/${no}`);
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  const one = async (op) => {
    const get = async (page) => {
      const res = await upstreamFetch(sigPlanUrl(env.UTIC_API_KEY, op, r, n, page), {}, env);
      const v = res.ok ? sigPlanRows(await res.text(), no) : null;
      if (!v) throw new Error("HTTP " + res.status);
      return v;
    };
    const first = await get(1);
    const more = await Promise.all(Array.from({ length: Math.min(first.pages, 5) - 1 }, (_, i) => get(i + 2)));
    return [first, ...more].flatMap((v) => v.rows);
  };
  try {
    const [op, wd, hd] = await Promise.all(Object.keys(SIGNAL_OPS).map(one));
    // 계획 줄이 없으면 저장은 짧게 (이름이 바뀌었거나 잠깐 빈 답)
    const out = new Response(JSON.stringify({ at: Date.now(), op, wd, hd }), { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + (op.length ? 21600 : 600) } });
    ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch (e) {
    // 키가 주소 안에 있어 오류 글에 주소는 쓰지 않음
    return new Response(JSON.stringify({ message: safeError(e) }), { status: 502, headers });
  }
}

/**
 * 웹 지도 댐 방류(/w/dam)·하천 수위(/w/river) (proxy.js hrfcoRequests·damMerge·riverMerge): 한강홍수통제소 [kind] 정보(하루 저장)와
 * 10분 자료를 [merge] 로 합쳐 {at, items:[…]} 로 10분 저장. 키가 주소 안에 있어 오류 글에도 주소는 쓰지 않음
 */
async function hrfcoWeb(env, ctx, kind, merge) {
  const r = hrfcoRequests(env.HRFCO_API_KEY, kind);
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  if (!r) return new Response(JSON.stringify({ at: null, items: [] }), { status: 503, headers });
  const cache = caches.default, key = new Request(`https://cache.tagohub/${kind}/now2`), infoKey = new Request(`https://cache.tagohub/${kind}/info`);
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  try {
    const get = async (u) => { const res = await upstreamFetch(u, {}, env); if (!res.ok) throw new Error("HTTP " + res.status); return res.text(); };
    const infoHit = await cache.match(infoKey);
    const [info, list] = await Promise.all([infoHit ? infoHit.text() : get(r.info), get(r.list)]);
    const items = merge(info, list);
    if (!items || !items.length) throw new Error("bad data");
    if (!infoHit) ctx.waitUntil(cache.put(infoKey, new Response(info, { headers: { "Cache-Control": "public, max-age=" + r.infoTtl } })));
    // 받은 개수 [정보, 정보 중 빈 항목, 10분 자료, 그중 빈 항목]: Cloudflare 에서 받으면 절반이 빠지는 까닭을 보려고 (2026-12-09)
    const cnt = (t) => { try { const c = JSON.parse(t).content || []; return [c.length, c.filter((x) => !x || typeof x !== "object").length]; } catch { return [-1, -1]; } };
    const got = [...cnt(info), ...cnt(list)];
    // 10분 자료가 바뀐 직후엔 관측소 절반만 채워져 있음 (2026-12-09 21:54 에 받은 21:50 자료 503곳/1000곳) → 그땐 2분만 저장
    const ttl = items.length < (got[0] - got[1]) * 0.7 ? 120 : r.ttl;
    const out = new Response(JSON.stringify({ at: Date.now(), got, items }), { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + ttl } });
    ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch (e) {
    return new Response(JSON.stringify({ at: null, items: [], message: safeError(e) }), { status: 502, headers });
  }
}

/** 웹 버전 CCTV 목록 (proxy.js ovWebRequest): 집 PC 가 올린 전국 목록 파일을 받아 [[이름, 위도, 경도, 영상 주소]] 로 줄여 10분 저장 */
const OV_RELEASE = "https://github.com/eunho3023/TagoHub/releases/download/data-latest/";
async function ovWeb(request, url, env, ctx) {
  const r = ovWebRequest(url.pathname);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  const cache = caches.default;
  const key = new Request("https://cache.tagohub/ov/" + r.file);
  const hit = await cache.match(key);
  if (hit) {
    const out = new Response(hit.body, hit);
    for (const [k, v] of Object.entries(WEB_HEADERS)) out.headers.set(k, v);
    return out;
  }
  if (env.WEB_LIMIT) {
    const { success } = await env.WEB_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
    if (!success) return new Response("too many requests", { status: 429, headers: { ...WEB_HEADERS, "Retry-After": "60" } });
  }
  const headers = { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS };
  try {
    const res = await fetch(OV_RELEASE + r.file, { headers: { "User-Agent": "TagoHub" } });
    if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
    const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
    // json: 받은 파일 그대로 (JSON 인지만 확인), 아니면 CCTV 목록 XML → [[이름, 위도, 경도, 영상 주소]]
    const body = r.json ? JSON.stringify(JSON.parse(text)) : JSON.stringify(cctvRows(text));
    if (body === "[]") throw new Error("empty");
    const stored = new Response(body, { status: 200, headers: { ...headers, "Cache-Control": "public, max-age=" + r.ttl } });
    ctx.waitUntil(cache.put(key, stored.clone()));
    return stored;
  } catch (e) {
    return new Response(JSON.stringify({ code: "ERROR", message: String(e.message || e) }), { status: 502, headers });
  }
}

/** 웹 버전 한국공항공사 (proxy.js kacWebRequest). 키는 KAC_API_KEY (없으면 공공데이터포털 키) */
async function kacWeb(request, url, env, ctx) {
  const r = kacWebRequest(url.pathname, url.search);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  const raw = env.KAC_API_KEY || env.DATA_GO_KR_KEY;
  const upstream = raw ? `https://apis.data.go.kr/B551178/${r.path}?serviceKey=${encodeKey(raw)}${r.search}` : null;
  return cachedJson(request, env, ctx, "https://cache.tagohub/kac/" + r.path + "?" + r.search, upstream, r.ttl,
    (b) => /"resultCode"\s*:\s*"0*0"/.test(b));
}

/** 웹 버전 서울·경기 버스 (proxy.js busWebRequest). 키는 공공데이터포털 키. 정상(서울 headerCd 0·4, 경기 resultCode 0·4)만 저장 */
async function busWeb(request, url, env, ctx) {
  const r = busWebRequest(url.pathname);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  const raw = env.DATA_GO_KR_KEY;
  const ok = r.area === "seoul" ? (b) => /"headerCd"\s*:\s*"[04]"/.test(b)
    : r.area === "jeonju" ? (b) => /<code[^>]*>000</.test(b)
    // 제주는 배열로 답함 (노선 정류장·정류장 도착 모두. 도착은 STATION_ID 대신 ARRV_STATION_ID, 버스가 없으면 []). 노선 정보(line)만 객체
    : r.area === "jeju" ? (r.post ? (b) => /"routeId"\s*:/.test(b) : (b) => b.trimStart().startsWith("["))
    // 울산 BIS 는 XML(tableInfo), 정상은 resultCode 200
    : r.area === "ulsan" ? (b) => /<resultCode>200<\/resultCode>/.test(b)
    // 대전 BIS 도 XML(ServiceResult), 정상은 headerCd 0 (4 = 결과 없음)
    : r.area === "daejeon" ? (b) => /<headerCd>[04]<\/headerCd>/.test(b)
    : (b) => /"resultCode"\s*:\s*"?[04]"?\s*[,}]/.test(b);
  const upstream = !r.url.includes("KEY") ? r.url : raw ? r.url.replace("KEY", encodeKey(raw)) : null;
  // 전주 노선 버스 위치(웹은 TAGO 대신 이것): 예약 작업이 모을 노선 후보에는 그대로 넣음 (기관에 새로 물었을 때만, TAGO 위치와 같게)
  if (env.DB && r.area === "jeonju" && r.cacheKey.startsWith("bus/jeonju/pos/")) {
    const res = await cachedJson(request, env, ctx, "https://cache.tagohub/" + r.cacheKey, upstream, r.ttl, ok, { Accept: "application/xml" }, true, null);
    if (res.status === 200 && res.headers.get("X-Cache") === "MISS") ctx.waitUntil(noteInterest(env.DB, "JUB" + r.cacheKey.split("/").pop(), "35010").catch(() => null));
    return res;
  }
  return cachedJson(request, env, ctx, "https://cache.tagohub/" + r.cacheKey, upstream, r.ttl, ok,
    r.area === "jeonju" ? { Accept: "application/xml" } : {}, r.area === "jeonju" || r.area === "ulsan" || r.area === "daejeon", r.post ?? null);
}

/** 웹 버전 인천공항 운항 (proxy.js icnWebRequest). 정상(resultCode 00)만 1분 저장 */
async function icnWeb(request, url, env, ctx) {
  const r = icnWebRequest(url.pathname, url.search);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  const raw = env.DATA_GO_KR_KEY;
  return cachedJson(request, env, ctx, "https://cache.tagohub/" + r.cacheKey, raw ? r.url.replace("KEY", encodeKey(raw)) : null, r.ttl,
    (b) => /"resultCode"\s*:\s*"00"/.test(b));
}

/** 지하철 알림·인천공항·장애인콜택시·여객선 예보 (src/liveinfo.js). 기관 응답은 cachedJson 에 저장하고, 정리는 물을 때마다 (오래된 값을 그때그때 거름) */
async function liveWeb(request, url, env, ctx) {
  const name = url.pathname.slice("/w/live/".length), src = liveSources(name);
  if (!src) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  const raw = env.DATA_GO_KR_KEY, got = {};
  let limited = null, quota = null;
  await Promise.all(Object.entries(src).map(async ([k, x]) => {
    const res = await cachedJson(request, env, ctx, "https://cache.tagohub/" + x.cacheKey, raw ? x.url.replace("KEY", encodeKey(raw)) : null, x.ttl, x.ok);
    if (res.status === 429) limited = res;
    const text = await res.text();
    got[k] = res.ok ? text : null;
    // 하루 한도 초과는 이름을 그대로 (웹이 "밤 12시 뒤" 안내를 하게, site/js/core.js tryLater)
    if (!res.ok && text.includes("LIMITED_NUMBER_OF_SERVICE")) quota = text;
  }));
  const body = shapeLive(name, got);
  if (!body) return limited || new Response(quota || "{\"code\":\"ERROR\",\"message\":\"upstream failed\"}", { status: 502, headers: { "Content-Type": "application/json; charset=utf-8", ...WEB_HEADERS } });
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60", ...WEB_HEADERS } });
}

/** 웹 지도 범위 버스 (proxy.js klidWebRequest). 키는 KLID_BUS_KEY(없으면 공공데이터포털 키). 정상(K0)만 저장 */
async function klidWeb(request, url, env, ctx) {
  const r = klidWebRequest(url.pathname);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  const raw = env.KLID_BUS_KEY || env.DATA_GO_KR_KEY;
  const upstream = raw ? `https://apis.data.go.kr/B551982/rte/${r.op}?serviceKey=${encodeKey(raw)}&type=json&pageNo=${r.page}&numOfRows=1000&stdgCd=${r.code}` : null;
  return cachedJson(request, env, ctx, `https://cache.tagohub/klid/${r.op}/${r.code}/${r.page}`, upstream, r.ttl, (b) => /"resultCode"\s*:\s*"K0"/.test(b));
}

/** 교통안전공단 버스정보시스템 노선 버스 위치·정류장 도착 (proxy.js tsbisWebRequest). 우리 앱 이름을 밝혀 물음, 정상(success true)만 저장 */
async function tsbisWeb(request, url, env, ctx) {
  const r = tsbisWebRequest(url.pathname);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  return cachedJson(request, env, ctx, `https://cache.tagohub/tsbis/${r.kind}/${r.id}`, r.url, r.ttl, (b) => /"success"\s*:\s*true/.test(b),
    { "User-Agent": "TagoHub/1.0 (bus info app; tabolkka.pages.dev)", Referer: "https://www.tsbis.kr/search" });
}

/** 웹 버전 실시간 신호등 (proxy.js signalWebRequest). 서울은 SEOUL_SIGNAL_KEY, 울산은 KLID_BUS_KEY(없으면 공공데이터포털 키) */
async function signalWeb(request, url, env, ctx) {
  const r = signalWebRequest(url.pathname);
  if (!r) return new Response("not allowed", { status: 404, headers: WEB_HEADERS });
  if (r.kind === "seoul") {
    const key = (env.SEOUL_SIGNAL_KEY || "").trim();
    const upstream = key ? `https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xSignalPhaseTimingFusionCurrentInfo/1.0?apikey=${encodeURIComponent(key)}&itstId=${r.id}&type=json&pageNo=1&numOfRows=5` : null;
    return cachedJson(request, env, ctx, "https://cache.tagohub/signal/seoul/" + r.id, upstream, r.ttl, (b) => /itstId/.test(b));
  }
  const raw = env.KLID_BUS_KEY || env.DATA_GO_KR_KEY;
  const upstream = raw ? `https://apis.data.go.kr/B551982/rti/${r.op}?serviceKey=${encodeKey(raw)}&type=json&pageNo=1&numOfRows=1000&stdgCd=3100000000` : null;
  return cachedJson(request, env, ctx, "https://cache.tagohub/signal/ulsan/" + r.op, upstream, r.ttl, (b) => /crsrdId/.test(b));
}
