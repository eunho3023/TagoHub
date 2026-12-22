// 서버가 스스로 통과 기록 모으기 (정류장 시간표용).
// 사람들이 연 노선(관심도)을 골라, 예약 작업이 2분 간격으로 TAGO 노선별 버스 위치를 물어
// 정류장을 옮겨 간 버스의 통과 시각을 저장 (src/log.js hitsFromBusLc). 노선 모양용 GPS 칸도 같이 (src/gps.js).
// 공공데이터 하루 사용량을 지키려고 하루 POLL_PER_DAY(기본 3,000)번까지만, 오전 5시~자정(한국 시각)에만 물음.
// 전국 노선 돌기(2026-12-17, 사용자 요청): 아무도 안 보는 노선도 기록이 쌓이게, 자료 조각 sweep.json(TAGO 실시간 노선 1만 8천여 개)을
// 6개씩 10분(2분 간격 5번) 보고 다음 6개로. 하루 SWEEP_PER_DAY(기본 2,000)번까지(D1 하루 쓰기·기관 하루 한도를 넉넉히 남김), 기관이 하루 한도를 넘었다고 하면 그날은 멈춤.

import { upstreamUrl, webRequest, cacheable } from "./proxy.js";
import { hitsFromBusLc, prevStore } from "./log.js";
import { recordGps } from "./gps.js";
import { bucket } from "./shape.js";
import { noteUse, pruneUse } from "./usage.js";
import { roomToWrite } from "./d1count.js";

const PER_DAY = 3000, PER_RUN = 3, ACTIVE = 6, GAP_MS = 2 * 60000, KEEP_MS = 7 * 86400000;
export const SWEEP_PER_DAY = 2000, SWEEP_GROUP = 6, SWEEP_ROUNDS = 5;
// 요청 사이 간격: 관심 노선 3개 + 전국 돌기 3개를 잇달아 물으니 기관이 초당 한도(persec)로 막았음 (하루 38번, 2026-12-17)
const SPACING_MS = 400;
const spacing = (env) => new Promise((r) => setTimeout(r, env.POLL_SPACING_MS != null ? +env.POLL_SPACING_MS : SPACING_MS));
const ID = /^[A-Za-z0-9_-]{1,32}$/;
let ready = false;

