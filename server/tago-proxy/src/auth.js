// 아이디 회원: 앱의 Firebase 계정(이메일·비밀번호, 문자 인증한 전화번호)에 아이디를 붙여 아이디로 로그인하게 함.
// 계정 자체(비밀번호·인증)는 Firebase 가 맡고, 이 서버는 아이디 ↔ 계정 연결만 D1(accounts)에 둔다.
//
// POST /w/auth/check    {username}                  → {free}                       아이디를 쓸 수 있는지
// POST /w/auth/register {idToken, username, phone}  → {username}                   가입 마치기 (토큰의 이메일·인증된 전화번호를 씀)
// POST /w/auth/login    {username, password}        → {email}                      비밀번호가 맞을 때만 Firebase 로그인용 이메일을 알려 줌
// POST /w/auth/find     {phone} | {email}           → {ids: ["ab***9"]}            아이디 찾기 (가운데를 가림)
// POST /w/auth/reset    {username, phone|email}     → {ok, phoneOk}                비밀번호 바꾸기 전에 아이디와 연락처가 맞는지
// POST /w/auth/me       {idToken}                   → {username, dev}              로그인한 계정의 아이디·개발자인지
// POST /w/auth/forget   {idToken}                   → {ok, had}                    「내 데이터 삭제」: 이 계정의 아이디·이메일·전화번호 해시를 지움
//
// 웹(브라우저)은 Firebase 를 직접 못 부르므로(키가 안드로이드 전용) 이 서버가 대신:
// (로그인은 HttpOnly 쿠키 세션, src/session.js. Firebase 토큰은 브라우저로 보내지 않음. 우리 화면에서 온 요청만)
// POST /w/auth/login     {username, password, web:true, remember} → 위 + {username, dev} + 쿠키
// POST /w/auth/signup    {username, password, email, phone, remember} → {username, dev, email} + 쿠키  (전화번호는 문자 인증 없이)
// POST /w/auth/adopt     {refreshToken, remember}    → {username, dev, email} + 쿠키   예전에 브라우저에 저장한 토큰을 쿠키로 바꿈
// POST /w/auth/session   {}                          → {username, dev, email, sessions}  이 브라우저의 로그인 상태
// POST /w/auth/logout    {others:true}?              → {ok}                         이 브라우저(또는 다른 브라우저 모두) 로그아웃
// POST /w/auth/sync      {} | {fields, rev, at}      → {fields, at, rev} | {ok}     즐겨찾기 연동 (src/usersync.js)
// POST /w/auth/delete    {password}                  → {ok}                         「내 데이터 삭제」: 비밀번호를 다시 확인하고 연동 문서·로그인 계정·아이디 기록·세션을 지움
// POST /w/auth/resetmail {username, email}           → {ok}                         아이디·이메일이 맞으면 비밀번호 바꾸는 메일
//
// 개발자: 비밀 값 DEV_IDS(쉼표로 아이디들)에 든 아이디. 개발자는 앱에서 내비·지도 고치기를 쓸 수 있음(src/edits.js 도 이 토큰을 받음).
// 전화번호는 해시만 저장. 로그인 실패는 (아이디, 주소)마다 15분에 10번, 주소 하나 30번, 아이디 하나(여러 주소 합) 100번까지.

import { androidHeaders } from "./report.js";
import { createSession, readSession, endSession, endAll, countSessions, setCookie, sameOrigin, CLEAR_COOKIE } from "./session.js";
import { syncGet, syncPut, syncDelete, cleanFields } from "./usersync.js";

