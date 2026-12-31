// 대중교통 탭(수단 칩), 길찾기 탭, 설정, 공지사항.
import { showOnboarding } from "./onboard.js";
import { BASE, getText, getJson, esc, cachedText } from "./core.js";
import { act, header, chips, note, sectionHead } from "./ui.js";
import { go } from "./nav.js";
import { Theme, TextSize } from "./store.js";
import { busSearch } from "./bus.js";
import * as Edits from "./edits.js";
import * as Account from "./account.js";
import * as Sync from "./sync.js";
import { policyOn, tripsOpen } from "./newpolicy.js";
import { trainsNow } from "./trips.js";
import { directionsScreen } from "./places.js";

// ── 대중교통 탭: 버스·지하철·기차·고속시외·항공·여객선 (도로 정보는 지도 레이어로, 2026-12-22 사용자) ──
export const MODES = [
  ["bus", "버스"], ["subway", "지하철"], ["train", "기차"], ["coach", "고속·시외"], ["air", "항공"], ["ferry", "여객선"],
];
/** 다른 모듈이 수단 화면을 넣음 (subway 등) */
export const modeScreens = {};
let mode = "bus";

export function transit(root, p, ctx) {
  if (p.id && MODES.some(([k]) => k === p.id)) mode = p.id;
  const chipsHtml = chips(MODES.map(([k, l]) => ({ label: l, on: k === mode, run: () => { if (k === mode && location.hash === "#/transit/" + k) window.dispatchEvent(new Event(k + "tab")); else location.hash = "#/transit/" + k; } })));
  if (mode === "bus") return busSearch(root, chipsHtml);
  const fn = modeScreens[mode];
  if (fn) return fn(root, chipsHtml, ctx);
  root.innerHTML = header("타볼까", MODES.find(([k]) => k === mode)[1]) + chipsHtml + note("준비 중이에요");
  return null;
}

export function navi(root, p, ctx) { return directionsScreen(root, p, ctx); }

