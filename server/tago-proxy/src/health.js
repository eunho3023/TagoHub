// 자료 제공처(API) 고장 확인: 30분마다 각 기관에 작은 요청을 하나씩 보내 되는지 D1(api_health)에 적어 둠.
// 서울 버스 API 가 앱에서 HTTP 401 로 조용히 고장 난 것을 사용자 화면을 보고서야 알았던 일 때문에 (2026-11-16).
//  GET /w/health → {at, now, checks: [{name, label, ok, msg, ms, at, lastOk, failSince}]} (웹 설정 화면 「자료 연결 상태」)
// 키·토큰은 응답·기록에 넣지 않음.

import { readKey, D1_DAILY_READS, writeKey, D1_DAILY_WRITES, WRITE_ROOM } from "./d1count.js";
import { encodeKey, exUrl, kstMs, newestTime, seoulArrivalUrl } from "./proxy.js";

const DG = "https://apis.data.go.kr/";
/** 공공데이터포털·기관이 키·한도 문제를 200 응답 안에 적어 보내는 말 */
const BAD = /SERVICE_KEY_IS_NOT|LIMITED_NUMBER_OF_SERVICE|SERVICE_ACCESS_DENIED|returnAuthMsg|SERVICE ERROR|APPLICATION_ERROR|ERROR-\d{3}|INFO-100|Unauthorized/i;

/**
 * 사람이 읽을 이유 (키 문제·한도 초과·기타). 공공데이터포털은 키 문제가 아닌 오류(기관 서버 시간 초과 등)도 returnAuthMsg 에 담아 보내서,
 * 예전엔 그것도 "인증 실패"로 적었음 (2026-11-22 울산 도로정보 SERVICETIMEOUT_ERROR). errMsg 를 보고 가르고, 무엇이 왔는지 같이 적음
 */
export function reason(status, body) {
  const b = String(body || "");
  const err = (/<errMsg>([^<]+)<\/errMsg>/.exec(b) || /"errMsg"\s*:\s*"([^"]+)"/.exec(b) || [])[1] || "";
  if (isPerSecondBody(b)) return "초당 요청 한도 초과 (잠깐 몰림)";
  if (/LIMITED_NUMBER_OF_SERVICE/.test(b)) return "하루 요청 한도 초과";
  if (/SERVICE_?TIME_?OUT|연결실패/i.test(b)) return `제공처 기관 서버에 닿지 못함 (${err || "시간 초과"})`;
  if (/SERVICE_KEY_IS_NOT|SERVICE_ACCESS_DENIED|INFO-100/i.test(b)) return `인증 실패 (키 확인 필요: ${(/SERVICE_KEY_IS_NOT\w*|SERVICE_ACCESS_DENIED\w*|INFO-100/i.exec(b) || [""])[0]})`;
  if (status === 401 || status === 403 || /Unauthorized/i.test(b)) return `인증 실패 (키 확인 필요: HTTP ${status})`;
  if (/returnAuthMsg/.test(b)) return `제공처 오류 응답 (${err || "returnAuthMsg"})`;
  if (status === 429) return "요청이 너무 많음";
  if (status >= 500) return `제공처 서버 오류 (HTTP ${status})`;
  // 한국도로공사는 멀쩡한 답에도 202 를 붙임 (2026-12-25): 2xx 는 내용으로 가림
  if (status < 200 || status > 299) return `HTTP ${status}`;
  if (BAD.test(b)) return "제공처 오류 응답";
  return null;
}

/** 한국도로공사 답에서 가장 새 측정 시각 (ms). 줄이 하나도 없으면 undefined, 못 읽으면 null. 글이 커서(2MB 넘음) JSON 으로 풀지 않고 앞부분만 봄 */
const exTime = (b, now) => {
  const s = b.slice(0, 60000), times = [];
  for (const m of s.matchAll(/\{[^{}]*\}/g)) {
    const d = /"stdDate"\s*:\s*"?(\d{8})/.exec(m[0]), h = /"stdHour"\s*:\s*"?(\d{4})/.exec(m[0]);
    if (d && h) times.push(d[1] + h[1]);
  }
  if (!times.length) return /"(?:vdsId|conzoneId)"/.test(s) ? null : undefined;
  return kstMs(newestTime(times, now));
};
/** 측정 시각이 이보다 오래되면 제공처가 멈춘 것 (한국도로공사는 평소에도 15~20분 늦게 옴) */
export const LATE_MS = 45 * 60000;