const HEAD = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store" };
const USERNAME_RE = /^[a-z0-9_]{4,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FAIL_MAX = 10;
const FAIL_WINDOW = 15 * 60;
const LOOK_MAX = 30;
/** 주소(IP) 하나에서 15분에 틀린 로그인 (아이디 상관없이). 넘으면 그 주소 로그인을 모두 막음 */
const IP_FAIL_MAX = 30;
/** 아이디 하나에 여러 주소를 합쳐 15분에 틀린 로그인 (여러 주소로 나눠 비밀번호를 맞추는 것 막기) */
const USER_FAIL_MAX = 100;
/** 아이디 쓸 수 있는지 묻기: 주소마다 15분에 (가입 화면에서 칠 때마다 물으니 넉넉히) */
const CHECK_MAX = 120;
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

const json = (v, status = 200, cookie = null) => new Response(JSON.stringify(v), { status, headers: cookie ? { ...HEAD, "Set-Cookie": cookie } : HEAD });

/** 아이디: 영어 소문자·숫자·밑줄 4~20자 (대문자는 소문자로) */
export function normUsername(s) {
  const u = String(s || "").trim().toLowerCase();
  return USERNAME_RE.test(u) ? u : null;
}

/** 전화번호 → +82 형식 (010-1234-5678, 01012345678, +821012345678). 아니면 null */
export function normPhone(s) {
  const d = String(s || "").replace(/[\s\-()]/g, "");
  if (/^\+82\d{8,11}$/.test(d)) return "+82" + d.slice(3).replace(/^0/, "");
  if (/^0\d{8,10}$/.test(d)) return "+82" + d.slice(1);
  return null;
}

export function normEmail(s) {
  const e = String(s || "").trim().toLowerCase();
  return EMAIL_RE.test(e) ? e : null;
}

/** 아이디 가운데 가리기: "eunho3023" → "eu******3" */
export function mask(u) {
  if (u.length <= 3) return u[0] + "*".repeat(u.length - 1);
  return u.slice(0, 2) + "*".repeat(u.length - 3) + u.slice(-1);
}

export async function sha(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const phoneHash = (e164) => sha("tagohub-phone:" + e164);

export function devIds(env) {
  return new Set(String(env.DEV_IDS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
}

const made = new WeakSet();
async function ensure(db) {
  if (made.has(db.__raw || db)) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS accounts (username TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, email TEXT NOT NULL, phone TEXT, phone_ok INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL) WITHOUT ROWID"),
    db.prepare("CREATE INDEX IF NOT EXISTS accounts_email ON accounts (email)"),
    db.prepare("CREATE INDEX IF NOT EXISTS accounts_phone ON accounts (phone)"),
    db.prepare("CREATE TABLE IF NOT EXISTS auth_fail (key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID"),
  ]);
  made.add(db.__raw || db);
}

// ── Firebase ID 토큰 확인 (RS256, 구글 공개키) ──

let jwks = null;
let jwksAt = 0;

function b64url(s) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function keys(fetcher, kid) {
  // 구글이 키를 바꾸면 모르는 kid 가 옴 → 다시 받음
  if (jwks && Date.now() - jwksAt < 3600_000 && jwks.some((k) => k.kid === kid)) return jwks;
  const r = await fetcher(JWKS_URL);
  if (!r.ok) throw new Error("jwks " + r.status);
  jwks = (await r.json()).keys || [];
  jwksAt = Date.now();
  return jwks;
}

/** 토큰이 맞으면 {uid, email, phone}, 아니면 null */
export async function verifyIdToken(token, env, fetcher = fetch, now = Date.now() / 1000) {
  const project = String(env.FIREBASE_PROJECT_ID || "").trim();
  const parts = String(token || "").split(".");
  if (!project || parts.length !== 3) return null;
  try {
    const head = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    const body = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
    if (head.alg !== "RS256") return null;
    if (body.aud !== project || body.iss !== "https://securetoken.google.com/" + project) return null;
    if (!body.sub || body.exp < now || body.iat > now + 300) return null;
    const jwk = (await keys(fetcher, head.kid)).find((k) => k.kid === head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
    if (!ok) return null;
    return { uid: body.sub, email: body.email ? String(body.email).toLowerCase() : null, phone: body.phone_number || null };
  } catch {
    return null;
  }
}

/** 개발자 계정의 요청인지: 앱은 "Authorization: Bearer <Firebase 토큰>", 웹은 로그인 쿠키 (src/edits.js) */
export async function isDevRequest(request, env, fetcher = fetch) {
  if (!env.DB) return false;
  const m = /^Bearer\s+(\S+)$/.exec(request.headers.get("Authorization") || "");
  const who = m ? await verifyIdToken(m[1], env, fetcher) : await readSession(request, env.DB, (rt) => refreshTokens(rt, env, fetcher));
  if (!who) return false;
  await ensure(env.DB);
  const row = await env.DB.prepare("SELECT username FROM accounts WHERE uid = ?").bind(who.uid).first();
  return !!row && devIds(env).has(row.username);
}

// ── Firebase REST (비밀번호 확인, 웹 가입·토큰) ──

function fbKey(env) {
  const key = String(env.FIREBASE_API_KEY || "").trim();
  if (!key) throw new Error("no firebase key");
  return key;
}

/** identitytoolkit accounts:<path> 부르기 → {ok, status, j, t} */
async function firebase(path, payload, env, fetcher) {
  const r = await fetcher("https://identitytoolkit.googleapis.com/v1/accounts:" + path + "?key=" + encodeURIComponent(fbKey(env)), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...androidHeaders(env) },
    body: JSON.stringify(payload),
  });
  const t = await r.text();
  let j = {};
  try { j = JSON.parse(t); } catch { /* 글자 응답 */ }
  return { ok: r.ok, status: r.status, j, t };
}

/** 새 토큰 받기 → {idToken, refreshToken}, Firebase 가 거절하면 null(비밀번호를 바꿈·계정을 지움), 답이 없으면 예외 */
async function refreshTokens(refreshToken, env, fetcher) {
  const r = await fetcher("https://securetoken.googleapis.com/v1/token?key=" + encodeURIComponent(fbKey(env)), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...androidHeaders(env) },
    body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(refreshToken),
  });
  const t = await r.text();
  if (r.ok) { const j = JSON.parse(t); return { idToken: j.id_token, refreshToken: j.refresh_token }; }
  // 우리 설정 문제(키 제한·한도)로 거절된 것을 로그아웃으로 보지 않게, 토큰이 끝났다는 답만
  if (/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|MISSING_REFRESH_TOKEN|INVALID_GRANT/i.test(t)) return null;
  throw new Error("firebase token " + r.status);
}

