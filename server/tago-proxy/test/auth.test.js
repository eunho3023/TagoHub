import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handleAuth, normUsername, normPhone, mask, verifyIdToken, isDevRequest } from "../src/auth.js";

/** D1 흉내 (node:sqlite) */
function d1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); } };
}

const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const PROJECT = "tagohub-test";

/** 가짜 Firebase: RSA 키로 토큰을 만들고, 공개키·비밀번호 확인을 흉내 */
async function firebase() {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const kid = "k" + Math.random().toString(36).slice(2);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, alg: "RS256", use: "sig" };
  const passwords = new Map(), uids = new Map();
  const mails = [], docs = new Map(), revoked = new Set();
  let seq = 0, down = false, delDown = false;
  const token = async (claims) => {
    const now = Math.floor(Date.now() / 1000);
    const head = enc({ alg: "RS256", kid });
    const body = enc({ aud: PROJECT, iss: "https://securetoken.google.com/" + PROJECT, iat: now, exp: now + 3600, ...claims });
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(head + "." + body));
    return head + "." + body + "." + Buffer.from(sig).toString("base64url");
  };
  const fetcher = async (url, init) => {
    if (String(url).includes("jwk")) return new Response(JSON.stringify({ keys: [jwk] }));
    if (String(url).includes("signInWithPassword")) {
      const { email, password } = JSON.parse(init.body);
      return passwords.get(email) === password ? new Response(JSON.stringify({ localId: uids.get(email), idToken: await token({ sub: uids.get(email) || "?", email }), refreshToken: "RT:" + email })) : new Response('{"error":{"message":"INVALID_LOGIN_CREDENTIALS"}}', { status: 400 });
    }
    if (String(url).includes("accounts:signUp")) {
      const { email, password } = JSON.parse(init.body);
      if (passwords.has(email)) return new Response('{"error":{"message":"EMAIL_EXISTS"}}', { status: 400 });
      passwords.set(email, password); uids.set(email, "W" + (seq + 1));
      return new Response(JSON.stringify({ localId: "W" + ++seq, idToken: "ID:" + email, refreshToken: "RT:" + email }));
    }
    if (String(url).includes("accounts:delete")) {
      if (delDown) return new Response("{}", { status: 503 });
      const { email } = JSON.parse(Buffer.from(JSON.parse(init.body).idToken.split(".")[1], "base64url"));
      passwords.delete(email); revoked.add("RT:" + email);
      return new Response("{}");
    }
    if (String(url).includes("sendOobCode")) { mails.push(JSON.parse(init.body).email); return new Response("{}"); }
    if (String(url).includes("securetoken.googleapis.com/v1/token")) {
      const rt = new URLSearchParams(init.body).get("refresh_token");
      if (down) return new Response("{}", { status: 503 });
      if (!rt.startsWith("RT:") || revoked.has(rt)) return new Response('{"error":{"message":"TOKEN_EXPIRED"}}', { status: 400 });
      return new Response(JSON.stringify({ id_token: await token({ sub: uids.get(rt.slice(3)) || "?", email: rt.slice(3) }), refresh_token: rt }));
    }
    if (String(url).includes("firestore.googleapis.com")) {
      const u = new URL(url), id = u.pathname.split("/").pop();
      const claims = JSON.parse(Buffer.from(init.headers.Authorization.slice(7).split(".")[1], "base64url"));
      if (claims.sub !== id) return new Response("{}", { status: 403 });
      const d = docs.get(id);
      if (!init.method) return d ? new Response(JSON.stringify(d)) : new Response("{}", { status: 404 });
      if (init.method === "DELETE") { docs.delete(id); return new Response("{}"); }
      const rev = u.searchParams.get("currentDocument.updateTime");
      if (rev ? d?.updateTime !== rev : !!d) return new Response('{"error":{"status":"FAILED_PRECONDITION"}}', { status: 400 });
      docs.set(id, { fields: { ...d?.fields, ...JSON.parse(init.body).fields }, updateTime: "v" + ++seq });
      return new Response("{}");
    }
    return new Response("?", { status: 404 });
  };
  return { token, fetcher, passwords, mails, docs, uids, revoked, setDown: (v) => { down = v; }, setDelDown: (v) => { delDown = v; } };
}

