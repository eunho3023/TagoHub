// 편의시설 점 (공공데이터포털 표준데이터: 공중화장실·전동휠체어 급속충전기·졸음쉼터·교통약자 이동지원센터·환승센터·자동차 정비소·버스전용차로 시작점·일방통행 시작점·횡단보도).
// 자료는 amenity/<종류>/<칸>.json (pipeline/build_amenities.mjs, 위도·경도 0.2도 칸, 적은 종류는 all.json 하나), 그리기는 topis.js 교통 층
import { parkingIn, parkingLines, okJson, joinLists } from "./parking.js";
/** 종류마다 글자·색·보이기 시작하는 확대 */
export const PLACE_KINDS = {
  toilet: { label: "화", color: "#00838f", zoom: 16 },
  wheel: { label: "휠", color: "#6a1b9a", zoom: 15 },
  drowsy: { label: "졸", color: "#ef6c00", zoom: 10 },
  mobility: { label: "약", color: "#ad1457", zoom: 10 },
  sight: { label: "관", color: "#ad1457", zoom: 10 },
  transfer: { label: "환", color: "#1565c0", zoom: 11 },
  repair: { label: "정", color: "#5d4037", zoom: 15 },
  buslane: { label: "전", color: "#0277bd", zoom: 11 },
  oneway: { label: "일", color: "#c62828", zoom: 16 },
  crosswalk: { label: "횡", color: "#455a64", zoom: 17 },
  ibk: { label: "기", color: "#0b5bab", zoom: 13 },
};
/** 레이어 고르기에 보이는 이름 (topis.js) */
export const PLACE_NAMES = { toilet: "공중화장실", wheel: "전동휠체어 충전기", drowsy: "졸음쉼터", mobility: "교통약자 이동지원센터", transfer: "환승센터", sight: "관광지·박물관",
  repair: "자동차 정비소", buslane: "버스전용차로", oneway: "일방통행", crosswalk: "횡단보도",
  ibk: "기업은행 지점" };   // ibk: 기업은행_영업점 정보조회 + 브이월드 좌표 (pipeline/build_ibk_branches.py, 2026-12-02)
/**
 * 지도 레이어 대신 지도에서 고른 곳 카드에만 보이는 종류 (2026-12-20 사용자 "휠체어나 정비소도 주소에 보여주고 레이어 지워줘").
 * 카드에는 누른 자리에서 [CARD_NEAR_M] 안의 것을 가까운 순으로 종류마다 [CARD_PER_KIND] 곳까지
 */
// 화장실·기업은행도 (2026-12-24 사용자 "화장실 주차장 이런거 지워주고 눌렀을 때 나오게"). 주차장은 parking.js 자료로 함께
// 관광지·박물관은 여는 시간·전화를 카드에 (지도 위 「관광지」 단추에서도 그대로 보임, 2026-12-30)
export const CARD_KINDS = ["drowsy", "toilet", "wheel", "repair", "mobility", "transfer", "ibk", "sight"];
export const CARD_NEAR_M = 60, CARD_PER_KIND = 3;
/** 카드에 쓰는 짧은 이름 */
export const CARD_NAMES = { park: "주차장", toilet: "화장실", ibk: "은행", wheel: "전동휠체어 충전", repair: "자동차 정비", drowsy: "졸음쉼터", mobility: "교통약자 이동지원센터", transfer: "환승센터", sight: "관광·문화" };
/** 터가 넓은 곳은 조금 더 멀리까지 (m, 2026-12-23 사용자 "졸음쉼터, 교통약자 이동지원센터, 환승센터도 주소에") */
export const CARD_FAR = { park: 80, toilet: 100, drowsy: 250, mobility: 100, transfer: 200, sight: 120 };
/** 지도 층에서 뺀 종류 (주소 카드에만 보임) */
export const CARD_ONLY = CARD_KINDS.filter((k) => k !== "sight");
/** 카드 설명: 두 줄을 이어서 (정비소 첫 줄은 주소라 뺌), 이름이 또 들어 있으면 뺌 ("대전광역시청 · 동시 2대" → "동시 2대"). 앱 Amenity.nearOf 와 같음 */
export const cardDesc = (x) => (x.kind === "repair" ? x.lines.slice(1) : x.lines).join(" · ").split(" · ").filter((s) => s && s !== x.name).join(" · ");
/** 글(HTML 로 바꾼 뒤) 속 전화번호를 누르면 걸리게 */
export const telLinks = (html) => html.replace(/(^|[^\d-])(0\d{1,3}-\d{3,4}-\d{4}|1\d{3}-\d{4})(?![\d-])/g, '$1<a href="tel:$2">$2</a>');
/** 한 종류에서 한 번에 보여 줄 수 (화면 가운데에서 가까운 것부터) */
export const PLACE_MAX = 120;
const MAX_TILES = 12;

