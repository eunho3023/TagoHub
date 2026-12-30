// 화면 만들기 도우미: 글자 끼우기(esc), 누를 곳 묶기(act), 머리띠, 아이콘, 탭 칩.
import { esc } from "./core.js";

/** 이번에 그리는 화면의 누를 곳들 (data-act="n" → 함수) */
let acts = new Map(), actSeq = 0;
export function act(fn) { const k = "a" + ++actSeq; acts.set(k, fn); return `data-act="${k}"`; }
export function resetActs() { acts = new Map(); }
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act]");
  if (!t) return;
  const f = acts.get(t.dataset.act);
  if (f) { e.preventDefault(); e.stopPropagation(); f(e, t); }
});

// ── 가로로 넘기는 줄 (.chips: 대중교통 버스·지하철·…·항공·도로) ──
// 휴대폰은 손가락으로 밀고, PC 는 마우스로 끌거나 휠을 굴려 옆으로 넘김 (스크롤 막대는 숨김).
// 가려진 쪽이 있으면 그쪽 끝을 흐리게 해서 더 있다는 걸 보여 주고, 고른 칩은 보이게 옮김
let drag = null, dragged = false;
document.addEventListener("pointerdown", (e) => {
  dragged = false;
  if (e.pointerType !== "mouse" || e.button !== 0) return;
  const row = e.target.closest(".chips");
  if (row && row.scrollWidth > row.clientWidth + 1) drag = { row, x: e.clientX, left: row.scrollLeft, moved: false };
});
document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) < 5) return;
  drag.moved = true;
  drag.row.classList.add("dragging");
  drag.row.scrollLeft = drag.left - dx;
});
document.addEventListener("pointerup", () => {
  if (!drag) return;
  dragged = drag.moved;
  drag.row.classList.remove("dragging");
  drag = null;
});
// 끌다가 놓은 것은 칩 누르기가 아님 (아래 누를 곳 처리보다 먼저 받음)
document.addEventListener("click", (e) => {
  if (dragged && e.target.closest(".chips")) { e.preventDefault(); e.stopPropagation(); }
  dragged = false;
}, true);
document.addEventListener("wheel", (e) => {
  const row = e.target.closest?.(".chips");
  if (!row || row.scrollWidth <= row.clientWidth + 1 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  row.scrollLeft += e.deltaY;
  e.preventDefault();
}, { passive: false });
const edgeFade = (row) => {
  const more = row.scrollWidth > row.clientWidth + 1;
  row.classList.toggle("fade-l", more && row.scrollLeft > 2);
  row.classList.toggle("fade-r", more && row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
};
const fit = new ResizeObserver((es) => es.forEach((x) => edgeFade(x.target)));
new MutationObserver(() => {
  for (const row of document.querySelectorAll(".chips:not([data-hscroll])")) {
    row.dataset.hscroll = "1";
    row.addEventListener("scroll", () => edgeFade(row), { passive: true });
    fit.observe(row);
    row.querySelector(".chip.on")?.scrollIntoView({ inline: "nearest", block: "nearest" });
    edgeFade(row);
  }
}).observe(document.documentElement, { childList: true, subtree: true });

// ── 화면 읽기: 고른 단추는 색으로만 보였음 → "선택됨"도 읽어 주게 (on 표시를 그대로 옮김, 2026-12-22) ──
const PICKS = ".seg button, .segs button, .chip, .pbox, .mtab, .stab, .pillbtn, .linepills button";
export const markPicked = (b) => { const v = String(b.classList.contains("on")); if (b.getAttribute("aria-pressed") !== v) b.setAttribute("aria-pressed", v); };
new MutationObserver((ms) => {
  for (const m of ms) {
    if (m.type === "attributes") { if (m.target.matches?.(PICKS)) markPicked(m.target); continue; }
    for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches(PICKS)) markPicked(n);
      n.querySelectorAll(PICKS).forEach(markPicked);
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });

// ── 노선 색 바탕의 글자: 흰 글자가 안 읽히는 밝은 색(9호선·수인분당선·경의중앙선…)은 검은 글자로 (2026-12-30) ──
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** 바탕색 [r,g,b] 에 흰 글자의 대비가 3:1 이 안 되면 true */
export const darkInk = (c) => 1.05 / (lum(c) + 0.05) < 3;
const inkBadge = (b) => { const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(b.style.backgroundColor); if (m && darkInk(m.slice(1).map(Number))) b.style.color = "#111827"; };

// ── 화면을 다시 그려도 고르던 단추에 그대로 (키보드·화면 읽기가 처음으로 돌아가지 않게), 안내문은 소리로 (2026-12-30) ──
const nameOf = (el) => el.tagName + "|" + (el.id || el.getAttribute("aria-label") || el.textContent.replace(/[\d\s]+/g, "")).slice(0, 80);
const sameAs = (el) => [...document.querySelectorAll(el.tagName)].filter((x) => nameOf(x) === nameOf(el));
let last = null, said = "", sayT = null;
document.addEventListener("focusin", (e) => {
  const el = e.target;
  last = el.matches?.("button, a, summary, [role=button]") ? { key: nameOf(el), tag: el.tagName, i: Math.max(0, sameAs(el).indexOf(el)), el, hash: location.hash } : null;
});
const refocus = () => {
  if (!last || last.el.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
  const l = last;
  last = null;
  if (l.hash !== location.hash) return;
  const same = [...document.querySelectorAll(l.tag)].filter((x) => nameOf(x) === l.key);
  (same[l.i] || same[0])?.focus({ preventScroll: true });
};
const sayBox = document.createElement("div");
sayBox.className = "sr-say";
sayBox.setAttribute("role", "status");
export const say = (t) => {
  clearTimeout(sayT);
  sayT = setTimeout(() => { if (t === said) return; said = t; if (!sayBox.isConnected) document.body.append(sayBox); sayBox.textContent = t; }, 500);
};
new MutationObserver((ms) => {
  let gone = false, noteEl = null;
  for (const m of ms) {
    if (m.removedNodes.length) gone = true;
    for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || n === sayBox) continue;
      if (n.matches(".badge")) inkBadge(n);
      n.querySelectorAll(".badge").forEach(inkBadge);
      noteEl = n.matches(".note") ? n : n.querySelector(".note") || noteEl;
    }
  }
  if (gone) refocus();
  if (noteEl) say(noteEl.textContent.trim());
}).observe(document.documentElement, { childList: true, subtree: true });

export { esc };

const ICONS = {
  home: '<path d="M3 11 12 3.5 21 11"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-6h4v6"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V4.5h6V7M3 12.5h18"/>',
  school: '<path d="M2 9.5 12 5l10 4.5-10 4.5z"/><path d="M6 11.5V16c3 2.5 9 2.5 12 0v-4.5M22 9.5V14"/>',
  star: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  bus: '<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M7.5 18v3M16.5 18v3"/><circle cx="8.5" cy="14.5" r="1"/><circle cx="15.5" cy="14.5" r="1"/>',
  map: '<path d="M3 6l6-2.5 6 2.5 6-2.5V18l-6 2.5-6-2.5-6 2.5z"/><path d="M9 3.5V18M15 6v14.5"/>',
  route: '<path d="M12 2.5 21.5 12 12 21.5 2.5 12z"/><path d="M9 15v-4h5.5M12.5 9l2 2-2 2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/><circle cx="12" cy="12" r="7"/>',
  pin: '<path d="M12 21s-6-6.2-6-11a6 6 0 0 1 12 0c0 4.8-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  back: '<path d="M15 5 8 12l7 7"/>',
  subway: '<rect x="5" y="3" width="14" height="14" rx="3.5"/><path d="M5 10h14M8 21l2-4M16 21l-2-4"/><circle cx="9" cy="13.5" r=".9"/><circle cx="15" cy="13.5" r=".9"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="m9.5 21 2.5-6.5 3 3V21M8 12l2.5-4.5 3.5 1 2.5 3.5M12 14.5l-1-4"/>',
  car: '<path d="M4 16v-4l2-5h12l2 5v4z"/><path d="M4 12h16M6.5 16v2.5M17.5 16v2.5"/><circle cx="8" cy="14" r=".9"/><circle cx="16" cy="14" r=".9"/>',
  bike: '<circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9l3 7M9 6.5h3"/>',
  swap: '<path d="M8 4v16M8 4 4.5 7.5M8 4l3.5 3.5M16 20V4M16 20l-3.5-3.5M16 20l3.5-3.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
};
export function icon(name, size = 22) {
  return `<svg class="ic" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;
}

// 즐겨찾기를 막 켠 별: 다음에 그릴 때 한 번 튀며 켜짐 (사용법 안내 4쪽처럼)
let starPop = false;
export const STAR = '<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" stroke-linejoin="round"/></svg>';

/** 위쪽 머리띠 (흰 바탕, 아래 가는 선) */
export function header(title, sub, { back = false, action = null, star = null } = {}) {
  const pop = star && star.on && starPop;
  if (star) starPop = false;
  return `<header class="bar">
    ${back ? `<button class="bar-back" ${act(() => history.back())} aria-label="뒤로">${icon("back", 24)}</button>` : ""}
    <div class="bar-title"><b role="heading" aria-level="1">${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>
    ${star ? `<button class="bar-star${star.on ? " on" : ""}${pop ? " pop" : ""}" ${act(() => { starPop = !star.on; star.toggle(); })} aria-label="즐겨찾기" aria-pressed="${star.on}">${STAR}</button>` : ""}
    ${action ? `<button class="bar-act" ${act(action.run)}>${esc(action.label)}</button>` : ""}
  </header>`;
}

/** 칩 줄 [{label, on, run}] */
export function chips(list) {
  return `<div class="chips">${list.map((c) => `<button class="chip ${c.on ? "on" : ""}" ${act(c.run)}>${esc(c.label)}</button>`).join("")}</div>`;
}

export const note = (t) => `<p class="note">${esc(t)}</p>`;
/** 불러오는 동안 빈 틀 (줄 n개, 반짝이며 지나감). 글자 대신 모양으로 "곧 나온다"를 보여 줌 (토스·넷플릭스 불러오기처럼) */
export const skeleton = (n = 5, kind = "row") => `<div class="skel ${kind}" aria-busy="true" aria-label="불러오는 중">${Array.from({ length: n }, (_, i) =>
  `<div class="sk-row" style="--i:${i}"><i class="sk-badge"></i><span><i style="width:${[62, 48, 70, 55, 40][i % 5]}%"></i><i style="width:${[34, 42, 28, 38, 30][i % 5]}%"></i></span><i class="sk-end"></i></div>`).join("")}</div>`;

/** 숫자가 바뀌면 바뀐 글자만 아래에서 굴러 올라오게 (남은 시간 "3분 20초" → "3분 19초"는 끝자리만). 길이가 다르면 오른쪽부터 맞춤 */
export function rollText(el, text) {
  if (!el) return;
  const old = el.dataset.roll ?? el.textContent;
  if (old === text) return;
  el.dataset.roll = text;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !old) { el.textContent = text; return; }
  const pad = Math.max(0, old.length - text.length);
  el.innerHTML = [...text].map((c, i) => {
    const o = old[i + pad];
    return c !== o && /[0-9]/.test(c) ? `<i class="rd">${esc(c)}</i>` : esc(c);
  }).join("");
}

/** 처음 나타나는 목록: 줄마다 조금씩 늦게 떠오름 (class="enter" 를 한 번만 붙임) */
export function staggerIn(list) {
  if (!list || list.dataset.entered) return;
  list.dataset.entered = "1";
  [...list.children].slice(0, 14).forEach((c, i) => c.style.setProperty("--i", i));
  list.classList.add("enter");
  setTimeout(() => list.classList.remove("enter"), 1200);
}
export const sectionHead = (t, clear) => `<div class="shead"><span role="heading" aria-level="2">${esc(t)}</span>${clear ? `<button ${act(clear)}>지우기</button>` : ""}</div>`;

/** 입력칸 (글자가 바뀔 때마다 onInput, 잠깐 멈춘 뒤) */
export function bindInput(root, sel, onInput, wait = 250) {
  const inp = root.querySelector(sel);
  if (!inp) return null;
  let t = null;
  inp.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => onInput(inp.value), wait); });
  return inp;
}
