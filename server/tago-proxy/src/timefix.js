// 시간표 고치기 제안 (사용자 요청 2026-12-10 "버스, 기차 시간표 수정 가능하게", 결정: 누구나 제안 → 관리자가 승인).
// 기차: 열차 번호의 정차역·도착·출발 시각 전체 (kind "train"), 버스: 노선의 기점 출발 시각 (kind "bustime",
// 화면에서 정류장 하나의 시각을 고치면 기점에서 그 정류장까지 걸리는 시간을 빼서 만듦 → 다른 정류장은 거리대로 다시 계산).
// POST /w/timefix {kind, id, data, note}   → 아무나: 기다리는 제안으로 저장 (주소마다 하루 30건)
// GET  /w/timefix                          → 관리자: 기다리는 제안 목록 (오래된 것부터 100건)
// POST /w/timefix/review {seq, ok}         → 관리자: 승인하면 고친 것(src/edits.js)으로 저장해 모두에게, 아니면 거절
import { cleanTime, ensureEdits, writeEdit, isAdmin, hashIp, EDIT_HEAD as HEAD } from "./edits.js";
import { isDevRequest } from "./auth.js";

export const TIME_KINDS = ["train", "bustime"];
const PER_DAY = 30;
const NOTE_MAX = 300;

let made = false;
async function ensure(db) {
  if (made) return;
  await ensureEdits(db);
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS time_suggest (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, note TEXT, at INTEGER NOT NULL, who TEXT, status INTEGER NOT NULL DEFAULT 0, done_at INTEGER)"),
  ]);
  made = true;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...HEAD, "Cache-Control": "no-store" } });

/** 제안 하나 검사 → {kind, id, data(저장 글자), note} 또는 null */
export function cleanSuggest(body) {
  if (!body || !TIME_KINDS.includes(body.kind) || typeof body.id !== "string") return null;
  const id = body.id.trim();
  if (body.kind === "bustime" && !/^[0-9A-Za-z_\-]{1,40}$/.test(id)) return null;
  const data = cleanTime(body.kind, id, body.data);
  if (data == null) return null;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, NOTE_MAX) : "";
  return { kind: body.kind, id, data, note };
}

export async function handleTimefix(request, env, ctx, path = "/w/timefix") {
  if (!env.DB) return json({ error: "no db" }, 503);
  await ensure(env.DB);
  const admin = async () => isAdmin(request, env) || (await isDevRequest(request, env));
  const readBody = async () => {
    const text = await request.text();
    if (text.length > 60000) return null;
    try { return JSON.parse(text); } catch { return null; }
  };
  if (path === "/w/timefix/review") {
    if (request.method !== "POST") return json({ error: "POST only" }, 405);
    if (!(await admin())) return json({ error: "admin only" }, 403);
    const b = await readBody();
    const seq = Number(b?.seq);
    if (!Number.isInteger(seq) || seq <= 0) return json({ error: "bad seq" }, 400);
    const row = await env.DB.prepare("SELECT kind, id, data, status FROM time_suggest WHERE seq = ?").bind(seq).first();
    if (!row) return json({ error: "not found" }, 404);
    if (row.status !== 0) return json({ error: "already done", status: row.status }, 409);
    const now = Math.floor(Date.now() / 1000);
    let v = null;
    if (b.ok) {
      const who = "admin:" + (await hashIp(request.headers.get("CF-Connecting-IP") || "unknown"));
      v = (await writeEdit(env.DB, row.kind, row.id, row.data, who)).v;
    }
    await env.DB.prepare("UPDATE time_suggest SET status = ?, done_at = ? WHERE seq = ?").bind(b.ok ? 1 : 2, now, seq).run();
    return json({ ok: true, v });
  }
  if (request.method === "GET") {
    if (!(await admin())) return json({ error: "admin only" }, 403);
    const { results } = await env.DB.prepare("SELECT seq, kind, id, data, note, at FROM time_suggest WHERE status = 0 ORDER BY seq LIMIT 100").all();
    return json({ items: (results || []).map((r) => ({ ...r, data: JSON.parse(r.data) })) });
  }
  if (request.method !== "POST") return json({ error: "GET, POST only" }, 405);
  const s = cleanSuggest(await readBody());
  if (!s) return json({ error: "bad suggestion" }, 400);
  const who = await hashIp(request.headers.get("CF-Connecting-IP") || "unknown");
  const since = Math.floor(Date.now() / 1000) - 86400;
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM time_suggest WHERE who = ? AND at > ?").bind(who, since).first())?.n || 0;
  if (n >= PER_DAY) return json({ error: "too many" }, 429);
  const r = await env.DB.prepare("INSERT INTO time_suggest (kind, id, data, note, at, who) VALUES (?, ?, ?, ?, ?, ?)").bind(s.kind, s.id, s.data, s.note, Math.floor(Date.now() / 1000), who).run();
  return json({ ok: true, seq: r?.meta?.last_row_id ?? null });
}
