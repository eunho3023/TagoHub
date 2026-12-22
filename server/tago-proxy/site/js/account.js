// 아이디 회원 (웹): 폰 앱과 같은 아이디로 로그인·회원가입·아이디 찾기·비밀번호 찾기.
// 브라우저는 Firebase 를 바로 못 불러서(키가 안드로이드 전용) 서버 /w/auth/* (src/auth.js) 가 대신 부름.
// 로그인은 자바스크립트가 읽을 수 없는 쿠키(HttpOnly)로 (src/session.js, 2026-12-22): Firebase 토큰은 서버에만 있고, 이 브라우저에는
// 화면에 보일 아이디만 저장. 개발자 아이디(서버 비밀 값 DEV_IDS)면 지도 고치기가 열림 (edits.js).
// 화면은 login.js (이 파일은 화면 없이: edits.js 가 쓰고, 테스트도 불러옴).
import { BASE } from "./core.js";

const KEY = "tagohub.account";
export const MIN_PASSWORD = 8;

/** 저장해 둔 아이디. 예전 판이 저장한 토큰이 있으면 [old] 로 (아래에서 쿠키로 바꾸고 지움) */
let old = null;
function load() {
  for (const st of ["localStorage", "sessionStorage"]) {
    try {
      const a = JSON.parse(window[st].getItem(KEY) || "null");
      if (!a || !a.username) continue;
      if (a.refreshToken) { old = { refreshToken: a.refreshToken, remember: a.remember !== false }; }
      return { username: a.username, dev: !!a.dev, email: a.email || null };
    } catch (e) { /* 못 읽음 */ }
  }
  return null;
}
let acc = load();
const listeners = new Set();
/** 로그인·로그아웃·개발자 여부가 바뀌면 부름 (돌려준 함수로 그만 받기) */
export function onChange(f) { listeners.add(f); return () => listeners.delete(f); }
function save(a) {
  acc = a;
  try {
    localStorage.removeItem(KEY); sessionStorage.removeItem(KEY);
    if (a) localStorage.setItem(KEY, JSON.stringify(a));
  } catch (e) { /* 저장 못 함 */ }
  listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
}

/** 로그인한 계정 {username, dev, email} 또는 null */
export const current = () => acc;
/** 개발자 아이디로 로그인했는지 */
export const isDev = () => !!(acc && acc.dev);
/** 이 계정으로 로그인한 브라우저 수 (서버에 물어본 뒤에만) */
let sessions = 0;
export const sessionCount = () => sessions;
/** 로그아웃: 서버의 세션도 끝냄. 인터넷이 끊겨 서버에 못 알리면 알림 글 (로그인 상태 그대로), 되면 null */
export async function logout() {
  const r = await post("logout", {}).catch(() => null);
  if (!r || !r.ok) return "로그아웃하지 못했어요. " + NET;
  old = null; sessions = 0;
  save(null);
  return null;
}
/** 이 브라우저만 빼고 모두 로그아웃 (폰 앱은 그대로) → 알림 글 또는 null */
export async function logoutOthers() {
  const r = await post("logout", { others: true }).catch(() => null);
  if (!r) return NET;
  if (!r.ok) { if (r.status === 401) save(null); return "다시 로그인해 주세요"; }
  sessions = 1;
  return null;
}

/** 내 데이터 삭제: 비밀번호를 다시 확인하고 계정과 서버에 있는 것을 지움 → 알림 글, 되면 null */
export async function removeAccount(password) {
  if (!password) return "비밀번호를 넣어 주세요";
  const r = await post("delete", { password }).catch(() => null);
  if (!r) return NET;
  if (r.status === 403 && r.j.error === "wrong") return "비밀번호가 맞지 않아요";
  if (r.status === 429) return "비밀번호를 여러 번 틀려서 15분 동안 막혔어요. 잠시 뒤에 해 주세요";
  if (r.status === 401) { save(null); return "다시 로그인한 뒤 해 주세요"; }
  if (!r.ok) return "다 지우지 못했어요. 잠시 뒤에 한 번 더 눌러 주세요";
  old = null; sessions = 0;
  save(null);
  return null;
}