// ── 설정 ──
/** 안드로이드 앱 파일 (GitHub 릴리스 app-latest, 새 판을 올릴 때 같은 이름으로 바꿈) */
const APK_URL = "https://github.com/eunho3023/TagoHub/releases/download/app-latest/Tabolkka.apk";
const ISSUES = "https://github.com/eunho3023/TagoHub/issues/new?title=" + encodeURIComponent("[웹 제보] ");
/** 몇 분 전 / 몇 시간 전 */
function ago(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? "방금" : m < 60 ? m + "분 전" : m < 1440 ? Math.round(m / 60) + "시간 전" : Math.round(m / 1440) + "일 전";
}
/** 시도를 행정 순서로 (서울·부산·…·제주) */
const SIDO_ORDER = ["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"];
export const sidoOrder = (list) => [...list].sort((a, b) => (SIDO_ORDER.indexOf(a.name) + 1 || 99) - (SIDO_ORDER.indexOf(b.name) + 1 || 99));
export function settings(root) {
  let adminMsg = "";
  // 자료 연결 상태: 서버가 30분마다 각 제공처(TAGO·서울·경기·전주·제주)에 작은 요청을 보내 본 결과 (서버 src/health.js)
  let health = null, healthFail = false;
  if (Edits.isAdmin()) getJson("w/health").then((v) => { health = v; draw(); }).catch(() => { healthFail = true; draw(); });
  const healthHtml = () => {
    if (healthFail) return sectionHead("자료 연결 상태") + note("상태를 받지 못했어요");
    if (!health) return sectionHead("자료 연결 상태") + note("확인 중...");
    const list = (health.checks || []).filter((c) => c.ok !== null);
    if (!list.length) return sectionHead("자료 연결 상태") + note("아직 확인한 기록이 없어요 (30분마다 확인해요)");
    // 준비 중(아직 쓰지 않는 곳)은 잘 안 되는 곳 수에 넣지 않음
    const bad = list.filter((c) => !c.ok && !c.optional).length;
    return sectionHead("자료 연결 상태") + `<div class="list">${list.map((c) => `<div class="row"><span class="grow"><b>${c.ok ? "✅" : "⚠️"} ${esc(c.label)}</b><small>${c.ok ? "정상" : (c.optional ? "아직 쓰지 않음 · " : "") + esc(c.msg || "고장") + (c.failSince ? " · " + ago(c.failSince) + "부터" : "")}</small></span></div>`).join("")}</div>` +
      note((bad ? `${bad}곳이 지금 잘 안 돼요. 그곳 정보는 늦거나 보이지 않을 수 있어요. ` : "모든 제공처와 잘 연결돼 있어요. ") + (health.at ? ago(health.at) + " 확인 · 30분마다 확인해요" : ""));
  };
  // 시도별 자료 (서버 src/coverage.js): 버스 자료(일주일마다)의 정류장·노선·시간표·경로 수 + 도로 소통 수신률(1분에 한 칸씩 확인)
  let cov = null, covFail = false;
  if (Edits.isAdmin()) getJson("w/coverage").then((v) => { cov = v; draw(); }).catch(() => { covFail = true; draw(); });
  const covHtml = () => {
    const head = sectionHead("시도별 자료");
    if (covFail) return head + note("점검 결과를 받지 못했어요");
    if (!cov) return head + note("확인 중...");
    const p = (x) => (x == null ? "-" : x + "%");
    const man = (x) => (x >= 10000 ? (x / 10000).toFixed(1).replace(/\.0$/, "") + "만" : String(x));
    const rows = sidoOrder(cov.sido || []).map((r) => {
      const all = r.routes + (r.gbis || 0);
      const road = r.road ? (r.road.pct == null ? "도로 확인 전" : `도로 소통 ${r.road.pct}%` + (r.road.checked < r.road.tiles ? ` (${r.road.checked}/${r.road.tiles}칸)` : "")) : "";
      const bus = `정류장 ${man(r.stops)} · 노선 ${man(all)}` + (r.routes ? ` · 순서 ${p(r.pct.seq)} · 첫막차 ${p(r.pct.times)} · 실시간 ${p(r.pct.realtime)}` : "") + (all ? ` · 경로 ${p(r.pct.shape)}` : "");
      return `<div class="row"><span class="grow"><b>${r.warn.length ? "⚠️" : "✅"} ${esc(r.name)}</b><small>${esc([bus, road].filter(Boolean).join(" · "))}</small>${r.warn.length ? `<small>${esc(r.warn.join(" · "))}</small>` : ""}</span></div>`;
    });
    const bad = (cov.sido || []).filter((r) => r.warn.length).length;
    return head + `<div class="list">${rows.join("")}</div>` +
      note([bad ? `${bad}곳에 눈여겨볼 것이 있어요` : "모든 시도 자료가 고루 있어요",
        cov.hasBus ? `버스 자료 ${cov.built ? ago(cov.built) : ""} 만듦${cov.stale ? " · 열흘 넘게 안 바뀜, 자료 갱신 확인 필요" : " · 일주일마다 새로"}` : "버스 자료 점검은 다음 자료 갱신부터 보여요",
        `도로 소통 ${cov.roadChecked}/${cov.roadTiles}칸 확인` + (cov.roadAt ? ` · 마지막 ${ago(cov.roadAt)}` : "") + " · 1분에 한 칸씩"].join(" · "));
  };
  // 관리자 키: 맞는 키를 넣은 브라우저에서만 노선 모양·정류장 위치 고치기 단추가 보임 (키는 배포한 컴퓨터의 local.properties EDIT_ADMIN_KEY)
  // 아이디 계정: 폰 앱과 같은 아이디. 개발자 아이디면 지도 고치기
  let accMsg = "";
  const syncText = () => (!Sync.enabled() ? "켜면 이 브라우저의 즐겨찾기·집·회사·학교·최근 기록을 계정(구글 Firebase)에 저장해, 폰 앱과 같게 맞춰요" + (policyOn() ? "" : ". 12월 31일부터는 로그인하면 저절로 켜져요")
    : Sync.status.error ? Sync.status.error + (Sync.lastAt() ? ` · 마지막 연동 ${ago(Sync.lastAt())}` : "") : Sync.status.busy && !Sync.status.at ? "맞추는 중..." : Sync.lastAt() ? `폰 앱과 맞췄어요 · 마지막 연동 ${ago(Sync.lastAt())}` : "폰 앱과 같게 맞춰요") + (Sync.enabled() && Sync.status.auto ? " · 새 처리방침에 따라 저절로 켰어요" : "");
  const accountHtml = () => {
    const a = Account.current();
    return sectionHead("계정") + (a
      ? `<div class="list"><div class="row"><span class="grow"><b>아이디: ${esc(a.username)}${a.dev ? " · 관리자" : ""}</b><small>폰 앱과 같은 아이디로 로그인했어요</small></span><button class="link" ${act(async () => { accMsg = (await Account.logout()) || ""; if (!accMsg) Edits.setEditing(false); draw(); })}>로그아웃</button></div>` +
        `<div class="row"><span class="grow"><b>즐겨찾기 연동 ${Sync.enabled() ? "켜짐" : "꺼짐"}</b><small>${esc(syncText())}</small></span><button class="${Sync.enabled() ? "link" : "btn"}" ${act(() => { if (Sync.enabled()) Sync.disable(); else if (Sync.otherOwner()) go("login"); else Sync.enable(); })}>${Sync.enabled() ? "끄기" : "켜기"}</button></div>` +
        (Account.sessionCount() > 1 ? `<div class="row"><span class="grow"><b>다른 브라우저 ${Account.sessionCount() - 1}곳에서도 로그인 중</b><small>폰 앱은 여기에 세지 않고, 로그아웃되지도 않아요</small></span><button class="link" ${act(async () => { accMsg = (await Account.logoutOthers()) || "다른 브라우저를 모두 로그아웃했어요"; draw(); })}>모두 로그아웃</button></div>` : "") +
        `<button class="row" ${act(() => go("login", "leave"))}><span class="grow"><b>내 데이터 삭제</b><small>계정과 계정에 저장한 즐겨찾기·기록을 지워요</small></span></button>` +
        `</div>` + (accMsg ? note(accMsg) : "")
      : `<div class="list"><button class="row" ${act(() => go("login"))}><span class="grow"><b>아이디로 로그인·회원가입</b><small>폰 앱과 같은 아이디를 써요</small></span></button></div>`);
  };
  // 관리자 칸: 관리자로 로그인했을 때만 (관리자 아이디 로그인이면 키 없이 고칠 수 있음. 예전에 넣은 관리자 키가 있으면 끄기)
  // 지도 고치기는 여기서만 시작 (켜져 있는 동안 지도 점·정류장·노선 화면에 고치기 단추)
  const adminHtml = () => (!Edits.isAdmin() ? "" : sectionHead("관리자") +
    `<div class="list"><div class="row"><span class="grow"><b>지도 고치기${Edits.editing() ? " 중" : ""}</b><small>${Edits.editing() ? "지도에서 정류장·역·자전거·주차장·편의시설 점을 누르고 새 자리를 누르면 옮겨져요. 옮긴 것은 지도 위 저장하기로 한 번에 저장해요" : "시작하면 지도에서 점을 눌러 위치를 고칠 수 있어요"}</small></span>` +
    (Edits.editing()
      ? `<button class="link" ${act(() => go("map"))}>지도로 가기</button><button class="link" ${act(() => { Edits.setEditing(false); draw(); })}>끝내기</button>`
      : `<button class="btn" ${act(() => { Edits.setEditing(true); go("map"); })}>지도 고치기 시작</button>`) +
    `${Edits.hasAdminKey() ? `<button class="link" ${act(async () => { await Edits.setAdminKey(""); adminMsg = "관리자 키를 지웠어요"; draw(); })}>키 지우기</button>` : ""}</div>` +
    `<button class="row" ${act(() => go("timefixes"))}><span class="grow"><b>시간표 고치기 제안</b><small>사람들이 보낸 버스·기차 시간 고침을 확인하고 승인해요</small></span></button>` +
    `<button class="row" ${act(() => go("phrases"))}><span class="grow"><b>차량 문구 예약</b><small>정한 때에 지도 위 달리는 차 아래에 인사·응원 글을 띄워요</small></span></button></div>` +
    (adminMsg ? note(adminMsg) : ""));
  const draw = () => {
    root.innerHTML = header("설정") + sectionHead("화면 모드") +
      `<div class="seg">${[["auto", "기기 설정"], ["light", "밝게"], ["dark", "어둡게"]].map(([m, l]) => `<button class="${Theme.mode === m ? "on" : ""}" ${act(() => { Theme.set(m); draw(); })}>${l}</button>`).join("")}</div>` +
      sectionHead("글자 크기") +
      `<div class="seg">${[["normal", "보통"], ["big", "크게"], ["huge", "아주 크게"]].map(([m, l]) => `<button class="${TextSize.mode === m ? "on" : ""}" ${act(() => { TextSize.set(m); draw(); })}>${l}</button>`).join("")}</div>` +
      sectionHead("즐겨찾기") +
      `<div class="list"><button class="row" ${act(() => go("favs"))}><span class="grow"><b>즐겨찾기 관리</b><small>순서 바꾸기, 여러 개 지우기, 파일로 내보내기·가져오기</small></span></button>${tripsOpen(Edits.isAdmin()) ? `<button class="row" ${act(() => go("mytrips"))}><span class="grow"><b>나의 이동 지도</b><small>「이 경로로 이동」을 누른 대중교통 길. 이 브라우저에만 저장돼요</small></span></button>` : ""}</div>` +
      sectionHead("정보") +
      `<div class="list"><button class="row" ${act(() => showOnboarding())}><span class="grow"><b>사용법 보기</b><small>처음 열었을 때 나온 안내를 다시 봐요</small></span></button>
       ${/iPhone|iPad|iPod/.test(navigator.userAgent) ? "" : `<a class="row" href="${APK_URL}"><span class="grow"><b>안드로이드 앱 내려받기</b><small>앱 파일(APK) 약 46MB · 처음 한 번 「출처를 알 수 없는 앱」 설치를 허용해야 해요. 앱에서는 승차·하차 알림, 막차 알림, 홈 화면 위젯, 전기차 충전소도 볼 수 있어요</small></span></a>`}
       <button class="row" ${act(() => go("notices"))}><b class="grow">뉴스</b></button>
       <button class="row" ${act(() => go("report"))}><span class="grow"><b>앱 제보</b><small>불편한 점이나 틀린 정보를 알려 주세요</small></span></button></div>` +
      accountHtml() +
      // 자료 연결 상태는 관리자만 (일반 사용자에게는 필요 없는 정보)
      (Edits.isAdmin() ? healthHtml() + covHtml() : "") +
      adminHtml() +
      sectionHead("약관 및 정책") +
      `<div class="list">${[["legal/terms.html", "이용약관"], ["legal/privacy.html", "개인정보 처리방침"], ["legal/sources.html", "정보 제공처", "교통 자료·지도를 제공하는 기관"], ["legal/differences.html", "앱과 웹의 차이", "한쪽에만 있는 기능"], ["legal/licenses.html", "오픈소스 라이선스"]]
        .map(([h, t, s]) => `<a class="row" href="${h}"><span class="grow"><b>${t}</b>${s ? `<small>${s}</small>` : ""}</span></a>`).join("")}</div>` +
      `<p class="note" id="dver"${ver ? "" : " hidden"}>${esc(ver || "")}</p>` +
      note("웹 버전 · 폰 앱과 같은 공공 자료를 씁니다. 즐겨찾기·집·회사·최근 기록은 이 기기(브라우저)에만 저장되고, 로그인해 즐겨찾기 연동이 켜져 있을 때만 계정에도 저장돼요. 교통 정보는 제공처 사정으로 늦거나 실제와 다를 수 있어요.");
  };
  // 정류장·노선 자료를 언제 것으로 만들었는지 (실시간 도착·위치 말고 정류장·노선·시간표)
  let ver = null;
  const showVer = () => { const el = root.querySelector("#dver"); if (el && ver) { el.textContent = ver; el.hidden = false; } };
  cachedText("data/manifest.json").then((t) => {
    const m = /^(\d{4})(\d\d)(\d\d)/.exec(JSON.parse(t).dbVersion || "");
    if (m) { ver = `버스 정류장·노선 자료 기준일: ${m[1]}년 ${+m[2]}월 ${+m[3]}일 (매주 새로 받아요. 도착·위치는 볼 때마다 실시간)`; showVer(); }
  }).catch(() => {});
  draw();
  Account.refreshMe();
  const offs = [Account.onChange(draw), Sync.onChange(draw)];
  return () => offs.forEach((f) => f());
}