/** 웹 화면에서 온 요청: Origin 과 쿠키를 붙임 → [상태, 답, Set-Cookie] */
async function web(env, fb, op, body = {}, cookie = null, origin = "https://x") {
  const url = new URL("https://x/w/auth/" + op);
  const headers = { "CF-Connecting-IP": "1.2.3.4" };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = "other=1; " + cookie;
  const r = await handleAuth(new Request(url, { method: "POST", body: JSON.stringify(body), headers }), url, env, {}, fb.fetcher);
  return [r.status, await r.json(), r.headers.get("Set-Cookie")];
}
const jar = (setCookie) => setCookie.split(";")[0];

function call(env, fb, op, body, ip = "1.2.3.4") {
  const url = new URL("https://x/w/auth/" + op);
  const req = new Request(url, { method: "POST", body: JSON.stringify(body), headers: { "CF-Connecting-IP": ip } });
  return handleAuth(req, url, env, {}, fb.fetcher).then(async (r) => [r.status, await r.json()]);
}

test("아이디·전화번호 정리와 가리기", () => {
  assert.equal(normUsername("EunHo_3023"), "eunho_3023");
  assert.equal(normUsername("ab"), null);
  assert.equal(normUsername("한글아이디"), null);
  assert.equal(normPhone("010-1234-5678"), "+821012345678");
  assert.equal(normPhone("+82 10 1234 5678"), "+821012345678");
  assert.equal(normPhone("+8201012345678"), "+821012345678");
  assert.equal(normPhone("1234"), null);
  assert.equal(mask("eunho3023"), "eu******3");
  assert.equal(mask("abc"), "a**");
});

test("토큰 확인: 서명·프로젝트·만료", async () => {
  const fb = await firebase();
  const env = { FIREBASE_PROJECT_ID: PROJECT };
  const who = await verifyIdToken(await fb.token({ sub: "U1", email: "A@x.com", phone_number: "+821012345678" }), env, fb.fetcher);
  assert.deepEqual(who, { uid: "U1", email: "a@x.com", phone: "+821012345678" });
  assert.equal(await verifyIdToken(await fb.token({ sub: "U1", aud: "other" }), env, fb.fetcher), null);
  assert.equal(await verifyIdToken(await fb.token({ sub: "U1", exp: 1 }), env, fb.fetcher), null);
  const t = await fb.token({ sub: "U1" });
  assert.equal(await verifyIdToken(t.slice(0, -4) + "AAAA", env, fb.fetcher), null);   // 서명 망가짐
});

