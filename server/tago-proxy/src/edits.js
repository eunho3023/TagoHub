// 지도 고치기: 사람이 손으로 고친 버스 노선 모양·정류장 위치·지하철역 위치·지하철 노선 모양 (웹·앱이 같이 씀).
// 자동으로 만든 노선 모양(src/shape.js)이나 공공데이터 좌표가 틀어져 보일 때, 지도에서 고친 것을 D1 에 저장하고 모두에게 나눠 준다.
// GET  /w/edits[?v=번호]   → (가진 번호 v 가 지금과 같으면 204 "바뀐 것 없음") {v, bus:{노선 id: 폴리라인}, rail:{노선 이름: 폴리라인}, stop:{정류장 id:[위도,경도]}, station:{역 id:[위도,경도]}, place:{점 id:[위도,경도]}, layout:{노선 id:[[정류장 id,칸,줄],…]}}
// POST /w/edits {kind, id, data} → 저장 (data 가 null 이면 고친 것을 지우고 원래대로). 관리자만: X-TagoHub-Admin 헤더 = 비밀 값 EDIT_ADMIN_KEY
// GET  /w/edits/check (X-TagoHub-Admin) → 관리자 키가 맞으면 200, 아니면 403 (설정 화면에서 키 확인)
// POST /w/edits {kind:"late", id:"today", data:{d:"YYYY-MM-DD", m:{열차 번호:{역:분}|null}}} → 오늘 열차 지연 여러 편을 한 번에 (null 이면 지우기).
//   하루짜리: 저장은 late:{열차 번호:{d, p:{역:분}}}, d 가 오늘(한국 날짜)이 아니면 내보내지 않고 다음 저장 때 지움 (사용자 결정 2026-12-26 "모든 사용자에게 보이게")
// 고친 기록은 모두 edit_log 에 남김 (잘못 고친 것을 되돌릴 수 있게, 주소(IP)는 해시만)

import { decode, encode } from "./shape.js";
import { isDevRequest } from "./auth.js";

