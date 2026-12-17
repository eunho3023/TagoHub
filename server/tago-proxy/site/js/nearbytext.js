// 지도에서 고른 자리 주변 편의 시설 글 (nearby.js 가 씀). core.js 를 부르지 않아 단위 시험에서 바로 읽힘 (shops.js 와 같은 까닭)
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** 두 점 사이 거리(m) (core.js meters 와 같은 식) */
export function meters(la1, lo1, la2, lo2) {
  const R = 6371000, r = Math.PI / 180, dla = (la2 - la1) * r, dlo = (lo2 - lo1) * r;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dlo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const distText = (m) => (m >= 1000 ? (Math.round(m / 100) / 10 + "km").replace(".0km", "km") : Math.round(m / 10) * 10 + "m");

/** 지도 탭 레이어에서 빼고 지도 오른쪽 클릭 카드(주변 시설)로 옮긴 것 (topis.js 가 거름) */
export const MOVED_TO_PICK = new Set(["gas", "park", "rest", "pl:toilet"]);

/** 종류: [이름, 찾는 거리(m), 보여 줄 수] */
export const NEARBY_KINDS = { gas: ["주유소", 2000, 5], park: ["주차장", 800, 5], toilet: ["공중화장실", 1000, 5], rest: ["고속도로 휴게소", 20000, 3] };

/** (lat, lng) 둘레 [km] 상자 */
export const box = (lat, lng, km) => { const d = km / 111, e = d / Math.cos((lat * Math.PI) / 180); return { s: lat - d, n: lat + d, w: lng - e, e: lng + e }; };

/** 목록 → 가까운 순 [{x, m}] (찾는 거리 안, 보여 줄 수까지) */
export function closest(list, lat, lng, maxM, n) {
  return (list || []).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng))
    .map((x) => ({ x, m: meters(lat, lng, x.lat, x.lng) })).filter((v) => v.m <= maxM)
    .sort((a, b) => a.m - b.m).slice(0, n);
}

/** 한 줄 설명 (이름 뒤) */
export function nearbyLine(kind, x) {
  const won = (v) => Number(v).toLocaleString("ko-KR") + "원";
  if (kind === "gas") return [x.brand, x.price ? "휘발유 " + won(x.price) : null];
  if (kind === "park") return [x.kind, x.spaces > 0 ? x.spaces + "면" : null, x.fee];
  if (kind === "toilet") return [(x.lines || [])[0]];
  if (kind === "rest") return [x.route];
  return [];
}

/** 펼침 상자 하나 ("주변 주유소 3곳"). 없으면 "" */
export function nearbyHtml(kind, found) {
  if (!found || !found.length) return "";
  const [name] = NEARBY_KINDS[kind];
  const rows = found.map(({ x, m }) => `<div class="shopfl"><b>${esc(distText(m))}</b><span>${esc(x.name || name)}${nearbyLine(kind, x).filter(Boolean).map((t) => ` <i>${esc(t)}</i>`).join("")}</span></div>`).join("");
  return `<details class="shops"><summary>주변 ${esc(name)} ${found.length}곳</summary>${rows}</details>`;
}
