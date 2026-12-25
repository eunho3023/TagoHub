// 지난 운행 기록 모으기: 앱들이 버스가 정류장을 지난 시각(노선·정류장·분)을 올리면 D1(env.DB)에 쌓고,
// 정류장 시간표 화면이 노선·정류장으로 물으면 최근 6주 기록을 돌려준다.
// 개인 정보는 없음: 노선 ID, 정류장 ID, 지난 시각(분)만. 같은 노선·정류장·분은 한 번만 저장.

export const KEEP_DAYS = 42;
export const MAX_HITS = 300;
const ID = /^[A-Za-z0-9_.-]{1,40}$/;

let ready = false;

async function ensureTable(db) {
  if (ready) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS hits (route_id TEXT NOT NULL, node_id TEXT NOT NULL, minute INTEGER NOT NULL, PRIMARY KEY (route_id, node_id, minute)) WITHOUT ROWID"
  ).run();
  ready = true;
}

/**
 * 올린 기록 검사: { routeId, hits: [[nodeId, epochSec], ...] } → [{ nodeId, minute }].
 * 이상한 ID, 하루보다 오래되었거나 5분 넘게 미래인 시각은 버린다. 형식이 틀리면 null.
 */
export function parseUpload(body, nowSec) {
  if (!body || typeof body.routeId !== "string" || !ID.test(body.routeId) || !Array.isArray(body.hits)) return null;
  const seen = new Set();
  const out = [];
  for (const h of body.hits.slice(0, MAX_HITS)) {
    if (!Array.isArray(h) || typeof h[0] !== "string" || !ID.test(h[0]) || !Number.isFinite(h[1])) continue;
    const sec = Math.floor(h[1]);
    if (sec < nowSec - 86400 || sec > nowSec + 300) continue;
    const minute = Math.floor(sec / 60);
    const k = h[0] + "|" + minute;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ nodeId: h[0], minute });
  }
  return { routeId: body.routeId, hits: out };
}

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...extra } });

/** POST /log/hits, GET /log/stop?route=&node= */
export async function handleLog(request, url, env, ctx) {
  if (!env.DB) return json({ error: "no database" }, 503);
  await ensureTable(env.DB);
  const nowSec = Math.floor(Date.now() / 1000);

  if (url.pathname === "/log/hits" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "bad json" }, 400); }
    const up = parseUpload(body, nowSec);
    if (!up) return json({ error: "bad upload" }, 400);
    if (up.hits.length) {
      const stmt = env.DB.prepare("INSERT OR IGNORE INTO hits (route_id, node_id, minute) VALUES (?, ?, ?)");
      await env.DB.batch(up.hits.map((h) => stmt.bind(up.routeId, h.nodeId, h.minute)));
    }
    // 가끔 오래된 기록 지우기 (따로 예약 작업 없이)
    if (Math.random() < 0.02) {
      const oldest = Math.floor(nowSec / 60) - KEEP_DAYS * 1440;
      ctx.waitUntil(env.DB.prepare("DELETE FROM hits WHERE minute < ?").bind(oldest).run());
    }
    return json({ saved: up.hits.length });
  }

  if (url.pathname === "/log/stop" && request.method === "GET") {
    const route = url.searchParams.get("route") || "";
    const node = url.searchParams.get("node") || "";
    if (!ID.test(route) || !ID.test(node)) return json({ error: "bad id" }, 400);
    const oldest = Math.floor(nowSec / 60) - KEEP_DAYS * 1440;
    const rows = await env.DB.prepare(
      "SELECT minute FROM hits WHERE route_id = ? AND node_id = ? AND minute >= ? ORDER BY minute LIMIT 6000"
    ).bind(route, node, oldest).all();
    return json({ minutes: (rows.results || []).map((r) => r.minute) }, 200, { "Cache-Control": "private, max-age=300" });
  }

  return json({ error: "not found" }, 404);
}

// ── 웹 버전 (토큰 없음) ──
const WEB_HEAD = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };

/**
 * GET /w/log/stop?node=A&node=B (같은 자리 정류장 4개까지)[&route=R1&route=R2 …(60개까지)] → {routes: {노선 id: [분...]}} 최근 6주.
 * 노선을 주면 기본 키(노선·정류장·분)로 그 노선만 찾아 가벼움 (전주 정류장 하나 314줄). 안 주면 표 전체를 훑음(30만 줄)이라
 * 5분 저장, 노선을 주면 15초마다 새로 볼 수 있게 10초 저장 (웹 시간표 15초 새로고침, 2026-12-17).
 * days=28 처럼 날 수를 주면(시간표 어림 맞추기, 2026-12-25) 그만큼만 읽고 6시간 저장 (index.js 가 답을 저장해 둠)
 */
