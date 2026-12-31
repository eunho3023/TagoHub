// 정보 종류 배지: 지금 보는 숫자·위치가 어떤 자료인지 한 줄로 (2026-12-20, Gemini·ChatGPT 제안 "실시간/추정/시간표/연결 지연 통일")
//  실시간   = 기관이 방금 보내 준 도착·위치 (받은 때를 함께)
//  추정     = 받은 위치에서 계산해 옮겨 그린 자리
//  정류장 기준 = GPS 가 아니라 버스가 지난 정류장만 받은 것 (경기·전주·대전·광주…). 받은 때를 함께
//  시간표   = 계획 시각으로 계산한 값 (지연 반영 안 됨)
//  n분 전 자료 = 기관이 자료를 만든 지(모르면 받은 지) 1분이 넘음: 초록 "실시간"으로 보이지 않게 회색
//  연결 지연 = 새로 받지 못해 전에 받은 값을 보여 주는 중
// (core.js 는 브라우저 전용이라 불러오지 않음: 시험에서도 쓰게)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const KINDS = { live: "실시간", est: "추정 위치", sched: "시간표", late: "연결 지연", old: "지난 자료", stop: "정류장 기준" };

/** 받은 지 얼마나 됐는지: 방금 / 20초 전 / 3분 전 / 2시간 전 (모르면 "") */
export function agoText(at, now = Date.now()) {
  if (!Number.isFinite(at) || at <= 0) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 10) return "방금";
  if (s < 60) return s + "초 전";
  if (s < 3600) return Math.floor(s / 60) + "분 전";
  return Math.floor(s / 3600) + "시간 전";
}

/** 실시간으로 받은 값이 이만큼 지나면 "연결 지연"으로 (초) */
export const STALE_SEC = 120;

/** 자료가 이만큼 지나면 초록 "실시간" 대신 회색 "n분 전 자료"로 (초, 앱 LiveBadge.LIVE_S 와 같음) */
export const LIVE_SEC = 60;

/** 자료 시각(at)과 받은 때(got)로 종류 정하기: 새로 못 받은 지 오래면 연결 지연, 자료가 1분 넘게 지났으면 지난 자료 */
export const liveKind = (at, now = Date.now(), got = at) => (Number.isFinite(got) && (now - got) / 1000 > STALE_SEC ? "late" : Number.isFinite(at) && (now - at) / 1000 > LIVE_SEC ? "old" : "live");

/** 배지에 쓸 때: 기관이 알려 준 자료 시각들 중 가장 새것, 모르거나 받은 때보다 뒤면 받은 때 (앱 LiveBadge.dataTime 과 같음) */
export function dataTime(got, times) {
  const t = (times || []).filter((x) => Number.isFinite(x) && x > 0);
  return t.length ? Math.min(got, Math.max(...t)) : got;
}

/** 지도 버스 이름표 앞에 붙일 말 (있으면 그림도 연하게): GPS 가 아니라 정류장 자리면 "정류장 기준", 자료가 1분 넘게 지났으면 "3분 전 위치", 아니면 null (앱 LiveBadge.vehicleNote 와 같음) */
export const vehicleNote = (byStop, dataAt, now = Date.now()) => (byStop ? "정류장 기준" : Number.isFinite(dataAt) && dataAt > 0 && (now - dataAt) / 1000 > LIVE_SEC ? agoText(dataAt, now) + " 위치" : null);

/** 배지 글자: "실시간 · 20초 전", "3분 전 자료" (sched·est 는 시각을 안 붙임) */
function badgeText(kind, at, now) {
  if (kind === "old" && agoText(at, now)) return `${agoText(at, now)} 자료`;
  const ago = kind === "live" || kind === "late" || kind === "stop" ? agoText(at, now) : "";
  return `${KINDS[kind]}${ago ? ` · ${ago}` : ""}`;
}

/** 배지 한 개 HTML. at 를 주면 "· 20초 전" 이 붙고, 화면을 다시 그리지 않아도 시간이 흘러 바뀜 (data-at, installBadges). got = 받은 때 (자료 시각 at 와 다를 때만) */
export function dataBadge(kind, at = null, now = Date.now(), got = at) {
  if (!KINDS[kind]) return "";
  const live = (kind === "live" || kind === "late" || kind === "old" || kind === "stop") && Number.isFinite(at) && at > 0;
  return `<span class="dbadge ${kind}"${live ? ` data-at="${Math.round(at)}"${Number.isFinite(got) && got !== at ? ` data-got="${Math.round(got)}"` : ""}` : ""}>${esc(badgeText(kind, at, now))}</span>`;
}

