// 지도에서 고른 자리 주변 편의 시설: 주유소·주차장·공중화장실·휴게소 (2026-12-17 사용자 요청).
// 예전엔 지도 탭 레이어로 켜야 보였음 → 오른쪽 클릭(꾹 누르기) 카드의 주소 아래에 가까운 순으로.
// 자료는 레이어와 같음: 주유소 오피넷(서버 /w/pub/gas), 주차장 전국주차장정보표준데이터(parking/), 화장실 공중화장실정보(amenity/toilet/), 휴게소 도로공사(ex_places.json)
import { NEARBY_KINDS, closest, box } from "./nearbytext.js";
export { NEARBY_KINDS, nearbyHtml } from "./nearbytext.js";
import { gasIn, restAll } from "./roadlayers.js";
import { parkingIn } from "./parking.js";
import { placesIn } from "./amenity.js";

/** 고른 자리 주변 {gas, park, toilet, rest} (종류마다 받는 대로 onKind(kind, found) 부름) */
export function nearbyAround(lat, lng, onKind) {
  const get = {
    gas: () => gasIn(box(lat, lng, 2)),
    park: () => parkingIn(box(lat, lng, 0.8)),
    toilet: () => placesIn("toilet", box(lat, lng, 1)),
    rest: () => restAll(),
  };
  return Promise.all(Object.entries(get).map(([kind, f]) => Promise.resolve().then(f).catch(() => []).then((list) => {
    const [, maxM, n] = NEARBY_KINDS[kind];
    onKind(kind, closest(list, lat, lng, maxM, n));
  })));
}
