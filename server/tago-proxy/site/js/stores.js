// 주변 가게 지도 층: 소상공인시장진흥공단 상가(상권)정보 (서버 /w/pub/store, 2026-11-24 승인). 편의점·카페·음식점·약국·병원.
// 지도 가운데(약 50m 칸)에서 가까운 15곳 (서버가 300m·800m·1.5km 로 넓혀 가며 찾음). 같은 칸은 한 번만 물음
import { getJson, esc, distText } from "./core.js";
import { shopsHtml } from "./shops.js";
export { floorGroups, shopsHtml, bldgDots } from "./shops.js";

/** 서버 분류 열쇠(앱 분류 단추와 같은 카카오식 코드) → 이름·글자·색 */
export const STORE_KINDS = {
  CS2: { name: "편의점", label: "편", color: "#7b1fa2" },
  CE7: { name: "카페", label: "카", color: "#6d4c41" },
  FD6: { name: "음식점", label: "식", color: "#d84315" },
  PM9: { name: "약국", label: "약", color: "#2e7d32" },
  HP8: { name: "병원", label: "병", color: "#1565c0" },
};
export const STORE_ZOOM = 16;
const memo = new Map();
const cell = (v) => (Math.round(v * 2000) / 2000).toFixed(4);

/** 화면 가운데 근처 [kind] 가게 [{id, name, address, lat, lng, category, dist}] */
export function storesAt(kind, b) {
  if (!STORE_KINDS[kind] || !b) return Promise.resolve([]);
  const lat = cell((b.s + b.n) / 2), lng = cell((b.w + b.e) / 2), k = kind + "|" + lat + "|" + lng;
  if (!memo.has(k)) {
    if (memo.size > 300) memo.clear();
    memo.set(k, getJson("w/pub/store", { cat: kind, lat, lng })
      .then((r) => (r.places || []).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng))
        .map((x) => ({ ...x, kind, id: kind + ":" + x.lat.toFixed(5) + "," + x.lng.toFixed(5) })))
      .catch(() => { memo.delete(k); return []; }));
  }
  return memo.get(k);
}
export function storeDots(list) {
  return (list || []).map((x) => ({ id: "st:" + x.id, lat: x.lat, lng: x.lng, color: STORE_KINDS[x.kind].color, ring: "#fff", r: 8, label: STORE_KINDS[x.kind].label }));
}
const bldgMemo = new Map();
/** 같은 건물 가게 [{name, category, floor}] (서버 /w/pub/building, 건물마다 한 번) */
export function buildingStores(key) {
  if (!key) return Promise.resolve([]);
  if (!bldgMemo.has(key)) {
    if (bldgMemo.size > 200) bldgMemo.clear();
    bldgMemo.set(key, getJson("w/pub/building", { key }).then((r) => r.places || []).catch(() => { bldgMemo.delete(key); return []; }));
  }
  return bldgMemo.get(key);
}
/** 가게 카드. fill(html) 을 주면 같은 건물 가게를 받아 층별로 아래에 붙여 다시 그림 */
export function storeCard(x, fill = null) {
  const sub = [x.category || STORE_KINDS[x.kind].name, x.address].filter(Boolean).join(" · ");
  const head = `<b>${esc(x.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}`;
  const foot = `<small>소상공인시장진흥공단 상가정보${x.dist != null ? " · 지도 가운데에서 " + distText(x.dist) : ""}</small>`;
  if (fill && x.bldg) {
    buildingStores(x.bldg).then((list) => {
      const others = list.filter((s) => s.name !== x.name);
      if (!others.length) return;
      fill(`<div>${head}${foot}${shopsHtml(others, `같은 건물${x.building ? " " + x.building : ""} 가게 ${others.length}곳`)}</div>`);
    });
  }
  return `<div>${head}${foot}</div>`;
}

// ── 누른 자리의 건물 가게 (서버 /w/pub/here: 브이월드 도로명주소 건물 → 상가정보 건물 목록) ──
const hereMemo = new Map();
/** { key, building, address, places } 또는 건물 밖이면 { none: true } */
export function hereStores(lat, lng) {
  const k = (+lat).toFixed(5) + "," + (+lng).toFixed(5);
  if (!hereMemo.has(k)) {
    if (hereMemo.size > 100) hereMemo.clear();
    hereMemo.set(k, getJson("w/pub/here", { lat: (+lat).toFixed(5), lng: (+lng).toFixed(5) }).catch(() => { hereMemo.delete(k); return { none: true }; }));
  }
  return hereMemo.get(k);
}

// ── 지도 "건물 가게" 층: 건물마다 점 하나에 가게 수 (서버 /w/pub/bldgs, 0.002도 칸) ──
export const BLDG_ZOOM = 17;
const bldgsMemo = new Map();
const cell2 = (v) => (Math.round(v * 500) / 500).toFixed(3);
/** 화면에 걸친 칸(가운데부터 9칸까지)의 건물 [{bldg, name, address, lat, lng, count, top}] */
export async function buildingsAt(b) {
  if (!b) return [];
  const cells = [];
  for (let a = Math.round(b.s * 500); a <= Math.round(b.n * 500); a++) for (let o = Math.round(b.w * 500); o <= Math.round(b.e * 500); o++) cells.push([a / 500, o / 500]);
  const cla = (b.s + b.n) / 2, clo = (b.w + b.e) / 2;
  cells.sort((p, q) => Math.hypot(p[0] - cla, p[1] - clo) - Math.hypot(q[0] - cla, q[1] - clo));
  const got = await Promise.all(cells.slice(0, 9).map(([la, lo]) => {
    const k = cell2(la) + "," + cell2(lo);
    if (!bldgsMemo.has(k)) {
      if (bldgsMemo.size > 200) bldgsMemo.clear();
      bldgsMemo.set(k, getJson("w/pub/bldgs", { lat: cell2(la), lng: cell2(lo) }).then((r) => r.places || []).catch(() => { bldgsMemo.delete(k); return []; }));
    }
    return bldgsMemo.get(k);
  }));
  const seen = new Map();
  for (const x of got.flat()) if (!seen.has(x.bldg) || seen.get(x.bldg).count < x.count) seen.set(x.bldg, x);
  return [...seen.values()];
}
/** 건물 카드: 이름·주소 + 층별 가게 (받는 대로 fill) */
export function bldgCard(x, fill = null) {
  const head = `<b>${esc(x.name || x.address || "건물")}</b>${x.name && x.address ? `<small>${esc(x.address)}</small>` : ""}`;
  if (fill) buildingStores(x.bldg).then((list) => { if (list.length) fill(`<div>${head}${shopsHtml(list, `이 건물 가게 ${list.length}곳`, true)}</div>`); });
  return `<div>${head}<small>가게 ${x.count}곳${x.top && x.top.length ? ": " + esc(x.top.join(" · ")) + (x.count > x.top.length ? " 외" : "") : ""}</small></div>`;
}
