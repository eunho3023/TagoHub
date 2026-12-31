// 아이디 로그인·회원가입·아이디 찾기·비밀번호 찾기 화면 (따로 된 화면: #/login, #/login/signup, #/login/findid, #/login/reset).
// 브라우저 뒤로 가기로 앞 화면에 돌아감. 계정 처리는 account.js
import { MyTrips } from "./mytrips.js";
import { esc } from "./core.js";
import { act, header } from "./ui.js";
import { go } from "./nav.js";
import * as Edits from "./edits.js";
import * as Sync from "./sync.js";
import { forgetAll } from "./store.js";
import { MIN_PASSWORD, NET, post, phoneOk, emailOk, current, logout, removeAccount, login, signUp, onChange, EMAIL_DOMAINS, joinEmail, usernameFree, normUsername, setRemember } from "./account.js";

// ── 화면 ──

const TITLES = { login: "로그인", signup: "회원가입", findid: "아이디 찾기", reset: "비밀번호 찾기", admin: "관리자로 로그인", leave: "내 데이터 삭제" };
// 입력값은 화면을 오가도 남김 (비밀번호는 화면을 바꾸면 지움)
// 회원가입 이메일은 앞자리(emailId)와 뒷자리(emailDomain, 고르기·직접 넣기 emailCustom)로 나눠 받음
const form = { autoLogin: true, emailId: "", emailDomain: "naver.com", emailCustom: "", username: "", password: "", confirm: "", email: "", phone: "", byPhone: true };

