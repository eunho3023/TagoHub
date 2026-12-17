// 건물 가게 층별 목록·건물 점 (stores.js 가 씀). core.js 를 부르지 않아 단위 시험에서 바로 읽힘
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** 상가정보 층 값 → 차례 수 (지하는 음수, 모르면 null): "B1"·"지하1"·"지1"·"-1" → -1, "2"·"2층" → 2 */
export function floorOrder(f) {
  const t = String(f ?? "").replace(/\s|층/g, "");
  if (!t) return null;
  const m = /^(B|지하|지|-)(\d+)$/i.exec(t);
  if (m) return -(+m[2] || 1);
  return /^\d+$/.test(t) ? +t : null;
}
/** 층 이름: -1 → "지하 1층", 0 → "지상", 2 → "2층", null → "층 정보 없음" */
export const floorName = (n) => (n == null ? "층 정보 없음" : n < 0 ? `지하 ${-n}층` : n === 0 ? "지상" : n + "층");

/** 가게 목록 → 층별 [[층 이름, [가게]]] (지하부터 위로, 층 모르는 가게는 맨 뒤) */
export function floorGroups(list) {
  const by = new Map();
  for (const s of list || []) {
    const n = floorOrder(s.floor);
    if (!by.has(n)) by.set(n, []);
    by.get(n).push(s);
  }
  return [...by.entries()].sort(([a], [b]) => (a == null) - (b == null) || a - b).map(([n, v]) => [floorName(n), v]);
}
/** 층별 가게 목록 HTML (펼침 상자). 가게가 많으면 층마다 30곳까지 */
export function shopsHtml(list, title, open = false) {
  if (!list || !list.length) return "";
  // at: 상가정보에 없는 그 주소의 기관·시설 (브이월드 장소, 서버 /w/pub/here). 층을 몰라 맨 위에 따로
  const at = list.filter((x) => x.at), shops = list.filter((x) => !x.at);
  const row = (fl, v) => `<div class="shopfl"><b>${esc(fl)}</b><span>${v.slice(0, 30).map((x) => esc(x.name) + (x.category ? ` <i>${esc(x.category)}</i>` : "")).join(" · ")}${v.length > 30 ? ` 외 ${v.length - 30}곳` : ""}</span></div>`;
  const src = [shops.length ? "소상공인시장진흥공단 상가정보" : null, at.length ? "브이월드" : null].filter(Boolean).join(" · ");
  return `<details class="shops"${open ? " open" : ""}><summary>${esc(title)}</summary>${at.length ? row("기관·시설", at) : ""}${floorGroups(shops).map(([fl, v]) => row(fl, v)).join("")}<small>${src}</small></details>`;
}