// ── 앱 제보: 폰 앱과 같은 곳(Firebase, 서버 /w/report)으로. 못 보내면 깃허브 이슈로 ──
const KINDS = ["오류", "추가 요청", "삭제 요청"];
const report = { kind: "오류", text: "" };
export function reportScreen(root, p) {
  // 정류장·노선 화면에서 오면 무엇에 대한 것인지 먼저 적어 둠 (쓰던 글이 있으면 그대로)
  if (p?.about && !report.text.trim()) report.text = `[${String(p.about).slice(0, 120)}]\n`;
  let sending = false, result = null;
  const draw = () => {
    root.innerHTML = header("앱 제보", "불편한 점이나 틀린 정보를 알려 주세요", { back: true }) +
      `<div class="segs">${KINDS.map((k) => `<button class="${report.kind === k ? "on" : ""}" ${act(() => { report.kind = k; draw(); })}>${k}</button>`).join("")}</div>
      <div class="searchbox"><textarea id="rt" rows="7" maxlength="2000" placeholder="내용 (어디서, 무엇이)">${esc(report.text)}</textarea>
      <div class="flexrow"><small class="grow">${report.text.length} / 2000</small><button class="btn" ${sending ? "disabled" : ""} ${act(send)}>${sending ? "보내는 중..." : "보내기"}</button></div></div>` +
      (result === "ok" ? note("보냈어요. 고맙습니다!") : result === "fail" ? `<p class="note">보내지 못했어요. <a class="blue" href="${ISSUES}${encodeURIComponent(report.kind)}&body=${encodeURIComponent(report.text)}" target="_blank" rel="noopener">깃허브로 보내기</a></p>` : "") +
      note("제보에는 내용과 브라우저 종류만 함께 보내요.");
    const ta = root.querySelector("#rt");
    ta.oninput = () => { report.text = ta.value.slice(0, 2000); const c = root.querySelector(".searchbox small"); if (c) c.textContent = report.text.length + " / 2000"; };
  };
  async function send() {
    if (sending) return;
    if (!report.text.trim()) { result = null; draw(); root.querySelector("#rt")?.focus(); return; }
    sending = true; result = null; draw();
    try {
      const r = await fetch(BASE + "w/report", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: report.kind, text: report.text, device: (navigator.userAgentData?.brands?.map((b) => b.brand).filter((b) => !/Not/.test(b)).join(" ") || navigator.userAgent).slice(0, 120) }) });
      result = r.ok && (await r.json()).ok ? "ok" : "fail";
    } catch (e) { result = "fail"; }
    sending = false;
    if (result === "ok") report.text = "";
    draw();
  }
  draw();
}

