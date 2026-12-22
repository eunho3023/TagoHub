// 웹 로그인 세션 (2026-12-22): Firebase 토큰을 브라우저 저장소에 두지 않고 서버(D1 web_sessions)에 둠.
// 브라우저에는 자바스크립트가 읽을 수 없는 쿠키(HttpOnly) 하나만 감 → 화면에 나쁜 코드가 끼어들어도 로그인을 통째로 빼 가지 못하고,
// 로그아웃하면 서버에서도 바로 끊김.
// - 쿠키 값은 아무 뜻 없는 긴 난수. 서버에는 그 해시만 저장하고, Firebase 토큰은 쿠키 값으로 만든 열쇠로 잠가 저장
//   (저장소만 새어 나가면 풀 수 없음)
// - 한 시간마다 Firebase 에 다시 확인: 비밀번호를 바꿨거나 계정을 지웠으면 그 세션도 끝남
// - 다른 사이트에서 이 쿠키로 요청하지 못하게: SameSite=Strict + 쓰기 요청은 Origin 이 우리 주소여야 함

export const COOKIE = "__Host-tabolkka";
/** 자동 로그인을 켰을 때 (쓸 때마다 다시 늘어남) */
export const LONG_S = 60 * 86400;
/** 자동 로그인을 껐을 때 (브라우저를 닫으면 쿠키가 없어지고, 서버에서도 하루면 끝) */
export const SHORT_S = 86400;
/** Firebase 에 다시 확인하는 간격 */
export const CHECK_S = 3600;
/** Firebase 가 답이 없을 때 지난 확인을 믿는 시간 */
const TRUST_S = 86400;
/** 계정 하나에 둘 수 있는 세션 (넘으면 오래 안 쓴 것부터 끝냄) */
export const MAX_SESSIONS = 20;

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const digest = async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
const idOf = async (token) => b64(await digest("tabolkka-session-id:" + token));
const keyOf = async (token) => crypto.subtle.importKey("raw", await digest("tabolkka-session-key:" + token), "AES-GCM", false, ["encrypt", "decrypt"]);

async function lock(token, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(token), enc.encode(JSON.stringify(value))));
  return b64(iv) + "." + b64(data);
}
async function unlock(token, text) {
  const [iv, data] = String(text).split(".");
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await keyOf(token), unb64(data))));
}

const made = new WeakSet();
async function ensure(db) {
  if (made.has(db.__raw || db)) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS web_sessions (id TEXT PRIMARY KEY, uid TEXT NOT NULL, secret TEXT NOT NULL, keep INTEGER NOT NULL, created INTEGER NOT NULL, checked INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID"),
    db.prepare("CREATE INDEX IF NOT EXISTS web_sessions_uid ON web_sessions (uid)"),
  ]);
  made.add(db.__raw || db);
}

export function cookieToken(request) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      const v = part.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
    }
  }
  return null;
}
const FLAGS = "; Path=/; Secure; HttpOnly; SameSite=Strict";
export const setCookie = (token, keep) => `${COOKIE}=${token}${FLAGS}${keep ? "; Max-Age=" + LONG_S : ""}`;
export const CLEAR_COOKIE = `${COOKIE}=${FLAGS}; Max-Age=0`;

/** 우리 화면에서 온 요청인지. 쓰기(POST)는 Origin 이 꼭 있어야 하고, 읽기는 있으면 같아야 함 */
export function sameOrigin(request) {
  const o = request.headers.get("Origin");
  if (!o) return request.method === "GET" || request.method === "HEAD";
  return o === new URL(request.url).origin;
}

/** Firebase 토큰의 만료 시각 (초) */
export function expOf(idToken) {
  try { return JSON.parse(dec.decode(unb64(String(idToken).split(".")[1]))).exp || 0; } catch { return 0; }
}

const nowS = () => Math.floor(Date.now() / 1000);

/** 새 세션 → 쿠키 값 */
export async function createSession(db, { uid, refreshToken, idToken, keep }, now = nowS()) {
  await ensure(db);
  const token = b64(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare("DELETE FROM web_sessions WHERE until < ?").bind(now).run();
  await db.prepare("INSERT INTO web_sessions (id, uid, secret, keep, created, checked, until) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(await idOf(token), uid, await lock(token, { rt: refreshToken, id: idToken }), keep ? 1 : 0, now, now, now + (keep ? LONG_S : SHORT_S)).run();
  await db.prepare("DELETE FROM web_sessions WHERE uid = ? AND id NOT IN (SELECT id FROM web_sessions WHERE uid = ? ORDER BY until DESC, created DESC LIMIT ?)")
    .bind(uid, uid, MAX_SESSIONS).run();
  return token;
}

/**
 * 요청의 쿠키가 살아 있는 세션이면 {uid, id, keep, token, idToken()}, 아니면 null.
 * [refresh](refreshToken) → {idToken, refreshToken} · null(Firebase 가 거절: 세션을 끝냄) · 예외(답이 없음)
 */
export async function readSession(request, db, refresh, now = nowS()) {
  const token = cookieToken(request);
  if (!token || !db || !sameOrigin(request)) return null;
  await ensure(db);
  const id = await idOf(token);
  const row = await db.prepare("SELECT uid, secret, keep, checked, until FROM web_sessions WHERE id = ?").bind(id).first();
  if (!row || row.until < now) return null;
  let secret;
  try { secret = await unlock(token, row.secret); } catch { return null; }
  const renew = async () => {
    const got = await refresh(secret.rt);
    if (!got) { await db.prepare("DELETE FROM web_sessions WHERE id = ?").bind(id).run(); return false; }
    secret = { rt: got.refreshToken || secret.rt, id: got.idToken };
    // 그사이 로그아웃했으면(줄이 없으면) 되살리지 않게 UPDATE 만
    await db.prepare("UPDATE web_sessions SET secret = ?, checked = ?, until = ? WHERE id = ?")
      .bind(await lock(token, secret), now, now + (row.keep ? LONG_S : SHORT_S), id).run();
    return true;
  };
  let renewed = false;
  if (now - row.checked >= CHECK_S) {
    try { if (!(await renew())) return null; renewed = true; } catch (e) { if (now - row.checked >= TRUST_S) return null; }
  }
  return {
    uid: row.uid, id, keep: !!row.keep, token, renewed,
    /** Firestore 에 쓸 Firebase 토큰 (2분 안에 끝나면 새로). 거절되면 null */
    async idToken() {
      if (expOf(secret.id) - now < 120 && !(await renew())) return null;
      return secret.id;
    },
  };
}

export async function countSessions(db, uid, now = nowS()) {
  await ensure(db);
  return (await db.prepare("SELECT COUNT(*) AS n FROM web_sessions WHERE uid = ? AND until >= ?").bind(uid, now).first())?.n || 0;
}

/** 이 브라우저의 세션을 끝냄 (Firebase 확인 없이, 쿠키만 맞으면) */
export async function endSession(request, db) {
  const token = cookieToken(request);
  if (!token) return;
  await ensure(db);
  await db.prepare("DELETE FROM web_sessions WHERE id = ?").bind(await idOf(token)).run();
}
/** 이 계정의 세션을 모두 끝냄 ([exceptId] 는 남김) */
export async function endAll(db, uid, exceptId = "") {
  await ensure(db);
  await db.prepare("DELETE FROM web_sessions WHERE uid = ? AND id <> ?").bind(uid, exceptId).run();
}