/** 화면 범위 b 에 걸친 칸 이름들, 가운데 칸부터 */
export function placeTilesIn(b) {
  const cla = (b.s + b.n) / 2 * 5, clo = (b.w + b.e) / 2 * 5;
  const out = [];
  for (let a = Math.floor(b.s * 5); a <= Math.floor(b.n * 5); a++)
    for (let o = Math.floor(b.w * 5); o <= Math.floor(b.e * 5); o++) out.push([`${a}_${o}`, Math.hypot(a + 0.5 - cla, o + 0.5 - clo)]);
  return out.sort((x, y) => x[1] - y[1]).map((x) => x[0]);
}

/** 칸 자료 [[이름, 위도, 경도, 첫째 줄, 둘째 줄]] → {id, kind, name, lat, lng, lines} */
export function placeList(kind, tile, rows) {
  return (Array.isArray(rows) ? rows : []).map(([name, lat, lng, a, b], i) => ({
    id: `${kind}:${tile}:${i}`, kind, name, lat, lng, lines: [a, b].filter(Boolean),
  }));
}

/** 점 (글자 하나). 화면 범위 b 안, 가운데에서 가까운 순 */
export function placeDots(list, b, max = PLACE_MAX) {
  if (!b) return [];
  const cla = (b.s + b.n) / 2, clo = (b.w + b.e) / 2;
  return list.filter((x) => x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e)
    .map((x) => [x, Math.hypot(x.lat - cla, (x.lng - clo) * 0.8)]).sort((p, q) => p[1] - q[1]).slice(0, max)
    .map(([x]) => ({ id: "pl:" + x.id, lat: x.lat, lng: x.lng, color: PLACE_KINDS[x.kind].color, ring: "#fff", r: 8, label: PLACE_KINDS[x.kind].label }));
}

const refs = {};
/** 그 종류 자료에 든 가장 늦은 날짜 (목록을 받은 뒤에, 모르면 "") */
export const placeRef = (kind) => refs[kind] || "";
const indexP = new Map();
const tileP = new Map();
/** 화면 범위 b 의 한 종류 (있는 칸만 받음, 받은 칸은 기억). 못 받은 칸이 있으면 목록에 failed */
export async function placesIn(kind, b) {
  if (!indexP.has(kind)) indexP.set(kind, fetch(`amenity/${kind}/index.json`).then(okJson).catch(() => { indexP.delete(kind); return null; }));
  const index = await indexP.get(kind);
  if (!index) return joinLists([null]);
  refs[kind] = index.ref || "";
  const have = index.tiles || [];
  const want = have.includes("all") ? ["all"] : placeTilesIn(b).filter((t) => have.includes(t)).slice(0, MAX_TILES);
  const lists = await Promise.all(want.map((t) => {
    const key = `${kind}/${t}`;
    if (!tileP.has(key)) tileP.set(key, fetch(`amenity/${key}.json`).then(okJson).then((rows) => placeList(kind, t, rows)).catch(() => { tileP.delete(key); return null; }));
    return tileP.get(key);
  }));
  return joinLists(lists);
}

/**
 * 지도에서 아이콘을 눌렀다고 볼 거리(m): 아이콘 반쪽 크기 22px. 축소하면 아이콘을 바로 눌러도 실제 거리는 수백 m 라
 * 지하철역이 카드에 안 나왔음 (2026-12-23 사용자). 3km 까지만
 */