/** 비밀번호가 맞으면 Firebase 응답(웹은 토큰을 씀), 틀리면 null */
async function passwordOk(email, password, env, fetcher) {
  const r = await firebase("signInWithPassword", { email, password, returnSecureToken: true }, env, fetcher);
  if (r.ok) return r.j;
  if (/INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|USER_DISABLED/.test(r.t)) return null;
  throw new Error("firebase " + r.status);
}

/** 앱과 같은 비밀번호 규칙: 영어와 숫자를 섞어 8자 이상 */
export function passwordOkRule(pw) {
  return typeof pw === "string" && pw.length >= 8 && pw.length <= 128 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
}

async function failed(db, key, now, max = FAIL_MAX) {
  const row = await db.prepare("SELECT n, until FROM auth_fail WHERE key = ?").bind(key).first();
  return !!row && row.until > now && row.n >= max;
}

/** 요청한 주소(IP)를 줄여 가린 값 (주소를 그대로 저장하지 않게) */
async function ipKey(request) {
  return (await sha(request.headers.get("CF-Connecting-IP") || "unknown")).slice(0, 16);
}

async function noteFail(db, key, now) {
  // 막는 시간(15분)이 지난 기록은 지움 (아이디·주소 해시가 계속 쌓이지 않게, 2026-12-22)
  await db.prepare("DELETE FROM auth_fail WHERE until < ?").bind(now).run();
  await db.prepare("INSERT INTO auth_fail (key, n, until) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN until > ? THEN n + 1 ELSE 1 END, until = CASE WHEN until > ? THEN until ELSE ? END")
    .bind(key, now + FAIL_WINDOW, now, now, now + FAIL_WINDOW).run();
}

