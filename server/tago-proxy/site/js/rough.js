// 위치를 서버로 보내기 전에 뭉뚱그림: 정확한 자리는 기기 밖으로 내보내지 않고, 가까운 순서와 거리는 받은 뒤 기기 안에서 계산 (2026-12-22 사용자 요청).
// 앱 data/RoughSpot.kt 와 같은 규칙

export const meters = (a, o, b, p) => Math.hypot((b - a) * 110540, (p - o) * 111320 * Math.cos((a * Math.PI) / 180));

/** 약 1km 칸 (0.01도) {lat, lng}. 자리를 모르면 null */
export function rough(p) {
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: +p.lat.toFixed(2), lng: +p.lng.toFixed(2) } : null;
}

/** 「현 지도에서 검색」: 지도 가운데를 약 100m 단위로, 반경(km)은 그만큼 넓혀서 (받은 뒤 원래 반경으로 거름) */
export function roughRange(p, km) {
  return { lat: +p.lat.toFixed(3), lng: +p.lng.toFixed(3), r: Math.min(20, Number(km) + 0.1).toFixed(1) };
}

/** 1km 칸을 아홉으로 나눈 자리 (서로 약 350m, 자리마다 둘레 300m 를 받으면 칸을 다 덮음). 칸이 같으면 늘 같은 자리라 정확한 위치가 드러나지 않음 */
export function cellSpots(c) {
  const out = [];
  for (const a of [-0.0035, 0, 0.0035]) for (const o of [-0.0035, 0, 0.0035]) out.push({ lat: +(c.lat + a).toFixed(4), lng: +(c.lng + o).toFixed(4) });
  return out;
}

export const CELL_FULL = 45;
/**
 * 약 1km 칸 하나의 가게. 칸 가운데에서 45곳이 안 차면 둘레 1.5km 가 다 온 것이고, 차면(도심) 칸을 아홉으로 나눠 자리마다 300m 안을 모두 받음 (3곳씩). get(종류, 자리, 전부인지) → 가게 목록
 * 지도 가운데(내 위치를 따라갈 땐 GPS)를 그대로 보내지 않으려고 칸 단위로 (2026-12-22)
 */
export async function cellStores(kind, c, get) {
  const out = await get(kind, c);
  // 은행은 서버가 늘 1.5km 를 통째로 봄
  if (out.length < CELL_FULL || kind === "BK9") return { list: out, whole: true };
  let whole = true;
  const spots = cellSpots(c), list = [...out];
  for (let i = 0; i < spots.length; i += 3)
    for (const l of await Promise.all(spots.slice(i, i + 3).map((p) => get(kind, p, true).catch(() => { whole = false; return []; })))) list.push(...l);
  return { list, whole };
}

/**
 * 검색 결과를 가까운 순으로 세울 자리 {lat, lng, mine}: 내 위치가 보이는 지도 안이거나 지도 가운데에서 20km 안이면 내 위치(mine), 다른 도시를 보고 있으면 지도 가운데.
 * 지도를 멀리 두고 찾으면 바로 앞 정류장도 37km 로 나왔음 (2026-12-23). me·c: [위도, 경도], b: {s, w, n, e}. 둘 다 모르면 null
 */
export function baseSpot(me, c, b) {
  const seen = me && b && me[0] >= b.s && me[0] <= b.n && me[1] >= b.w && me[1] <= b.e;
  if (me && (!c || seen || meters(me[0], me[1], c[0], c[1]) < 20000)) return { lat: me[0], lng: me[1], mine: true };
  return c ? { lat: c[0], lng: c[1], mine: false } : null;
}

const TRANSIT = /철도|지하철|승강장|정류장|터미널|공항|여객선|항만|역사/;
/** 장소 검색 결과를 정확한 자리에서 다시 줄 세움. 차례 규칙은 서버 vworldPlaces 와 같음: 이름이 꼭 맞음 → 20km 안 → 검색어로 시작 → 나머지, 그 안에서 가까운 순 */
export function sortPlaces(list, query, at) {
  if (!at) return list;
  const q = String(query || "").replace(/\s+/g, "");
  return list.map((p, i) => {
    const d = meters(at.lat, at.lng, p.lat, p.lng), n = String(p.name).replace(/\s+/g, "");
    return { p, i, d, r: (n === q ? 0 : d <= 20000 ? 1 : n.startsWith(q) ? 2 : 3) * 2 + (TRANSIT.test(p.category || "") ? 0 : 1) };
  }).sort((x, y) => x.r - y.r || x.d - y.d || x.i - y.i).map((x) => x.p);
}
