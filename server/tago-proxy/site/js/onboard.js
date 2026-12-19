// 처음 사용 안내: 처음 열면 한 번, 설정 > 사용법 보기에서 다시. 넘기기(밀기·단추·화살표 키), 건너뛰기.
// 그림은 그림 파일 없이 SVG·CSS 로 (지도 앱 화면을 줄여 그린 모양). 움직임은 app.css 의 .ob 규칙, 움직임 줄이기 설정이면 멈춘 그림
import { esc } from "./ui.js";

const SEEN = "tb_onboard_v1";

/** 지도 바탕 (길·블록) */
const MAP_BG = `<rect width="280" height="220" rx="18" fill="var(--ob-map)"/>
  <path d="M-10 70 H290 M-10 150 H290 M80 -10 V230 M200 -10 V230" stroke="var(--ob-road)" stroke-width="14"/>
  <path d="M-10 110 C60 100 120 130 290 96" stroke="var(--ob-road)" stroke-width="8" fill="none"/>
  <rect x="96" y="86" width="88" height="48" rx="6" fill="var(--ob-block)"/><rect x="216" y="10" width="54" height="44" rx="6" fill="var(--ob-block)"/>
  <rect x="10" y="166" width="54" height="44" rx="6" fill="var(--ob-block)"/>`;

const PAGES = [
  {
    title: "지도에서 정류장을 눌러 보세요",
    body: "버스가 몇 분 뒤에 오는지, 지금 어디쯤 오고 있는지 바로 보여요.",
    art: `<svg viewBox="0 0 280 220" class="ob-svg">${MAP_BG}
      <path class="ob-line" d="M80 230 V150 H200 V-10" stroke="var(--ob-bus)" stroke-width="5" fill="none" stroke-linecap="round"/>
      <g class="ob-bus"><circle r="9" fill="var(--ob-bus)"/><rect x="-4.5" y="-4" width="9" height="7" rx="2" fill="#fff"/><animateMotion dur="5s" repeatCount="indefinite" keyPoints="0;0.62;0.62;1" keyTimes="0;0.55;0.8;1" calcMode="spline" keySplines=".4 0 .2 1;0 0 1 1;.4 0 .2 1" path="M80 230 V150 H200 V-10"/></g>
      <g class="ob-pin" transform="translate(200 70)"><circle r="13" fill="var(--ob-stop)"/><rect x="-5" y="-5" width="10" height="9" rx="2" fill="#fff"/><path d="M-3 6v2M3 6v2" stroke="#fff" stroke-width="2"/></g>
    </svg>
    <div class="ob-card ob-sheet"><div class="ob-row"><b class="ob-no" style="background:var(--ob-bus)">102</b><span class="grow"><b>시청 방면</b><small>3정거장 전</small></span><b class="ob-tick"><span>3분</span><span>2분</span></b></div>
      <div class="ob-row"><b class="ob-no" style="background:#1E9E5A">급행1</b><span class="grow"><b>대전역 방면</b><small>7정거장 전</small></span><b>9분</b></div></div>`,
  },
  {
    title: "찾고 싶은 건 검색창 하나로",
    body: "정류장 이름이나 번호, 버스 번호, 지하철역, 장소를 한 번에 찾아요.",
    art: `<div class="ob-search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
        <span class="ob-type"><span>시청역</span><span>102</span><span>대전역</span></span><i class="ob-caret"></i></div>
      <div class="ob-card ob-results">
        <div class="ob-row ob-r"><i class="ob-dot" style="background:var(--ob-subway)"></i><span class="grow"><b>시청역</b><small>지하철 1호선</small></span></div>
        <div class="ob-row ob-r"><i class="ob-dot" style="background:var(--ob-stop)"></i><span class="grow"><b>시청 정류장</b><small>정류장 번호 34120</small></span></div>
        <div class="ob-row ob-r"><i class="ob-dot" style="background:var(--ob-bus)"></i><span class="grow"><b>102번</b><small>간선 · 대전역 ↔ 유성온천</small></span></div>
      </div>`,
  },
  {
    title: "길찾기는 대중교통도 자동차도",
    body: "출발과 도착만 고르면 갈아타는 곳, 걸리는 시간, 요금까지 알려 줘요.",
    art: `<svg viewBox="0 0 280 220" class="ob-svg">${MAP_BG}
      <path class="ob-draw ob-d1" d="M30 196 L80 150" stroke="var(--ob-walk)" stroke-width="4" stroke-dasharray="2 7" stroke-linecap="round" fill="none"/>
      <path class="ob-draw ob-d2" pathLength="1" d="M80 150 H200" stroke="var(--ob-bus)" stroke-width="6" stroke-linecap="round" fill="none"/>
      <path class="ob-draw ob-d3" pathLength="1" d="M200 150 V70 L250 30" stroke="var(--ob-subway)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <circle cx="30" cy="196" r="7" fill="#fff" stroke="var(--ob-text)" stroke-width="3"/>
      <g class="ob-end" transform="translate(250 30)"><circle r="9" fill="var(--ob-danger)"/><circle r="3.5" fill="#fff"/></g>
    </svg>
    <div class="ob-card ob-sheet"><div class="ob-row"><span class="grow"><b class="ob-big">38분</b><small>버스 1번 · 지하철 1번 갈아타기 · 1,750원</small></span></div>
      <div class="ob-bar"><i style="flex:1;background:var(--ob-walk)"></i><i style="flex:4;background:var(--ob-bus)"></i><i style="flex:3;background:var(--ob-subway)"></i></div></div>`,
  },
  {
    title: "자주 타는 건 즐겨찾기에",
    body: "정류장 화면의 별을 누르면 홈에서 바로 보여요. 위치를 허용하면 가까운 정류장부터 알려 줘요.",
    art: `<div class="ob-card ob-fav">
        <div class="ob-row"><svg class="ob-star" width="26" height="26" viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="var(--ob-star)"/></svg>
          <span class="grow"><b>집 앞 정류장</b><small>둔산동 · 34120</small></span></div>
        <div class="ob-row ob-r"><b class="ob-no" style="background:var(--ob-bus)">102</b><span class="grow"><small>시청 방면</small></span><b class="ob-live">곧 도착</b></div>
        <div class="ob-row ob-r"><b class="ob-no" style="background:var(--ob-bus)">301</b><span class="grow"><small>대전역 방면</small></span><b>6분</b></div>
      </div>
      <div class="ob-me"><i></i></div>`,
  },
];

