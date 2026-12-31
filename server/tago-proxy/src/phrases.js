// 차량 문구 예약: 정한 때에 지도 위 달리는 차 아래에 글을 보여 줌 (2026-12-31 사용자 "문구 예약 가능하게 관리자 창에 띄워주고"). 웹 vehicle3d.js·앱 VehiclePhrases.kt 가 읽음
// GET  /w/phrases → [{id, start, end, target, texts}] 하루 안에 시작하거나 지금 나오는 것 (시각은 ms)
// GET  /w/phrases?all=1 (관리자) → 지나간 것까지 모두, 늦게 시작하는 것 먼저
// POST /w/phrases {id?, start, end, target, texts} → 새로 예약(id 없음)·고치기(id), {id, delete: true} → 지우기 (지운 표시만)
// target: all·bus·metro·rail, 고른 차 하나 "car:<차 열쇠,…>#<이름>" (열쇠는 site/js/vehicle3d.js busCar 등), "off" = 처음부터 들어 있는 새해 글을 지웠다는 표시 (지우면 다시 나옴)
// 관리자만: 공지(src/notices.js)와 같음

import { isAdmin } from "./edits.js";
import { isDevRequest } from "./auth.js";

const HEAD = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type, X-TagoHub-Admin, Authorization" };
export const TARGETS = ["all", "bus", "metro", "rail", "off"];
/** 고른 차 하나 (열쇠와 이름에 제어 문자·꺾쇠 없이) */
const CAR = /^car:(bus|metro|rail|coach)\|[^#<>\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]{1,120}#[^#<>\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]{1,40}$/;
/** 한 줄 글자 수 · 줄 수 · 가장 길게 */
export const MAX_LEN = 20, MAX_TEXTS = 60, MAX_MS = 60 * 86400000;
const SOON_MS = 86400000;

/** 받은 예약을 검사해 {start, end, target, texts}. 틀리면 까닭(글자) */
export function cleanPhrase(b) {
  if (!b || typeof b !== "object") return "내용이 없어요";
  const start = Number(b.start), end = Number(b.end), target = b.target == null ? "all" : b.target, car = typeof target === "string" && CAR.test(target);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1.6e12 || end > 4.1e12) return "시작과 끝 시각을 확인해 주세요";
  if (end <= start) return "끝 시각이 시작보다 늦어야 해요";
  if (end - start > MAX_MS) return "한 번에 60일까지 예약할 수 있어요";
  if (!car && !TARGETS.includes(target)) return "대상을 골라 주세요";
  if (!Array.isArray(b.texts) || b.texts.length > MAX_TEXTS * 2) return `문구는 ${MAX_TEXTS}줄까지예요`;
  // 줄바꿈·제어 문자는 빼고, 같은 줄은 하나로
  const texts = [...new Set(b.texts.map((t) => String(t ?? "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]+/g, " ").replace(/ +/g, " ").trim()).filter(Boolean))];
  if (!texts.length) return "문구를 한 줄 이상 써 주세요";
  if (texts.length > MAX_TEXTS) return `문구는 ${MAX_TEXTS}줄까지예요`;
  if (car && texts.length > 1) return "고른 차에는 한 줄만 쓸 수 있어요";
  const long = texts.find((t) => [...t].length > MAX_LEN);
  if (long) return `한 줄은 ${MAX_LEN}자까지예요: ${long.slice(0, 30)}`;
  return { start, end, target, texts };
}

let made = false;
async function ensure(db) {
  if (made) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS phrases (id INTEGER PRIMARY KEY AUTOINCREMENT, start INTEGER NOT NULL, stop INTEGER NOT NULL, target TEXT NOT NULL, texts TEXT NOT NULL, at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)").run();
  made = true;
}
const shape = (r) => { let texts = []; try { texts = JSON.parse(r.texts); } catch { /* 빈 문구 */ } return { id: r.id, start: r.start, end: r.stop, target: r.target, texts }; };

async function listAll(db) {
  await ensure(db);
  const { results } = await db.prepare("SELECT id, start, stop, target, texts FROM phrases WHERE deleted = 0 ORDER BY start DESC, id DESC LIMIT 200").all();
  return (results || []).map(shape);
}

export async function handlePhrases(request, env, { devCheck = isDevRequest, now = Date.now() } = {}) {
  const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...HEAD, "Cache-Control": "no-store", ...extra } });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEAD });
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "GET, POST only" }, 405);
  const all = request.method === "POST" || new URL(request.url).searchParams.has("all");
  if (all && !isAdmin(request, env) && !(await devCheck(request, env).catch(() => false))) return json({ error: "admin only" }, 403);
  if (!env.DB) return all ? json({ error: "no db" }, 500) : json([]);
  if (request.method === "GET") {
    if (all) return json(await listAll(env.DB));
    await ensure(env.DB);
    const { results } = await env.DB.prepare("SELECT id, start, stop, target, texts FROM phrases WHERE deleted = 0 AND stop > ? AND start < ? ORDER BY start DESC, id DESC LIMIT 200").bind(now, now + SOON_MS).all();
    return json((results || []).map(shape), 200, { "Cache-Control": "public, max-age=60" });
  }
  let b;
  try {
    const text = await request.text();
    if (text.length > 20000) return json({ error: "너무 길어요" }, 413);
    b = JSON.parse(text);
  } catch { return json({ error: "bad json" }, 400); }
  await ensure(env.DB);
  const id = b && b.id != null ? Number(b.id) : null;
  if (id != null && !(Number.isInteger(id) && id > 0)) return json({ error: "bad id" }, 400);
  if (b && b.delete === true) {
    if (id == null) return json({ error: "bad id" }, 400);
    await env.DB.prepare("UPDATE phrases SET deleted = 1, at = ? WHERE id = ?").bind(now, id).run();
    return json({ ok: true, phrases: await listAll(env.DB) });
  }
  const p = cleanPhrase(b);
  if (typeof p === "string") return json({ error: p }, 400);
  if (id != null) {
    const r = await env.DB.prepare("UPDATE phrases SET start = ?, stop = ?, target = ?, texts = ?, at = ? WHERE id = ? AND deleted = 0").bind(p.start, p.end, p.target, JSON.stringify(p.texts), now, id).run();
    if (!r.meta || !r.meta.changes) return json({ error: "이미 지운 예약이에요" }, 404);
  } else await env.DB.prepare("INSERT INTO phrases (start, stop, target, texts, at) VALUES (?, ?, ?, ?, ?)").bind(p.start, p.end, p.target, JSON.stringify(p.texts), now).run();
  return json({ ok: true, phrases: await listAll(env.DB) });
}