// ── 공지사항: 서버 /w/notices (관리자가 이 화면에서 쓴 공지 + 저장소 notices.json, 폰 앱과 같음). 서버가 안 되면 저장소 파일 ──
let notices = null;
const sortNotices = (l) => (Array.isArray(l) ? l : []).filter((n) => n && n.title).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
const noticesP = getJson("w/notices").then((l) => { if (!Array.isArray(l)) throw new Error("형식"); return l; })
  .catch(() => getText("https://raw.githubusercontent.com/eunho3023/TagoHub/main/notices.json").then((t) => JSON.parse(t)))
  .then((l) => (notices = sortNotices(l)))
  .catch(() => (notices = []));
export const latestNotice = () => (notices && notices[0]) || null;
/** 공지 목록을 다 받으면 끝남 (홈 뉴스 줄이 처음 열 때 아직 못 받았으면 받은 뒤 채움) */
export const noticesReady = () => noticesP;
/** 오늘 날짜 (한국 시간) */
const todayKst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

/** 공지 후보 "무시": 열쇠("철도|파업") → 누른 때. 사흘 지나면 다시 보임 (같은 일이 다시 생길 수 있어서) */
const DISMISS = "tagohub.noticeDismiss", DISMISS_MS = 3 * 86400000;
const dismissed = () => { try { return JSON.parse(localStorage.getItem(DISMISS) || "{}") || {}; } catch (e) { return {}; } };