export async function post(op, body) {
  const r = await fetch(BASE + "w/auth/" + op, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let j = {};
  try { j = await r.json(); } catch (e) { /* 빈 응답 */ }
  return { status: r.status, ok: r.ok, j };
}
/** 다음 로그인에 쓸 자동 로그인 (로그인 창 체크) */
let rememberNext = true;
export function setRemember(on) { rememberNext = !!on; }
function keep(j) { old = null; sessions = 0; save({ username: j.username, dev: !!j.dev, email: j.email || null }); }

/** 서버에 로그인 상태를 물어봄: 쿠키가 끝났거나 다른 곳에서 로그아웃시켰으면 로그아웃, 개발자 여부가 바뀌었으면 고침 */
export async function refreshMe() {
  if (!acc) return;
  if (old) {
    // 예전 판이 저장한 토큰 → 쿠키로 바꾸고 저장소에서 지움. 인터넷이 끊겼으면 다음에
    const r = await post("adopt", old).catch(() => null);
    if (!r || (!r.ok && r.status !== 401)) return;
    if (r.ok) keep(r.j); else { old = null; save(null); return; }
  }
  const r = await post("session", {}).catch(() => null);
  if (!r || !r.ok || !acc) return;
  if (!r.j.username) { save(null); return; }
  const had = sessions;
  sessions = r.j.sessions || 0;
  // 예전에 이 브라우저에 넣어 둔 관리자 키: 관리자 아이디로 로그인했으면 필요 없으므로 지움
  if (r.j.dev) try { localStorage.removeItem("tagohub.adminKey"); } catch (e) { /* 못 씀 */ }
  if (r.j.dev !== acc.dev || r.j.username !== acc.username || had !== sessions) save({ username: r.j.username, dev: !!r.j.dev, email: r.j.email || null });
}

export const NET = "인터넷 연결을 확인해 주세요";
export const normUsername = (s) => { const u = String(s || "").trim().toLowerCase(); return /^[a-z0-9_]{4,20}$/.test(u) ? u : null; };
export const phoneOk = (s) => { const d = String(s || "").replace(/[\s\-()]/g, ""); return /^\+82\d{8,11}$/.test(d) || /^0\d{8,10}$/.test(d); };
export const emailOk = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || "").trim());

/** 회원가입 이메일 뒷자리 고르기 (앱 IdAuthDialogs 와 같은 목록). 빈 글자 = 직접 넣기 */
export const EMAIL_DOMAINS = ["naver.com", "gmail.com", "daum.net", "hanmail.net", "kakao.com", "nate.com", ""];
/** "gidrl" + "naver.com" → "gidrl@naver.com" (앞자리에 @ 를 넣었으면 그대로) */
export function joinEmail(id, domain) {
  const a = String(id || "").trim(), d = String(domain || "").trim().replace(/^@/, "");
  return a.includes("@") || !d ? a : a + "@" + d;
}
/** 아이디를 쓸 수 있는지: true(쓸 수 있음) · false(이미 씀) · null(확인 못 함) */
export async function usernameFree(username) {
  const u = normUsername(username);
  if (!u) return null;
  const r = await post("check", { username: u }).catch(() => null);
  return r && r.ok && typeof r.j.free === "boolean" ? r.j.free : null;
}

/** 아이디 로그인 → 틀리면 알림 글, 되면 null */
export async function login(username, password) {
  const u = normUsername(username);
  if (!u || !password) return "아이디나 비밀번호가 맞지 않아요";
  const r = await post("login", { username: u, password, web: true, remember: rememberNext }).catch(() => null);
  if (!r) return NET;
  if (r.status === 429) return "로그인을 여러 번 틀려서 15분 동안 막혔어요. 잠시 뒤에 해 주세요";
  if (r.status === 401) return "아이디나 비밀번호가 맞지 않아요";
  if (!r.ok || !r.j.username) return "지금은 로그인할 수 없어요. 잠시 뒤에 해 주세요";
  keep(r.j);
  return null;
}

/** 가입 전에 입력 확인 (앱 IdAccount.validateSignUp 과 같은 규칙) → 알림 글 또는 null */
export function validateSignUp(f) {
  if (!normUsername(f.username)) return "아이디는 영어 소문자·숫자·밑줄(_)로 4~20자예요";
  const pw = f.password || "";
  if (pw.length < MIN_PASSWORD || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return `비밀번호는 영어와 숫자를 섞어 ${MIN_PASSWORD}자 이상이에요`;
  if (pw !== f.confirm) return "비밀번호 확인이 달라요";
  if (!emailOk(f.email)) return "이메일을 확인해 주세요";
  if (!phoneOk(f.phone)) return "전화번호를 확인해 주세요 (예: 010-1234-5678)";
  return null;
}

export async function signUp(f) {
  const bad = validateSignUp(f);
  if (bad) return bad;
  const r = await post("signup", { username: f.username, password: f.password, email: f.email, phone: f.phone, remember: rememberNext }).catch(() => null);
  if (!r) return NET;
  if (r.ok && r.j.username) { keep(r.j); return null; }
  return ({ taken: "이미 쓰는 아이디예요", email: "이미 가입한 이메일이에요. 아이디 찾기로 아이디를 찾아 로그인해 주세요", weak: `비밀번호는 영어와 숫자를 섞어 ${MIN_PASSWORD}자 이상이에요`,
    "bad email": "이메일을 확인해 주세요", "bad phone": "전화번호를 확인해 주세요", "bad username": "아이디는 영어 소문자·숫자·밑줄(_)로 4~20자예요",
    "too many": "잠시 뒤에 다시 해 주세요" })[r.j.error] || "지금은 가입할 수 없어요. 잠시 뒤에 해 주세요";
}

// 열 때 한 번: 로그인이 살아 있는지 서버에 물어봄
if (acc) refreshMe();
