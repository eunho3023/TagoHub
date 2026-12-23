// 검색 결과의 기준 자리: 「내 위치 중심」(기본) / 「지도 중심」 (2026-12-23 사용자). 고른 것은 이 브라우저에 기억
import { act } from "./ui.js";
import { MapView } from "./map.js";
import { baseSpot } from "./rough.js";
import { locate } from "./geo.js";
import { policyOn } from "./newpolicy.js";

const KEY = "tagohub.searchBase";
export const baseMode = () => { try { return localStorage.getItem(KEY) === "map" ? "map" : "me"; } catch (e) { return "me"; } };
let here = null;   // 지도에 내 위치가 아직 없을 때 단추로 받은 자리
const mine = () => MapView.me() || here;
/** 가까운 순으로 세울 자리 {lat, lng, mine} (모르면 null) */
export const searchSpot = () => baseSpot(mine(), MapView.center(), baseMode());
/** 서버에 (약 1km 로 뭉뚱그려) 보낼 자리: 지도 가운데. 내 위치 중심이면 새 방침이 시행된 뒤부터 내 위치 */
export function askSpot() {
  const s = searchSpot(), c = MapView.center();
  return s && s.mine && policyOn() ? s : c ? { lat: c[0], lng: c[1] } : null;
}
/** 고르기 단추 두 개. changed(): 바뀐 뒤 다시 찾기 */
export function baseHtml(changed) {
  const m = baseMode();
  const set = (k) => async () => {
    try { localStorage.setItem(KEY, k); } catch (e) { /* 못 씀 */ }
    if (k === "me" && !mine()) here = await locate().then((p) => [p[0], p[1]]).catch((e) => { alert(e.message); return null; });
    changed();
  };
  return `<div class="basepick" role="group" aria-label="검색 기준">${[["me", "내 위치 중심"], ["map", "지도 중심"]].map(([k, l]) => `<button class="pillbtn${m === k ? " on" : ""}" aria-pressed="${m === k}" ${act(set(k))}>${l}</button>`).join("")}</div>`;
}
