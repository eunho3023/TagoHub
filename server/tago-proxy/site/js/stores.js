// 상가정보(소상공인시장진흥공단): 누른 자리 건물 안 장소(가게·학원·병원 등)와, 지도 위 분류 단추(음식점·카페·편의점·약국·병원)의 점.
// 분류는 레이어가 아니라 지도 위 단추로 하나씩 켬 (2026-12-17 사용자, chips.js). 서버 /w/pub/store 는 지도 가운데에서 가까운 곳
import { getJson, esc, distText } from "./core.js";
import { shopsHtml } from "./shops.js";
import { rough, cellStores, meters, CELL_FULL } from "./rough.js";
export { floorGroups, shopsHtml } from "./shops.js";

/** 서버 분류 열쇠(앱 분류 단추와 같은 코드) → 이름·글자·색 */
export const STORE_KINDS = {
  CS2: { name: "편의점", label: "편", color: "#7b1fa2" },
  CE7: { name: "카페", label: "카", color: "#6d4c41" },
  FD6: { name: "음식점", label: "식", color: "#d84315" },
  PM9: { name: "약국", label: "약", color: "#2e7d32" },
  HP8: { name: "병원", label: "병", color: "#1565c0" },
  BK9: { name: "은행", label: "은", color: "#00695c" },
};
export const STORE_ZOOM = 16;
const memo = new Map();
const SHOW = 150;
const ask = (kind, p, all) => getJson("w/pub/store", { cat: kind, lat: p.lat.toFixed(4), lng: p.lng.toFixed(4), n: all ? "all" : CELL_FULL }).then((r) => r.places || []);

/** 화면 가운데 근처 [kind] 가게 [{id, name, address, lat, lng, category, dist}]. 못 받았으면 빈 목록에 failed */
export function storesAt(kind, b) {
  if (!STORE_KINDS[kind] || !b) return Promise.resolve([]);
  const at = { lat: (b.s + b.n) / 2, lng: (b.w + b.e) / 2 }, c = rough(at), k = kind + "|" + c.lat + "|" + c.lng;
  if (!memo.has(k)) {
    if (memo.size > 300) memo.clear();
    memo.set(k, cellStores(kind, c, ask)
      .then(({ list, whole }) => {
        if (!whole) memo.delete(k);
        const seen = new Set();
        return list.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng))
          .map((x) => ({ ...x, kind, id: kind + ":" + x.lat.toFixed(5) + "," + x.lng.toFixed(5) }))
          .filter((x) => !seen.has(x.id + x.name) && seen.add(x.id + x.name));
      })
      .catch(() => { memo.delete(k); return null; }));
  }
  // 거리는 받은 뒤 기기 안에서: 지도 가운데에서 가까운 150곳
  return memo.get(k).then((l) => (l ? l.map((x) => ({ ...x, dist: Math.round(meters(at.lat, at.lng, x.lat, x.lng)) })).sort((x, y) => x.dist - y.dist).slice(0, SHOW) : Object.assign([], { failed: true })));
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
/** 출발·경유·도착 단추를 붙이는 점: 가게(st)·주차장·편의시설·주유소·휴게소·공영자전거·전기차 충전소 */
export const GO_CARDS = /^(st|park|pl|gas|rest|bike):/;
/** 카드 글(html) 맨 앞 굵은 이름. 없으면 "지도에서 고른 곳" */
export function cardName(html) {
  const t = (/<b>([^<]*)<\/b>/.exec(html || "")?.[1] || "").trim();
  return t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&") || "지도에서 고른 곳";
}
/** 가게 카드. fill(html) 을 주면 같은 건물 가게를 받아 층별로 아래에 붙여 다시 그림 */
export function storeCard(x, fill = null) {
  const sub = [x.category || STORE_KINDS[x.kind].name, x.address].filter(Boolean).join(" · ");
  const head = `<b>${esc(x.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}`;
  const foot = `<small>${x.kind === "BK9" ? "브이월드(국토교통부) 장소" : "소상공인시장진흥공단 상가정보"}${x.dist != null ? " · 지도 가운데에서 " + distText(x.dist) : ""}</small>`;
  if (fill && x.bldg) {
    buildingStores(x.bldg).then((list) => {
      const others = list.filter((s) => s.name !== x.name);
      if (!others.length) return;
      fill(`<div>${head}${foot}${shopsHtml(others, `같은 건물${x.building ? " " + x.building : ""} 입주 ${others.length}곳`)}</div>`);
    });
  }
  return `<div>${head}${foot}</div>`;
}

// ── 누른 자리 건물 안 장소 (서버 /w/pub/here: 브이월드 도로명주소 건물 → 상가정보 건물 목록) ──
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