// group: 같은 자리 정류장 손으로 묶기. id 정류장과 data 의 정류장들을 한 점으로. data 가 [] 이면 그 정류장은 자동으로 묶지 않음(따로 떼기)
// place: 그 밖의 지도 점(공영자전거 대여소 bike:…, 주차장 park:…, 편의시설 pl:…) 위치
// layout: 노선 배치도(앱에서 정류장을 줄 세운 그림)에서 정류장마다 놓을 칸. [[정류장 id, 칸(가로 0~), 줄(세로 0~)], …] (앱 RouteDiagram)
// train: 기차 시간표 고침 (열차 번호 → [[역, 도착분, 출발분], …] 정차역 전체), bustime: 버스 기점 출발 시각 고침 (노선 id → {weekday, sat, holi: [분]})
//   둘 다 아무나 제안(src/timefix.js) → 관리자가 승인하면 여기 저장 (사용자 결정 2026-12-10)
export const KINDS = ["bus", "rail", "stop", "station", "group", "place", "train", "bustime", "layout", "late"];
const TIME_KINDS = new Set(["train", "bustime"]);
const EMPTY_BUNDLE = () => ({ v: 0, bus: {}, rail: {}, stop: {}, station: {}, group: {}, place: {}, train: {}, bustime: {}, layout: {}, late: {} });
const MAX_MIN = 2879;
const okMin = (m) => m === null || (Number.isInteger(m) && m >= 0 && m <= MAX_MIN);
const STATION_RE = /^[0-9A-Za-z가-힣().·\- ]{1,20}$/;
const BUS_DAY_KEYS = ["weekday", "sat", "holi", "weekdayDown", "satDown", "holiDown"];
/** 시간표 고침 검사 → 저장 글자 (틀리면 null) */
export function cleanTime(kind, id, data) {
  if (kind === "train") {
    if (!/^\d{1,5}$/.test(id) || !Array.isArray(data) || data.length < 2 || data.length > 80) return null;
    const out = [];
    let prev = -1;
    for (const s of data) {
      if (!Array.isArray(s) || s.length !== 3 || typeof s[0] !== "string" || !STATION_RE.test(s[0].trim())) return null;
      const a = s[1] == null ? null : +s[1], d = s[2] == null ? null : +s[2];
      if (!okMin(a) || !okMin(d) || (a == null && d == null)) return null;
      const lo = a ?? d, hi = d ?? a;
      if (lo > hi || lo < prev) return null;
      prev = hi;
      out.push([s[0].trim(), a, d]);
    }
    return JSON.stringify(out);
  }
  if (kind === "bustime") {
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const out = {};
    let n = 0;
    for (const k of BUS_DAY_KEYS) {
      if (data[k] == null) continue;
      if (!Array.isArray(data[k]) || data[k].length > 300 || !data[k].every((m) => Number.isInteger(m) && m >= 0 && m <= 1799)) return null;
      out[k] = [...new Set(data[k])].sort((a, b) => a - b);
      n += out[k].length;
    }
    if (!n && !data.exact) return null;
    if (data.exact) out.exact = true;
    return JSON.stringify(out);
  }
  return null;
}
/** 한국 날짜 YYYY-MM-DD */
export const kstDay = (ms = Date.now()) => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
const MAX_LATE_MIN = 600, MAX_LATE_TRAINS = 400;
/** 오늘 열차 지연 검사 → [[열차 번호, 저장 글자("" 면 지우기)], …] (틀리면 null) */
export function cleanLates(data, today = kstDay()) {
  if (!data || typeof data !== "object" || data.d !== today || !data.m || typeof data.m !== "object" || Array.isArray(data.m)) return null;
  const list = Object.entries(data.m), out = [];
  if (!list.length || list.length > MAX_LATE_TRAINS) return null;
  for (const [no, p] of list) {
    if (!/^\d{1,5}$/.test(no)) return null;
    if (p === null) { out.push([no, ""]); continue; }
    if (typeof p !== "object" || Array.isArray(p)) return null;
    const pts = Object.entries(p);
    if (!pts.length || pts.length > 80 || !pts.every(([n, m]) => STATION_RE.test(n) && Number.isInteger(m) && m >= 0 && m <= MAX_LATE_MIN)) return null;
    out.push([no, JSON.stringify({ d: today, p: Object.fromEntries(pts) })]);
  }
  return out;
}
const MAX_GROUP = 8;
const MAX_LAYOUT = 600;     // 배치도 정류장 수
const LAYOUT_COLS = 16;     // 칸 번호 상한 (앱은 4칸이지만 넉넉히)
const LAYOUT_ROWS = 600;    // 줄 번호 상한
const ID_RE = /^[0-9A-Za-z가-힣_().,·:\- ]{1,40}$/;
const LINE_KINDS = new Set(["bus", "rail"]);
const MAX_POINTS = 3000;
const HEAD = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type, X-TagoHub-Admin, Authorization" };
export const ADMIN_HEADER = "X-TagoHub-Admin";