test("가입 → 아이디 로그인 → 아이디 찾기 → 비밀번호 확인 → 개발자", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k", DEV_IDS: "eunho, other" };
  fb.passwords.set("me@x.com", "secret12");
  const tok = await fb.token({ sub: "U1", email: "me@x.com", phone_number: "+821012345678" });

  assert.deepEqual(await call(env, fb, "check", { username: "Eunho" }), [200, { free: true }]);
  assert.deepEqual(await call(env, fb, "register", { idToken: tok, username: "Eunho", phone: "010-0000-0000" }), [200, { username: "eunho" }]);
  assert.deepEqual(await call(env, fb, "check", { username: "eunho" }), [200, { free: false }]);
  // 같은 아이디를 다른 계정이: 이미 있음
  const tok2 = await fb.token({ sub: "U2", email: "you@x.com" });
  assert.equal((await call(env, fb, "register", { idToken: tok2, username: "eunho" }))[0], 409);
  assert.equal((await call(env, fb, "register", { idToken: "garbage", username: "zzzz" }))[0], 401);

  assert.deepEqual(await call(env, fb, "login", { username: "EUNHO", password: "secret12" }), [200, { email: "me@x.com" }]);
  assert.equal((await call(env, fb, "login", { username: "eunho", password: "nope" }))[0], 401);
  assert.equal((await call(env, fb, "login", { username: "nobody", password: "x" }))[0], 401);

  // 문자로 인증한 번호(토큰)로 저장됨: 입력한 010-0000-0000 이 아니라
  assert.deepEqual(await call(env, fb, "find", { phone: "010-1234-5678" }), [200, { ids: ["eu**o"] }]);
  assert.deepEqual(await call(env, fb, "find", { phone: "010-0000-0000" }), [200, { ids: [] }]);
  assert.deepEqual(await call(env, fb, "find", { email: "ME@x.com" }), [200, { ids: ["eu**o"] }]);

  assert.deepEqual(await call(env, fb, "reset", { username: "eunho", phone: "01012345678" }), [200, { ok: true, phoneOk: true }]);
  assert.deepEqual(await call(env, fb, "reset", { username: "eunho", email: "me@x.com" }), [200, { ok: true, phoneOk: false }]);
  assert.deepEqual(await call(env, fb, "reset", { username: "eunho", email: "you@x.com" }), [200, { ok: false, phoneOk: false }]);

  assert.deepEqual(await call(env, fb, "me", { idToken: tok }), [200, { username: "eunho", dev: true }]);
  assert.deepEqual(await call(env, fb, "me", { idToken: tok2 }), [200, { username: null, dev: false }]);

  const req = (t) => new Request("https://x/w/edits", { method: "POST", headers: { Authorization: "Bearer " + t } });
  assert.equal(await isDevRequest(req(tok), env, fb.fetcher), true);
  assert.equal(await isDevRequest(req(tok2), env, fb.fetcher), false);
});

test("내 데이터 삭제: 토큰 주인의 줄만 지움, 다시 불러도 됨, 지운 아이디는 다시 쓸 수 있음", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  const a = await fb.token({ sub: "U1", email: "me@x.com" }), b = await fb.token({ sub: "U2", email: "you@x.com" });
  await call(env, fb, "register", { idToken: a, username: "first", phone: "010-1234-5678" });
  await call(env, fb, "register", { idToken: b, username: "second" });
  assert.equal((await call(env, fb, "forget", { idToken: "garbage" }))[0], 401);
  assert.equal((await call(env, fb, "forget", { username: "second" }))[0], 401);
  assert.deepEqual(await call(env, fb, "forget", { idToken: a }), [200, { ok: true, had: true }]);
  assert.deepEqual(await call(env, fb, "forget", { idToken: a }), [200, { ok: true, had: false }]);
  assert.deepEqual(await call(env, fb, "find", { email: "me@x.com" }), [200, { ids: [] }]);
  assert.deepEqual(await call(env, fb, "find", { phone: "010-1234-5678" }), [200, { ids: [] }]);
  assert.deepEqual(await call(env, fb, "check", { username: "first" }), [200, { free: true }]);
  assert.deepEqual(await call(env, fb, "me", { idToken: b }), [200, { username: "second", dev: false }]);
});

test("막는 시간이 지난 로그인 실패 기록은 다음 기록 때 지움", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  await call(env, fb, "login", { username: "nobody", password: "x" });
  await env.DB.prepare("INSERT INTO auth_fail (key, n, until) VALUES ('old', 3, 1)").run();
  await call(env, fb, "login", { username: "nobody", password: "x" });
  assert.equal(await env.DB.prepare("SELECT 1 AS x FROM auth_fail WHERE key = 'old'").first(), null);
  assert.equal((await env.DB.prepare("SELECT n FROM auth_fail WHERE key LIKE 'loginip:%'").first()).n, 2);
});