export async function handleWebLog(url, env) {
  if (!env.DB) return new Response(JSON.stringify({ routes: {} }), { headers: WEB_HEAD });
  const nodes = [...new Set(url.searchParams.getAll("node"))].filter((n) => ID.test(n)).slice(0, 4);
  if (!nodes.length) return new Response(JSON.stringify({ error: "bad id" }), { status: 400, headers: WEB_HEAD });
  const want = [...new Set(url.searchParams.getAll("route"))].filter((n) => ID.test(n)).slice(0, 60);
  await ensureTable(env.DB);
  const days = Math.min(KEEP_DAYS, Math.floor(+url.searchParams.get("days")) || 0);
  const oldest = Math.floor(Date.now() / 60000) - (days > 0 ? days : KEEP_DAYS) * 1440;
  const q = (xs) => xs.map(() => "?").join(",");
  const rows = await env.DB.prepare(want.length
    ? `SELECT route_id, minute FROM hits WHERE route_id IN (${q(want)}) AND node_id IN (${q(nodes)}) AND minute >= ? ORDER BY minute LIMIT 20000`
    : `SELECT route_id, minute FROM hits WHERE node_id IN (${q(nodes)}) AND minute >= ? ORDER BY minute LIMIT 20000`,
  ).bind(...want, ...nodes, oldest).all();
  const routes = {};
  for (const r of rows.results || []) (routes[r.route_id] ||= []).push(r.minute);
  return new Response(JSON.stringify({ routes }), { headers: { ...WEB_HEAD, "Cache-Control": "public, max-age=" + (days > 0 && want.length ? 21600 : want.length ? 10 : 300) } });
}

// ── 정류장 사이 실제 소요시간 (2026-12-17) ──
// 같은 버스가 정류장 A 에 온 때부터 다음 정류장 B 에 온 때까지 걸린 시간(초)을 노선·정류장 쌍마다 평균 (최근 50번 무게).
// 시간표의 "기점에서 이 정류장까지 걸리는 시간"을 거리 어림 대신 이것으로 (앱 RouteTravel.timetableFn, 웹 busdata.js offsetMinutes)
export const SEG_MIN_SEC = 10, SEG_MAX_SEC = 600, SEG_KEEP = 50, SEG_MIN_N = 3;
let segReady = false;
async function ensureSegs(db) {
  if (segReady) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS seg_time (route_id TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, n REAL NOT NULL, sec REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (route_id, a, b)) WITHOUT ROWID").run();
  segReady = true;
}

/**
 * 버스 하나가 정류장 p → c 로 옮겨 감 ([순번, 정류장, 온 시각]): 걸린 시간을 건너뛴 정류장 수로 나눠 정류장 쌍마다 [a, b, 초].
 * 앞 정류장에 온 때를 모르면(처음 본 버스), 기점(1번)에서 떠난 것(출발 전 기다림이 섞임), 너무 짧거나 길면 버림.
 * 건너뛴 사이 정류장은 노선 순서를 알 때만
 */
export function segTimes(p, c, step, nowMs, ordToNode) {
  if (p[2] == null || p[0] <= 1) return [];
  const per = (nowMs - p[2]) / 1000 / step;
  if (!(per >= SEG_MIN_SEC && per <= SEG_MAX_SEC)) return [];
  const nodes = [p[1]];
  for (let k = 1; k < step; k++) nodes.push(ordToNode && ordToNode.get(p[0] + k));
  nodes.push(c[1]);
  if (nodes.some((n) => !n || !ID.test(n))) return [];
  return nodes.slice(1).map((b, i) => [nodes[i], b, per]);
}

async function saveSegs(db, routeId, segs, nowMs) {
  await ensureSegs(db);
  const stmt = db.prepare(
    `INSERT INTO seg_time (route_id, a, b, n, sec, at) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(route_id, a, b) DO UPDATE SET
     sec = (sec * MIN(n, ${SEG_KEEP - 1}) + excluded.sec) / (MIN(n, ${SEG_KEEP - 1}) + 1), n = MIN(n, ${SEG_KEEP - 1}) + 1, at = excluded.at`,
  );
  await db.batch(segs.map(([a, b, s]) => stmt.bind(routeId, a, b, Math.round(s), Math.floor(nowMs / 1000))));
}