/** 관리자 키가 맞는지 (서버에 키가 없으면 아무도 못 고침). 글자 비교 시간이 키에 따라 달라지지 않게 */
export function isAdmin(request, env) {
  const want = String(env.EDIT_ADMIN_KEY || "").trim();
  const got = String(request.headers.get(ADMIN_HEADER) || "").trim();
  if (want.length < 16 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

let made = false;
export async function ensureEdits(db) {
  if (made) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS edits (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID"),
    db.prepare("CREATE TABLE IF NOT EXISTS edit_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT, prev TEXT, at INTEGER NOT NULL, who TEXT)"),
  ]);
  made = true;
}

/** 대한민국 안 좌표인지 (대략) */
export function inKorea(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 32.5 && lat <= 39 && lng >= 124 && lng <= 132;
}

/** 받은 고침을 검사해 저장할 글자로. 틀리면 null. data 가 null 이면 "" (지우기) */
export function clean(kind, id, data) {
  if (!KINDS.includes(kind)) return null;
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  if (kind === "late") return null;   // 여러 편을 한 번에 (cleanLates)
  if (data === null) return "";
  if (TIME_KINDS.has(kind)) return cleanTime(kind, id, data);
  if (kind === "group") {
    if (!Array.isArray(data) || data.length > MAX_GROUP || !data.every((x) => typeof x === "string" && ID_RE.test(x) && x !== id)) return null;
    return JSON.stringify([...new Set(data)]);
  }
  if (kind === "layout") {
    if (!Array.isArray(data) || data.length < 2 || data.length > MAX_LAYOUT) return null;
    const seen = new Set();
    const out = [];
    for (const c of data) {
      if (!Array.isArray(c) || c.length !== 3) return null;
      const [node, x, y] = c;
      if (typeof node !== "string" || !ID_RE.test(node) || seen.has(node)) return null;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= LAYOUT_COLS || y >= LAYOUT_ROWS) return null;
      seen.add(node);
      out.push([node, x, y]);
    }
    return JSON.stringify(out);
  }
  if (LINE_KINDS.has(kind)) {
    if (!Array.isArray(data) || data.length < 2 || data.length > MAX_POINTS) return null;
    const pts = [];
    for (const p of data) {
      if (!Array.isArray(p) || !inKorea(+p[0], +p[1])) return null;
      pts.push([+(+p[0]).toFixed(5), +(+p[1]).toFixed(5)]);
    }
    return encode(pts, 5);
  }
  if (!Array.isArray(data) || data.length !== 2 || !inKorea(+data[0], +data[1])) return null;
  return JSON.stringify([+(+data[0]).toFixed(6), +(+data[1]).toFixed(6)]);
}

/** 저장된 줄들 → 내보낼 모양 */
export function bundle(rows, today = kstDay()) {
  const out = EMPTY_BUNDLE();
  for (const r of rows) {
    if (!out[r.kind]) continue;
    const x = LINE_KINDS.has(r.kind) ? r.data : JSON.parse(r.data);
    if (r.kind === "late" && x.d !== today) continue;   // 지난 날 지연
    out[r.kind][r.id] = x;
    out.v = Math.max(out.v, r.at);
  }
  return out;
}