test("웹: 가입 → 로그인(쿠키, 토큰은 안 보냄) → 비밀번호 메일", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k", DEV_IDS: "webdev" };
  const join = (b) => web(env, fb, "signup", { username: "webdev", password: "abcd1234", email: "w@x.com", phone: "010-2222-3333", ...b });
  assert.equal((await join({ password: "short1" }))[0], 400);
  assert.equal((await join({ password: "onlyletters" }))[0], 400);
  assert.equal((await join({ email: "nope" }))[0], 400);
  assert.equal((await join({ phone: "12" }))[0], 400);
  const [st, body, cookie] = await join({});
  assert.deepEqual([st, body], [200, { username: "webdev", dev: true, email: "w@x.com" }]);
  assert.match(cookie, /^__Host-tabolkka=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
  assert.deepEqual((await join({})).slice(0, 2), [409, { error: "taken" }]);
  assert.deepEqual((await join({ username: "other1" })).slice(0, 2), [409, { error: "email" }]);   // 이미 쓰는 이메일

  assert.deepEqual(await call(env, fb, "login", { username: "webdev", password: "abcd1234" }), [200, { email: "w@x.com" }]);   // 앱은 그대로
  const login = await web(env, fb, "login", { username: "webdev", password: "abcd1234", web: true, remember: false });
  assert.deepEqual(login.slice(0, 2), [200, { email: "w@x.com", username: "webdev", dev: true }]);
  assert.doesNotMatch(login[2], /Max-Age/);   // 자동 로그인을 끄면 브라우저를 닫을 때 없어지는 쿠키
  assert.equal((await call(env, fb, "refresh", { refreshToken: "RT:w@x.com" }))[0], 404);   // 토큰을 돌려주던 길은 없앰

  // 전화번호는 인증 안 된 것으로: 아이디 찾기는 되고, 문자로 비밀번호 바꾸기는 안 됨
  assert.deepEqual(await call(env, fb, "find", { phone: "01022223333" }), [200, { ids: ["we***v"] }]);
  assert.deepEqual(await call(env, fb, "reset", { username: "webdev", phone: "01022223333" }), [200, { ok: true, phoneOk: false }]);
  assert.deepEqual(await call(env, fb, "resetmail", { username: "webdev", email: "x@x.com" }), [200, { ok: false }]);
  assert.deepEqual(fb.mails, []);
  assert.deepEqual(await call(env, fb, "resetmail", { username: "webdev", email: "W@x.com" }), [200, { ok: true }]);
  assert.deepEqual(fb.mails, ["w@x.com"]);
});

test("로그인 실패 10번이면 15분 막힘, 아이디 찾기는 주소마다 30번", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  fb.passwords.set("me@x.com", "secret12");
  await call(env, fb, "register", { idToken: await fb.token({ sub: "U1", email: "me@x.com" }), username: "eunho" });
  for (let i = 0; i < 10; i++) assert.equal((await call(env, fb, "login", { username: "eunho", password: "bad" }))[0], 401);
  assert.equal((await call(env, fb, "login", { username: "eunho", password: "secret12" }))[0], 429);
  // 남이 틀려도 다른 주소의 진짜 주인은 로그인됨
  assert.equal((await call(env, fb, "login", { username: "eunho", password: "secret12" }, "5.5.5.5"))[0], 200);
  for (let i = 0; i < 30; i++) assert.equal((await call(env, fb, "find", { email: "a@b.co" }, "9.9.9.9"))[0], 200);
  assert.equal((await call(env, fb, "find", { email: "a@b.co" }, "9.9.9.9"))[0], 429);
  assert.equal((await call(env, fb, "find", { email: "a@b.co" }, "8.8.8.8"))[0], 200);
});

test("주소 하나에서 여러 아이디로 30번 틀리면 그 주소 로그인 막힘, 아이디 확인은 주소마다 120번", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  fb.passwords.set("me@x.com", "secret12");
  await call(env, fb, "register", { idToken: await fb.token({ sub: "U1", email: "me@x.com" }), username: "eunho" });
  for (let i = 0; i < 30; i++) assert.equal((await call(env, fb, "login", { username: "user" + i, password: "bad" }, "7.7.7.7"))[0], 401);
  assert.equal((await call(env, fb, "login", { username: "eunho", password: "secret12" }, "7.7.7.7"))[0], 429);
  assert.equal((await call(env, fb, "login", { username: "eunho", password: "secret12" }, "6.6.6.6"))[0], 200);
  for (let i = 0; i < 120; i++) assert.equal((await call(env, fb, "check", { username: "name" + i }, "4.4.4.4"))[0], 200);
  assert.equal((await call(env, fb, "check", { username: "name999" }, "4.4.4.4"))[0], 429);
  assert.equal((await call(env, fb, "check", { username: "name999" }, "3.3.3.3"))[0], 200);
});