/** GET /w/log/segs?route=노선 → {segs: [[정류장 a, 다음 정류장 b, 평균 초, 잰 횟수], …]} (3번 넘게 잰 것만). 1시간 저장 */
export async function handleSegs(url, env) {
  const route = url.searchParams.get("route") || "";
  if (!ID.test(route)) return new Response(JSON.stringify({ error: "bad id" }), { status: 400, headers: WEB_HEAD });
  if (!env.DB) return new Response(JSON.stringify({ segs: [] }), { headers: WEB_HEAD });
  await ensureSegs(env.DB);
  const rows = await env.DB.prepare("SELECT a, b, sec, n FROM seg_time WHERE route_id = ? AND n >= ? LIMIT 2000").bind(route, SEG_MIN_N).all();
  const segs = (rows.results || []).map((r) => [r.a, r.b, Math.round(r.sec), Math.round(r.n)]);
  return new Response(JSON.stringify({ segs }), { headers: { ...WEB_HEAD, "Cache-Control": "public, max-age=3600" } });
}

// ── 정류장마다 그날 처음·마지막 지난 시각 (2026-12-23 사용자 "첫차 막차 정류장 도착 시간 보고 시간을 수정해야") ──
export const EDGE_DAYS = 14;
/** 한국 시각 03시에 바뀌는 운행일 번호와, 그 날이 시작하는 분(1970 기준) */
export const serviceDay = (minute) => Math.floor((minute + 360) / 1440);
const dayStart = (day) => day * 1440 - 360;
/**
 * GET /w/log/edges?route=노선 → {nodes: {정류장: [[운행일, 첫 분, 마지막 분], …]}} 최근 14일(오늘 빼고). 분은 그날 0시부터 (03:00=180 … 다음날 02:59=1619).
 * 노선의 기록을 다 읽지 않고 기본 키(노선·정류장·분)로 정류장마다 하루 두 줄만 찾음 (100곳 × 14일 ≈ 3천 줄, D1 하루 읽기 한도 때문). 6시간 저장
 */
export const EDGE_SQL = `WITH RECURSIVE n(node) AS (
  SELECT (SELECT node_id FROM hits WHERE route_id = ?1 ORDER BY node_id LIMIT 1)
  UNION ALL SELECT (SELECT node_id FROM hits WHERE route_id = ?1 AND node_id > n.node ORDER BY node_id LIMIT 1) FROM n WHERE n.node IS NOT NULL LIMIT 400
), d(day) AS (SELECT value FROM json_each(?2))
SELECT n.node AS node, d.day AS day,
  (SELECT minute FROM hits WHERE route_id = ?1 AND node_id = n.node AND minute >= d.day * 1440 - 360 AND minute < d.day * 1440 + 1080 ORDER BY minute LIMIT 1) AS f,
  (SELECT minute FROM hits WHERE route_id = ?1 AND node_id = n.node AND minute >= d.day * 1440 - 360 AND minute < d.day * 1440 + 1080 ORDER BY minute DESC LIMIT 1) AS l
FROM n CROSS JOIN d WHERE n.node IS NOT NULL`;
export async function handleEdges(url, env, nowMs = Date.now()) {
  const route = url.searchParams.get("route") || "";
  if (!ID.test(route)) return new Response(JSON.stringify({ error: "bad id" }), { status: 400, headers: WEB_HEAD });
  const nodes = {};
  if (env.DB) {
    await ensureTable(env.DB);
    const today = serviceDay(Math.floor(nowMs / 60000));
    const days = Array.from({ length: EDGE_DAYS }, (_, i) => today - 1 - i);
    const rows = await env.DB.prepare(EDGE_SQL).bind(route, JSON.stringify(days)).all();
    for (const r of rows.results || []) if (r.f != null) (nodes[r.node] ||= []).push([r.day, r.f - dayStart(r.day) + 180, r.l - dayStart(r.day) + 180]);
  }
  return new Response(JSON.stringify({ nodes }), { headers: { ...WEB_HEAD, "Cache-Control": "public, max-age=21600" } });
}