async function hashIp(ip) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("tagohub-edit:" + ip));
  return [...new Uint8Array(b).slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function handleEdits(request, env, ctx, path = "/w/edits") {
  if (path === "/w/edits/check") return new Response(JSON.stringify({ ok: isAdmin(request, env) }), { status: isAdmin(request, env) ? 200 : 403, headers: { ...HEAD, "Cache-Control": "no-store" } });
  if (!env.DB) return new Response(JSON.stringify(EMPTY_BUNDLE()), { headers: HEAD });
  await ensureEdits(env.DB);
  if (request.method === "GET") {
    // 고치면 바로 모두에게 보이게 저장(캐시)하지 않음. 대신 판 번호(고친 기록 마지막 번호)가 같으면 목록 없이 204 로 짧게
    const v = (await env.DB.prepare("SELECT MAX(seq) AS v FROM edit_log").first())?.v || 0;
    const have = new URL(request.url).searchParams.get("v");
    if (have != null && String(v) === have) return new Response(null, { status: 204, headers: { ...HEAD, "Cache-Control": "no-store" } });
    const { results } = await env.DB.prepare("SELECT kind, id, data, at FROM edits").all();
    const body = JSON.stringify({ ...bundle(results || []), v });
    return new Response(body, { headers: { ...HEAD, "Cache-Control": "no-store" } });
  }
  if (request.method !== "POST") return new Response("GET, POST only", { status: 405, headers: HEAD });
  // 관리자 키 또는 개발자 아이디로 로그인한 앱 (Authorization: Bearer <Firebase 토큰>, src/auth.js)
  if (!isAdmin(request, env) && !(await isDevRequest(request, env))) return new Response("admin only", { status: 403, headers: HEAD });
  let body;
  try {
    const text = await request.text();
    if (text.length > 120000) return new Response("too large", { status: 413, headers: HEAD });
    body = JSON.parse(text);
  } catch { return new Response("bad json", { status: 400, headers: HEAD }); }
  if (body?.kind === "late") {
    const list = cleanLates(body.data);
    if (!list) return new Response("bad edit", { status: 400, headers: HEAD });
    const { now, v } = await writeLates(env.DB, list, await hashIp(request.headers.get("CF-Connecting-IP") || "unknown"));
    return new Response(JSON.stringify({ ok: true, at: now, v }), { headers: HEAD });
  }
  const data = clean(body?.kind, body?.id, body?.data ?? null);
  if (data == null) return new Response("bad edit", { status: 400, headers: HEAD });
  const who = await hashIp(request.headers.get("CF-Connecting-IP") || "unknown");
  const { now, v } = await writeEdit(env.DB, body.kind, body.id, data, who);
  return new Response(JSON.stringify({ ok: true, at: now, v }), { headers: HEAD });
}

/** 검사한 고침(clean 결과, "" 면 지우기)을 저장하고 기록에 남김 → {now, v} (승인한 시간표 제안도 이것으로, src/timefix.js) */
export async function writeEdit(db, kind, id, data, who) {
  await ensureEdits(db);
  const now = Math.floor(Date.now() / 1000);
  const prev = await db.prepare("SELECT data FROM edits WHERE kind = ? AND id = ?").bind(kind, id).first();
  const write = data === ""
    ? db.prepare("DELETE FROM edits WHERE kind = ? AND id = ?").bind(kind, id)
    : db.prepare("INSERT OR REPLACE INTO edits (kind, id, data, at) VALUES (?, ?, ?, ?)").bind(kind, id, data, now);
  await db.batch([
    write,
    db.prepare("INSERT INTO edit_log (kind, id, data, prev, at, who) VALUES (?, ?, ?, ?, ?, ?)").bind(kind, id, data || null, prev?.data ?? null, now, who),
  ]);
  const v = (await db.prepare("SELECT MAX(seq) AS v FROM edit_log").first())?.v || 0;
  return { now, v };
}

/** 검사한 오늘 지연(cleanLates 결과)을 한 번에 저장. 지난 날 것은 이때 지움 */
async function writeLates(db, list, who, today = kstDay()) {
  const now = Math.floor(Date.now() / 1000);
  const { results } = await db.prepare("SELECT kind, id, data, at FROM edits WHERE kind = 'late'").all();
  const had = new Map((results || []).filter((r) => r.kind === "late").map((r) => [r.id, r.data])), todo = [], sent = new Set(list.map(([no]) => no));
  const del = (no) => todo.push(db.prepare("DELETE FROM edits WHERE kind = ? AND id = ?").bind("late", no));
  for (const [no, data] of had) if (!sent.has(no) && JSON.parse(data).d !== today) del(no);
  for (const [no, data] of list) {
    if (data === (had.get(no) ?? "")) continue;   // 바뀐 것 없음
    if (data === "") del(no);
    else todo.push(db.prepare("INSERT OR REPLACE INTO edits (kind, id, data, at) VALUES (?, ?, ?, ?)").bind("late", no, data, now));
    todo.push(db.prepare("INSERT INTO edit_log (kind, id, data, prev, at, who) VALUES (?, ?, ?, ?, ?, ?)").bind("late", no, data || null, had.get(no) ?? null, now, who));
  }
  if (todo.length) await db.batch(todo);
  const v = (await db.prepare("SELECT MAX(seq) AS v FROM edit_log").first())?.v || 0;
  return { now, v };
}

export { hashIp, HEAD as EDIT_HEAD };

/** 테스트용: 폴리라인 글자 → 점 */
export const points = (poly) => decode(poly, 5);
