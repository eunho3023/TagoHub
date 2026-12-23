// 지도에서 고른 곳이 역이면 그 역 (app.js 주소 카드: 기차 시간표·지하철 노선 단추, 2026-12-23 사용자). 아무것도 부르지 않아 단위 시험에서 바로 읽힘
const flat = (s) => String(s || "").replace(/\([^)]*\)/g, "").replace(/\s/g, "");
/** 고른 곳 이름에 이 역 이름이 "OO역"으로 들었는지 ("서울역 1번출구", "전주역") */
export const namesStation = (place, station) => { const n = flat(station).replace(/역$/, ""); return !!n && new RegExp(`(^|[^가-힣])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}역`).test(String(place || "").replace(/\([^)]*\)/g, "").replace(/\s/g, " ")); };
/**
 * [list] {name, lat, lng} 중 고른 자리의 역 → [{x, m}] 가까운 순 [max] 곳. 이름이 그 역이면 [far] m 까지, 아니면 [near] m 안.
 * [slack]: 축소한 지도에서 아이콘을 눌렀다고 볼 거리 (amenity.js tapSlack) — 이만큼은 가장 가까운 한 곳만
 */
export function stationsAt(list, lat, lng, place, { near = 200, far = 600, max = 2, slack = 0 } = {}) {
  const cos = Math.cos((lat * Math.PI) / 180);
  return (list || []).map((x) => ({ x, m: Math.round(Math.hypot((x.lat - lat) * 110540, (x.lng - lng) * 111320 * cos)) }))
    .sort((a, b) => a.m - b.m)
    .filter((v, i) => v.m <= near || (v.m <= far && namesStation(place, v.x.name)) || (i === 0 && v.m <= slack)).slice(0, max);
}