/** 레이어 고르기 창의 받은 때 한 줄 (앱 LayerGot.note 와 같음): "방금 받음" · "3분 전 받음" · "연결 지연 · 12분 전" · "받지 못했어요". drop(ms) 이 지났으면 지도에서 뺐다고 */
export function layerNote(got, now = Date.now(), drop = null) {
  if (!got) return "";
  if (got.late) return "기관 자료가 늦어지고 있어요";   // 우리는 받았지만 모두 옛것이라 지도에서 뺌
  if (!got.at) return got.failed ? "받지 못했어요" : "";
  const s = Math.max(0, Math.floor((now - got.at) / 1000));
  const ago = s < 60 ? "방금" : s < 3600 ? Math.floor(s / 60) + "분 전" : Math.floor(s / 3600) + "시간 전";
  if (got.failed && drop != null && now - got.at > drop) return `새로 받지 못해 지도에서 뺐어요 · ${ago} 자료`;
  return got.failed ? `연결 지연 · ${ago}` : `${ago} 받음`;
}
/** 새로 못 받은 채 이만큼(분) 지난 것은 지도에서 뺌. 빨리 바뀌는 돌발·정체·자전거 대수는 30분, 천천히 바뀌는 것은 더 길게 (앱 LayerGot.dropMs 와 같은 값, 2026-12-31) */
const DROP_MIN = { dam: 60, river: 60, warn: 60, ferry: 60, risk: 180 };
export const dropMs = (k) => (DROP_MIN[k] || 30) * 60000;
/** 고정 자료(주차장·화장실 등) 카드 끝줄: 언제까지 모은 자료인지 (앱 Amenity.refNote 와 같음). ref "2026-10-30" */
export const refNote = (ref) => (/^\d{4}-\d{2}-\d{2}$/.test(ref || "") ? `${ref.replace(/-/g, ".")}까지 모은 자료예요. 그 뒤 없어졌거나 바뀌었을 수 있어요` : "그사이 없어졌거나 바뀌었을 수 있어요");

/** 배지를 누르면 보이는 뜻 풀이 */
export const HELP = {
  live: "기관이 방금 보내 준 실제 값이에요.",
  est: "받은 위치에서 계산해 옮겨 그린 자리예요. 실제와 조금 다를 수 있어요.",
  stop: "이 지역은 버스가 지난 정류장만 알려 줘요. 정류장 사이 자리는 걸리는 시간으로 어림해서 실제와 조금 다를 수 있어요.",
  sched: "정해진 시간표 기준이에요. 실제 운행 지연은 반영되지 않아요.",
  old: "받은 지 1분이 넘었거나 기관이 만든 지 1분이 넘은 자료예요. 지금과 다를 수 있어요.",
  late: "새로 받지 못해서 전에 받은 값을 보여 주고 있어요. 지금과 다를 수 있어요.",
};

/** 시간이 흐르면 실시간 → 지난 자료 → 연결 지연으로, 몇 초 전 글자도 새로 (el: dataset.at 를 가진 요소). 바꿨으면 true */
export function refreshBadge(el, now = Date.now()) {
  const at = Number(el?.dataset?.at);
  if (!Number.isFinite(at) || at <= 0) return false;
  // 못 받아서 붙인 "연결 지연"은 새로 받아 다시 그릴 때까지 그대로
  const was = el.className || "", now1 = /\blate\b/.test(was) ? "late" : liveKind(at, now, Number(el.dataset.got) || at), kind = now1 === "live" && /\bstop\b/.test(was) ? "stop" : now1, text = badgeText(kind, at, now), cls = `dbadge ${kind}`;
  if (el.textContent === text && el.className === cls) return false;
  el.className = cls;
  el.textContent = text;
  return true;
}

let installed = false;
/** 브라우저에서 한 번: 10초마다 배지 새로고침 + 배지를 누르면 뜻 풀이 (시험에서는 document 가 없어 아무 일도 안 함) */
export function installBadges() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  setInterval(() => {
    if (document.hidden) return;
    const now = Date.now();
    document.querySelectorAll(".dbadge[data-at]").forEach((el) => refreshBadge(el, now));
  }, 10000);
  let tip = null, tipFor = null, timer = 0;
  const drop = () => { clearTimeout(timer); tip?.remove(); tip = null; tipFor = null; };
  // 캡처 단계: 배지가 눌리는 줄(버튼) 안에 있어도 그 줄의 동작 대신 뜻 풀이만
  document.addEventListener("click", (e) => {
    const b = e.target?.closest?.(".dbadge");
    const same = b && b === tipFor;
    drop();
    if (!b) return;
    e.stopPropagation();
    e.preventDefault();
    if (same) return;
    const kind = Object.keys(KINDS).find((k) => b.classList.contains(k));
    if (!kind) return;
    tip = document.createElement("div");
    tip.className = "dbhint";
    tip.setAttribute("role", "status");
    tip.textContent = HELP[kind];
    document.body.appendChild(tip);
    tipFor = b;
    const r = b.getBoundingClientRect();
    tip.style.top = Math.round(r.bottom + 6) + "px";
    tip.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - tip.offsetWidth - 8))) + "px";
    timer = setTimeout(drop, 5000);
  }, true);
}