/**
 * 확인할 곳. url(env) 가 null 이면(키 없음) 건너뜀. ok(body) 는 200 이고 오류 말이 없을 때 내용까지 맞는지.
 * time(body, now): 자료의 측정 시각(ms). 답은 정상(200)인데 옛 자료를 계속 주는 것을 알아봄 (2026-12-24 도로공사 정체가 두 시간 전에서 멈췄는데 점검은 정상이었음).
 * undefined 면 시각을 안 봄(정체 구간이 하나도 없음)
 * few(body): 줄이 적어 그 자료만으로는 멈췄다고 할 수 없는지. 그때는 doubt 에만 적고, withLate 에 적은 곳도 옛 자료면 같이 고장으로 ([settleDoubts])
 */
export const CHECKS = [
  {
    name: "tago_arrival", label: "TAGO 버스 도착 (전국)",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}1613000/ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&cityCode=35010&nodeId=JUB306101044&numOfRows=1&_type=json`,
    ok: (b) => /"resultCode"\s*:\s*"00"|<resultCode>00</.test(b),
  },
  {
    name: "tago_route", label: "TAGO 노선 정보 (전국)",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}1613000/BusRouteInfoInqireService/getRouteInfoIem?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&cityCode=35010&routeId=JUB305001764&_type=json`,
    ok: (b) => /"resultCode"\s*:\s*"00"|<resultCode>00</.test(b),
  },
  {
    name: "seoul_bus", label: "서울 버스",
    url: (e) => e.DATA_GO_KR_KEY && `http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&arsId=04504&resultType=json`,
    ok: (b) => /"headerCd"\s*:\s*"0"/.test(b),
  },
  {
    name: "seoul_traffic", label: "서울 도로 소통·돌발 (TOPIS)",
    url: (e) => e.SEOUL_SUBWAY_KEY && `http://openapi.seoul.go.kr:8088/${encodeURIComponent(e.SEOUL_SUBWAY_KEY.trim())}/xml/AccInfo/1/1`,
    ok: (b) => /INFO-000|<list_total_count>/.test(b),
  },
  {
    // INFO-200 은 "해당하는 데이터가 없습니다": 첫차 전 새벽엔 오는 열차가 없어 이렇게 답함 (고장 아님, 2026-12-25)
    name: "seoul_subway", label: "서울 지하철 도착",
    url: (e) => e.SEOUL_SUBWAY_KEY && seoulArrivalUrl("서울", e.SEOUL_SUBWAY_KEY).replace("/0/60/", "/0/1/"),
    ok: (b) => /"code"\s*:\s*"INFO-[02]00"|realtimeArrivalList/.test(b),
  },
  {
    name: "gyeonggi_bus", label: "경기 버스",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}6410000/busrouteservice/v2/getBusRouteInfoItemv2?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&routeId=200000085&format=json`,
    ok: (b) => /"resultCode"\s*:\s*0\b|"resultCode"\s*:\s*"0"/.test(b),
  },
  {
    name: "jeonju_bus", label: "전주 버스",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}4641000/nosun/bus_nosun_drawing_common?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&brtStdid=305001764`,
    ok: (b) => /<code[^>]*>000<\/code>/.test(b),
  },
  {
    // 대전 BIS 정류장 도착 (정부청사역 근처 8001378). 정상은 headerCd 0
    name: "daejeon_bus", label: "대전 버스",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}6300000/arrive/getArrInfoByStopID?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&BusStopID=8001378`,
    ok: (b) => /<headerCd>[04]<\/headerCd>/.test(b),
  },
  {
    // 한국지역정보개발원 전국 공영자전거 (서울 밖 10곳 대여소, 지도 공영자전거 층). 정상은 resultCode K0
    name: "bike_kr", label: "전국 공영자전거",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}B551982/pbdo_v2/inf_101_00010002_v2?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&pageNo=1&numOfRows=1&type=JSON&lcgvmnInstCd=3611000000`,
    ok: (b) => /"resultCode"\s*:\s*"K0"/.test(b),
  },
  {
    // 부산시청 정류장 도착 (2026-12-30: 부산·광주·교통안전공단은 고장 나도 어느 서버 문제인지 알려 주지 못했음)
    name: "busan_bus", label: "부산 버스",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}6260000/BusanBIMS/stopArrByBstopid?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&bstopid=505780000`,
    ok: (b) => /<resultCode>00<\/resultCode>/.test(b),
  },
  {
    name: "gwangju_bus", label: "광주 버스",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}6290000/gj_bis/arriveInfo?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&BUSSTOP_ID=116`,
    ok: (b) => /RESULT_CODE\W+SUCCESS/.test(b),
  },
  {
    // 구례공영버스터미널 도착 (시·군 52곳이 쓰는 곳, index.js tsbisWeb 과 같은 주소)
    name: "tsbis", label: "시·군 버스 (한국교통안전공단)",
    url: () => "https://www.tsbis.kr/api/stations/331000054/arrivals",
    init: { headers: { "User-Agent": "TagoHub/1.0 (bus info app; tabolkka.pages.dev)", Referer: "https://www.tsbis.kr/search" } },
    ok: (b) => /"success"\s*:\s*true/.test(b),
  },
  {
    name: "ulsan_bus", label: "울산 버스",
    url: (e) => e.DATA_GO_KR_KEY && `${DG}6310000/bis/getBusArrivalInfo?serviceKey=${encodeKey(e.DATA_GO_KR_KEY)}&stopid=193012313&pageNo=1&numOfRows=1&_type=xml`,
    ok: (b) => /<resultCode>200<\/resultCode>/.test(b),
  },
  {
    // 웹·앱이 실제로 쓰는 정류장 도착(제주시청 406000110). 예전엔 노선 번호 목록(POST getBusRouteNum)을 물었는데,
    // 그 기능만 Cloudflare 에서 504 가 나 도착은 되는데도 고장으로 보였음 (2026-11-23)
    name: "jeju_bus", label: "제주 버스",
    url: () => "https://bus.jeju.go.kr/api/searchArrivalInfoList.do?station_id=406000110",
    init: { headers: { "User-Agent": "Mozilla/5.0 (compatible; TagoHub/1.0)", Accept: "application/json" } },
    ok: (b) => b.trim().startsWith("[") || b.trim().startsWith("{"),
  },
  {
    // 장소·주소 검색, 좌표 → 주소 (src/pubgeo.js, 11월 30일부터 카카오 대신)
    name: "vworld", label: "브이월드 장소·주소 (국토교통부)",
    url: (e) => e.VWORLD_KEY && `https://api.vworld.kr/req/search?service=search&request=search&version=2.0&crs=EPSG:4326&size=1&page=1&type=place&format=json&errorformat=json&query=${encodeURIComponent("서울역")}&key=${encodeURIComponent(e.VWORLD_KEY.trim())}`,
    ok: (b) => /"status"\s*:\s*"OK"/.test(b),
  },
  {
    // 브이월드가 안 될 때 좌표 → 주소 (src/pubgeo.js sgisLookup). 해외(Cloudflare)에서 바로 되는지 보려고 인증만 확인. 답의 토큰은 적지 않음
    name: "sgis", label: "통계청 SGIS 주소 (브이월드 대신)",
    url: (e) => e.SGIS_KEY && e.SGIS_SECRET && `https://sgisapi.mods.go.kr/OpenAPI3/auth/authentication.json?consumer_key=${encodeURIComponent(e.SGIS_KEY.trim())}&consumer_secret=${encodeURIComponent(e.SGIS_SECRET.trim())}`,
    ok: (b) => /"errCd"\s*:\s*0\b/.test(b) && /"accessToken"/.test(b),
  },
  {
    // 주유소 (src/pubgeo.js): 서울역 둘레 1km
    name: "opinet", label: "오피넷 주유소 (한국석유공사)",
    url: (e) => e.OPINET_KEY && `https://www.opinet.co.kr/api/aroundAll.do?code=${encodeURIComponent(e.OPINET_KEY.trim())}&x=309251&y=550771&radius=1000&prodcd=B027&sort=2&out=json`,
    ok: (b) => /"OIL"\s*:\s*\[/.test(b),
    // 무료 키는 하루 300번뿐인데 29분마다 물으면 점검만으로 약 50번을 씀 → 정상이면 3시간에 한 번 (2026-12-23)
    everyMs: 3 * 3600 * 1000,
  },
  {
    name: "ex_flow", label: "고속도로 소통 (한국도로공사)",
    url: (e) => e.EX_API_KEY && exUrl("odtraffic/trafficAmountByRealtime", "1", e.EX_API_KEY),
    init: { headers: { "User-Agent": "Mozilla/5.0 (compatible; TagoHub/1.0)", Accept: "application/json" } },
    ok: (b) => /"code"\s*:\s*"SUCCESS"/i.test(b), time: (b, now) => exTime(b, now) ?? null,
  },
  {
    name: "ex_jam", label: "고속도로 정체 구간 (한국도로공사)",
    url: (e) => e.EX_API_KEY && exUrl("odtraffic/trafficAmountByCongest", "1", e.EX_API_KEY),
    init: { headers: { "User-Agent": "Mozilla/5.0 (compatible; TagoHub/1.0)", Accept: "application/json" } },
    // 막히는 곳이 몇 없을 때는 멈춘 검지기 하나만 남을 수 있어(새벽) 줄이 10개가 안 되면 혼자서는 고장으로 보지 않고, 전국 소통(ex_flow)도 멈췄을 때만.
    // 예전엔 아예 안 봐서 둘 다 19:41 에서 멈춘 날 2건만 오는 정체가 "정상"으로 나왔음 (2026-12-26)
    ok: (b) => /"code"\s*:\s*"SUCCESS"/i.test(b), time: exTime,
    few: (b) => (b.match(/"vdsId"/g) || []).length < 10, withLate: "ex_flow",
  },
  {
    // 서울역 둘레 작은 네모만 (국내 중계로)
    name: "its_flow", label: "도로 소통 (국가교통정보센터)",
    url: (e) => e.ITS_API_KEY && "https://openapi.its.go.kr:9443/trafficInfo?" + new URLSearchParams({ apiKey: e.ITS_API_KEY.trim(), type: "all", drcType: "all", minX: "126.96", maxX: "126.98", minY: "37.54", maxY: "37.56", getType: "json" }),
    ok: (b) => /"items"\s*:\s*\[\s*\{/.test(b),
    time: (b, now) => kstMs(newestTime([...b.matchAll(/"createdDate"\s*:\s*"?(\d{12})/g)].map((m) => m[1]), now)),
  },
];

/** 키 글자를 지움 (기록·응답에 키가 남지 않게) */
function scrub(text, env) {
  let t = String(text || "");
  for (const k of [env.DATA_GO_KR_KEY, env.SEOUL_SUBWAY_KEY, env.VWORLD_KEY, env.OPINET_KEY, env.EX_API_KEY, env.ITS_API_KEY, env.SGIS_KEY, env.SGIS_SECRET]) {
    const v = (k || "").trim();
    if (v) t = t.split(v).join("").split(encodeKey(v)).join("").split(encodeURIComponent(v)).join("");
  }
  return t.slice(0, 120);
}

/** 자료의 측정 시각이 멈췄으면 그 까닭 (아니면 null) */
function lateWhy(c, body, now) {
  if (!c.time) return null;
  const at = c.time(body, now);
  if (at === undefined) return c.few ? "정체 구간이 하나도 없다고 옴 (고속도로 소통 자료도 멈춰 있어 믿을 수 없음)" : null;
  if (at === null) return "자료의 측정 시각을 읽지 못함";
  const min = Math.round((now - at) / 60000);
  return now - at > LATE_MS ? `옛 자료를 계속 줌 (${min >= 120 ? Math.floor(min / 60) + "시간" : min + "분"} 전 것에서 멈춤)` : null;
}

/** 한 곳 확인 → {ok, msg, ms} (키 없으면 null). 옛 자료라서 실패면 late: true, 옛것 같지만 줄이 적어 혼자 못 정하면 ok 에 doubt: 까닭 */
export async function checkOne(c, env, fetcher = fetch, now = () => Date.now()) {
  const url = c.url(env);
  if (!url) return null;
  const init = typeof c.init === "function" ? c.init(env) : c.init;
  const t0 = now();
  try {
    const r = await fetcher(url, { ...(init || {}), signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
    const body = await r.text();
    // 내용이 다르면 응답 앞부분을 같이 남김 (무엇이 왔는지 알 수 있게, 키는 scrub 이 지움)
    const why = reason(r.status, body) || (c.ok(body) ? null : "응답 내용이 예상과 다름: " + body.replace(/<\?xml[^>]*>/, "").replace(/\s+/g, " ").trim().slice(0, 60));
    const late = why ? null : lateWhy(c, body, now());
    if (late && c.few && c.few(body)) return { ok: true, msg: "", ms: now() - t0, doubt: late };
    return { ok: !why && !late, msg: why || late ? scrub(why || late, env) : "", ms: now() - t0, ...(late ? { late: true } : {}) };
  } catch (e) {
    return { ok: false, msg: scrub("연결 실패: " + (e && e.name === "TimeoutError" ? "15초 안에 답 없음" : (e && e.message) || e), env), ms: now() - t0 };
  }
}

/** 혼자 못 정한 곳(doubt)을 같은 제공처의 다른 자료(withLate)로 정함: 그쪽도 옛 자료면 고장. results: [[확인할 곳, 결과], …] (결과를 고쳐 씀) */
export function settleDoubts(results) {
  const late = new Set(results.filter(([, r]) => r && r.late).map(([c]) => c.name));
  for (const [c, r] of results) if (r && r.doubt && late.has(c.withLate)) { r.ok = false; r.msg = r.doubt; r.late = true; }
  return results;
}

async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS api_health (name TEXT PRIMARY KEY, ok INTEGER NOT NULL, msg TEXT, ms INTEGER, at INTEGER NOT NULL, last_ok INTEGER, fail_since INTEGER) WITHOUT ROWID").run();
}

/** 확인할 때가 됐는지 (마지막 확인이 29분 넘게 지났거나 기록이 없음).
 * 예전엔 정각 0분·30분에 불렸을 때만 확인했는데, GitHub 예약이 6시간에 한 번꼴로만 돌아(2026-11-23) 13시간씩 멈췄음 */
export const HEALTH_EVERY_MS = 29 * 60 * 1000;
export async function healthDue(env, now = Date.now()) {
  if (!env.DB) return false;
  await ensure(env.DB);
  const row = await env.DB.prepare("SELECT MAX(at) AS at FROM api_health").first();
  return !row || row.at == null || now - row.at >= HEALTH_EVERY_MS;
}

/** 예약 작업: 모두 확인해 기록 (한 번에 13곳 + D1 쓰기 몇 번: 바깥 요청 50번 한도 안) */
/**
 * 고장 표시는 두 번 이어서(30분 간격 확인 두 번) 실패해야: 처음 실패는 fail_since·msg 만 적고 ok 는 그대로.
 * retryMs: 실패한 곳을 같은 확인 안에서 다시 묻기까지 (시험은 0)
 * used: 지금까지 바깥에 물은 수. 다시 묻기는 HEALTH_FETCHES 안에서만 (한 곳에 최대 2번: 중계 + 바로)
 */
export const HEALTH_FETCHES = 40;
export async function healthCron(env, fetcher = fetch, retryMs = 2000, used = () => 0) {
  if (!env.DB) return { skip: "no db" };
  await ensure(env.DB);
  const at = Date.now();
  // everyMs 가 있는 곳은 지난번이 정상이고 아직 그만큼 안 지났으면 건너뜀 (고장 중이면 매번 다시 봄)
  let past = new Map();
  try { past = new Map(((await env.DB.prepare("SELECT name, at, ok, fail_since FROM api_health").all()).results || []).map((r) => [r.name, r])); } catch { /* 기록을 못 읽으면 모두 확인 */ }
  const rest = (c) => { const p = c.everyMs && past.get(c.name); return !!p && !!p.ok && p.fail_since == null && at - p.at < c.everyMs - 60000; };
  // 실패하면 2초 뒤 한 번 더 (공공데이터포털이 요청 절반을 HTTP_ERROR 로 끝내던 때 한 번 실패로 빨갛게 떴음, 2026-11-24)
  const results = await Promise.all(CHECKS.filter((c) => !rest(c)).map(async (c) => [c, await checkOne(c, env, fetcher)]));
  const again = retryMs < 0 ? [] : results.filter(([, r]) => r && !r.ok).slice(0, Math.max(0, Math.floor((HEALTH_FETCHES - used()) / 2)));
  if (again.length) {
    await new Promise((ok) => setTimeout(ok, retryMs));
    await Promise.all(again.map(async (x) => { x[1] = await checkOne(x[0], env, fetcher); }));
  }
  settleDoubts(results);
  const stmts = [];
  for (const [c, r] of results) {
    // 우리 서버의 요청 수 한도에 걸려 못 물은 것은 그 기관의 고장이 아님 → 적지 않고 지난 기록 그대로
    if (!r || /Too many subrequests/i.test(r.msg)) continue;
    stmts.push(env.DB.prepare(
      `INSERT INTO api_health (name, ok, msg, ms, at, last_ok, fail_since) VALUES (?1, ?2, ?3, ?4, ?5, CASE WHEN ?2 = 1 THEN ?5 END, CASE WHEN ?2 = 0 THEN ?5 END)
       ON CONFLICT(name) DO UPDATE SET ok = CASE WHEN ?2 = 1 THEN 1 WHEN api_health.fail_since IS NOT NULL THEN 0 ELSE api_health.ok END, msg = ?3, ms = ?4, at = ?5,
         last_ok = CASE WHEN ?2 = 1 THEN ?5 ELSE api_health.last_ok END,
         fail_since = CASE WHEN ?2 = 1 THEN NULL ELSE COALESCE(api_health.fail_since, ?5) END`,
    ).bind(c.name, r.ok ? 1 : 0, r.msg, r.ms, at));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return { at, checked: stmts.length, failed: results.filter(([, r]) => r && !r.ok).map(([c]) => c.name) };
}

// ── 실제 요청에서 하루 한도 초과 알아보기 ──
// 고장 확인은 기관마다 한 가지 요청만 해 봐서, 지하철 시간표·경기 노선 정류장처럼 다른 서비스의 한도가 차도 몰랐음 (2026-11-22).
// 그래서 사용자 요청에 대한 실제 응답에 LIMITED_NUMBER_OF_SERVICE 가 오면 서비스별로 적어 두고 /w/health 에 오늘 것을 보여 줌.

/** 공공데이터포털 서비스 이름 (기관번호/서비스) → 사람이 읽을 이름. 없으면 서비스 이름 그대로 */
export const QUOTA_LABELS = {
  "B554035/oprt": "연안여객선 운항",
  "B553077/api": "상가정보",
  "1613000/SubwayInfoService": "TAGO 지하철 정보",
  "1613000/BusRouteInfoInqireService": "TAGO 노선 정보",
  "1613000/ArvlInfoInqireService": "TAGO 버스 도착",
  "1613000/BusLcInfoInqireService": "TAGO 버스 위치",
  "1613000/BusSttnInfoInqireService": "TAGO 정류장 정보",
  "6410000/busrouteservice": "경기 버스 노선",
  "6410000/busarrivalservice": "경기 버스 도착",
  "6410000/busstationservice": "경기 정류장",
  "6410000/buslocationservice": "경기 버스 위치",
  "6300000/arrive": "대전 버스 도착",
  "6310000/bis": "울산 버스",
  "6260000/BusanBIMS": "부산 버스",
  "6290000/gj_bis": "광주 버스",
  "4641000/nosun": "전주 버스 노선",
  "B551982/pbdo_v2": "전국 공영자전거",
  "B551982/tsdo_v3": "장애인콜택시 현황",
  "B553766/ntce": "서울 지하철 알림",
  "B554035/tmr": "여객선 내일 예보",
  "B551177/statusOfDepartureCongestion": "인천공항 1터미널 출국장",
  "B551177/statusOfDepartureCongestionT2": "인천공항 2터미널 출국장",
  "B551177/StatusOfParking": "인천공항 주차",
  "B551177/BusInformation": "인천공항 버스",
};

/** 주소·경로 → "기관번호/서비스" (apis.data.go.kr 만, 아니면 null) */
export function quotaService(target) {
  const m = /^(?:https?:\/\/apis\.data\.go\.kr)?\/?(\w+)\/(\w+)/.exec(String(target || ""));
  if (!m || !/^(?:https?:\/\/apis\.data\.go\.kr|\/?\d|\/?B\d)/.test(String(target))) return null;
  return m[1] + "/" + m[2];
}

/**
 * 초당 요청 한도 초과 응답인지 (LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR, 까닭 번호 23).
 * 하루 한도와 이름이 비슷해 예전엔 하루 한도로 적었음: 2026-11-25·26 아침 7시 "TAGO 버스 위치 하루 한도 초과"는 사실 이것이었고,
 * 바로 다시 물으면 받아졌음. 잠깐 쉬고 다시 물으면 됨
 */
export function isPerSecondBody(body) { return /LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND|<returnReasonCode>\s*23\s*</.test(String(body || "").slice(0, 4000)); }

/** 초당 한도 오류 뒤 다시 묻는 횟수와 기다림 (0.3~0.6초, 1~1.5초: 다른 요청과 겹치지 않게 조금씩 다르게) */
export const PER_SECOND_RETRIES = 2;
export const perSecondWait = (i, rnd = Math.random()) => (i === 0 ? 300 : 1000) + Math.floor(rnd * (i === 0 ? 300 : 500));

/** 하루 한도 초과 응답인지 (초당 한도는 뺌) */
export function isQuotaBody(body) { return /LIMITED_NUMBER_OF_SERVICE/.test(String(body || "").slice(0, 4000)) && !isPerSecondBody(body); }

const quotaMemo = new Map();
/** 실제 응답이 한도 초과면 서비스별로 적어 둠 (같은 서비스는 1분에 한 번만 씀). 실패해도 조용히 */
export async function noteQuota(env, target, body, now = Date.now()) {
  if (!env.DB || !isQuotaBody(body)) return false;
  const svc = quotaService(target);
  if (!svc || now - (quotaMemo.get(svc) || 0) < 60000) return false;
  quotaMemo.set(svc, now);
  try {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS api_quota (svc TEXT PRIMARY KEY, at INTEGER NOT NULL, first INTEGER NOT NULL) WITHOUT ROWID").run();
    // first: 오늘(한국 시각) 처음 넘은 때. 날이 바뀐 뒤 다시 넘으면 새로 씀
    await env.DB.prepare(`INSERT INTO api_quota (svc, at, first) VALUES (?1, ?2, ?2)
      ON CONFLICT(svc) DO UPDATE SET at = ?2, first = CASE WHEN api_quota.at < ?3 THEN ?2 ELSE api_quota.first END`).bind(svc, now, kstMidnight(now)).run();
    return true;
  } catch { return false; }
}
const okMemo = new Map();
/**
 * 그 서비스가 다시 정상으로 답하면 오늘 적어 둔 한도 초과를 지움 (같은 서비스는 1분에 한 번만 씀).
 * 진짜 하루 한도라면 자정 전엔 정상 답이 올 수 없음. 잠깐 몰린 것(초당 한도 등)이 자정까지 "하루 한도 초과"로 남아 헷갈렸음 (2026-11-26 TAGO 버스 위치)
 */
export async function clearQuota(env, target, now = Date.now()) {
  if (!env.DB) return false;
  const svc = quotaService(target);
  if (!svc || now - (okMemo.get(svc) || 0) < 60000) return false;
  okMemo.set(svc, now);
  try {
    await env.DB.prepare("DELETE FROM api_quota WHERE svc = ?1 AND at < ?2").bind(svc, now).run();
    return true;
  } catch { return false; }   // 표가 아직 없음 등
}
export function _resetQuotaMemo() { quotaMemo.clear(); okMemo.clear(); }

/** 한국 시각 오늘 0시 (ms). 공공데이터포털 하루 한도는 한국 자정에 풀림 */
export function kstMidnight(now = Date.now()) {
  const K = 9 * 3600 * 1000;
  return Math.floor((now + K) / 86400000) * 86400000 - K;
}

/** 중계·예약 작업·오늘 한도 초과를 고장 확인 줄 모양으로 (D1 에 이미 있는 기록으로 바로 계산, 바깥 요청 없음) */
export async function extraChecks(env, now = Date.now()) {
  const out = [];
  const min = (ms) => Math.max(0, Math.round(ms / 60000));
  // 국내 중계 (Lightsail 서울 또는 집 노트북): 5분마다 안부, 15분 넘게 없으면 꺼진 것 (src/krrelay.js)
  const relay = await env.DB.prepare("SELECT at FROM kr_relay WHERE id = 1").first().catch(() => null);
  if (env.RELAY_KEY || relay) {
    const ago = relay ? now - relay.at : null;
    const ok = ago != null && ago < 15 * 60 * 1000;
    out.push({ name: "kr_relay", label: "국내 중계", ok, msg: ok ? "" : relay ? `${min(ago)}분째 소식 없음 · 중계 서버(Lightsail·노트북) 확인 필요` : "등록된 적 없음",
      ms: null, at: relay ? relay.at : null, lastOk: relay ? relay.at : null, failSince: ok || !relay ? null : relay.at + 15 * 60 * 1000 });
  }
  // 예약 작업 (노트북이 1분마다 /w/cron, GitHub 은 예비): 10분 넘게 안 불렸으면 고장
  const cron = await env.DB.prepare("SELECT v FROM poll_meta WHERE k = 'cron:last'").first().catch(() => null);
  if (cron && cron.v) {
    const ago = now - cron.v, ok = ago < 10 * 60 * 1000;
    out.push({ name: "cron", label: "예약 작업 (1분마다)", ok, msg: ok ? "" : `${min(ago)}분째 안 돎 · 노트북 중계 확인 필요`, ms: null, at: cron.v, lastOk: cron.v, failSince: ok ? null : cron.v });
  }
  // 서버 저장소(D1) 오늘 읽은 줄 (src/d1count.js 가 센 것, UTC 0시 = 오전 9시에 새로). 한도 500만의 80% 넘으면 고장으로
  const reads = await env.DB.prepare("SELECT v FROM poll_meta WHERE k = ?").bind(readKey(now)).first().catch(() => null);
  if (reads && reads.v != null) {
    const n = +reads.v, pct = Math.round((n / D1_DAILY_READS) * 100), ok = n < D1_DAILY_READS * 0.8;
    const man = (x) => (x >= 10000 ? Math.round(x / 10000) + "만" : String(x));
    out.push({ name: "d1_reads", label: "서버 저장소 오늘 읽기 (D1)", ok, info: ok,
      msg: `${man(n)} 줄 · 하루 한도 500만의 ${pct}%` + (ok ? "" : " · 오전 9시에 풀릴 때까지 넘으면 노선 모양 저장·운행 기록이 멈춤"),
      ms: null, at: now, lastOk: ok ? now : null, failSince: ok ? null : now });
  }
  // 오늘 쓴 줄: 6만을 넘으면 부가 기록을 멈춤(정상), 9만을 넘으면 중계 주소·로그인 저장이 막힐 수 있어 고장으로
  const wrote = await env.DB.prepare("SELECT v FROM poll_meta WHERE k = ?").bind(writeKey(now)).first().catch(() => null);
  if (wrote && wrote.v != null) {
    const n = +wrote.v, pct = Math.round((n / D1_DAILY_WRITES) * 100), ok = n < D1_DAILY_WRITES * 0.9;
    out.push({ name: "d1_writes", label: "서버 저장소 오늘 쓰기 (D1)", ok, info: ok,
      msg: `하루 한도 10만 줄의 ${pct}%` + (!ok ? " · 넘으면 오전 9시까지 로그인·연동 저장이 멈춤" : n >= WRITE_ROOM ? " · 운행 기록 모으기는 오전 9시까지 쉼" : ""),
      ms: null, at: now, lastOk: ok ? now : null, failSince: ok ? null : now });
  }
  // 이번 주 노선 자료: 지난주보다 정류장 순서가 바뀐·새로 생긴·없어진 노선 (자료 갱신 build_data.route_changes → 웹 자료 manifest).
  // 정보만 보여 줌. 한 지역에서 노선 30% 넘게 한꺼번에 없어지면 자료가 잘못 받아진 것일 수 있어 고장으로
  const ch = await routeChangesCheck(env).catch(() => null);
  if (ch) out.push(ch);
  // 오늘 하루 한도를 넘은 서비스 (실제 요청에서 알아본 것)
  const rows = (await env.DB.prepare("SELECT svc, at, first FROM api_quota WHERE at >= ?").bind(kstMidnight(now)).all().catch(() => null))?.results || [];
  for (const r of rows) out.push({ name: "quota:" + r.svc, label: (QUOTA_LABELS[r.svc] || r.svc) + " 하루 한도", ok: false, msg: "오늘 하루 요청 한도 초과 · 밤 12시에 풀려요", ms: null, at: r.at, lastOk: null, failSince: r.first });
  return out;
}

/** 웹 자료 manifest.json 의 routeChanges → 상태 줄 하나 (없으면 null) */
export async function routeChangesCheck(env) {
  if (!env.ASSETS) return null;
  const r = await env.ASSETS.fetch(new Request("https://assets.local/data/manifest.json"));
  if (!r.ok) return null;
  const m = await r.json();
  const ch = m.routeChanges || {};
  const moved = Object.entries(ch).filter(([, v]) => v.changed + v.added + v.removed > 0)
    .sort((a, b) => (b[1].changed + b[1].added + b[1].removed) - (a[1].changed + a[1].added + a[1].removed));
  if (!Object.keys(ch).length) return null;
  const odd = moved.filter(([, v]) => v.removed > 20 && v.removed > 0.3 * (v.routes + v.removed));
  const parts = moved.slice(0, 6).map(([k, v]) => `${k} ${[v.changed && `순서 ${v.changed}`, v.added && `새 ${v.added}`, v.removed && `없어짐 ${v.removed}`].filter(Boolean).join("·")}`);
  const at = m.built ? m.built * 1000 : null;
  return { name: "route_changes", label: "이번 주 노선 바뀜 (지난주와 견줌)", ok: odd.length === 0, info: true, changes: ch,
    msg: (odd.length ? `확인 필요: ${odd.map(([k]) => k).join("·")} 노선이 한꺼번에 많이 없어짐 · ` : "") + (parts.join(", ") || "바뀐 노선 없음"),
    ms: null, at, lastOk: odd.length ? null : at, failSince: odd.length ? at : null };
}

/** /w/health */
export async function handleHealth(env) {
  const head = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
  if (!env.DB) return new Response(JSON.stringify({ error: "no db" }), { status: 503, headers: head });
  let rows;
  try {
    await ensure(env.DB);
    rows = (await env.DB.prepare("SELECT name, ok, msg, ms, at, last_ok, fail_since FROM api_health").all()).results || [];
  } catch (e) {
    // D1 이 안 되면(하루 읽기 한도 초과 등) 그 사실만이라도 보여 줌. 예전엔 오류(1101)로 상태 화면이 아예 안 열렸음 (2026-12-02 아침)
    const why = String((e && e.message) || e);
    const limit = /limit|exceeded/i.test(why);
    return new Response(JSON.stringify({ at: Date.now(), checks: [{ name: "d1", label: "서버 저장소 (D1)", ok: false,
      msg: limit ? "하루 읽기 한도 초과 · 오전 9시(UTC 자정)에 풀려요. 실시간 도착은 그대로, 노선 모양 저장·운행 기록만 멈춤" : "저장소 오류: " + why.slice(0, 120),
      ms: null, at: Date.now(), lastOk: null, failSince: null }] }), { headers: head });
  }
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  const checks = CHECKS.map((c) => {
    const r = by[c.name];
    const opt = c.optional ? { optional: true } : {};
    return r ? { name: c.name, label: c.label, ok: !!r.ok, msg: r.msg || "", ms: r.ms, at: r.at, lastOk: r.last_ok, failSince: r.fail_since, ...opt } : { name: c.name, label: c.label, ok: null, ...opt };
  });
  const extra = await extraChecks(env).catch(() => []);
  // at: 30분마다 하는 제공처 점검의 마지막 시각 (설정 화면 "○분 전 확인"). now: 이 답을 만든 시각 (중계·예약 작업처럼 매번 새로 보는 항목의 기준)
  return new Response(JSON.stringify({ at: Math.max(0, ...rows.map((r) => r.at || 0)) || null, now: Date.now(), checks: checks.concat(extra) }), { headers: head });
}