export function loginScreen(root, p) {
  const page = TITLES[p.id] ? p.id : "login";
  const adminOn = () => Edits.isAdmin();
  // 관리자 로그인 버튼은 관리자 모드일 때만 보임 (일반 사용자가 헷갈리지 않게, 2026-11-23).
  // 관리자는 로그인 화면 제목 「로그인」을 3초 안에 5번 누르거나 #/login/admin 주소로 들어감
  const adminLink = () => adminOn() ? `<button class="link authlink" ${act(() => go("login", "admin"))}>관리자 모드 켜짐</button>` : "";
  let taps = [];
  const tapTitle = () => { const now = Date.now(); taps = taps.filter((t) => now - t < 3000).concat(now); if (taps.length >= 5) { taps = []; go("login", "admin"); } };
  let wiped = false;
  let busy = false, error = "", info = "", found = null, mailSent = false;
  /** 아이디 중복확인 결과 { u: 확인한 아이디, free: true|false|null } */
  let idCheck = null;
  // 회원가입: 앞 화면에서 넣은 이메일이 있으면 앞자리·뒷자리로 나눠 이어 씀
  if (page === "signup" && form.email && !form.emailId) {
    const [a, d] = form.email.split("@");
    form.emailId = a || "";
    if (d) { if (EMAIL_DOMAINS.includes(d)) form.emailDomain = d; else { form.emailDomain = ""; form.emailCustom = d; } }
  }
  const signupEmail = () => joinEmail(form.emailId, form.emailDomain || form.emailCustom);
  /** 비밀번호 확인 칸 아래 글: 같은지 다른지 (확인 칸이 비었으면 없음) */
  const matchHtml = () => (!form.confirm ? "" : form.confirm === form.password
    ? `<span class="authok">비밀번호가 같아요</span>` : `<span class="autherr">비밀번호가 달라요</span>`);
  const idCheckHtml = () => {
    const u = normUsername(form.username);
    if (!form.username) return "";
    if (!u) return `<span class="autherr">영어 소문자·숫자·밑줄(_)로 4~20자예요</span>`;
    if (!idCheck || idCheck.u !== u) return `<span class="authhint">중복확인을 눌러 주세요</span>`;
    return idCheck.free === true ? `<span class="authok">쓸 수 있는 아이디예요</span>`
      : idCheck.free === false ? `<span class="autherr">이미 쓰는 아이디예요</span>` : `<span class="autherr">지금은 확인할 수 없어요. 잠시 뒤에 다시 눌러 주세요</span>`;
  };
  async function checkId() {
    const u = normUsername(form.username);
    if (!u) { draw(); return null; }
    idCheck = { u, free: await usernameFree(u) };
    draw();
    return idCheck.free;
  }
  form.password = ""; form.confirm = "";

  const input = (name, label, type = "text", extra = "") =>
    `<label class="authfield"><span>${label}</span><input name="${name}" type="${type}" value="${esc(form[name])}" ${extra}></label>`;
  const byChips = (reset) => `<div class="segs authsegs">${[[true, "전화번호"], [false, "이메일"]].map(([v, l]) =>
    `<button class="${form.byPhone === v ? "on" : ""}" ${act(() => { form.byPhone = v; found = null; error = ""; draw(); })}>${l}</button>`).join("")}</div>` +
    (form.byPhone ? input("phone", "가입한 전화번호", "tel", 'autocomplete="tel"') : input("email", "가입한 이메일", "email", 'autocomplete="email"')) +
    (reset && form.byPhone ? `<p class="authhint">전화번호로 바꾸려면 문자 인증이 필요해서 폰 앱에서 할 수 있어요. 웹에서는 이메일로 바꿔요.</p>` : "");

  const submit = (label, run, enabled = true) =>
    `<button class="btn authbtn" ${busy || !enabled ? "disabled" : ""} ${act(run)}>${busy ? "잠시만요..." : label}</button>`;

  async function doing(block) {
    if (busy) return;
    busy = true; error = ""; info = ""; draw();
    try { await block(); } catch (e) { error = NET; }
    busy = false; draw();
  }
  /** 로그인·가입한 뒤: 연동을 아직 안 켰으면 이 자리에서 물어보고(켜는 줄 몰라 폰 앱과 안 맞는 일이 없게, 2026-12-23), 켰으면 앞 화면으로 */
  const joined = (msg) => { if (Sync.enabled()) done(msg + (Sync.status.auto ? ". 즐겨찾기 연동도 켰어요(설정에서 끌 수 있어요)" : "")); else info = msg; };
  const done = (msg) => { info = msg; history.length > 1 ? history.back() : go("settings"); };

  function body() {
    // 관리자 로그인: 관리자 아이디(서버 비밀 값 DEV_IDS 에 든 아이디)와 비밀번호. 관리자 아이디가 아니면 로그인하지 않음.
    // 관리자인지는 서버가 정함 (지도 고치기 저장도 서버가 이 로그인 쿠키를 확인, src/edits.js·auth.js)
    if (page === "admin") {
      if (adminOn()) return `<p class="authhint">${current()?.dev ? esc(current().username) + " 관리자 아이디로 로그인했어요" : "관리자 모드가 켜져 있어요"}. 노선·정류장·역 점에서 지도 고치기를 할 수 있어요.</p>` +
        `<button class="btn authbtn" ${act(() => go("settings"))}>설정에서 지도 고치기</button>` +
        `<button class="link authlink" ${act(async () => { if (Edits.hasAdminKey()) await Edits.setAdminKey(""); const m = current()?.dev ? await logout() : null; if (m) { error = m; draw(); return; } Edits.setEditing(false); info = "관리자 모드를 껐어요"; draw(); })}>관리자 로그아웃</button>`;
      return input("username", "관리자 아이디", "text", 'autocomplete="username" autocapitalize="none"') +
        input("password", "비밀번호", "password", 'autocomplete="current-password"') +
        `<p class="authhint">관리자 아이디로 로그인하면 지도 고치기(노선 모양·정류장·역·자전거·주차장·편의시설 위치)를 할 수 있어요.</p>` +
        submit("관리자로 로그인", () => doing(async () => {
          const m = await login(form.username, form.password);
          if (m) { error = m; return; }
          if (!current()?.dev) { await logout(); error = "관리자 아이디가 아니에요"; return; }
          done("관리자로 로그인했어요");
        }));
    }
    if (page === "leave") {
      if (!current()) return info ? (wiped ? "" : `<p class="authhint">이 브라우저에 저장된 즐겨찾기, 집·회사·학교, 최근 기록, 이동 기록은 아직 남아 있어요.</p><button class="btn authbtn" ${act(() => { forgetAll(); wiped = true; info = "이 브라우저의 기록도 지웠어요"; draw(); })}>이 브라우저의 기록도 지우기</button>`) + `<button class="btn authbtn" ${act(() => go("settings"))}>설정으로</button>`
        : `<p class="authhint">로그인한 뒤에 할 수 있어요.</p><button class="btn authbtn" ${act(() => go("login"))}>로그인하러 가기</button>`;
      return `<p class="authhint"><b>${esc(current().username)}</b> 계정과 계정에 저장한 즐겨찾기·집·회사·학교·최근 기록을 지워요. 폰 앱에서도 이 아이디를 못 쓰게 되고, 되돌릴 수 없어요.</p>` +
        `<p class="authhint">이 브라우저에 저장된 즐겨찾기는 삭제한 뒤 따로 지울 수 있어요. 폰에 저장된 것은 폰 앱에 남아요. 폰 앱에도 로그인해 있다면 먼저 폰 앱에서 로그아웃해 주세요. 보낸 제보는 메일로 요청하면 지워요.</p>` +
        input("password", "비밀번호 확인", "password", 'autocomplete="current-password"') +
        submit("계정과 데이터 삭제", () => doing(async () => {
          const m = await removeAccount(form.password);
          form.password = "";
          if (m) { error = m; return; }
          Sync.disable(); Edits.setEditing(false);
          info = "계정과 저장한 데이터를 모두 지웠어요";
        }));
    }
    if (current() && (page === "login" || page === "signup")) {
      const who = `<p class="authhint">${esc(current().username)} 아이디로 로그인했어요${current().dev ? " · 개발자" : ""}.</p>`;
      // 앞서 다른 아이디로 쓰던 브라우저: 앞사람의 집·즐겨찾기가 이 계정에 섞이지 않게 계정 것만 가져오기를 먼저 (2026-12-25)
      if (!Sync.enabled() && Sync.otherOwner()) return who +
        `<p class="authhint"><b>이 브라우저에는 다른 아이디로 쓰던 즐겨찾기·집·회사·최근 기록${MyTrips.all().length ? "·이동 기록" : ""}이 있어요.</b><br>「내 계정 것만」을 누르면 이 브라우저에 있던 것은 지워지고 내 계정에 저장된 것으로 바뀌어요. 내 것이 맞으면 「합치기」를 누르세요. 둘 다 연동이 켜져서 계정(구글 Firebase)에 저장해요.</p>` +
        `<button class="btn authbtn" ${act(() => { MyTrips.clear(); Sync.enable(true); done("내 계정에 저장된 즐겨찾기를 가져와요"); })}>내 계정 것만 가져오기</button>` +
        `<button class="link authlink" ${act(() => { Sync.enable(); done("즐겨찾기 연동을 켰어요"); })}>합치기</button>` +
        `<button class="link authlink" ${act(() => done(info))}>나중에 할게요</button>`;
      if (info && !Sync.enabled()) return who +
        `<p class="authhint"><b>즐겨찾기를 폰 앱·다른 브라우저와 같게 맞출까요?</b><br>켜면 이 브라우저의 즐겨찾기·집·회사·학교·최근 기록을 계정(구글 Firebase)에 저장해요. 설정에서 언제든 끌 수 있어요.</p>` +
        `<button class="btn authbtn" ${act(() => { Sync.enable(); done("즐겨찾기 연동을 켰어요"); })}>즐겨찾기 연동 켜기</button>` +
        `<button class="link authlink" ${act(() => done(info))}>나중에 할게요</button>`;
      return who +
        `<button class="btn authbtn" ${act(() => go("settings"))}>설정으로</button>` +
        `<button class="link authlink" ${act(() => doing(async () => { const m = await logout(); if (m) error = m; }))}>로그아웃</button>` +
        adminLink();
    }
    if (page === "login") {
      return input("username", "아이디", "text", 'autocomplete="username" autocapitalize="none"') +
        input("password", "비밀번호", "password", 'autocomplete="current-password"') +
        `<label class="authcheck"><input type="checkbox" name="autoLogin" ${form.autoLogin ? "checked" : ""}> 자동 로그인</label>` +
        submit("로그인", () => doing(async () => { setRemember(form.autoLogin); const m = await login(form.username, form.password); if (m) error = m; else joined("로그인했어요"); })) +
        `<div class="authlinks"><button class="link" ${act(() => go("login", "findid"))}>아이디 찾기</button><button class="link" ${act(() => go("login", "reset"))}>비밀번호 찾기</button><button class="link" ${act(() => go("login", "signup"))}>회원가입</button></div>` +
        adminLink();
    }
    if (page === "signup") {
      const domains = EMAIL_DOMAINS.map((d) => `<option value="${d}" ${form.emailDomain === d ? "selected" : ""}>${d || "직접 입력"}</option>`).join("");
      return `<label class="authfield"><span>아이디 (영어 소문자·숫자 4~20자)</span><span class="authrow"><input name="username" type="text" value="${esc(form.username)}" autocomplete="username" autocapitalize="none">` +
          `<button type="button" class="btn authside" ${act(() => checkId())}>중복확인</button></span><small id="idcheck">${idCheckHtml()}</small></label>` +
        input("password", `비밀번호 (영어+숫자 ${MIN_PASSWORD}자 이상)`, "password", 'autocomplete="new-password"') +
        `<label class="authfield"><span>비밀번호 확인</span><input name="confirm" type="password" value="${esc(form.confirm)}" autocomplete="new-password"><small id="pwmatch">${matchHtml()}</small></label>` +
        `<label class="authfield"><span>이메일</span><span class="authrow"><input name="emailId" type="text" value="${esc(form.emailId)}" autocomplete="off" autocapitalize="none" placeholder="이메일 앞자리">` +
          `<b class="authat">@</b><select name="emailDomain">${domains}</select></span>` +
          (form.emailDomain ? "" : `<input name="emailCustom" type="text" value="${esc(form.emailCustom)}" autocomplete="off" autocapitalize="none" placeholder="예: company.co.kr">`) + `</label>` +
        input("phone", "전화번호", "tel", 'autocomplete="tel"') +
        `<p class="authhint">전화번호와 이메일로 아이디를 찾을 수 있어요. 비밀번호는 웹에서는 이메일로, 폰 앱에서 문자 인증을 하면 전화번호로도 바꿀 수 있어요.</p>` +
        submit("가입", () => doing(async () => {
          // 중복확인을 안 했거나 아이디를 바꿨으면 지금 확인
          const u = normUsername(form.username);
          if (u && (!idCheck || idCheck.u !== u)) idCheck = { u, free: await usernameFree(u) };
          if (u && idCheck.free === false) { error = "이미 쓰는 아이디예요"; return; }
          const m = await signUp({ ...form, email: signupEmail() });
          if (m) error = m; else joined("가입했어요. 환영해요!");
        }));
    }
    if (page === "findid") {
      return byChips(false) +
        (found ? `<p class="authresult">${found.length ? "가입한 아이디: <b>" + found.map(esc).join(", ") + "</b>" : `이 ${form.byPhone ? "전화번호" : "이메일"}로 가입한 아이디가 없어요`}</p>` +
          (found.length ? `<button class="link authlink" ${act(() => go("login"))}>로그인하러 가기</button>` : "") : "") +
        submit("찾기", () => doing(async () => {
          if (form.byPhone ? !phoneOk(form.phone) : !emailOk(form.email)) { error = form.byPhone ? "전화번호를 확인해 주세요" : "이메일을 확인해 주세요"; return; }
          const r = await post("find", form.byPhone ? { phone: form.phone } : { email: form.email });
          if (r.ok) found = r.j.ids || []; else error = r.status === 429 ? "잠시 뒤에 다시 해 주세요" : "지금은 찾을 수 없어요";
        }));
    }
    // 비밀번호 찾기: 웹은 이메일로 링크를 보냄
    if (mailSent) return `<p class="authresult">${esc(form.email.trim())} 로 비밀번호를 바꾸는 링크를 보냈어요. 메일(스팸함도)의 링크에서 새 비밀번호를 정한 뒤 로그인해 주세요.</p>` +
      `<button class="btn authbtn" ${act(() => go("login"))}>로그인하러 가기</button>`;
    return input("username", "아이디", "text", 'autocomplete="username" autocapitalize="none"') + byChips(true) +
      (form.byPhone ? "" : `<p class="authhint">아이디와 이메일이 맞으면 비밀번호를 바꾸는 링크를 메일로 보내요.</p>`) +
      submit("확인", () => doing(async () => {
        if (form.byPhone) {
          if (!phoneOk(form.phone)) { error = "전화번호를 확인해 주세요"; return; }
          const r = await post("reset", { username: form.username, phone: form.phone });
          if (!r.ok) error = r.status === 429 ? "잠시 뒤에 다시 해 주세요" : "지금은 확인할 수 없어요";
          else if (!r.j.ok) error = "아이디와 전화번호가 맞지 않아요";
          else error = r.j.phoneOk ? "맞아요. 폰 앱의 비밀번호 찾기에서 문자로 인증하고 바꿔 주세요. 웹에서는 이메일을 골라 메일로 바꿀 수 있어요."
            : "이 아이디는 전화번호를 문자로 인증하지 않아서 이메일로만 바꿀 수 있어요";
          return;
        }
        if (!emailOk(form.email)) { error = "이메일을 확인해 주세요"; return; }
        const r = await post("resetmail", { username: form.username, email: form.email });
        if (!r.ok) error = r.status === 429 ? "잠시 뒤에 다시 해 주세요" : "지금은 메일을 보낼 수 없어요";
        else if (!r.j.ok) error = "아이디와 이메일이 맞지 않아요";
        else mailSent = true;
      }), !!form.username.trim());
  }

  function draw() {
    const failed = error;
    root.innerHTML = header(TITLES[page], null, { back: true }) +
      `<form class="authform" autocomplete="on"><h2 ${page === "login" ? act(tapTitle) : ""}>${TITLES[page]}</h2>` +
      (page === "login" && !current() ? `<p class="authsub">타볼까 아이디로 로그인해요. 폰 앱과 같은 아이디예요.</p>` : "") +
      (info && current() ? `<p class="authinfo">${esc(info)}</p>` : "") + body() +
      (info && !current() ? `<p class="authinfo">${esc(info)}</p>` : "") + (error ? `<p class="autherr">${esc(error)}</p>` : "") + `</form>`;
    const f = root.querySelector(".authform");
    if (failed) f.lastElementChild.scrollIntoView({ block: "center" });   // 긴 회원가입 화면에서 오류 글이 아래 탭에 가렸음
    // 보안 정책(CSP)이 HTML 안의 onsubmit 을 막으므로 여기서 (안 막으면 비밀번호가 주소에 붙어 페이지가 다시 열림)
    f.addEventListener("submit", (e) => e.preventDefault());
    f.addEventListener("input", (e) => {
      const n = e.target.name;
      if (!(n in form) || e.target.type === "checkbox") return;
      form[n] = n === "username" && page !== "login" ? e.target.value.toLowerCase() : e.target.value;
      if (e.target.value !== form[n]) e.target.value = form[n];
      if (page === "signup") {
        // 비밀번호 확인: 넣는 대로 같은지 다른지 (다시 그리지 않고 글만 바꿔 입력 중인 칸이 그대로)
        if (n === "password" || n === "confirm") { const el = f.querySelector("#pwmatch"); if (el) el.innerHTML = matchHtml(); }
        if (n === "username") { const el = f.querySelector("#idcheck"); if (el) el.innerHTML = idCheckHtml(); }
        // 이메일 앞자리에 @ 를 넣으면 뒷자리는 직접 넣기로
        if (n === "emailId" && form.emailId.includes("@")) {
          const [a, d] = form.emailId.split("@");
          form.emailId = a; form.emailCustom = d || ""; form.emailDomain = EMAIL_DOMAINS.includes(d) ? d : "";
          draw(); f.ownerDocument.querySelector(form.emailDomain ? 'select[name="emailDomain"]' : 'input[name="emailCustom"]')?.focus();
        }
      }
      // 찾기·확인 단추가 켜질지 바뀌는 경우만 다시 그림
      if (page === "reset" && n === "username") { const b = f.querySelector(".authbtn"); if (b) b.disabled = busy || !form.username.trim(); }
    });
    // 이메일 뒷자리 고르기 (직접 입력이면 칸이 생김), 자동 로그인 체크
    f.addEventListener("change", (e) => {
      if (e.target.name === "autoLogin") { form.autoLogin = e.target.checked; return; }
      if (e.target.name === "emailDomain") { form.emailDomain = e.target.value; draw(); if (!form.emailDomain) root.querySelector('input[name="emailCustom"]')?.focus(); } });
    // 엔터 = 맨 아래 큰 단추
    f.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); f.querySelector(".authbtn")?.click(); } });
  }
  draw();
  const off = onChange(() => { if (!busy) draw(); });
  return () => off();
}