export function noticesScreen(root) {
  // 관리자 쓰기: form = {id?, key?, date, title, body} (null 이면 목록만)
  let form = null, saving = false, err = null;
  // 공지 후보 (서버 src/newsalert.js, 관리자만): null 받는 중, [] 없음, false 못 받음
  let cands = null, candsAsked = false, alerts = null;
  const admin = () => Edits.isAdmin();
  const loadCands = async () => {
    if (candsAsked || !admin()) return;
    candsAsked = true;
    try {
      const r = await fetch(BASE + "w/notices/candidates", { headers: await Edits.authHeaders() });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      cands = j.groups || []; alerts = j.alerts || null;
    } catch (e) { cands = false; }
    draw();
  };
  /** 최근 사흘 안에 같은 일(수단·종류 낱말이 제목에 다 나옴)로 쓴 공지가 있는지 */
  const posted = (g) => {
    const parts = g.key.split("|"), since = new Date(Date.now() - DISMISS_MS + 9 * 3600000).toISOString().slice(0, 10);
    return (notices || []).some((n) => (n.date || "") >= since && parts.every((p) => (n.title || "").replace(/\s/g, "").includes(p.replace(/\s/g, ""))));
  };
  /** 새 후보 텔레그램 알림 상태 (서버 비밀 값 TELEGRAM_BOT_TOKEN·TELEGRAM_CHAT_ID) */
  const alertLine = () => !alerts ? "" : `<small>${alerts.telegram ? "새 후보는 텔레그램으로 알려 드려요" : "텔레그램 알림 꺼짐 (서버 설정 필요)"}${alerts.last ? " · 마지막 확인 " + ago(alerts.last) : ""}</small>`;
  const candsHtml = () => {
    if (!admin() || form) return "";
    if (cands === false) return `<div class="list"><div class="row col"><b>뉴스 후보 (기사)</b><small>기사를 받지 못했어요. 잠시 뒤 다시 열어 주세요</small></div></div>`;
    if (cands == null) return `<div class="list"><div class="row col"><b>뉴스 후보 (기사)</b><small>최근 기사를 찾는 중...</small></div></div>`;
    const off = dismissed(), list = cands.filter((g) => !(Date.now() - (off[g.key] || 0) < DISMISS_MS));
    return `<div class="list"><div class="row col"><b>뉴스 후보 (기사)</b><small>파업·결항·운행 중단(3일), 요금·노선·개통·막차·우회(7일) 기사 · 관리자만 보여요 · 확인하고 공지로 써 주세요</small>${alertLine()}</div>` +
      (!list.length ? `<div class="row col"><small>지금은 후보가 없어요</small></div>` : list.map((g) => {
        const i = cands.indexOf(g);
        const tagHtml = g.kind ? `<span class="${g.urgent ? "red" : "blue"}">[${g.urgent ? "긴급" : "안내"} · ${esc(g.kind)}]</span> ` : "";
        return `<div class="row col"><b>${tagHtml}${esc(g.title)}</b>
          <small>${esc(g.sources.join(", "))} 등 ${g.count}건${g.latest ? " · " + ago(g.latest) : ""}${posted(g) ? " · <span class=\"blue\">최근 뉴스 있음</span>" : ""}</small>
          ${g.items.map((x) => x.link ? `<small><a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}${x.source ? " (" + esc(x.source) + ")" : ""}</a></small>` : "").join("")}
          <div class="flexrow"><button class="mini" ${act(() => dismiss(i))}>무시</button><span class="grow"></span><button class="mini" ${act(() => writeFrom(i))}>뉴스로 쓰기</button></div></div>`;
      }).join("")) + `</div>`;
  };
  function dismiss(i) {
    const g = cands && cands[i];
    if (!g) return;
    const off = dismissed();
    off[g.key] = Date.now();
    try { localStorage.setItem(DISMISS, JSON.stringify(off)); } catch (e) { /* 못 씀 */ }
    draw();
  }
  function writeFrom(i) {
    const g = cands && cands[i];
    if (!g) return;
    // 기사 제목을 그대로 공지하지 않게: 제목만 채우고, 본문에는 참고 기사를 적어 둠 (관리자가 고쳐 씀)
    form = { date: todayKst(), title: g.title.slice(0, 80), body: `(참고 기사: ${g.sources.join(", ")} 등 ${g.count}건)\n` + g.items.map((x) => "- " + x.title).join("\n") };
    draw();
    root.scrollTop = 0;
  }
  const formHtml = () => `<div class="searchbox notice-form">
      <input id="nd" type="date" value="${esc(form.date)}" aria-label="날짜">
      <input id="nt" maxlength="80" placeholder="제목" value="${esc(form.title)}">
      <textarea id="nb" rows="8" maxlength="4000" placeholder="내용">${esc(form.body)}</textarea>
      <div class="flexrow">${form.id != null || form.key ? `<button class="mini" ${saving ? "disabled" : ""} ${act(remove)}>지우기</button>` : ""}<span class="grow"></span>
        <button class="mini" ${act(() => { form = null; err = null; draw(); })}>취소</button>
        <button class="btn" ${saving ? "disabled" : ""} ${act(save)}>${saving ? "저장하는 중..." : form.id != null || form.key ? "고쳐 올리기" : "올리기"}</button></div>
      ${err ? `<p class="note">${esc(err)}</p>` : ""}</div>`;
  const draw = () => {
    root.innerHTML = header("뉴스", null, { back: true, action: { label: "제보하기", run: () => go("report") } }) +
      (admin() && !form ? `<div class="list"><button class="row" ${act(() => { form = { date: todayKst(), title: "", body: "" }; draw(); })}><b class="blue grow">+ 뉴스 쓰기</b><small>관리자</small></button></div>` : "") +
      (form ? formHtml() : "") + candsHtml() +
      (notices == null ? note("뉴스를 불러오는 중...") : !notices.length ? note("새 소식이 없어요") :
        `<div class="list">${notices.map((n, i) => `<div class="row col"><b>${esc(n.title)}</b>${n.date ? `<small>${esc(n.date)}</small>` : ""}${n.body ? `<p class="notice-body">${esc(n.body)}</p>` : ""}${admin() && !form && (n.id != null || n.key) ? `<button class="mini" ${act(() => { const x = notices[i]; form = { id: x.id ?? null, key: x.id == null ? x.key : null, date: x.date || todayKst(), title: x.title, body: x.body || "" }; draw(); root.scrollTop = 0; })}>고치기</button>` : ""}</div>`).join("")}</div>`);
    if (form) {
      const bind = (sel, k) => { const el = root.querySelector(sel); if (el) el.oninput = () => { form[k] = el.value; }; };
      bind("#nd", "date"); bind("#nt", "title"); bind("#nb", "body");
    }
  };
  async function send(body) {
    saving = true; err = null; draw();
    try {
      const r = await fetch(BASE + "w/notices", { method: "POST", headers: { "Content-Type": "application/json", ...(await Edits.authHeaders()) }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 403 ? "관리자만 쓸 수 있어요. 설정에서 관리자 키나 개발자 로그인을 확인해 주세요" : r.status === 429 ? "잠시 뒤에 다시 해 주세요" : r.status === 400 ? "날짜와 제목을 확인해 주세요 (제목 80자, 내용 4000자까지)" : "저장하지 못했어요 (" + r.status + ")");
      notices = sortNotices(j.notices);
      form = null;
    } catch (e) { err = e.message; }
    saving = false; draw();
  }
  function save() {
    if (saving || !form) return;
    if (!form.title.trim()) { err = "제목을 써 주세요"; draw(); return; }
    send({ ...(form.id != null ? { id: form.id } : form.key ? { key: form.key } : {}), date: form.date, title: form.title, body: form.body });
  }
  function remove() {
    if (saving || !form || !confirm("이 뉴스를 지울까요? 앱과 웹에서 모두 사라져요.")) return;
    send(form.id != null ? { id: form.id, delete: true } : { key: form.key, delete: true });
  }
  draw();
  noticesP.then(draw);
  loadCands();
}
export { noticesScreen as notices };