export const tapSlack = (mPerPx) => (mPerPx > 0 ? Math.min(3000, mPerPx * 22) : 0);
/** [list] 중 (lat, lng) 에서 [maxM] 안, 종류마다 가까운 [per] 곳 → [{kind, name, lines, m}] (가까운 순) */
export function nearOf(list, lat, lng, maxM = CARD_NEAR_M, per = CARD_PER_KIND) {
  const cos = Math.cos((lat * Math.PI) / 180), count = {};
  return (list || []).map((x) => ({ x, m: Math.round(Math.hypot((x.lat - lat) * 110540, (x.lng - lng) * 111320 * cos)) }))
    .filter((v) => v.m <= Math.max(maxM, CARD_FAR[v.x.kind] || 0)).sort((a, b) => a.m - b.m)
    .filter((v) => (count[v.x.kind] = (count[v.x.kind] || 0) + 1) <= per)
    .map(({ x, m }) => ({ kind: x.kind, name: x.name, lines: x.lines, lat: x.lat, lng: x.lng, m }));
}
/** 지도에서 고른 곳 둘레의 카드 종류 (화장실·주차장·졸음쉼터·전동휠체어 충전기·정비소 등) */
export async function cardPlacesNear(lat, lng) {
  const d = Math.max(CARD_NEAR_M, ...Object.values(CARD_FAR)) / 110540, b = { s: lat - d, n: lat + d, w: lng - d * 1.3, e: lng + d * 1.3 };
  const lists = await Promise.all(CARD_KINDS.map((k) => placesIn(k, b).catch(() => [])));
  const parks = (await parkingIn(b).catch(() => [])).map((x) => ({ kind: "park", name: x.name, lat: x.lat, lng: x.lng, lines: [parkingLines(x).join(" · ")] }));
  return nearOf([...lists.flat(), ...parks], lat, lng);
}
/**
 * 지도에서 고른 곳이 휴게소면 그 휴게소 (없으면 null). 2026-12-22 사용자 "주소 누를 때 휴게소 주소 뜨면 나오게".
 * 이름에 휴게소·주유소가 있으면 넓은 터 어디를 눌러도 되게 400m, 주소만 나오면 180m 안. 상행·하행이 마주 보면 이름의 방향, 없으면 가까운 쪽
 */
export function restNear(list, lat, lng, name = "") {
  const cos = Math.cos((lat * Math.PI) / 180), max = /휴게소|주유소|충전소/.test(name) ? 400 : 180;
  const near = (list || []).map((x) => ({ x, m: Math.hypot((x.lat - lat) * 110540, (x.lng - lng) * 111320 * cos) })).filter((v) => v.m <= max).sort((a, b) => a.m - b.m);
  const way = near.find((v) => { const d = /\(([^)]+)\)/.exec(v.x.name); return d && name.includes(d[1]); });
  return (way || near[0])?.x || null;
}
/** 이름 자리에 주소만 있는지 ("정안면 논산천안고속도로 57", "용전리 산 56-20", "광주대구고속도로 51 (화정동)") */
export const addressOnly = (name) => /^지도에서 고른 곳$|(읍|면|동|리|로|길|가|산) ?\d[\d-]*(번지)?( ?\([^)]*\))?$/.test(String(name || "").trim());
/**
 * 고른 곳이 고속도로 휴게소·졸음쉼터([list]) 자리면 그곳 (없으면 null). 길찾기가 고속도로로 들어가게 하고, 주소뿐이면 이름으로도 씀.
 * 브이월드는 휴게소 넷 중 셋을 이름 없이 주소로만 줘서, 이름만 보면 옆 국도로 안내했음 (2026-12-25 정안휴게소).
 * 휴게소·주유소 이름이거나 고속도로 주소면 restNear 만큼, 주소뿐이면 150m, 다른 이름(내 위치·가게)이면 100m
 */
export function roadsideStop(list, p) {
  const name = p.name || "", x = restNear(list, p.lat, p.lng, name);
  if (!x) return null;
  const m = Math.hypot((x.lat - p.lat) * 110540, (x.lng - p.lng) * 111320 * Math.cos((p.lat * Math.PI) / 180));
  const max = /휴게/.test(name) ? 400 : /주유소|충전소/.test(name) || /고속도로 ?\d/.test(name + "|" + (p.address || "")) ? 180 : addressOnly(name) ? 150 : 100;
  return m <= max ? x : null;
}
