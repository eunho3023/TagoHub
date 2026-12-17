// 누른 자리 건물 안 장소 (가게·학원·병원 등): 소상공인시장진흥공단 상가(상권)정보.
// 편의점·카페 등 분류 레이어와 「건물 가게」 레이어는 뺌 (2026-12-17 사용자): 위치를 누르면 건물 안 장소가 다 나옴
import { getJson } from "./core.js";
export { floorGroups, shopsHtml } from "./shops.js";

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