// ── 시간표 고치기 제안 확인 (관리자, 서버 /w/timefix): 승인하면 모두에게 반영 ──
const mm = (m) => (m == null ? "-" : String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"));
export function timefixScreen(root) {
  let alive = true, items = null, err = "", cur = new Map();
  const load = async () => {
    try { items = await Edits.pendingTimes(); err = ""; } catch (e) { items = []; err = e.message; }
    try { const all = await trainsNow(); cur = new Map(all.map((x) => [x.no, x])); } catch (e) { /* 지금 시간표 없이 */ }
    draw();
  };
  const body = (it) => {
    if (it.kind === "train") {
      const now = cur.get(it.id), was = new Map((now ? now.stops : []).map(([n, d, a]) => [n, [a, d]]));
      return `<small>${it.data.map(([n, a, d]) => { const w = was.get(n), ch = !w || w[0] !== (a ?? w[0]) || w[1] !== (d ?? w[1]); return `${ch ? "<b>" : ""}${esc(n)} ${a != null ? mm(a) : ""}${a != null && d != null ? "–" : ""}${d != null ? mm(d) : ""}${ch && w ? ` (지금 ${mm(w[0])}${w[1] !== w[0] ? "–" + mm(w[1]) : ""})` : ""}${ch ? "</b>" : ""}`; }).join(" · ")}</small>`;
    }
    const names = { weekday: "평일", sat: "토", holi: "일·공휴일" };
    return Object.entries(names).filter(([k]) => it.data[k]).map(([k, l]) => `<small><b>${l} 기점 출발 ${it.data[k].length}회</b> ${it.data[k].map(mm).join(" ")}</small>`).join("");
  };
  const decide = async (it, ok) => { try { await Edits.reviewTime(it.seq, ok); items = items.filter((x) => x !== it); } catch (e) { err = e.message; } draw(); };
  const draw = () => {
    if (!alive) return;
    let h = header("시간표 고치기 제안", "관리자", { back: true });
    if (!items) { root.innerHTML = h + note("불러오는 중..."); return; }
    if (err) h += note(err);
    if (!items.length) { root.innerHTML = h + note("기다리는 제안이 없어요."); return; }
    h += note("굵은 글씨가 지금 시간표와 다른 곳이에요. 승인하면 모두의 시간표·지도에 바로 반영되고, 고친 기록이 남아 되돌릴 수 있어요.");
    h += `<div class="list">${items.map((it) => `<div class="row col"><b>${it.kind === "train" ? `기차 ${esc(it.id)}` : `버스 노선 ${esc(it.id)}`} · ${new Date(it.at * 1000).toLocaleString("ko-KR")}</b>` +
      body(it) + (it.note ? `<small>까닭: ${esc(it.note)}</small>` : "") +
      `<div class="flexrow"><button class="btn" ${act(() => decide(it, true))}>승인</button><button class="link" ${act(() => decide(it, false))}>거절</button>${it.kind === "train" ? `<button class="link" ${act(() => go("traintrip", it.id))}>지금 시간표</button>` : ""}</div></div>`).join("")}</div>`;
    root.innerHTML = h;
  };
  draw(); load();
  return () => { alive = false; };
}