async function ensure(db) {
  if (ready) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS route_interest (route_id TEXT PRIMARY KEY, city TEXT, score REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL, polled INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS poll_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID").run();
  // 관심도 높은 순으로 몇 개만 볼 때 표 전체(1,800줄)를 훑지 않게. 예전엔 매분 이 질의 하나가 하루 D1 읽기 190만 줄 (2026-12-02, 한도 500만)
  await db.prepare("CREATE INDEX IF NOT EXISTS route_interest_score ON route_interest (score DESC)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS sweep_state (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID").run();
  ready = true;
}

/** 누군가 이 노선의 버스 위치를 보면 관심도 +1 (예약 작업이 많이 보는 노선부터 모음) */
export async function noteInterest(db, routeId, city, nowMs = Date.now()) {
  if (!db || !ID.test(routeId || "") || !/^\d{1,6}$/.test(city || "")) return;
  await ensure(db);
  await db.prepare("INSERT INTO route_interest (route_id, city, score, at) VALUES (?, ?, 1, ?) ON CONFLICT(route_id) DO UPDATE SET score = score + 1, at = excluded.at, city = excluded.city")
    .bind(routeId, city, nowMs).run();
}

/** 한국 시각 날짜 문자열과 시 */
function kst(nowMs) {
  const d = new Date(nowMs + 9 * 3600000);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

/** 노선 정류장 순번 → 정류장 id (자료 조각 노선, 사이 정류장 통과 시각 채우기용) */
async function ordMap(env, routeId) {
  try {
    const r = await env.ASSETS.fetch(new Request(`https://assets.local/data/routes/${bucket(routeId)}.json`));
    if (!r.ok) return null;
    const rt = (await r.json())[routeId];
    if (!rt || !Array.isArray(rt.stops)) return null;
    return new Map(rt.stops.filter((s) => s[1]).map((s) => [+s[0], String(s[1])]));
  } catch (_) { return null; }
}

/** 실패 까닭 이름 (/w/poll/status 의 why): 무엇 때문에 실패가 많은지 보려고 (2026-11-23 실패가 성공보다 많았음) */
export function badWhy(status, body) {
  const b = String(body || "").slice(0, 4000);
  if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND/.test(b)) return "persec";
  if (/LIMITED_NUMBER_OF_SERVICE/.test(b)) return "quota";
  if (/SERVICE_KEY_IS_NOT|SERVICE_ACCESS_DENIED/.test(b)) return "key";
  if (/<resultCode>99<\/resultCode>|"resultCode"\s*:\s*"?99\b/.test(b)) return "busy99";
  if (status !== 200) return "http" + status;
  // 공공데이터포털이 200 안에 적어 보낸 오류 이름 (HTTP_ERROR·SERVICETIMEOUT_ERROR·APPLICATION_ERROR 등). 예전엔 모두 "other" 라 원인을 몰랐음
  const err = (/<errMsg>\s*([A-Za-z_ ]{2,40}?)\s*<\/errMsg>/.exec(b) || /"errMsg"\s*:\s*"([A-Za-z_ ]{2,40})"/.exec(b) || [])[1];
  if (err) return err.trim().replace(/\s+/g, "_").toLowerCase();
  const code = (/<resultCode>\s*(\w{1,6})\s*<\/resultCode>/.exec(b) || /"resultCode"\s*:\s*"?(\w{1,6})/.exec(b) || [])[1];
  if (code && code !== "00" && code !== "0") return "code" + code;
  return "other";
}

/** 날짜별 숫자(day·ok·hits·bad·err·why)는 7일만 남김: 하루에 몇 줄씩 끝없이 쌓였음 (2026-11-23) */
export async function pruneMeta(db, nowMs = Date.now()) {
  const cut = kst(nowMs - 7 * 86400000).day;
  return db.prepare("DELETE FROM poll_meta WHERE k <> 'cron:last' AND substr(k, instr(k, ':') + 1, 10) GLOB '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(k, instr(k, ':') + 1, 10) < ?").bind(cut).run();
}

/** 상태 숫자 (set 이면 바꿈, 아니면 더함) */
async function bump(db, k, v, set = false) {
  await db.prepare(`INSERT INTO poll_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = ${set ? "excluded.v" : "v + excluded.v"}`).bind(k, v).run();
}

/** GET /w/poll/status → 예약 작업이 도는지 (오늘 물은 횟수·쌓은 기록·실패, 관심 노선과 마지막으로 물은 때). 개인 정보 없음 */
export async function pollStatus(env, nowMs = Date.now()) {
  const db = env.DB;
  if (!db) return { db: false };
  await ensure(db);
  const { day } = kst(nowMs);
  const meta = Object.fromEntries(((await db.prepare("SELECT k, v FROM poll_meta WHERE k IN (?, ?, ?, ?, ?, ?)").bind("cron:last", "day:" + day, "ok:" + day, "hits:" + day, "bad:" + day, "err:" + day).all()).results || []).map((r) => [r.k.split(":")[0], r.v]));
  const top = ((await db.prepare("SELECT route_id, city, score, polled FROM route_interest ORDER BY score DESC LIMIT ?").bind(ACTIVE).all()).results || [])
    .map((r) => ({ route: r.route_id, city: r.city, score: Math.round(r.score * 10) / 10, polledAgoS: r.polled ? Math.round((nowMs - r.polled) / 1000) : null }));
  const why = Object.fromEntries(((await db.prepare("SELECT k, v FROM poll_meta WHERE k LIKE ?").bind(`why:${day}:%`).all()).results || []).map((r) => [r.k.split(":")[2], r.v]));
  let sweep = null;
  try {
    const row = await db.prepare("SELECT v FROM sweep_state WHERE k = ?").bind("state").first();
    const st = row ? JSON.parse(row.v) : null;
    const total = (await loadSweep(env).catch(() => [])).length;
    if (st) sweep = { pos: st.pos, total, laps: st.laps || 0, today: st.day === day ? st.used : 0, stop: st.day === day ? st.stop : null, group: (st.group || []).map((g) => [g.id, g.n]) };
  } catch (_) { sweep = null; }
  return { db: true, key: !!env.DATA_GO_KR_KEY, why, sweep, cronAgoS: meta.cron ? Math.round((nowMs - meta.cron) / 1000) : null, today: { polled: meta.day || 0, ok: meta.ok || 0, hits: meta.hits || 0, bad: meta.bad || 0, err: meta.err || 0 }, top };
}

/** 예약 작업 (1분마다): 관심 노선 중 2분 넘게 안 물은 것 3개까지 물어 기록. {polled, left} 또는 쉬는 까닭 */
export async function pollCron(env, fetcher = fetch, nowMs = Date.now()) {
  const db = env.DB;
  if (!db || !env.DATA_GO_KR_KEY) return { skip: "no db/key" };
  const { day, hour, minute } = kst(nowMs);
  await ensure(db);
  await bump(db, "cron:last", nowMs, true);
  // 관심도는 하루에 한 번(새벽 4시) 반으로 줄여 요즘 보는 노선을 앞으로
  if (hour === 4 && minute === 0) {
    await db.prepare("UPDATE route_interest SET score = score / 2").run();
    // 7일 넘게 아무도 안 본 노선은 지움 (어차피 고르지 않음, 표가 커지면 읽기가 늘어남)
    await db.prepare("DELETE FROM route_interest WHERE at <= ?").bind(nowMs - KEEP_MS).run();
    await pruneMeta(db, nowMs);
    await pruneUse(db, nowMs).catch(() => null);
  }
  if (hour < 5) return { skip: "night" };
  if (!roomToWrite(nowMs)) return { skip: "write limit" };   // 저장소 하루 쓰기 한도의 60% (src/d1count.js)
  const limit = +env.POLL_PER_DAY > 0 ? +env.POLL_PER_DAY : PER_DAY;
  const used = (await db.prepare("SELECT v FROM poll_meta WHERE k = ?").bind("day:" + day).first())?.v || 0;
  // 관심 노선 몫을 다 써도 전국 노선 돌기는 따로 셈
  if (used >= limit) return { skip: "daily limit", used, sweep: await sweepRun(env, fetcher, nowMs, day).catch(() => null) };
  const rows = await db.prepare("SELECT route_id, city, polled FROM route_interest WHERE at > ? ORDER BY score DESC LIMIT ?").bind(nowMs - KEEP_MS, ACTIVE).all();
  const due = (rows.results || []).filter((r) => nowMs - r.polled >= GAP_MS - 10000).sort((a, b) => a.polled - b.polled).slice(0, Math.min(PER_RUN, limit - used));
  let n = 0;
  const pace = { n: 0 };
  for (const r of due) {
    // 묻기 전에 바로 셈: 예전엔 끝에 한꺼번에 세서, 요청이 매달려 작업이 끊기면 빠졌음 (실패 340 > 물은 수 186, 2026-11-23)
    if (!(await pollRoute(env, fetcher, r.route_id, r.city, nowMs, day, () => bump(db, "day:" + day, 1), "cron", pace)).asked) continue;
    n++;
    await db.prepare("UPDATE route_interest SET polled = ? WHERE route_id = ?").bind(nowMs, r.route_id).run();
  }
  const sweep = await sweepRun(env, fetcher, nowMs, day, pace).catch(() => null);
  return { polled: n, used: used + n, sweep };
}

/**
 * 노선 하나의 버스 위치를 물어 통과 기록·정류장 사이 시간·GPS 칸을 쌓음. count 는 묻기 직전에 부름 (하루 센 수).
 * {asked, why}: why 는 실패 까닭 (badWhy) 또는 null
 */
async function pollRoute(env, fetcher, routeId, city, nowMs, day, count, src, pace = { n: 0 }) {
  const db = env.DB;
  const w = webRequest("/w/dg/1613000/BusLcInfoInqireService/getRouteAcctoBusLcList", `?cityCode=${city}&routeId=${encodeURIComponent(routeId)}`);
  if (!w) return { asked: false, why: null };
  await count();
  await noteUse(db, w.path, src, nowMs, true).catch(() => false);
  if (pace.n++) await spacing(env);
  try {
    const res = await fetcher(upstreamUrl(w.path, w.search, env.DATA_GO_KR_KEY), { headers: { Accept: "application/xml" } });
    const body = await res.text();
    if (cacheable(res.status, body)) {
      const got = await hitsFromBusLc(db, prevStore(db), routeId, body, nowMs, await ordMap(env, routeId));
      await bump(db, "ok:" + day, 1);
      if (got) await bump(db, "hits:" + day, got);
      await recordGps(db, routeId, city, body).catch(() => 0);
      return { asked: true, why: null };
    }
    const why = badWhy(res.status, body);
    await bump(db, "bad:" + day, 1);
    await bump(db, `why:${day}:${why}`, 1);
    return { asked: true, why };
  } catch (_) {
    await bump(db, "err:" + day, 1);
    return { asked: true, why: "err" };
  }
}

/** 전국 노선 목록 (자료 조각 sweep.json, 배포마다 같음) — 워커가 살아 있는 동안 한 번만 읽음 */
let sweepList = null;
async function loadSweep(env) {
  if (sweepList) return sweepList;
  if (!env.ASSETS) return [];
  const r = await env.ASSETS.fetch(new Request("https://assets.local/data/sweep.json"));
  if (!r.ok) return [];
  const list = (await r.json()).filter((x) => Array.isArray(x) && ID.test(String(x[0])) && /^\d{1,6}$/.test(String(x[1])));
  sweepList = list;
  return list;
}
export function resetSweepList() { sweepList = null; }

/**
 * 전국 노선 돌기 한 번 (1분마다): 지금 묶음(6개) 중 2분 넘게 안 물은 노선을 3개까지 물음. 묶음을 SWEEP_ROUNDS 번씩 다 물었으면 다음 6개.
 * 상태(목록 위치·묶음·오늘 센 수·멈춤)는 sweep_state 한 줄. 하루 SWEEP_PER_DAY 번, 기관이 하루 한도(quota)라고 하면 그날은 멈춤
 */
export async function sweepRun(env, fetcher, nowMs, day, pace = { n: 0 }) {
  const db = env.DB;
  const raw = env.SWEEP_PER_DAY;
  const limit = raw != null && raw !== "" && Number.isFinite(+raw) ? +raw : SWEEP_PER_DAY;
  if (!limit) return { skip: "off" };
  const list = await loadSweep(env);
  if (!list.length) return { skip: "no list" };
  const row = await db.prepare("SELECT v FROM sweep_state WHERE k = ?").bind("state").first();
  let st = null;
  try { st = row ? JSON.parse(row.v) : null; } catch (_) { st = null; }
  if (!st || typeof st.pos !== "number") st = { pos: 0, group: [], day, used: 0, stop: null, laps: 0 };
  if (st.day !== day) { st.day = day; st.used = 0; st.stop = null; }
  if (st.stop || st.used >= limit) return { skip: st.stop || "daily limit", used: st.used };
  if (!st.group.length || st.group.every((g) => g.n >= SWEEP_ROUNDS)) {
    if (st.pos >= list.length) { st.pos = 0; st.laps = (st.laps || 0) + 1; }
    st.group = list.slice(st.pos, st.pos + SWEEP_GROUP).map(([id, city]) => ({ id, city: String(city), n: 0, at: 0 }));
    st.pos += st.group.length;
  }
  const due = st.group.filter((g) => g.n < SWEEP_ROUNDS && nowMs - g.at >= GAP_MS - 10000).sort((a, b) => a.at - b.at).slice(0, Math.min(PER_RUN, limit - st.used));
  let asked = 0;
  for (const g of due) {
    const r = await pollRoute(env, fetcher, g.id, g.city, nowMs, day, async () => { st.used++; }, "sweep", pace);
    g.n++;
    g.at = nowMs;
    if (r.asked) asked++;
    // 기관 하루 한도: 오늘은 그만 (다른 기능 — 사람들이 보는 도착·위치 — 몫을 남김)
    if (r.why === "quota") { st.stop = "quota"; break; }
  }
  await db.prepare("INSERT INTO sweep_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind("state", JSON.stringify(st)).run();
  return { asked, used: st.used, pos: st.pos, total: list.length };
}