export async function handleAuth(request, url, env, ctx, fetcher = fetch) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEAD });
  if (request.method !== "POST") return json({ error: "POST only" }, 405);
  if (!env.DB) return json({ error: "no db" }, 503);
  let body;
  try {
    const t = await request.text();
    if (t.length > (url.pathname.endsWith("/sync") ? 400_000 : 8000)) return json({ error: "too large" }, 413);
    body = JSON.parse(t || "{}");
  } catch { return json({ error: "bad json" }, 400); }
  await ensure(env.DB);
  const db = env.DB;
  const op = url.pathname.slice("/w/auth/".length);
  const now = Math.floor(Date.now() / 1000);
  // 쿠키를 주고받는 일은 우리 화면에서 온 요청만 (다른 사이트가 몰래 로그인·로그아웃시키지 못하게)
  const cookieOp = ["signup", "adopt", "session", "logout", "sync", "delete"].includes(op) || (op === "login" && !!body.web);
  if (cookieOp && !sameOrigin(request)) return json({ error: "origin" }, 403);
  /** 로그인 쿠키를 만들어 답함 */
  const signedIn = async (row, tokens) => {
    const keep = body.remember !== false;
    await endSession(request, db);   // 이 브라우저의 지난 세션은 끝냄
    const token = await createSession(db, { uid: row.uid, refreshToken: tokens.refreshToken, idToken: tokens.idToken, keep }, now);
    return json({ email: row.email, username: row.username, dev: devIds(env).has(row.username) }, 200, setCookie(token, keep));
  };
  const session = () => readSession(request, db, (rt) => refreshTokens(rt, env, fetcher), now);

  if (op === "check") {
    // 아이디 목록을 자동으로 훑지 못하게 주소마다 15분에 CHECK_MAX 번
    const ck = "chk:" + (await ipKey(request));
    if (await failed(db, ck, now, CHECK_MAX)) return json({ error: "too many" }, 429);
    await noteFail(db, ck, now);
    const u = normUsername(body.username);
    if (!u) return json({ error: "bad username" }, 400);
    const row = await db.prepare("SELECT 1 AS x FROM accounts WHERE username = ?").bind(u).first();
    return json({ free: !row });
  }

  if (op === "register") {
    const who = await verifyIdToken(body.idToken, env, fetcher);
    if (!who) return json({ error: "bad token" }, 401);
    const u = normUsername(body.username);
    if (!u) return json({ error: "bad username" }, 400);
    if (!who.email) return json({ error: "no email" }, 400);
    const mine = await db.prepare("SELECT username FROM accounts WHERE uid = ?").bind(who.uid).first();
    if (mine) return mine.username === u ? json({ username: u }) : json({ error: "already", username: mine.username }, 409);
    // 문자로 인증한 전화번호(토큰에 있음)가 우선. 없으면 입력한 번호를 인증 안 된 것으로
    const phone = who.phone ? normPhone(who.phone) : normPhone(body.phone);
    const r = await db.prepare("INSERT INTO accounts (username, uid, email, phone, phone_ok, created) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING")
      .bind(u, who.uid, who.email, phone ? await phoneHash(phone) : null, who.phone ? 1 : 0, now).run();
    if (!r.meta || r.meta.changes !== 1) return json({ error: "taken" }, 409);
    return json({ username: u });
  }

  if (op === "login") {
    const u = normUsername(body.username);
    const pw = String(body.password || "");
    if (!u || !pw) return json({ error: "wrong" }, 401);
    // 실패는 (아이디, 주소)마다 센다: 아이디만으로 세면 남이 일부러 틀려 진짜 주인 로그인까지 막을 수 있었음 (2026-12-21 진단).
    // 주소 하나의 전체 실패와 아이디 하나의 전체 실패(여러 주소 합)도 따로 막음
    const ip = await ipKey(request);
    const mine = "login:" + u + ":" + ip;
    if (await failed(db, mine, now) || await failed(db, "loginip:" + ip, now, IP_FAIL_MAX) || await failed(db, "login:" + u, now, USER_FAIL_MAX)) {
      return json({ error: "too many" }, 429);
    }
    const row = await db.prepare("SELECT email, uid, username FROM accounts WHERE username = ?").bind(u).first();
    let ok = null;
    if (row) {
      try { ok = await passwordOk(row.email, pw, env, fetcher); } catch { return json({ error: "server" }, 502); }
    }
    if (!ok) {
      await noteFail(db, mine, now);
      await noteFail(db, "loginip:" + ip, now);
      if (row) await noteFail(db, "login:" + u, now);
      return json({ error: "wrong" }, 401);
    }
    await db.prepare("DELETE FROM auth_fail WHERE key = ?").bind(mine).run();
    if (!body.web) return json({ email: row.email });
    return signedIn(row, ok);
  }

  // 예전 판이 브라우저에 저장해 둔 토큰 → 쿠키 (다시 로그인하지 않아도 되게). 로그인 실패와 같은 한도
  if (op === "adopt") {
    const rt = String(body.refreshToken || "");
    if (!rt || rt.length > 4000) return json({ error: "bad token" }, 401);
    const ip = "loginip:" + (await ipKey(request));
    if (await failed(db, ip, now, IP_FAIL_MAX)) return json({ error: "too many" }, 429);
    let got;
    try { got = await refreshTokens(rt, env, fetcher); } catch { return json({ error: "server" }, 502); }
    const who = got && await verifyIdToken(got.idToken, env, fetcher);
    const row = who && await db.prepare("SELECT uid, email, username FROM accounts WHERE uid = ?").bind(who.uid).first();
    if (!row) { await noteFail(db, ip, now); return json({ error: "bad token" }, 401); }
    return signedIn(row, got);
  }

  if (op === "session") {
    const s = await session();
    const row = s && await db.prepare("SELECT username, email FROM accounts WHERE uid = ?").bind(s.uid).first();
    if (!row) return json({ username: null, dev: false }, 200, CLEAR_COOKIE);
    // 쿠키 수명도 함께 늘림
    return json({ username: row.username, email: row.email, dev: devIds(env).has(row.username), sessions: await countSessions(db, s.uid, now) }, 200, setCookie(s.token, s.keep));
  }

  if (op === "logout") {
    if (body.others) {
      const s = await session();
      if (!s) return json({ error: "bad token" }, 401);
      await endAll(db, s.uid, s.id);
      return json({ ok: true });
    }
    await endSession(request, db);
    return json({ ok: true }, 200, CLEAR_COOKIE);
  }

  if (op === "sync") {
    const s = await session();
    if (!s) return json({ error: "bad token" }, 401);
    try {
      const idToken = await s.idToken();
      if (!idToken) return json({ error: "bad token" }, 401);
      // 탭이 알고 있는 아이디와 지금 로그인한 아이디가 다르면 (다른 탭에서 바꿔 로그인) 남의 문서를 주고받지 않음
      if (body.user !== undefined && (await db.prepare("SELECT username FROM accounts WHERE uid = ?").bind(s.uid).first())?.username !== body.user) return json({ error: "other user" }, 403);
      if (body.fields === undefined) return json(await syncGet(env, s.uid, idToken, fetcher));
      const fields = cleanFields(body.fields);
      if (!fields) return json({ error: "bad fields" }, 400);
      return await syncPut(env, s.uid, idToken, { fields, rev: body.rev || null, at: body.at }, fetcher) ? json({ ok: true }) : json({ error: "changed" }, 409);
    } catch { return json({ error: "server" }, 502); }
  }

  // 웹 「내 데이터 삭제」: 로그인한 채로 둔 브라우저를 남이 만져도 못 지우게 비밀번호를 다시 확인 (로그인 실패와 같은 한도).
  // 서버의 아이디 기록은 맨 마지막에: 앞에서 실패해도 다시 로그인해 한 번 더 할 수 있게
  if (op === "delete") {
    const s = await session();
    const row = s && await db.prepare("SELECT username, email FROM accounts WHERE uid = ?").bind(s.uid).first();
    if (!row) return json({ error: "bad token" }, 401);
    const ip = await ipKey(request);
    const mine = "login:" + row.username + ":" + ip;
    if (await failed(db, mine, now) || await failed(db, "loginip:" + ip, now, IP_FAIL_MAX) || await failed(db, "login:" + row.username, now, USER_FAIL_MAX)) return json({ error: "too many" }, 429);
    const pw = String(body.password || "");
    try {
      const ok = pw ? await passwordOk(row.email, pw, env, fetcher) : null;
      if (!ok || ok.localId !== s.uid) {
        for (const k of [mine, "loginip:" + ip, "login:" + row.username]) await noteFail(db, k, now);
        return json({ error: "wrong" }, 403);
      }
      await syncDelete(env, s.uid, ok.idToken, fetcher);
      const r = await firebase("delete", { idToken: ok.idToken }, env, fetcher);
      if (!r.ok && !/USER_NOT_FOUND/.test(r.t)) return json({ error: "server" }, 502);
    } catch { return json({ error: "server" }, 502); }
    await db.prepare("DELETE FROM accounts WHERE uid = ?").bind(s.uid).run();
    await endAll(db, s.uid);
    return json({ ok: true }, 200, CLEAR_COOKIE);
  }

  // 아이디 찾기·비밀번호 확인은 주소(IP)마다 15분에 30번까지 (남의 연락처로 아이디를 훑지 못하게)
  if (op === "find" || op === "reset" || op === "resetmail" || op === "signup") {
    const ip = "look:" + (await ipKey(request));
    const row = await db.prepare("SELECT n, until FROM auth_fail WHERE key = ?").bind(ip).first();
    if (row && row.until > now && row.n >= LOOK_MAX) return json({ error: "too many" }, 429);
    await noteFail(db, ip, now);
  }

  if (op === "find") {
    const phone = normPhone(body.phone);
    const email = normEmail(body.email);
    if (!phone && !email) return json({ error: "bad input" }, 400);
    const { results } = phone
      ? await db.prepare("SELECT username FROM accounts WHERE phone = ? ORDER BY created").bind(await phoneHash(phone)).all()
      : await db.prepare("SELECT username FROM accounts WHERE email = ? ORDER BY created").bind(email).all();
    return json({ ids: (results || []).map((r) => mask(r.username)) });
  }

  if (op === "reset") {
    const u = normUsername(body.username);
    if (!u) return json({ ok: false });
    const row = await db.prepare("SELECT email, phone, phone_ok FROM accounts WHERE username = ?").bind(u).first();
    if (!row) return json({ ok: false });
    const phone = normPhone(body.phone);
    const email = normEmail(body.email);
    const ok = phone ? row.phone === (await phoneHash(phone)) : !!email && row.email === email;
    return json({ ok, phoneOk: ok && !!phone && row.phone_ok === 1 });
  }

  if (op === "resetmail") {
    const u = normUsername(body.username);
    const email = normEmail(body.email);
    const row = u && email ? await db.prepare("SELECT email FROM accounts WHERE username = ?").bind(u).first() : null;
    if (!row || row.email !== email) return json({ ok: false });
    let r;
    try { r = await firebase("sendOobCode", { requestType: "PASSWORD_RESET", email }, env, fetcher); } catch { return json({ error: "server" }, 502); }
    return r.ok ? json({ ok: true }) : json({ error: "server" }, 502);
  }

  // 웹 가입: Firebase 이메일 계정을 만들고 아이디를 붙임. 전화번호는 문자 인증 없이(아이디 찾기에만, 비밀번호는 이메일로 바꿈)
  if (op === "signup") {
    const u = normUsername(body.username);
    if (!u) return json({ error: "bad username" }, 400);
    const pw = body.password;
    if (!passwordOkRule(pw)) return json({ error: "weak" }, 400);
    const email = normEmail(body.email);
    if (!email) return json({ error: "bad email" }, 400);
    const phone = normPhone(body.phone);
    if (!phone) return json({ error: "bad phone" }, 400);
    if (await db.prepare("SELECT 1 AS x FROM accounts WHERE username = ?").bind(u).first()) return json({ error: "taken" }, 409);
    let r;
    try { r = await firebase("signUp", { email, password: pw, returnSecureToken: true }, env, fetcher); } catch { return json({ error: "server" }, 502); }
    if (!r.ok) {
      if (/EMAIL_EXISTS/.test(r.t)) return json({ error: "email" }, 409);
      if (/WEAK_PASSWORD/.test(r.t)) return json({ error: "weak" }, 400);
      if (/INVALID_EMAIL/.test(r.t)) return json({ error: "bad email" }, 400);
      return json({ error: "server" }, 502);
    }
    const ins = await db.prepare("INSERT INTO accounts (username, uid, email, phone, phone_ok, created) VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT DO NOTHING")
      .bind(u, r.j.localId, email, await phoneHash(phone), now).run();
    if (!ins.meta || ins.meta.changes !== 1) {
      // 그사이 누가 같은 아이디를 가져감: 방금 만든 Firebase 계정은 지움
      await firebase("delete", { idToken: r.j.idToken }, env, fetcher).catch(() => null);
      return json({ error: "taken" }, 409);
    }
    return signedIn({ uid: r.j.localId, email, username: u }, r.j);
  }

  if (op === "me") {
    const who = await verifyIdToken(body.idToken, env, fetcher);
    if (!who) return json({ error: "bad token" }, 401);
    const row = await db.prepare("SELECT username FROM accounts WHERE uid = ?").bind(who.uid).first();
    return json({ username: row ? row.username : null, dev: !!row && devIds(env).has(row.username) });
  }

  if (op === "forget") {
    const who = await verifyIdToken(body.idToken, env, fetcher);
    if (!who) return json({ error: "bad token" }, 401);
    const r = await db.prepare("DELETE FROM accounts WHERE uid = ?").bind(who.uid).run();
    await endAll(db, who.uid);
    return json({ ok: true, had: (r.meta?.changes || 0) > 0 });
  }

  return json({ error: "not found" }, 404);
}