async function joined(env, fb, name = "webdev") {
  const [, , c] = await web(env, fb, "signup", { username: name, password: "abcd1234", email: name + "@x.com", phone: "010-2222-3333" });
  return jar(c);
}

test("웹 세션: 저장소에 토큰이 그대로 없음, 로그아웃하면 서버에서도 끝, 다른 브라우저만 로그아웃", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k", DEV_IDS: "webdev" };
  const a = await joined(env, fb);
  const row = await env.DB.prepare("SELECT * FROM web_sessions").first();
  assert.ok(!JSON.stringify(row).includes("RT:") && !JSON.stringify(row).includes(a.split("=")[1]));
  const b = jar((await web(env, fb, "login", { username: "webdev", password: "abcd1234", web: true }))[2]);
  assert.deepEqual((await web(env, fb, "session", {}, a)).slice(0, 2), [200, { username: "webdev", email: "webdev@x.com", dev: true, sessions: 2 }]);
  // 관리자 일: 쿠키로 되고, 다른 사이트에서 온 요청·Origin 없는 쓰기는 안 됨
  const dev = (h, method = "POST") => isDevRequest(new Request("https://x/w/edits", { method, headers: h }), env, fb.fetcher);
  assert.equal(await dev({ Cookie: a, Origin: "https://x" }), true);
  assert.equal(await dev({ Cookie: a, Origin: "https://evil.example" }), false);
  assert.equal(await dev({ Cookie: a }), false);
  assert.equal(await dev({ Cookie: a }, "GET"), true);
  assert.equal(await dev({ Cookie: "__Host-tabolkka=" + "A".repeat(43), Origin: "https://x" }), false);
  // 다른 브라우저 로그아웃
  assert.equal((await web(env, fb, "logout", { others: true }))[0], 401);
  assert.equal((await web(env, fb, "logout", { others: true }, b))[0], 200);
  assert.equal((await web(env, fb, "session", {}, a))[1].username, null);
  assert.equal((await web(env, fb, "session", {}, b))[1].sessions, 1);
  // 이 브라우저 로그아웃: 쿠키를 복사해 둔 사람도 못 씀
  const out = await web(env, fb, "logout", {}, b);
  assert.match(out[2], /Max-Age=0/);
  assert.equal((await web(env, fb, "session", {}, b))[1].username, null);
});

test("웹 세션: 다른 사이트의 로그인·로그아웃 요청은 거절", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  const a = await joined(env, fb);
  for (const o of ["https://evil.example", null]) {
    for (const op of ["session", "logout", "sync", "adopt", "signup"]) assert.equal((await web(env, fb, op, {}, a, o))[0], 403);
    assert.equal((await web(env, fb, "login", { username: "webdev", password: "abcd1234", web: true }, null, o))[0], 403);
  }
  assert.equal((await web(env, fb, "session", {}, a))[1].username, "webdev");
});

test("웹 세션: 비밀번호를 바꾸면 한 시간 안에 끝나고, Firebase 가 잠깐 안 되면 그대로", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  const a = await joined(env, fb), now = Math.floor(Date.now() / 1000);
  const old = (s) => env.DB.prepare("UPDATE web_sessions SET checked = ?").bind(now - s).run();
  await old(4000); fb.setDown(true);
  assert.equal((await web(env, fb, "session", {}, a))[1].username, "webdev");
  await old(90000);
  assert.equal((await web(env, fb, "session", {}, a))[1].username, null);   // 하루 넘게 확인 못 하면 안 믿음
  fb.setDown(false);
  assert.equal((await web(env, fb, "session", {}, a))[1].username, "webdev");
  await old(4000); fb.revoked.add("RT:webdev@x.com");
  assert.equal((await web(env, fb, "session", {}, a))[1].username, null);
  assert.equal(await env.DB.prepare("SELECT 1 AS x FROM web_sessions").first(), null);
});