/** 이미 봤는지 */
export function onboardSeen() {
  try { return localStorage.getItem(SEEN) === "1"; } catch { return true; }
}

/** 안내 열기. 닫히면 끝 (봤다고 저장) */
export function showOnboarding() {
  if (document.querySelector(".ob")) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const el = document.createElement("div");
  el.className = "ob";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "타볼까 사용법");
  el.innerHTML = `<div class="ob-top"><span class="ob-count" aria-live="polite"></span><button class="ob-skip" type="button">건너뛰기</button></div>
    <div class="ob-track">${PAGES.map((p, i) => `<section class="ob-page" aria-hidden="${i ? "true" : "false"}">
      <div class="ob-art">${p.art}</div><h2>${esc(p.title)}</h2><p>${esc(p.body)}</p></section>`).join("")}</div>
    <div class="ob-bottom"><div class="ob-dots">${PAGES.map(() => "<i></i>").join("")}</div><button class="ob-next" type="button">다음</button></div>`;
  // 움직임 줄이기: SVG 안 움직임(animateMotion)도 멈춤
  if (reduce) el.querySelectorAll("animateMotion").forEach((a) => a.remove());
  document.body.appendChild(el);
  const track = el.querySelector(".ob-track");
  const pages = [...el.querySelectorAll(".ob-page")];
  const dots = [...el.querySelectorAll(".ob-dots i")];
  const next = el.querySelector(".ob-next");
  const count = el.querySelector(".ob-count");
  let at = 0;

  const show = (i, instant = false) => {
    at = Math.max(0, Math.min(PAGES.length - 1, i));
    track.style.transition = instant || reduce ? "none" : "";
    track.style.transform = `translateX(${-at * 100}%)`;
    pages.forEach((p, k) => { p.classList.toggle("on", k === at); p.setAttribute("aria-hidden", k === at ? "false" : "true"); });
    dots.forEach((d, k) => d.classList.toggle("on", k === at));
    next.textContent = at === PAGES.length - 1 ? "시작하기" : "다음";
    count.textContent = `${at + 1} / ${PAGES.length}`;
  };
  const close = () => {
    try { localStorage.setItem(SEEN, "1"); } catch { /* 저장 못 하는 브라우저 */ }
    document.removeEventListener("keydown", onKey);
    el.classList.add("out");
    setTimeout(() => el.remove(), reduce ? 0 : 260);
  };
  const onKey = (e) => {
    if (e.key === "ArrowRight") show(at + 1);
    else if (e.key === "ArrowLeft") show(at - 1);
    else if (e.key === "Escape") close();
  };
  next.addEventListener("click", () => (at === PAGES.length - 1 ? close() : show(at + 1)));
  el.querySelector(".ob-skip").addEventListener("click", close);
  dots.forEach((d, k) => d.addEventListener("click", () => show(k)));
  document.addEventListener("keydown", onKey);

  // 손가락으로 밀기: 따라 움직이다 놓으면 넘김 (화면 폭 20% 넘게 밀었거나 빠르게 튕겼으면)
  let sx = 0, sy = 0, st = 0, dx = 0, drag = false, lock = null;
  track.addEventListener("pointerdown", (e) => { sx = e.clientX; sy = e.clientY; st = performance.now(); dx = 0; drag = true; lock = null; });
  track.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (lock === null && Math.abs(mx) + Math.abs(my) > 8) lock = Math.abs(mx) > Math.abs(my) ? "x" : "y";
    if (lock !== "x") return;
    dx = mx;
    // 처음·끝에서는 고무줄처럼 덜 따라옴
    const edge = (at === 0 && dx > 0) || (at === PAGES.length - 1 && dx < 0);
    track.style.transition = "none";
    track.style.transform = `translateX(calc(${-at * 100}% + ${edge ? dx / 3 : dx}px))`;
  });
  const end = () => {
    if (!drag) return;
    drag = false;
    if (lock !== "x") return;
    const fast = Math.abs(dx) / Math.max(1, performance.now() - st) > 0.5;
    if (Math.abs(dx) > el.clientWidth * 0.2 || (fast && Math.abs(dx) > 30)) show(at + (dx < 0 ? 1 : -1));
    else show(at);
  };
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", end);

  show(0, true);
  requestAnimationFrame(() => el.classList.add("in"));
  next.focus({ preventScroll: true });
}
