// 지도 위 분류 단추 (네이버·카카오 지도처럼): 음식점·카페·편의점·주유소·주차장 + 「⋯」 안에 약국·병원·은행·공중화장실·휴게소 (2026-12-17 사용자).
// 하나를 누르면 지금 보는 지도에 그 분류만 점으로, 다시 누르면 끔. 예전엔 지도 탭 레이어였음 → 레이어 목록에서 뺌.
// 열쇠는 topis.js 레이어 열쇠와 같아서 불러오기·점·카드는 레이어 코드를 그대로 씀. core.js 를 부르지 않아 단위 시험에서 바로 읽힘

/** [열쇠, 이름, 점 글자, 색, 필요한 확대] — 앞 [CHIP_MAIN] 개는 줄에 바로, 나머지는 「⋯」 안 */
export const CHIPS = [
  ["st:FD6", "음식점", "식", "#d84315", 16],
  ["st:CE7", "카페", "카", "#6d4c41", 16],
  ["st:CS2", "편의점", "편", "#7b1fa2", 16],
  ["gas", "주유소", "주", "#E65100", 14],
  ["park", "주차장", "P", "#1565c0", 16],
  ["st:PM9", "약국", "약", "#2e7d32", 16],
  ["st:HP8", "병원", "병", "#1565c0", 16],
  ["st:BK9", "은행", "은", "#00695c", 16],
  ["pl:toilet", "공중화장실", "화", "#00838f", 16],
  ["pl:sight", "관광지·박물관", "관", "#ad1457", 10],   // 표준데이터 관광지 + 박물관·미술관 (2026-12-30)
  ["rest", "고속도로 휴게소", "휴", "#2E7D32", 9],
];
export const CHIP_MAIN = 5;
/** 단추로 켜는 열쇠 (지도 탭 레이어 목록에서 뺌, 예전에 켜 둔 저장값도 무시) */
export const CHIP_KEYS = new Set(CHIPS.map((c) => c[0]));

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const chipBtn = ([k, name, label, color], on) =>
  `<button type="button" class="chip ${on ? "on" : ""}" data-chip="${k}"><i style="background:${color}">${esc(label)}</i>${esc(name)}</button>`;

/** 단추 줄 HTML: 앞 몇 개 + 「⋯」, [open] 이면 나머지 칸. 「⋯」 안 것이 켜져 있으면 줄 맨 앞에 (좁은 지도에서도 보이게) */
export function chipsHtml(active, open) {
  const main = CHIPS.slice(0, CHIP_MAIN), more = CHIPS.slice(CHIP_MAIN);
  const extra = more.find((c) => c[0] === active);
  // 「⋯」는 줄 끝에 고정 (지도가 좁으면 앞 단추들만 옆으로 밀어 봄)
  return `<div class="chiprow"><div class="chipscroll">${extra ? chipBtn(extra, true) : ""}${main.map((c) => chipBtn(c, c[0] === active)).join("")}</div>` +
    `<button type="button" class="chip more ${open ? "on" : ""}" data-more="1" aria-label="분류 더 보기">⋯</button></div>` +
    (open ? `<div class="chipmore">${more.map((c) => chipBtn(c, c[0] === active)).join("")}</div>` : "");
}
/** 열쇠 → 필요한 확대 (모르면 0) */
export const chipZoom = (k) => (CHIPS.find((c) => c[0] === k) || [])[4] || 0;

export const chipName = (k) => (CHIPS.find((c) => c[0] === k) || [])[1] || "";
/** 단추 결과 목록에 띄울 수 (지도 가운데에서 가까운 순) · 지도에 이름표를 붙일 수 */
export const CHIP_LIST_MAX = 45, CHIP_LABEL_MAX = 15;

// 지도 위 분류 단추 검색 결과 (카카오·네이버 지도처럼 왼쪽 목록 + 지도 점, 2026-12-17 사용자).
// topis.js 가 채우고(set·close), home.js 가 목록으로 그리고(on), app.js 가 목록에서 고른 점의 카드를 엶(open)
const subs = new Set();
export const ChipResults = {
  /** { key, name, items: [{ id 점 id, name, sub, lat, lng, dist }], far 확대가 모자람, state "wait" 찾는 중·"ok" 다 받음·"fail" 받지 못함 } 또는 null(꺼짐) */
  now: null,
  set(v) { this.now = v; subs.forEach((f) => f(v)); },
  on(f) { subs.add(f); return () => subs.delete(f); },
  close: () => {},
  open: () => {},
  retry: () => {},
};
/** 결과 목록 위 한 줄 (앱 MapChipSheet 와 같은 뜻). 못 받은 것을 "없어요"로 말하지 않음 (2026-12-31) */
export function chipNote(c) {
  if (c.far) return "지도를 조금 더 확대하면 보여요";
  if (c.state === "fail") return c.items.length ? `일부를 받지 못했어요 · 받은 ${c.items.length}곳만 보여요` : "받지 못했어요";
  if (c.items.length) return `지금 보는 지도 안 ${c.items.length}곳 · 지도 가운데에서 가까운 순 · 지도를 옮기면 그 자리에서 다시 찾아요`;
  return c.state === "ok" ? "이 지도 안에서는 찾지 못했어요. 지도를 옮기거나 넓혀 보세요" : "이 지도 안에서 찾는 중이에요";
}

// 검색 결과 지도 핀 (home.js 검색 결과 탭 → app.js 지도). 핀 id 는 "sp:" 로 시작, 누르면 pick(d)
const pinSubs = new Set();
export const SearchPins = {
  dots: [],
  pick: () => {},
  set(dots, pick) { this.dots = dots || []; if (pick) this.pick = pick; pinSubs.forEach((f) => f()); },
  on(f) { pinSubs.add(f); return () => pinSubs.delete(f); },
};