/** 차량 번호 대신 쓰는 짧은 값 (같은 노선 안에서 같은 차인지만 알면 됨, 번호는 저장하지 않음) */
function vehKey(routeId, v) {
  let h = 0x811c9dc5;
  for (const c of routeId + "|" + v) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

let prevReady = false;
/**
 * 바로 앞 버스 위치를 D1 에 두는 저장소 (cache 와 같은 match/put 모양).
 * 예약 작업은 실행마다 다른 지역 서버에서 돌 수 있어 지역별 임시 저장소(caches.default)로는 앞 응답을 못 찾음.
 */
export function prevStore(db) {
  const idOf = (k) => k.url.slice(k.url.lastIndexOf("/") + 1);
  const ensure = async () => {
    if (prevReady) return;
    await db.prepare("CREATE TABLE IF NOT EXISTS bus_prev (route_id TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID").run();
    prevReady = true;
  };
  return {
    match: async (k) => {
      await ensure();
      const r = await db.prepare("SELECT v FROM bus_prev WHERE route_id = ?").bind(idOf(k)).first();
      return r ? new Response(r.v) : undefined;
    },
    put: async (k, res) => {
      await ensure();
      await db.prepare("INSERT INTO bus_prev (route_id, v) VALUES (?, ?) ON CONFLICT(route_id) DO UPDATE SET v = excluded.v").bind(idOf(k), await res.text()).run();
    },
  };
}

/**
 * 노선별 버스 위치 응답(TAGO)을 받을 때마다: 바로 앞 응답(5분 안)과 비교해 정류장을 옮겨 간 버스는
 * 지금 정류장에 지금 도착한 것으로 기록 (앱 ArrivalStats.hits 와 같은 생각, 한 번에 6정류장 넘게 건너뛴 것은 버림).
 * 차량 번호는 바꾼 값으로 비교에만 쓰고 노선마다 바로 앞 응답 하나만 둠 (기록에는 노선·정류장·분만).
 */
export async function hitsFromBusLc(db, cache, routeId, xml, nowMs = Date.now(), ordToNode = null) {
  if (!db || !ID.test(routeId || "")) return 0;
  const tag = (it, t) => { const m = new RegExp(`<${t}>([^<]*)</${t}>`).exec(it); return m ? m[1].trim() : null; };
  const cur = {};
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const v = tag(m[1], "vehicleno"), ord = parseInt(tag(m[1], "nodeord"), 10), node = tag(m[1], "nodeid");
    // [순번, 정류장, 그 정류장에 온 시각(모르면 null)]
    if (v && Number.isFinite(ord) && node && ID.test(node)) cur[vehKey(routeId, v)] = [ord, node, null];
  }
  const key = new Request(`https://cache.tagohub/prevpos/${routeId}`);
  const prevRes = await cache.match(key);
  const prev = prevRes ? await prevRes.json().catch(() => null) : null;
  const fresh = prev && nowMs - prev.at <= 4 * 60000 && nowMs > prev.at;
  const out = new Map(), segs = [];
  for (const [v, c] of Object.entries(cur)) {
    const p = fresh ? prev.cur?.[v] : null;
    if (!p) continue;
    const [ord, node] = c;
    const step = ord - p[0];
    // 그대로 서 있으면 온 시각을 이어 받음 (다음에 옮겨 가면 걸린 시간을 잼)
    if (step === 0) { c[2] = p[2] ?? null; continue; }
    if (step < 1 || step > 6) continue;
    c[2] = nowMs;
    segs.push(...segTimes(p, c, step, nowMs, ordToNode));
    // 지금 정류장은 지금 도착. 노선 정류장 순서를 알면(순번이 맞을 때만) 사이 정류장도 두 응답 사이 시각을 나눠 매김
    const known = ordToNode && ordToNode.get(ord) === node;
    for (let k = known ? 1 : step; k <= step; k++) {
      const n = k === step ? node : ordToNode.get(p[0] + k);
      if (!n || !ID.test(n)) continue;
      const at = prev.at + ((nowMs - prev.at) * k) / step;
      out.set(n + "|" + Math.floor(at / 60000), [n, Math.floor(at / 60000)]);
    }
  }
  await cache.put(key, new Response(JSON.stringify({ at: nowMs, cur }), { headers: { "Cache-Control": "max-age=300" } }));
  if (segs.length) await saveSegs(db, routeId, segs, nowMs).catch(() => {});
  if (!out.size) return 0;
  await ensureTable(db);
  const stmt = db.prepare("INSERT OR IGNORE INTO hits (route_id, node_id, minute) VALUES (?, ?, ?)");
  await db.batch([...out.values()].map(([n, m]) => stmt.bind(routeId, n, m)));
  return out.size;
}
