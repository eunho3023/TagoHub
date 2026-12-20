// 공공 장소 검색(브이월드, /w/pub/place)이 답을 못 할 때(점검·HTTP 520 등, 2026-12-18 사용자 "브이월드 장소 검색 오류도 고쳐줘")
// 이 사이트가 가진 공공 자료로 찾음: 지하철역(data/files/subway_stations.tsv, 국가철도공단·각 운영기관 역 정보)과
// 버스 정류장(data/names, 국토교통부 TAGO 정류장). 가게·건물은 찾지 못함 (브이월드가 돌아오면 다시 그쪽으로)
// (자료 받기는 places.js fallbackPlaces, 여기는 고르기만: 시험에서 바로 부르게)

export const placeKey = (s) => String(s || "").replace(/\s+/g, "").replace(/역$/, "");
const dist2 = (a, b) => (a.lat - b.lat) ** 2 + ((a.lng - b.lng) * 0.8) ** 2;

/** 지도 범위 검색(「현 지도에서 검색」): 가운데(near)에서 km 안의 곳만 */
export function withinKm(list, near, km) {
  if (!near || !(km > 0)) return list;
  const cos = Math.cos((near.lat * Math.PI) / 180);
  return list.filter((p) => Math.hypot((p.lat - near.lat) * 110.54, (p.lng - near.lng) * 111.32 * cos) <= km);
}

/** 역 묶음([{name, lat, lng, lines}])·정류장([{name, lat, lng}])에서 검색어에 맞는 곳 → 장소 모양 (역 먼저, 꼭 맞는 이름 먼저, 가까운 순) */
export function localPlaces(q, groups, stops, near, limit = 15) {
  const k = placeKey(q);
  if (!k) return [];
  const rank = (name) => { const n = placeKey(name); return n === k ? 0 : n.startsWith(k) ? 1 : n.includes(k) ? 2 : -1; };
  const byNear = (a, b) => (near ? dist2(a, near) - dist2(b, near) : 0);
  const st = groups.map((g) => ({ g, r: rank(g.name) })).filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || byNear(a.g, b.g)).slice(0, 8)
    .map(({ g }) => ({ name: /역$/.test(g.name) ? g.name : g.name + "역", address: (g.lines || []).join(" · "), lat: g.lat, lng: g.lng, category: "지하철역" }));
  const bs = stops.map((s) => ({ s, r: rank(s.name) })).filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || byNear(a.s, b.s)).slice(0, limit)
    .map(({ s }) => ({ name: s.name, address: "버스 정류장" + (s.no ? " " + s.no : ""), lat: s.lat, lng: s.lng, category: "버스정류장" }));
  return [...st, ...bs].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)).slice(0, limit);
}