test("예전에 브라우저에 저장한 토큰을 쿠키로 바꿈", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  await joined(env, fb);
  const [st, j, c] = await web(env, fb, "adopt", { refreshToken: "RT:webdev@x.com" });
  assert.deepEqual([st, j.username], [200, "webdev"]);
  assert.equal((await web(env, fb, "session", {}, jar(c)))[1].username, "webdev");
  assert.equal((await web(env, fb, "adopt", { refreshToken: "bad" }))[0], 401);
});

test("즐겨찾기 연동: 본인 문서만, 정한 칸만, 그사이 바뀌었으면 409", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  const a = await joined(env, fb);
  assert.equal((await web(env, fb, "sync"))[0], 401);
  assert.deepEqual((await web(env, fb, "sync", {}, a)).slice(0, 2), [200, { fields: {}, at: 0, rev: null }]);
  assert.equal((await web(env, fb, "sync", { user: "someone_else" }, a))[0], 403);   // 다른 탭에서 다른 아이디로 바뀜
  assert.equal((await web(env, fb, "sync", { user: (await web(env, fb, "session", {}, a))[1].username }, a))[0], 200);
  assert.equal((await web(env, fb, "sync", { fields: { ui__theme_mode: "Dark" } }, a))[0], 400);
  assert.equal((await web(env, fb, "sync", { fields: { bus__saved_home: "집|37.5|127" }, rev: null }, a))[0], 200);
  assert.equal((await web(env, fb, "sync", { fields: { bus__saved_home: "x|1|1" }, rev: null }, a))[0], 409);
  const got = (await web(env, fb, "sync", {}, a))[1];
  assert.equal(got.fields.bus__saved_home, "집|37.5|127");
  assert.ok(got.at > 0 && got.rev);
  assert.equal((await web(env, fb, "sync", { fields: { bus__favorites: "" }, rev: got.rev, at: got.at }, a))[0], 200);
  assert.equal(fb.docs.get(fb.uids.get("webdev@x.com")).fields.bus__saved_home.stringValue, "집|37.5|127");
});

test("웹 내 데이터 삭제: 비밀번호 확인 뒤 문서·계정·기록·모든 세션을 지움, 남의 것은 그대로", async () => {
  const fb = await firebase();
  const env = { DB: d1(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_API_KEY: "k" };
  const a = await joined(env, fb), uid = fb.uids.get("webdev@x.com");
  const other = await web(env, fb, "signup", { username: "other1", password: "abcd1234", email: "o@x.com", phone: "010-9999-8888" });
  const pw = [...fb.passwords].find(([e]) => e === "webdev@x.com")[1];
  await web(env, fb, "sync", { fields: { bus__saved_home: "집|37.5|127" }, rev: null }, a);
  assert.ok(fb.docs.has(uid));
  assert.equal((await web(env, fb, "delete", { password: pw }))[0], 401);                       // 쿠키 없음
  assert.equal((await web(env, fb, "delete", { password: pw }, a, "https://evil"))[0], 403);    // 다른 사이트
  assert.deepEqual((await web(env, fb, "delete", { password: "nope1234" }, a)).slice(0, 2), [403, { error: "wrong" }]);
  assert.ok(fb.docs.has(uid));
  fb.setDelDown(true);   // 계정을 못 지우면 로그인·아이디 기록은 남아 다시 할 수 있음
  assert.equal((await web(env, fb, "delete", { password: pw }, a))[0], 502);
  assert.equal((await web(env, fb, "session", {}, a))[1].username, "webdev");
  fb.setDelDown(false);
  const [st, j, c] = await web(env, fb, "delete", { password: pw }, a);
  assert.deepEqual([st, j], [200, { ok: true }]);
  assert.match(c, /Max-Age=0/);
  assert.equal(fb.docs.has(uid), false);
  assert.equal(fb.passwords.has("webdev@x.com"), false);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM web_sessions WHERE uid = ?").bind(uid).first()).n, 0);
  assert.equal((await web(env, fb, "session", {}, a))[1].username, null);
  assert.deepEqual(await call(env, fb, "check", { username: "webdev" }), [200, { free: true }]);
  assert.equal((await web(env, fb, "session", {}, jar(other[2])))[1].username, "other1");
});
