// 공공기관 위치 자료 (/w/pub/...): 카카오 대신 쓰는 장소·주소·주유소 (2026-11-23, 11월 30일부터 웹·앱이 이쪽으로)
// - 장소 이름 검색: 브이월드(국토교통부) 검색. 띄어 쓴 검색어를 못 찾으면 붙여서·나눠서 브이월드에 다시 (2026-12-01부터 카카오 예비 없음)
// - 주소 → 좌표, 좌표 → 주소·법정동: 브이월드 검색·지오코더
// - 주유소: 오피넷(한국석유공사) 반경 검색 (좌표가 KATEC 이라 바꿔서 주고받음)
// - 주변 편의점·카페·음식점·약국·병원: 소상공인시장진흥공단 상가(상권)정보 반경 검색 (2026-11-24부터, 은행은 상가정보에 없어 브이월드 장소로, 2026-12-22)
// 결과는 웹·앱이 같이 쓰는 모양으로 정리해 돌려주고 Cloudflare 임시 저장에 둠. 요청한 사람은 함께 저장하지 않음

import { encodeKey, safeError } from "./proxy.js";
import { noteUse } from "./usage.js";
import { MOVED } from "./moved.js";

const VWORLD = "https://api.vworld.kr/req/";
const OPINET = "https://www.opinet.co.kr/api/aroundAll.do";
const SDSC = "https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius";
const SDSC_ZONE = "https://apis.data.go.kr/B553077/api/open/sdsc2/storeZoneInRadius";
const SDSC_BLDG = "https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInBuilding";
// 통계청 SGIS (국가데이터처, 옛 sgisapi.kostat.go.kr): 브이월드가 안 될 때 좌표 → 주소 (2026-12-17)
const SGIS = "https://sgisapi.mods.go.kr/OpenAPI3/";
const COORD = /^-?\d{1,3}(\.\d{1,17})?$/;
const HEADERS = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" };

// ── KATEC(TM128) ↔ 위도·경도 (오피넷 좌표) ──
// KATEC: Bessel 타원체, 원점 북위 38°·동경 128°, 축척 0.9999, 원점 값 (400000, 600000)
// 측지계 바꾸기는 proj4 의 KATEC 값 (+towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43, position vector)
const BESSEL = { a: 6377397.155, f: 1 / 299.1528128 };
const WGS84 = { a: 6378137, f: 1 / 298.257223563 };
const TOWGS = [-115.8, 474.99, 674.11, 1.16, -2.31, -1.63, 6.43];
const LAT0 = 38, LON0 = 128, K0 = 0.9999, FE = 400000, FN = 600000;
const RAD = Math.PI / 180, SEC = RAD / 3600;

function toXyz(lat, lon, { a, f }) {
  const e2 = f * (2 - f), p = lat * RAD, l = lon * RAD, n = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  return [n * Math.cos(p) * Math.cos(l), n * Math.cos(p) * Math.sin(l), n * (1 - e2) * Math.sin(p)];
}
function fromXyz([x, y, z], { a, f }) {
  const e2 = f * (2 - f), lon = Math.atan2(y, x), r = Math.hypot(x, y);
  let lat = Math.atan2(z, r * (1 - e2));
  for (let i = 0; i < 6; i++) { const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2); lat = Math.atan2(z + e2 * n * Math.sin(lat), r); }
  return [lat / RAD, lon / RAD];
}
/** Bessel → WGS84 (dir 1) 또는 거꾸로 (dir -1) */
function helmert([x, y, z], dir) {
  const [dx, dy, dz] = TOWGS.slice(0, 3).map((v) => v * dir);
  const [rx, ry, rz] = TOWGS.slice(3, 6).map((v) => v * SEC * dir);
  const s = 1 + (TOWGS[6] * 1e-6) * dir;
  if (dir > 0) return [dx + s * (x - rz * y + ry * z), dy + s * (rz * x + y - rx * z), dz + s * (-ry * x + rx * y + z)];
  const [u, v, w] = [x + dx, y + dy, z + dz];
  return [s * (u - rz * v + ry * w), s * (rz * u + v - rx * w), s * (-ry * u + rx * v + w)];
}
function meridian(p, a, e2) {
  const e4 = e2 * e2, e6 = e4 * e2;
  return a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * p - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * p)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * p) - (35 * e6 / 3072) * Math.sin(6 * p));
}
/** 위도·경도(WGS84) → KATEC [x, y] (m) */
export function toKatec(lat, lng) {
  const [bl, bo] = fromXyz(helmert(toXyz(lat, lng, WGS84), -1), BESSEL);
  const { a, f } = BESSEL, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const p = bl * RAD, n = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2), t = Math.tan(p) ** 2, c = ep2 * Math.cos(p) ** 2;
  const A = (bo - LON0) * RAD * Math.cos(p), m = meridian(p, a, e2), m0 = meridian(LAT0 * RAD, a, e2);
  const x = FE + K0 * n * (A + (1 - t + c) * A ** 3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * ep2) * A ** 5 / 120);
  const y = FN + K0 * (m - m0 + n * Math.tan(p) * (A * A / 2 + (5 - t + 9 * c + 4 * c * c) * A ** 4 / 24 + (61 - 58 * t + t * t + 600 * c - 330 * ep2) * A ** 6 / 720));
  return [x, y];
}
/** KATEC [x, y] → 위도·경도(WGS84) */
export function fromKatec(x, y) {
  const { a, f } = BESSEL, e2 = f * (2 - f), ep2 = e2 / (1 - e2), e4 = e2 * e2, e6 = e4 * e2;
  const m = meridian(LAT0 * RAD, a, e2) + (y - FN) / K0;
  const mu = m / (a * (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256)), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const n1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2), t1 = Math.tan(p1) ** 2, c1 = ep2 * Math.cos(p1) ** 2;
  const r1 = a * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5, d = (x - FE) / (n1 * K0);
  const lat = p1 - (n1 * Math.tan(p1) / r1) * (d * d / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4 / 24
    + (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6 / 720);
  const lon = LON0 * RAD + (d - (1 + 2 * t1 + c1) * d ** 3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5 / 120) / Math.cos(p1);
  return fromXyz(helmert(toXyz(lat / RAD, lon / RAD, BESSEL), 1), WGS84);
}

// ── 응답 정리 ──
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const meters = (a, b, c, d) => Math.hypot((a - c) * 111000, (b - d) * 111000 * Math.cos(a * RAD));
const TRANSIT = /철도|지하철|버스터미널|터미널|공항|여객선|항만|역사/;

/** 브이월드 응답의 결과 목록 (없거나 오류면 []) */
function vwItems(body) {
  const r = body && body.response;
  if (!r || r.status !== "OK") return [];
  return (r.result && r.result.items) || [];
}

/** 장소 자체가 아니라 그 자리에 딸린 시설로 적힌 분류 */
const SIDE_CAT = /충전소|정류장|진출입시설/;
/** 이름 견주기: 띄어쓰기·기호 빼고 ("스타벅스전주만성DT점" = "스타벅스 전주만성DT점") */
const plainName = (s) => String(s || "").replace(/[\s()[\]·.,_\-]/g, "").toLowerCase();

/**
 * 브이월드 장소 검색 결과 → [{name, address, lat, lng, category}].
 * 같은 이름·자리(같은 주소나 30m 안, 충전소·정류장처럼 딸린 시설로 적힌 줄은 60m 안)는 하나로, 이름이 검색어와 같은 것 → 검색어로 시작 → 교통시설 → 가까운 곳 순.
 * 브이월드는 원래 순서가 들쭉날쭉(청주터미널 → 은행 지점 먼저)이라 다시 줄 세움
 */
export function vworldPlaces(body, query, near, { transit = true } = {}) {
  const q = String(query || "").replace(/\s+/g, "");
  const out = [];
  for (const it of vwItems(body)) {
    const lat = num(it.point && it.point.y), lng = num(it.point && it.point.x), name = String(it.title || "").trim();
    if (lat == null || lng == null || !name) continue;
    const a = it.address || {};
    const category = String(it.category || "").split(">").map((s) => s.trim()).filter(Boolean).pop() || null;
    const isTransit = TRANSIT.test(String(it.category || ""));
    if (!transit && isTransit) continue;
    const got = { name, key: plainName(name), address: a.road || a.parcel || null, lat, lng, category, transit: isTransit, side: SIDE_CAT.test(category || "") };
    // 같은 이름이 같은 주소이거나 30m 안이면 하나 (서울역 승강장이 여러 줄로 나왔음). 같은 매장이 전기차충전소로도 실려 두 번 나오면 매장 쪽을 남김 (2026-12-31)
    const k = out.findIndex((p) => p.key === got.key && ((got.address && p.address === got.address) || meters(p.lat, p.lng, lat, lng) < (p.side !== got.side ? 60 : 30)));
    if (k >= 0) { if (out[k].side && !got.side) out[k] = { ...got, address: got.address || out[k].address }; continue; }
    out.push(got);
  }
  const charge = /충전/.test(q);
  const dist = (p) => (near ? meters(p.lat, p.lng, near[0], near[1]) : 0);
  // 이름이 꼭 맞는 곳 → (지도 가운데가 있으면) 20km 안 → 이름이 검색어로 시작 → 나머지. 멀리 있는 "하이마트 군산점"보다 가까운 "롯데하이마트 둔산점" (2026-12-17)
  const rank = (p, d) => {
    const n = p.name.replace(/\s+/g, "");
    return (n === q ? 0 : near && d <= 20000 ? 1 : n.startsWith(q) ? 2 : 3) * 3 + (p.transit ? 0 : !charge && /충전소/.test(p.category || "") ? 2 : 1);   // 충전소를 찾는 말이 아니면 충전소는 같은 차례 안에서 뒤로
  };
  return out.map((p, i) => { const d = dist(p); return { p, i, r: rank(p, d), d }; })
    .sort((x, y) => x.r - y.r || (near ? x.d - y.d : x.i - y.i))
    // 건물 이름만 적힌 충전소("서울시청")를 그 건물의 분류처럼 보이지 않게 분류는 뺌
    .map(({ p }) => ({ name: p.name, address: p.address, lat: p.lat, lng: p.lng, category: /충전소/.test(p.category || "") && !/충전/.test(p.name) ? null : p.category }));
}

/**
 * 띄어 쓴 검색어("스타벅스 강남")를 브이월드가 통째로 못 찾을 때 다시 물을 말: 붙인 말("스타벅스강남")과 가장 긴 낱말("스타벅스").
 * 낱말이 하나뿐이면 빈 목록
 */
export function retryQueries(query) {
  const words = String(query || "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return [];
  const longest = [...words].sort((a, b) => b.length - a.length)[0];
  return [...new Set([words.join(""), longest])];
}

/** 가장 긴 낱말로 찾은 곳 중 나머지 낱말이 이름·주소·분류에 모두 들어간 곳만 ("스타벅스 강남" → 강남구·강남대로·강남점) */
export function matchAllWords(places, query) {
  const words = String(query || "").trim().split(/\s+/).filter(Boolean).map((w) => w.toLowerCase());
  return places.filter((p) => {
    const text = [p.name, p.address, p.category].filter(Boolean).join(" ").toLowerCase().replace(/\s+/g, "");
    return words.every((w) => text.includes(w));
  });
}

/**
 * "홍대 다이소"처럼 앞말이 가게 이름·주소에 없는 별칭 동네일 때: [자리, 가게] 로 나눠 봄. 자리를 먼저 찾고 그 둘레에서 가게를 찾음 (2026-12-30).
 * 자리가 앞에 오는 말을 먼저, 그다음 뒤에 오는 말 ("다이소 홍대"). 낱말이 하나뿐이면 빈 목록
 */
export function anchorSplits(query) {
  const w = String(query || "").trim().split(/\s+/).filter(Boolean);
  if (w.length < 2) return [];
  return [[w.slice(0, -1).join(" "), w[w.length - 1]], [w.slice(1).join(" "), w[0]]];
}
/** 자리 둘레에서 찾는 거리(km) */
const ANCHOR_KM = 1.5;

/** 브이월드 주소 검색 → [{name 도로명(없으면 지번), address 지번·건물 이름, lat, lng}] */
export function vworldAddresses(body) {
  const out = [];
  for (const it of vwItems(body)) {
    const a = it.address || {}, lat = num(it.point && it.point.y), lng = num(it.point && it.point.x);
    if (lat == null || lng == null) continue;
    const name = (a.road || a.parcel || "").trim();
    if (!name || out.some((p) => p.name === name)) continue;
    out.push({ name, address: [a.road ? a.parcel : null, a.bldnm].filter(Boolean).join(" · ") || null, lat, lng });
  }
  return out;
}

/**
 * 브이월드 좌표 → 주소 → {name 꾹 누른 곳 이름, road, parcel, zip 우편번호 5자리, legal 법정동 코드 10자리, region "시·도 시·군·구 동"}.
 * name 은 건물 이름(있으면) → 도로명 → 지번 (카카오 때와 같은 순서)
 */
export function vworldWhere(body) {
  const r = body && body.response;
  if (!r || r.status !== "OK" || !Array.isArray(r.result)) return null;
  const road = r.result.find((x) => x.type === "road"), parcel = r.result.find((x) => x.type === "parcel");
  const s = (parcel || road || {}).structure || {};
  const legal = /^\d{10}$/.test(s.level4LC || "") ? s.level4LC : null;
  const building = (road && road.structure && road.structure.detail) || "";
  const zip = (x) => (x && /^\d{5}$/.test(String(x.zipcode || "")) ? String(x.zipcode) : null);
  return {
    name: building.trim() || (road && road.text) || (parcel && parcel.text) || null,
    road: (road && road.text) || null, parcel: (parcel && parcel.text) || null, zip: zip(road) || zip(parcel), legal,
    region: [s.level1, s.level2, s.level4L || s.level3].filter(Boolean).join(" ") || null,
  };
}

/** 브이월드 좌표 → 주소 응답의 건물 이름 (도로명주소에 등록된 것, 없으면 "") */
export function vworldBuilding(body) {
  const r = body && body.response;
  const road = r && r.status === "OK" && Array.isArray(r.result) ? r.result.find((x) => x.type === "road") : null;
  return String((road && road.structure && road.structure.detail) || "").trim();
}

// ── 지도에서 누른 곳이 학교·마트면 그 이름 (2026-12-08) ──
// 주소의 건물 이름은 학교 운동장·교문(건물 밖)에선 없고, 마트 건물은 이름이 없거나 "E마트"처럼 적혀 있어서
// 브이월드 장소(POI)에서 둘레 학교·마트를 찾아 씀. 마트 안 가게(스타벅스 ○○이마트점 등)는 업종이 달라 빠짐
const SCHOOL_CAT = /교육부\s*>\s*(초등학교|중학교|고등학교|대학교|대학|특수학교|각종학교)/;
const NOT_PLACE = /(도서관|입구|정문|후문|정류장|주차장|충전소|화장실|대피소)/;
const NOT_PLACE_CAT = /(도로시설|진출입시설|정류장)/;
// 아파트 단지 (2026-12-08: 단지 이름 글자를 누르면 건물 밖이라 주소만 나왔음)
const APT_CAT = /아파트단지|공동주택단지/;
const MART_CAT = /(슈퍼마켓|대형마트|백화점|할인점|대형종합소매|쇼핑센터)/;
const MART_NAME = /(마트|홈플러스|코스트코|트레이더스|백화점|아울렛|하나로|GS더프레시|노브랜드|롯데슈퍼)/i;
// 큰 마트·백화점: 이름이 이것으로 시작하면 업종이 무엇으로 적혀 있든 (홈플러스는 "홈플러스(주)전주효자점"처럼 사업장으로만 있음)
const BRAND = /^(이마트에브리데이|이마트|홈플러스익스프레스|홈플러스|롯데마트|롯데슈퍼|코스트코|트레이더스|농협하나로마트|하나로마트|메가마트|GS더프레시|노브랜드|롯데백화점|현대백화점|신세계백화점|갤러리아백화점|NC백화점|뉴코아아울렛|롯데아울렛|현대아울렛)/i;
// 학교 안 건물 이름처럼 그것만으론 어딘지 모르는 이름
const GENERIC_BUILDING = /^(본관|별관|신관|구관|후관|강당|체육관|관리동|경비실|창고|주택|기숙사|[가-힣A-Za-z0-9]{0,3}동|제?\d+(호관|관|동))$/;
export const SCHOOL_M = 120, MART_M = 50, NEAR_M = 25;

/** 건물 이름에 따라 물어볼 [검색어, 반경 m] (건물 이름이 제대로 있고 마트가 아니면 묻지 않음) */
export function landmarkQueries(building) {
  const real = building && !GENERIC_BUILDING.test(building);
  if (real && !MART_NAME.test(building)) return [];
  const marts = [["마트", MART_M], ["홈플러스", MART_M], ["백화점", MART_M]];
  return real ? marts : [["학교", SCHOOL_M], ["아파트", SCHOOL_M], ...marts];
}

/** 지번 주소의 "동·리 번지" ("… 효자동1가 431-5 대" → "효자동1가 431-5"), 없으면 null */
export function parcelKey(s) {
  const m = /(\S+(?:동|리|가|로))\s+(산\s*)?(\d+(?:-\d+)?)/.exec(String(s || "").replace(/\s+/g, " "));
  return m ? `${m[1]} ${m[2] ? "산" : ""}${m[3]}` : null;
}

/** 지번 주소 검색 결과 → 그 땅(지번이 같은 것)에 등록된 건물 이름, 없으면 null ("래미안 대치 팰리스", "서신중학교") */
export function parcelBuilding(body, parcel) {
  const key = parcelKey(parcel);
  if (!key) return null;
  for (const it of vwItems(body)) {
    const a = it.address || {}, nm = String(a.bldnm || "").trim();
    if (nm && parcelKey(a.parcel) === key && !GENERIC_BUILDING.test(nm)) return nm;
  }
  return null;
}

/** 이름 다듬기: "(주)" 빼고, 상표 뒤 지점 이름 띄우기 ("홈플러스(주)전주효자점" → "홈플러스 전주효자점", "롯데마트(송천점)" → "롯데마트 송천점") */
export function tidyName(s) {
  let n = String(s).replace(/\((주|유|사)\)|주식회사/g, " ").replace(/\(([^()]*점)\)/, " $1").replace(/\s+/g, " ").trim();
  const m = BRAND.exec(n);
  if (m && n.length > m[0].length && n[m[0].length] !== " ") n = m[0] + " " + n.slice(m[0].length);
  return n;
}

/**
 * 장소 검색 결과(누른 자리 둘레) → 누른 곳 이름 (학교·마트, 없으면 null).
 * at: {building 건물 이름, parcel 누른 곳 지번 주소, road 도로명 주소(건물이 있는 땅이면 있음)}
 * - 학교·마트가 누른 곳과 같은 땅(지번)에 있으면 그것
 * - 다른 땅이면 쓰지 않음: 학교·단지 둘레 길·공터를 눌러도 학교 이름이 나왔음 (2026-12-08). 둘레는 주소로
 * - 다만 마트는 건물을 눌렀고 NEAR_M 안이면 (큰 마트 건물이 여러 필지에 걸침)
 * - 같은 땅에서 못 찾았고 at.parcelName(건물 없는 땅을 눌렀을 때 그 땅에 등록된 건물 이름)이 있으면 그것
 * 옆집을 눌렀는데 학교 이름이 나오지 않게 (2026-12-08 시험: 전주중앙초 옆 주택)
 */
export function whereLandmark(items, lat, lng, at = {}) {
  const realBuilding = at.building && !GENERIC_BUILDING.test(at.building);
  const here = parcelKey(at.parcel), onBuilding = !!at.road;
  let best = null;
  for (const it of items || []) {
    const la = num(it.point && it.point.y), lo = num(it.point && it.point.x), name = String(it.title || "").trim(), cat = String(it.category || "");
    if (la == null || lo == null || !name || NOT_PLACE.test(name) || NOT_PLACE_CAT.test(cat)) continue;
    const school = SCHOOL_CAT.test(cat);
    const martCat = MART_CAT.test(cat) && MART_NAME.test(name), mart = martCat || BRAND.test(tidyName(name)), apt = APT_CAT.test(cat);
    if (!(mart || ((school || apt) && !realBuilding))) continue;
    const m = meters(lat, lng, la, lo), same = here && parcelKey(it.address && it.address.parcel) === here;
    if (!(same || (mart && onBuilding && m <= NEAR_M))) continue;
    // 같은 땅 먼저, 그다음 마트(업종이 마트인 것 먼저: 마트 안 화장품 가게 "이마트전주송희"보다 "이마트전주점"), 가까운 곳, 짧은 이름
    const rank = [same ? 0 : 1, mart ? 0 : school ? 1 : 2, martCat ? 0 : 1, Math.round(m / 10), name.length];
    if (!best || less(rank, best.rank)) best = { rank, name };
  }
  if ((!best || best.rank[0]) && at.parcelName) return at.parcelName;
  return best ? tidyName(best.name) : null;
}
/** 주소에서 "도로이름 건물번호" ("…효자동2가 홍산로 111", "…홍산로 111 (효자동2가)" → "홍산로 111"). 없으면 null */
export function roadKey(s) {
  const all = [...String(s || "").matchAll(/([가-힣A-Za-z0-9.]+(?:로|길))\s*(\d+(?:-\d+)?)/g)];
  return all.length ? all[all.length - 1][1] + " " + all[all.length - 1][2] : null;
}
// 그 주소의 "곳"으로 치지 않는 브이월드 장소 (금연구역·대피소·배출시설 신고 같은 것)
const NOT_AT = /(금연|대피소|배출시설|정류장|주차|화장실|수유|수위실|경비실|자동화기기|ATM|충전소|충전기|입구|정문|후문|진출입)/;
const MAIN_CAT = /(청$|교육청|관공서|행정|학교|대학|병원|역$|터미널|공항|우체국|경찰|소방|도서관|박물관|미술관|문화|체육|주민센터|법원|세무서|백화점|마트|공사|공단)/;
/**
 * 브이월드 장소 검색 "*"(누른 자리 둘레) 결과 중 그 도로명주소에 있는 곳 → { main 대표 이름(관공서·학교·병원 등 먼저, 없으면 null), list [{name, category}] }
 * 상가정보에 없는 기관(교육청·어린이집·은행 지점)도 "그 주소에 있는 곳"으로 (2026-12-17 사용자: 도교육청을 눌렀는데 주소만 나옴)
 */
export function addressPlaces(items, address) {
  const key = roadKey(address);
  const list = [];
  if (!key) return { main: null, list };
  for (const it of items || []) {
    const name = tidyName(String(it.title || "").trim()), cat = String(it.category || "").split(">").map((x) => x.trim()).filter(Boolean).pop() || "";
    if (!name || NOT_AT.test(name) || NOT_AT.test(cat) || roadKey(it.address && it.address.road) !== key) continue;
    if (!list.some((x) => x.name === name)) list.push({ name, category: cat || null });
  }
  // 분류로 맞는 곳 먼저 (이름에 "마트"가 든 작은 가게 "에이마트"가 교육청을 이겼음), 그다음 이름으로, 짧은 이름
  const score = (x) => (MAIN_CAT.test(x.category || "") ? 0 : MAIN_CAT.test(x.name) ? 1 : 2);
  const mains = list.filter((x) => score(x) < 2).sort((a, b) => score(a) - score(b) || a.name.length - b.name.length);
  return { main: mains.length ? mains[0].name : null, list: [...mains, ...list.filter((x) => score(x) === 2)] };
}
const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

const BRANDS = { SKE: "SK에너지", GSC: "GS칼텍스", HDO: "HD현대오일뱅크", SOL: "S-OIL", RTE: "알뜰주유소", RTX: "고속도로 알뜰", NHO: "농협 알뜰", ETC: "자가상표", E1G: "E1", SKG: "SK가스" };
/** 오피넷 반경 검색 → [{id, name, brand, price 휘발유 원, lat, lng, dist m}] (가까운 순) */
/**
 * 좌표 → 주소에서 브이월드를 기다리는 시간. 넘으면 SGIS 주소 (보통 브이월드는 1초 안).
 * 2.5초 → 4.5초 (2026-12-20): 중계가 바쁠 때 브이월드가 3~4초 걸려 SGIS 로 넘어가면 지번·우편번호·건물 이름이 빠졌음.
 * 카드는 "지도에서 고른 곳"으로 먼저 떠서 기다리는 동안 화면이 멈추지 않음
 */
export const WHERE_WAIT_MS = 4500;

/** 브이월드 주소 답의 도로명주소 → 지번 목록 파일 열쇠 {file, road, no}: 시군구 5자리 + 도로명번호 7자리 + 건물번호 (지하는 U). 없으면 null */
export function lotsKey(body) {
  const r = body && body.response, road = r && Array.isArray(r.result) && r.result.find((x) => x.type === "road"), s = road && road.structure;
  const sgg = String((s && s.level4AC) || "").slice(0, 5), code = String((s && s.level4LC) || "").padStart(7, "0");
  const m = /^(지하)?\s*(\d+)(?:-(\d+))?$/.exec(String((s && s.level5) || "").trim());
  if (!/^\d{5}$/.test(sgg) || !/^\d{7}$/.test(code) || !+code || !m) return null;
  return { file: `${sgg}_${+code % 2}`, road: code, no: (m[1] ? "U" : "") + +m[2] + (+m[3] ? "-" + +m[3] : "") };
}
/** 지번 목록 글("송천동2가 1035, 1093, 전미동2가 5") → ["송천동2가 1035", "송천동2가 1093", "전미동2가 5"] */
export function lotList(text) {
  let dong = "";
  return String(text || "").split(", ").filter(Boolean).map((t) => {
    const m = /^(?:산 )?\d/.test(t) ? null : /^(.*?)\s+((?:산 )?\d+(?:-\d+)?(?: .*)?)$/.exec(t);
    if (m) { dong = m[1]; return t; }
    return (dong + " " + t).trim();
  });
}
/** 도로명주소 하나에 지번이 여러 개면 그 목록, 아니면 null (행정안전부 도로명주소 자료, pipeline/build_address_lots.py, 2026-12-23) */
async function lotsAt(env, body) {
  const k = env.ASSETS && lotsKey(body);
  if (!k) return null;
  try {
    const r = await env.ASSETS.fetch(new Request(`https://assets.local/data/lots/${k.file}.tsv`));
    if (!r.ok || /html/.test(r.headers.get("Content-Type") || "")) return null;
    const t = await r.text(), head = `\n${k.road}\t${k.no}\t`, i = t.indexOf(head);
    if (i < 0) return null;
    const list = lotList(t.slice(i + head.length, t.indexOf("\n", i + head.length)));
    return list.length > 1 ? list : null;
  } catch (e) { return null; }
}

/**
 * 좌표 → 주소 브이월드 답 (getAddress). quick 으로 먼저 물은 답을 잠깐 저장해, 곧이어 오는 전체 물음(건물 이름 찾기)이
 * 브이월드에 같은 것을 또 묻지 않게 (2026-12-20 "주소가 늦게 뜬다": 주소 먼저, 이름은 뒤에)
 */
const WHERE_BODY_TTL = 600;
async function whereBody(env, get, la, lo) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = cache && new Request(`https://cache.tagohub/pub2/wherebody?lat=${la}&lng=${lo}`);
  const hit = cache && await cache.match(key).catch(() => null);
  if (hit) { try { return await hit.json(); } catch (e) { /* 깨진 저장: 새로 물음 */ } }
  const body = await get(vwUrl("address", { service: "address", request: "getAddress", version: "2.0", crs: "epsg:4326", point: `${lo},${la}`, type: "both", zipcode: "true", simple: "false" }, env.VWORLD_KEY));
  if (cache && vworldWhere(body)) await cache.put(key, new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + WHERE_BODY_TTL } })).catch(() => {});
  return body;
}

/** SGIS 접근 토큰 (몇 시간 쓸 수 있음. 워커가 살아 있는 동안 같이 씀) */
let sgisToken = null;
export function resetSgisToken() { sgisToken = null; }
async function sgisAuth(env, get, fresh) {
  if (!fresh && sgisToken && sgisToken.until > Date.now() + 60000) return sgisToken.token;
  const body = await get(SGIS + "auth/authentication.json?" + new URLSearchParams({ consumer_key: String(env.SGIS_KEY).trim(), consumer_secret: String(env.SGIS_SECRET).trim() }));
  const r = body && body.result;
  if (!body || +body.errCd !== 0 || !r || !r.accessToken) throw new Error("sgis auth " + (body && body.errCd));
  // accessTimeout: 끝나는 때 (문서엔 1970년부터 초. 밀리초로 올 수도 있어 둘 다). 모르면 1시간
  const t = +r.accessTimeout, now = Date.now();
  const until = t > 1e12 ? t : t > 1e9 ? t * 1000 : now + 3600000;
  sgisToken = { token: r.accessToken, until: Math.min(until, now + 3 * 3600000) };
  return sgisToken.token;
}

/** SGIS 좌표 → 주소 (WGS84): 도로명(addr_type 10)과 지번(21)을 같이 물어 브이월드 답과 같은 모양으로 */
async function sgisLookup(env, get, la, lo) {
  const ask = async (type, fresh = false) => {
    const qs = new URLSearchParams({ accessToken: await sgisAuth(env, get, fresh), x_coor: lo, y_coor: la, addr_type: type });
    const body = await get(SGIS + "addr/rgeocodewgs84.json?" + qs);
    // -401: 토큰이 끝남 → 새로 받아 한 번 더
    return !fresh && body && +body.errCd === -401 ? ask(type, true) : body;
  };
  const [road, lot] = await Promise.all([ask("10"), ask("21")]);
  return sgisWhere(road, lot);
}

/**
 * SGIS 좌표 → 주소 응답 둘(도로명, 행정동)을 { name, road, parcel, legal, region } 로. 둘 다 없으면 null
 * SGIS 지번(addr_type 21)은 법정동이 아닌 행정동 이름에 번지를 붙여("효자5동 1") 실제 지번 주소와 달라서 지번은 비우고,
 * 도로명이 없는 땅(단지 안·공터)이면 행정동까지만 이름으로 씀
 */
export function sgisWhere(roadBody, lotBody) {
  const first = (b) => b && +b.errCd === 0 && Array.isArray(b.result) && b.result[0] || null;
  const r = first(roadBody), l = first(lotBody), at = l || r;
  const road = (r && r.full_addr || "").trim() || null;
  const region = at ? [at.sido_nm, at.sgg_nm, at.emdong_nm].map((x) => (x || "").trim()).filter(Boolean).join(" ") || null : null;
  if (!road && !(l && l.emdong_nm)) return null;
  const building = [r && r.bd_nm, r && r.sub_bd_nm].map((x) => (x || "").trim()).filter(Boolean).join(" ");
  return { name: building || road || region, road, parcel: null, legal: null, region };
}

export function opinetStations(body) {
  const list = body && body.RESULT && body.RESULT.OIL;
  if (!Array.isArray(list)) return [];
  return list.map((o) => {
    const x = num(o.GIS_X_COOR), y = num(o.GIS_Y_COOR);
    if (x == null || y == null || !o.UNI_ID) return null;
    const [lat, lng] = fromKatec(x, y);
    return { id: String(o.UNI_ID), name: String(o.OS_NM || "주유소"), brand: BRANDS[o.POLL_DIV_CD] || null, price: num(o.PRICE), lat: +lat.toFixed(6), lng: +lng.toFixed(6), dist: Math.round(num(o.DISTANCE) || 0) };
  }).filter(Boolean).sort((a, b) => a.dist - b.dist);
}

// ── 요청 ──
const r5 = (v) => Number(v).toFixed(5);
const vwUrl = (path, params, key) => VWORLD + path + "?" + new URLSearchParams({ ...params, format: "json", errorformat: "json", key }).toString();

/** 위도·경도 둘레 km 의 브이월드 bbox "경도1,위도1,경도2,위도2" */
export function boxAround(lat, lng, km) {
  const dy = km / 111, dx = km / (111 * Math.cos((lat * Math.PI) / 180));
  const f = (v) => v.toFixed(5);
  return [f(lng - dx), f(lat - dy), f(lng + dx), f(lat + dy)].join(",");
}

/** 브이월드가 OK 가 아닌 답을 줬을 때 그 상태·오류 코드 (빈 결과 원인 보기, 열쇠는 들어 있지 않음) */
export function vwError(body) {
  const r = body && body.response;
  if (!r || r.status === "OK" || r.status === "NOT_FOUND") return null;
  return [r.status, r.error && (r.error.code || r.error.level), r.error && String(r.error.text || "").slice(0, 60)].filter(Boolean).join(" ");
}

/** 브이월드가 아직 옛 자리로 주는 옮긴 곳(moved.js)을 새 자리로. 같은 곳이 여럿이면 하나만 */
export function movePlaces(places, moved = MOVED) {
  const seen = new Set();
  return places.flatMap((p) => {
    const i = moved.findIndex((m) => new RegExp(m.name).test(p.name) && Math.hypot((p.lat - m.near[0]) * 110574, (p.lng - m.near[1]) * 111320 * Math.cos((p.lat * Math.PI) / 180)) <= m.m);
    if (i < 0) return [p];
    if (seen.has(i)) return [];
    seen.add(i);
    return [{ ...p, ...moved[i].to }];
  });
}

/** 경로·질의 → 할 일 { cacheKey, ttl, run(env, fetchJson) } (허락하지 않으면 null) */

export function pubRequest(pathname, search) {
  const p = new URLSearchParams(search);
  const near = () => { const x = p.get("x"), y = p.get("y"); return x && y && COORD.test(x) && COORD.test(y) ? [+r5(y), +r5(x)] : null; };
  if (pathname === "/w/pub/place") {
    const q = (p.get("q") || "").trim();
    if (!q || q.length > 40 || /[<>{}\\]/.test(q)) return null;
    let at = near();
    // r(km, 0.5~20): 그 둘레 안에서만 찾음 (브이월드 bbox, AI 장소 검색 src/aisearch.js). 범위 검색은 버스·지하철 정류장을 뺌
    const r = +p.get("r");
    const box = at && r >= 0.5 && r <= 20 ? boxAround(at[0], at[1], r) : null;
    // 범위 검색이 아니면 옛 앱이 정확한 자리를 보내도 약 1km 로 뭉뚱그려 씀 (저장 이름·브이월드 모두, 2026-12-22)
    if (at && !box) at = at.map((v) => +v.toFixed(2));
    return {
      cacheKey: "place5?" + new URLSearchParams({ q, ...(at ? { y: at[0], x: at[1] } : {}), ...(box ? { r: String(r) } : {}) }), ttl: 86400,
      async run(env, get, ctx) {
        let failed = null;
        const ask = (query, bbox = box) => get(vwUrl("search", { service: "search", request: "search", version: "2.0", crs: "EPSG:4326", size: "30", page: "1", query, type: "place", ...(bbox ? { bbox } : {}) }, env.VWORLD_KEY))
          .catch((e) => { failed = safeError(e, 60); return null; });
        // 지도 가운데가 있으면 그 둘레 20km 도 같이 찾음: 전국에 많은 이름("하이마트")은 전국 30곳에 가까운 곳이 안 들어 있었음 (2026-12-17)
        // 브이월드가 5분 안에 실패했으면(점검 중) 상가정보 이름 찾기를 브이월드 답을 기다리지 않고 함께 시작 (브이월드 실패에만 9초쯤 걸림)
        const flags = typeof caches !== "undefined" ? caches.default : null, downKey = new Request("https://cache.tagohub/pub2flag/vwdown");
        const down = flags ? await flags.match(downKey).catch(() => null) : null;
        let serr;
        const byName = () => storesByName(env, get, q, at, ctx).catch((e) => { serr = safeError(e, 60); return []; });
        const canName = at && !box && env.DATA_GO_KR_KEY;
        const early = down && canName ? byName() : null;
        const [body, around] = await Promise.all([ask(q), at && !box ? ask(q, boxAround(at[0], at[1], 20)) : null]);
        // 브이월드가 답을 못 함(오류·점검) → 공공데이터포털 상가정보로 지도 가운데 둘레 가게를 이름으로 (브이월드 점검 안내의 대체 서비스, 2026-12-18).
        // 결과는 5분만 저장 (브이월드가 돌아오면 바로). 까닭(HTTP 상태 등)을 함께. 역·정류장은 화면이 이 사이트 자료로 찾음 (site/js/placefallback.js)
        const err = body ? vwError(body) : failed;
        if (!body || vwError(body)) {
          if (flags) await flags.put(downKey, new Response("1", { headers: { "Cache-Control": "public, max-age=300" } })).catch(() => {});
          const places = early ? await early : canName ? await byName() : [];
          // 상가정보 저장분은 검색할수록 쌓이므로 결과는 1분만 저장
          // 아무것도 못 찾은 실패는 15초만 (예전 5분: 중계가 잠깐 끊겼을 때 "찾은 장소가 없어요" 가 5분 동안 서버·브라우저에 남았음, 2026-12-20 사용자)
          return { src: places.length ? "sdsc" : "vworld", places: [...places], vwerr: err, ...(serr ? { serr } : {}), ...(places.seen ? { sseen: places.seen } : {}), short: places.length ? 60 : 15 };
        }
        if (down && flags) await flags.delete(downKey).catch(() => {});
        if (box) return { src: "vworld", places: movePlaces(vworldPlaces(body, q, at, { transit: false })).slice(0, 15) };
        // 둘레 결과를 앞에 두고 합쳐 정리 (이름이 꼭 맞는 곳이 먼저, 그다음 가까운 순)
        const both = vwItems(around).length ? { response: { status: "OK", result: { items: [...vwItems(around), ...vwItems(body)] } } } : body;
        let places = vworldPlaces(both, q, at).slice(0, 15);
        // 띄어 쓴 검색어("스타벅스 강남")를 못 찾음 → 붙여서, 그래도 없으면 가장 긴 낱말로 찾아 나머지 낱말이 든 곳만 (카카오 대신, 2026-12-01)
        for (const again of retryQueries(q)) {
          if (places.length) break;
          const found = vworldPlaces(await ask(again), again, at);
          places = (again.includes(" ") || again === q.replace(/\s+/g, "") ? found : matchAllWords(found, q)).slice(0, 15);
        }
        // 그래도 없으면 한 낱말을 자리로 보고 그 둘레에서 나머지 말을 (가까운 순)
        for (const [spot, shop] of places.length ? [] : anchorSplits(q)) {
          const a = vworldPlaces(await ask(spot), spot, null)[0];
          if (!a) continue;
          places = vworldPlaces(await ask(shop, boxAround(a.lat, a.lng, ANCHOR_KM)), shop, [a.lat, a.lng]).slice(0, 15);
          if (places.length) break;
        }
        return { src: "vworld", places: movePlaces(places) };
      },
    };
  }
  if (pathname === "/w/pub/address") {
    const q = (p.get("q") || "").trim();
    if (!q || q.length > 60 || /[<>{}\\]/.test(q)) return null;
    return {
      cacheKey: "address?" + new URLSearchParams({ q }), ttl: 86400,
      async run(env, get) {
        const ask = (category) => get(vwUrl("search", { service: "search", request: "search", version: "2.0", crs: "EPSG:4326", size: "10", page: "1", query: q, type: "address", category }, env.VWORLD_KEY)).catch(() => null);
        const road = await ask("road");
        let places = vworldAddresses(road);
        const parcel = places.length ? null : await ask("parcel");
        if (!places.length) places = vworldAddresses(parcel);
        // 브이월드가 둘 다 답을 못 함(오류) → "결과 없음" 대신 오류로 (2026-12-02 브이월드 HTTP 520 때 주소가 없다고 나왔음)
        if (!places.length && !road && !parcel) throw new Error("vworld");
        return { places: places.slice(0, 5) };
      },
    };
  }
  if (pathname === "/w/pub/where") {
    const lat = p.get("lat"), lng = p.get("lng");
    if (!lat || !lng || !COORD.test(lat) || !COORD.test(lng)) return null;
    // 약 10m 칸으로 맞춰 같은 자리 요청끼리 저장을 같이 씀
    const la = (+lat).toFixed(4), lo = (+lng).toFixed(4);
    // quick=1: 주소(도로명·지번·우편번호)만 바로. 건물·장소 이름은 quick 없이 다시 물어 채움 (2026-12-20 "주소가 늦게 뜬다")
    const quick = p.get("quick") === "1";
    return {
      // where5: 지번 목록(lots)을 넣기 전 답(where4)을 쓰지 않게 (2026-12-23)
      cacheKey: `${quick ? "where5q" : "where5"}?lat=${la}&lng=${lo}`, ttl: 86400,
      async run(env, get) {
        // 브이월드가 안 되거나(국내 중계가 멈추면 HTTP 520) 늦으면(중계가 반쯤 고장 나면 20초 넘게) 통계청 SGIS 주소.
        // 5분만 저장해 브이월드가 돌아오면 건물·장소 이름으로 (2026-12-17)
        const sgisOn = !!(env.SGIS_KEY && env.SGIS_SECRET);
        const vw = Promise.resolve().then(() => whereBody(env, get, la, lo));
        vw.catch(() => {});
        let sgis = null;
        const bySgis = async () => {
          sgis = sgis || (sgisOn ? sgisLookup(env, get, la, lo).catch(() => null) : Promise.resolve(null));
          const s = await sgis;
          return s && s.name ? { ...s, short: true } : null;
        };
        let body;
        try {
          const slow = {};
          let timer;
          body = sgisOn ? await Promise.race([vw, new Promise((r) => { timer = setTimeout(() => r(slow), +env.WHERE_WAIT_MS || WHERE_WAIT_MS); })]) : await vw;
          clearTimeout(timer);
          if (body === slow) {
            const s = await bySgis();
            if (s) return s;
            body = await vw;
          }
        } catch (e) {
          const s = await bySgis();
          if (s) return s;
          throw e;
        }
        const w = vworldWhere(body) || { name: null, road: null, parcel: null, zip: null, legal: null, region: null };
        const lots = await lotsAt(env, body);
        if (lots) w.lots = lots;
        if (quick) return w;
        const building = vworldBuilding(body);
        const ask = landmarkQueries(building);
        // 건물 없는 땅(단지 안·운동장·건물 옆 마당)이면 지번으로 주소 검색: 그 땅에 등록된 건물 이름, 그 땅 대표 지점
        const parcelAsk = !w.road && w.parcel ? get(vwUrl("search", { service: "search", request: "search", version: "2.0", crs: "EPSG:4326", size: "10", page: "1",
          query: w.parcel, type: "address", category: "parcel" }, env.VWORLD_KEY)).catch(() => null) : null;
        // 그 땅 대표 지점(보통 건물 위)으로 주소를 다시 물어 도로명 (교육청 마당을 누르면 "효자동2가 1325"만 나왔음 → "홍산로 111", 2026-12-20 사용자).
        // 같은 땅(지번이 같은 것)일 때만 씀
        const roadAsk = parcelAsk ? parcelAsk.then(async (pb) => {
          const key = parcelKey(w.parcel), it = vwItems(pb).find((x) => parcelKey(x.address && x.address.parcel) === key);
          const x = num(it && it.point && it.point.x), y = num(it && it.point && it.point.y);
          if (x == null || y == null) return null;
          const again = vworldWhere(await get(vwUrl("address", { service: "address", request: "getAddress", version: "2.0", crs: "epsg:4326", point: `${x},${y}`, type: "both", zipcode: "true", simple: "false" }, env.VWORLD_KEY)));
          return again && again.road && parcelKey(again.parcel) === key ? again : null;
        }).catch(() => null) : Promise.resolve(null);
        // 이름이 지번뿐이면 그 땅 건물 이름·도로명으로
        const withRoad = async (out) => {
          const r = await roadAsk;
          if (!r) return out;
          return { ...out, road: r.road, zip: out.zip || r.zip, name: !out.name || out.name === w.parcel ? r.name : out.name };
        };
        if (!ask.length) return withRoad(w);
        // 브이월드 장소 검색을 누른 자리 둘레로 좁혀 물음 (검색어가 이름에 든 곳만 나옴)
        const found = await Promise.all(ask.map(([query, m]) => {
          const dy = m / 111000, dx = dy / Math.cos(+la * RAD);
          return get(vwUrl("search", { service: "search", request: "search", version: "2.0", crs: "EPSG:4326", size: "30", page: "1", query, type: "place",
            bbox: [+lo - dx, +la - dy, +lo + dx, +la + dy].map((v) => v.toFixed(6)).join(",") }, env.VWORLD_KEY)).catch(() => null);
        }));
        const parcelName = parcelBuilding(await parcelAsk, w.parcel);
        const name = whereLandmark(found.flatMap(vwItems), +la, +lo, { building, parcel: w.parcel, road: w.road, parcelName });
        // 찾은 게 없고 건물 이름이 "2동"·"본관"처럼 그것만으론 모르는 이름이면 주소로
        return withRoad(name ? { ...w, name } : building && w.name === building ? { ...w, name: w.road || w.parcel || building } : w);
      },
    };
  }
  if (pathname === "/w/pub/gas") {
    const lat = p.get("lat"), lng = p.get("lng"), rad = Math.round(+(p.get("r") || 3000));
    if (!lat || !lng || !COORD.test(lat) || !COORD.test(lng) || !(rad >= 300 && rad <= 5000)) return null;
    // 약 500m 칸·500m 단위 반경으로 맞춤. 기름값이 바뀌니 10분만
    const la = (Math.round(+lat * 200) / 200).toFixed(3), lo = (Math.round(+lng * 200) / 200).toFixed(3), r = Math.ceil(rad / 500) * 500;
    return {
      cacheKey: `gas?lat=${la}&lng=${lo}&r=${r}`, ttl: 600,
      async run(env, get) {
        const [x, y] = toKatec(+la, +lo);
        const qs = new URLSearchParams({ code: env.OPINET_KEY || "", x: x.toFixed(1), y: y.toFixed(1), radius: String(r), prodcd: "B027", sort: "2", out: "json" });
        return { stations: opinetStations(await get(OPINET + "?" + qs)) };
      },
    };
  }
  if (pathname === "/w/pub/store") {
    const lat = p.get("lat"), lng = p.get("lng"), cat = STORE_CATS[p.get("cat") || ""];
    if (!cat || !lat || !lng || !COORD.test(lat) || !COORD.test(lng)) return null;
    // 약 50m 칸으로 맞춤. 상가정보는 석 달마다 새로 나와서 하루 저장
    const la = (Math.round(+lat * 2000) / 2000).toFixed(4), lo = (Math.round(+lng * 2000) / 2000).toFixed(4);
    // n=45: 지도 위 분류 단추 검색 목록 (카카오·네이버 지도처럼 목록으로, 2026-12-17). 그 밖엔 15곳
    // n=all: 300m 안을 모두 (도심에서 1km 칸을 아홉으로 나눠 묻는 웹·앱용. 45곳씩이면 붐비는 곳에서 바로 앞 가게가 빠졌음, 2026-12-22)
    const all = p.get("n") === "all" && !cat.bank, max = all ? 1000 : p.get("n") === "45" ? 45 : STORE_MAX;
    return {
      // store2: 업종이 잘못 적힌 가게를 거르기 전에 저장한 답을 쓰지 않게
      cacheKey: `store3?cat=${p.get("cat")}&lat=${la}&lng=${lo}${all ? "&n=all" : max !== STORE_MAX ? "&n=" + max : ""}`, ttl: 86400,
      async run(env, get) {
        if (cat.bank) {
          const bbox = boxAround(+la, +lo, 1.5);
          const got = await Promise.all(BANK_QUERIES.map((query) => get(vwUrl("search", { service: "search", request: "search", version: "2.0", crs: "EPSG:4326", size: "100", page: "1", query, type: "place", bbox }, env.VWORLD_KEY)).catch(() => null)));
          // 하나라도 못 받았으면(브이월드 점검·중계 끊김) 모자란 목록을 하루 저장하지 않게 짧게
          const bad = got.filter((b) => !b || vwError(b)).length;
          if (bad === got.length) throw new Error("vworld");
          return { places: vworldBanks(got.filter(Boolean), +la, +lo).slice(0, max), ...(bad ? { short: 60 } : {}) };
        }
        // 가까운 반경부터 넓혀 가며 15곳 넘게 나오면 멈춤 (도심 음식점은 300m 에도 수백 곳이라 한 번에 넓게 물으면 1,000개 안에 가까운 곳이 빠짐)
        let stores = [];
        for (const r of all ? STORE_RADII.slice(0, 1) : STORE_RADII) {
          const qs = new URLSearchParams({ radius: String(r), cx: lo, cy: la, type: "json", numOfRows: "1000", pageNo: "1", ...cat.q });
          stores = sdscStores(await get(`${SDSC}?serviceKey=${encodeKey(env.DATA_GO_KR_KEY)}&${qs}`), +la, +lo, cat.keep, cat.bad, cat.need);
          if (stores.length >= max) break;
        }
        return { places: stores.slice(0, max) };
      },
    };
  }
  // 정류장 주변 상권 이름 (상가정보 주요상권 약 1,200곳, 2026-12-02). 정류장 좌표(공개 자료)만 보냄
  if (pathname === "/w/pub/zone") {
    const lat = p.get("lat"), lng = p.get("lng");
    if (!lat || !lng || !COORD.test(lat) || !COORD.test(lng)) return null;
    const la = (Math.round(+lat * 2000) / 2000).toFixed(4), lo = (Math.round(+lng * 2000) / 2000).toFixed(4);
    return {
      cacheKey: `zone?lat=${la}&lng=${lo}`, ttl: 7 * 86400,
      async run(env, get) {
        const qs = new URLSearchParams({ radius: "500", cx: lo, cy: la, type: "json" });
        return sdscZone(await get(`${SDSC_ZONE}?serviceKey=${encodeKey(env.DATA_GO_KR_KEY)}&${qs}`), +la, +lo) || { none: true };   // 상권 밖 (시골 정류장 대부분): 빈 답도 오래 저장
      },
    };
  }
  // 같은 건물 가게 (가게 점을 누르면, 건물관리번호로)
  if (pathname === "/w/pub/building") {
    const key = p.get("key") || "";
    if (!/^\d{10,30}$/.test(key)) return null;
    return {
      cacheKey: `bldg2?key=${key}`, ttl: 86400,
      async run(env, get) { return { places: await buildingShops(env, get, key) }; },
    };
  }
  // 누른 자리의 건물과 그 안 가게 (장소 카드, 2026-12-16): 브이월드 도로명주소 건물(LT_C_SPBD)로 건물관리번호를 찾고
  // (상가정보 bldMngNo 와 같은 번호) 상가정보 건물 단위 목록으로. 건물 밖이면 { none: true }
  if (pathname === "/w/pub/here") {
    const lat = p.get("lat"), lng = p.get("lng");
    if (!lat || !lng || !COORD.test(lat) || !COORD.test(lng)) return null;
    const la = (+lat).toFixed(5), lo = (+lng).toFixed(5);   // 약 1m: 이웃 건물과 섞이지 않게
    return {
      // here2: 그 주소에 있는 기관(브이월드 장소)을 더하기 전 답을 쓰지 않게
      cacheKey: `here3?lat=${la}&lng=${lo}`, ttl: 86400,
      async run(env, get) {
        let b;
        try {
          b = spbdBuilding(await get(vwUrl("data", { service: "data", request: "GetFeature", data: "LT_C_SPBD", geomFilter: `POINT(${lo} ${la})`,
            size: "1", page: "1", geometry: "false", attribute: "true", crs: "EPSG:4326", domain: "tabolkka.pages.dev" }, env.VWORLD_KEY)));
        } catch {
          // 브이월드가 안 되면(국내 중계가 멈추면 Cloudflare 에서 바로 물어 520) 상가정보에서 25m 안 가장 가까운 가게의 건물로, 짧게 저장
          const qs = new URLSearchParams({ radius: "30", cx: lo, cy: la, type: "json", numOfRows: "200", pageNo: "1" });
          b = nearestBuilding(await get(`${SDSC}?serviceKey=${encodeKey(env.DATA_GO_KR_KEY)}&${qs}`), +la, +lo);
          if (b) b.short = true;
        }
        if (!b) return { none: true, places: [] };
        // 같은 도로명주소의 브이월드 장소 (누른 자리 둘레 약 80m, "*" 는 그 안 모든 장소). 못 받으면 상가정보만
        const dy = 80 / 111000, dx = dy / Math.cos(+la * RAD);
        const [shops, around] = await Promise.all([buildingShops(env, get, b.key),
          b.address ? get(vwUrl("search", { service: "search", request: "search", version: "2.0", crs: "EPSG:4326", size: "100", page: "1", query: "*", type: "place",
            bbox: [+lo - dx, +la - dy, +lo + dx, +la + dy].map((v) => v.toFixed(6)).join(",") }, env.VWORLD_KEY)).catch(() => null) : null]);
        const at = addressPlaces(vwItems(around), b.address);
        return { ...b, building: b.building || at.main, places: shops, at: at.list.filter((x) => x.name !== (b.building || at.main) && !shops.some((s) => s.name === x.name)) };
      },
    };
  }
  // 지도 "건물 가게" 층 (2026-12-16): 약 200m 칸 가운데에서 160m 안 가게를 건물마다 하나로 (가게 수 · 이름)
  if (pathname === "/w/pub/bldgs") {
    const lat = p.get("lat"), lng = p.get("lng");
    if (!lat || !lng || !COORD.test(lat) || !COORD.test(lng)) return null;
    const la = (Math.round(+lat * 500) / 500).toFixed(3), lo = (Math.round(+lng * 500) / 500).toFixed(3);
    return {
      cacheKey: `bldgs?lat=${la}&lng=${lo}`, ttl: 86400,
      async run(env, get) {
        const qs = new URLSearchParams({ radius: String(BLDG_RADIUS), cx: lo, cy: la, type: "json", numOfRows: "1000", pageNo: "1" });
        return { places: sdscBuildings(await get(`${SDSC}?serviceKey=${encodeKey(env.DATA_GO_KR_KEY)}&${qs}`)) };
      },
    };
  }
  return null;
}

/** "POLYGON ((x y, x y, …))" → [[lat, lng]] (바깥 고리만) */
function polygonOf(s) {
  const m = /\(\(([^()]+)\)/.exec(String(s || ""));
  if (!m) return [];
  return m[1].split(",").map((q) => q.trim().split(/\s+/).map(Number)).filter((v) => v.length >= 2 && v.every(Number.isFinite)).map(([x, y]) => [y, x]);
}
function inside(lat, lng, poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ai, oi] = poly[i], [aj, oj] = poly[j];
    if ((ai > lat) !== (aj > lat) && lng < ((oj - oi) * (lat - ai)) / (aj - ai) + oi) hit = !hit;
  }
  return hit;
}
/**
 * 주요상권 반경 응답 → 이 자리가 들어간 상권 {name, no, inside: true}, 없으면 200m 안 가장 가까운 상권 {…, inside: false, dist}, 그것도 없으면 null.
 * (상권은 역 출구·대학가 같은 이름: "강남역9번 출구")
 */
export function sdscZone(body, lat, lng) {
  const items = (body && body.body && Array.isArray(body.body.items)) ? body.body.items : [];
  let best = null;
  for (const it of items) {
    const name = String(it.mainTrarNm || "").trim(), poly = polygonOf(it.coords);
    if (!name || poly.length < 3) continue;
    if (inside(lat, lng, poly)) return { name, no: String(it.trarNo || ""), inside: true };
    const d = Math.min(...poly.map(([a, o]) => meters(lat, lng, a, o)));
    if (d <= 200 && (!best || d < best.dist)) best = { name, no: String(it.trarNo || ""), inside: false, dist: Math.round(d) };
  }
  return best;
}
/** 지도 건물 칸 반경(m): 칸(0.002도, 약 220×180m)의 대각선 절반보다 조금 넓게 */
export const BLDG_RADIUS = 160;

/** 상가정보 건물 단위 목록 (큰 건물은 수백 곳이라 1,000까지) */
async function buildingShops(env, get, key) {
  const qs = new URLSearchParams({ key, type: "json", numOfRows: "1000", pageNo: "1" });
  return sdscBuilding(await get(`${SDSC_BLDG}?serviceKey=${encodeKey(env.DATA_GO_KR_KEY)}&${qs}`));
}

/** 브이월드 도로명주소 건물 응답 → { key: 건물관리번호, building: 건물 이름, address: 도로명 } (없으면 null) */
export function spbdBuilding(body) {
  const r = body && body.response;
  const f = r && r.status === "OK" && r.result && r.result.featureCollection && Array.isArray(r.result.featureCollection.features) ? r.result.featureCollection.features[0] : null;
  const a = (f && f.properties) || {};
  const key = String(a.bd_mgt_sn || "");
  if (!/^\d{10,30}$/.test(key)) return null;
  const no = String(a.buld_no || "").trim();
  const road = [a.sido, a.sigungu, a.rd_nm].map((v) => String(v || "").trim()).filter(Boolean).join(" ");
  return { key, building: String(a.buld_nm || "").trim() || null, address: road ? (no && no !== "0" ? road + " " + no : road) : null };
}

/** 상가정보 반경 응답 → 이 자리에서 25m 안 가장 가까운 가게의 건물 { key, building, address } (없으면 null) */
export function nearestBuilding(body, lat, lng, maxM = 25) {
  const items = (body && body.body && Array.isArray(body.body.items)) ? body.body.items : [];
  let best = null;
  for (const it of items) {
    const key = String(it.bldMngNo || ""), la = num(it.lat), lo = num(it.lon);
    if (!/^\d{10,30}$/.test(key) || la == null || lo == null) continue;
    const d = meters(lat, lng, la, lo);
    if (d <= maxM && (!best || d < best.d)) best = { d, key, building: String(it.bldNm || "").trim() || null, address: String(it.rdnmAdr || it.lnoAdr || "").trim() || null };
  }
  return best && { key: best.key, building: best.building, address: best.address };
}

/** 상가정보 반경 응답 → 건물마다 하나 [{bldg, name, address, lat, lng, count, top}] (가게 많은 건물 먼저, top: 이름 셋) */
export function sdscBuildings(body) {
  const items = (body && body.body && Array.isArray(body.body.items)) ? body.body.items : [];
  const by = new Map();
  for (const it of items) {
    const key = String(it.bldMngNo || ""), la = num(it.lat), lo = num(it.lon), nm = String(it.bizesNm || "").trim();
    if (!/^\d{10,30}$/.test(key) || la == null || lo == null || !nm) continue;
    let b = by.get(key);
    if (!b) by.set(key, b = { bldg: key, name: String(it.bldNm || "").trim() || null, address: String(it.rdnmAdr || it.lnoAdr || "").trim() || null, la: 0, lo: 0, count: 0, names: [] });
    b.la += la; b.lo += lo; b.count++;
    if (b.names.length < 3) b.names.push(nm);
  }
  return [...by.values()].map((b) => ({ bldg: b.bldg, name: b.name, address: b.address, lat: +(b.la / b.count).toFixed(6), lng: +(b.lo / b.count).toFixed(6), count: b.count, top: b.names }))
    .sort((a, b) => b.count - a.count);
}

/** 건물 안 가게 응답 → [{name, category, floor}] (층 낮은 순, 같은 이름은 하나) */
export function sdscBuilding(body) {
  const items = (body && body.body && Array.isArray(body.body.items)) ? body.body.items : [];
  const seen = new Set(), out = [];
  for (const it of items) {
    const nm = String(it.bizesNm || "").trim(), br = String(it.brchNm || "").trim();
    if (!nm) continue;
    const name = br ? `${nm} ${br}` : nm;
    if (seen.has(name)) continue;
    seen.add(name);
    const f = String(it.flrNo || "").trim();
    out.push({ name, category: String(it.indsSclsNm || "").trim() || null, floor: f || null });
  }
  const fl = (f) => (f == null ? 0.5 : /^B|지하/i.test(f) ? -parseInt(f.replace(/\D/g, "") || "1", 10) : parseInt(f, 10) || 0.5);
  return out.sort((a, b) => fl(a.floor) - fl(b.floor));
}

/**
 * 앱 분류 단추 코드 → 상가정보 업종 (2023 상권업종분류). 은행(BK9)은 상가정보에 없어 브이월드 장소([vworldBanks]), 지하철역(SW8)은 앱 역 자료
 * keep: 받은 것 중 남길 소분류 코드 (병원: 병원·의원만, 산후조리원 같은 기타 보건 빼고)
 */
// 상가정보에 업종이 잘못 적힌 가게 (2026-11-24: 미용실 "철수파마"가 카페로 나옴): 이름이 다른 업종이면 뺌
const NOT_SHOP = /(파마|헤어|미용|뷰티|네일|피부|왁싱|부동산|공인중개|세탁|수선|학원|교습|교회|성당|의원|병원|약국|안경|휴대폰|모텔|여관|노래|피씨방|PC방|당구|사무소|사무실|협회|조합|공업사|카센터)/i;
export const STORE_CATS = {
  CS2: { q: { indsSclsCd: "G20405" }, bad: NOT_SHOP },          // 편의점
  CE7: { q: { indsSclsCd: "I21201" }, bad: NOT_SHOP },          // 카페
  // 음식 (한식·중식·일식·서양식·간이·주점 등, 카페는 카페 단추로). 일반·무도 유흥 주점(I21101·I21102)은 음식점이 아니라 뺌 (2026-12-17: 음식점 목록이 음악홀로 가득)
  FD6: { q: { indsLclsCd: "I2" }, keep: /^I2(?!12|1101|1102)/, bad: NOT_SHOP },
  PM9: { q: { indsSclsCd: "G21501" }, need: /약국|약방/ },       // 약국 (이름에 약국·약방이 있는 것만)
  HP8: { q: { indsLclsCd: "Q1" }, keep: /^Q10[12]/ },  // 병원·의원
  BK9: { bank: true },                                  // 은행
};

// ── 은행 (브이월드 장소, 2026-12-22 카카오 대신) ──
/** 브이월드에 물을 말: 이름·분류에 이 말이 든 곳이 나옴. 지역 농·축협과 새마을금고·신협은 "은행"으로 안 나와서 따로 */
export const BANK_QUERIES = ["은행", "농협", "새마을금고", "신협", "iM뱅크"];
const BANK_CAT = /(은행|뱅크|새마을금고|신협|신용협동조합)$/;
const BANK_NAME = /(은행|뱅크|농협|축협|수협|새마을금고|신협|신용협동조합)/;
const BRANCH = /(지점|본점|지소|출장소|영업부|금융센터|신협|새마을금고|\(출\))$/;
const NOT_BANK = /(입구|출구|주차장|자판기|ATM|365|박물관|전시관|어린이집|하나로|마트|주유소|대리점|생명|보험|손해|공제|창고|자재|농기계|경제사업|장례|요양|한국은행|수출입은행|혈액은행|현금)/i;
const BANK_BRANDS = [["국민은행", "KB국민은행"], ["신한은행", "신한은행"], ["우리은행", "우리은행"], ["하나은행", "하나은행"], ["외환은행", "하나은행"], ["농협은행", "NH농협은행"],
  ["기업은행", "IBK기업은행"], ["산업은행", "KDB산업은행"], ["제일은행", "SC제일은행"], ["스탠다드차타드", "SC제일은행"], ["씨티은행", "한국씨티은행"], ["수협은행", "Sh수협은행"],
  ["전북은행", "전북은행"], ["광주은행", "광주은행"], ["부산은행", "BNK부산은행"], ["경남은행", "BNK경남은행"], ["제주은행", "제주은행"], ["대구은행", "iM뱅크"], ["아이엠뱅크", "iM뱅크"], ["iM뱅크", "iM뱅크"],
  ["새마을금고", "새마을금고"], ["신협", "신협"], ["신용협동조합", "신협"], ["축협", "축협"], ["농협", "농협"], ["수협", "수협"]];
const brandOf = (t) => (BANK_BRANDS.find(([k]) => t.toLowerCase().includes(k.toLowerCase())) || [])[1] || null;

/**
 * 브이월드 장소 답들 → 가까운 순 은행 [{name, address, lat, lng, category, dist}].
 * 같은 지점이 "전주지점"·"KB국민은행 전주종합금융센터"·"○○빌딩/KB국민은행…지점" 처럼 여러 줄이라, 같은 은행이 80m 안이면 이름이 가장 온전한 하나만
 */
export function vworldBanks(bodies, lat, lng, maxM = 1500) {
  const all = [];
  for (const it of bodies.flatMap(vwItems)) {
    const la = num(it.point && it.point.y), lo = num(it.point && it.point.x);
    const title = String(it.title || "").split("/").pop().trim();
    if (la == null || lo == null || !title || NOT_BANK.test(title)) continue;
    const cat = String(it.category || "").split(">").map((s) => s.trim()).filter(Boolean).pop() || "";
    if (cat === "한국은행") continue;
    const isBank = BANK_CAT.test(cat);
    // 분류가 은행이거나, 건물·기관 자료인데 이름이 "○○농협 ○○지점" 꼴인 것
    const gov = cat === "공공기관" && /^(중소기업은행|한국산업은행)/.test(title);
    if (!isBank && !gov && !(/근린생활시설|업무시설|금융/.test(String(it.category || "")) && BANK_NAME.test(title) && BRANCH.test(title))) continue;
    const brand = brandOf(title) || brandOf(cat) || (isBank ? cat : null);
    if (!brand) continue;
    let name = title.replace(/^중소기업은행\s*/, "IBK기업은행 ").replace(/^한국산업은행\s*/, "KDB산업은행 ").trim();
    if (!brandOf(name) && !(brand === "은행" && name.includes("은행"))) name = `${brand} ${name}`;
    const d = meters(lat, lng, la, lo), a = it.address || {};
    if (d > maxM) continue;
    all.push({ brand, q: (isBank ? 0 : 2) + (brandOf(title) ? 0 : 1), name, address: a.road || a.parcel || null, lat: la, lng: lo, category: "은행", dist: Math.round(d) });
  }
  all.sort((x, y) => x.q - y.q || x.dist - y.dist);
  const out = [];
  for (const p of all) if (!out.some((o) => o.brand === p.brand && meters(o.lat, o.lng, p.lat, p.lng) < 80)) out.push(p);
  return out.sort((x, y) => x.dist - y.dist).map(({ brand, q, ...p }) => p);
}
const STORE_RADII = [300, 800, 1500], STORE_MAX = 15;

/** 같은 가게인지 볼 이름 (상가정보에 'GS25서귀 광장점'·'지에스25서귀 광장점' 처럼 같은 가게가 두 번 있음) */
const storeKey = (s) => String(s).toLowerCase().replace(/[\s.·()\-_]/g, "")
  .replace(/^gs25/, "지에스25").replace(/^cu/, "씨유").replace(/^emart24/, "이마트24").replace(/^(7eleven|세븐일레븐)/, "세븐일레븐");

/** 상가정보 응답 → 가까운 순 장소 (이름에 지점명을 붙임, 30m 안 같은 이름은 하나). 자료가 없으면(NODATA) 빈 목록 */
export function sdscStores(body, lat, lng, keep = null, bad = null, need = null) {
  const items = (body && body.body && Array.isArray(body.body.items)) ? body.body.items : [];
  const out = [];
  for (const it of items) {
    const la = num(it.lat), lo = num(it.lon), nm = String(it.bizesNm || "").trim();
    if (la == null || lo == null || !nm) continue;
    if (keep && !keep.test(String(it.indsSclsCd || ""))) continue;
    if ((bad && bad.test(nm)) || (need && !need.test(nm))) continue;
    const br = String(it.brchNm || "").trim();
    const name = br ? `${nm} ${br}` : nm, k = storeKey(name);
    if (out.some((p) => p.k === k && meters(p.lat, p.lng, la, lo) < 30)) continue;
    out.push({ k, name, address: it.rdnmAdr || it.lnoAdr || null, lat: la, lng: lo,
      category: String(it.indsSclsNm || "").trim() || null, dist: Math.round(meters(lat, lng, la, lo)),
      bldg: /^\d{10,30}$/.test(String(it.bldMngNo || "")) ? String(it.bldMngNo) : null, building: String(it.bldNm || "").trim() || null });
  }
  return out.sort((a, b) => a.dist - b.dist).map(({ k, ...p }) => p);
}

/** 상가정보 가게 중 이름(지점명 포함)에 검색어가 든 곳 (띄어쓰기·대소문자 무시, 꼭 맞는 이름 먼저, 가까운 순) */
export function storesMatching(stores, query) {
  const q = storeKey(query);
  if (!q) return [];
  return stores.filter((p) => storeKey(p.name).includes(q))
    .map((p) => ({ p, r: storeKey(p.name).startsWith(q) ? 0 : 1 }))
    .sort((a, b) => a.r - b.r || a.p.dist - b.p.dist)
    .map(({ p }) => ({ name: p.name, address: p.address, lat: p.lat, lng: p.lng, category: p.category }));
}

/**
 * 지도 가운데 둘레(500m, 모자라면 1km)에서 이름으로 찾기. 상가정보는 이름으로 못 물어서 반경 안 가게를 받아 거름.
 * 도심은 가게가 많아(홍대 500m 5,405곳, 1km 12,901곳) 여러 쪽을 받음 (첫 쪽만 보면 스타벅스가 빠졌음, 2026-12-18).
 * 상가정보는 국내 중계(집 노트북)를 거쳐 오는데 압축이 안 돼 1,000곳 한 쪽(1.2MB)에 10초 넘게 걸림 (홍대 첫 검색 48초):
 * - 한 쪽을 300곳으로 작게, 3쪽씩 차례로 (한꺼번에 부르면 공공데이터포털이 429)
 * - 받은 쪽은 쪽마다 하루 저장 → 검색할수록 그 동네 저장분이 쌓여 빨라짐
 * - 8초 안에 받은 것으로 먼저 답하고, 나머지 쪽은 뒤에서(ctx.waitUntil) 이어 받음
 * 쪽은 가게 번호(등록 순)로 나뉘어 최근 등록한 가게(강남역 스타벅스 14곳)가 맨 뒤 쪽에 있음 → 쪽 수 상한을 반경 안 전부가 들어가게 (강남역 500m 7,140곳)
 * 다이소·맥도날드처럼 상가정보에 아예 없는 가게는 못 찾음 (홍대 1km 안 0곳)
 */
const NAME_RADII = [500, 1000], NAME_ROWS = 300, NAME_PAGES = { 500: 40, 1000: 60 }, AREA_GRID = 0.003, AREA_TTL = 86400, NAME_BUDGET_MS = 8000;
export async function storesByName(env, get, q, at, ctx = null, budgetMs = NAME_BUDGET_MS) {
  const end = Date.now() + budgetMs;
  let found = [], seen = "";
  for (const r of NAME_RADII) {
    const left = end - Date.now();
    if (left <= 0) break;
    const area = areaStores(env, get, at, r);
    const timer = new Promise((ok) => setTimeout(() => ok(null), left));
    const items = await Promise.race([area.done, timer]);
    if (!items && ctx && ctx.waitUntil) ctx.waitUntil(area.done.catch(() => null));
    const list = items || area.got;
    found = storesMatching(sdscStores({ body: { items: list } }, at[0], at[1]), q);
    seen += `${seen ? " " : ""}${r}m ${list.length}/${area.got.total || "?"}`;   // 훑은 가게 수/반경 안 전체 (답의 sseen, 덜 받았으면 결과가 모자랄 수 있음)
    // 못 받은 쪽(중계 실패 등)이 있으면 이 반경을 다 본 게 아니므로 더 넓히지 않음 (강남역 500m 스타벅스 14곳을 두고 1km 로 넘어갔음)
    if (found.length >= 3 || !items || area.got.failed) break;
  }
  const out = found.slice(0, 15);
  out.seen = seen;
  return out;
}

/** 쪽 2..count+1 을 conc 쪽씩 차례로. 실패(429 등)는 잠깐 쉬고 한 번 더, 그래도 안 되면 null */
export async function pagesInTurn(fetchPage, count, { conc = 3, wait = 500 } = {}) {
  const once = (n) => fetchPage(n).catch(() => new Promise((ok) => setTimeout(ok, wait)).then(() => fetchPage(n)).catch(() => null));
  const out = [];
  for (let i = 0; i < count; i += conc) out.push(...await Promise.all(Array.from({ length: Math.min(conc, count - i) }, (_, j) => once(i + j + 2))));
  return out;
}

/** 지도 가운데를 약 300m 칸에 맞춘 둘레 r 안 가게. {done: 다 받은 목록 Promise, got: 지금까지 받은 가게 (기다리다 끊을 때 씀)} */
function areaStores(env, get, at, r) {
  const got = [];
  return { got, done: areaStoresAll(env, get, at, r, got) };
}
const slim = ({ bizesNm, brchNm, indsSclsCd, indsSclsNm, rdnmAdr, lnoAdr, lat, lon }) => ({ bizesNm, brchNm, indsSclsCd, indsSclsNm, rdnmAdr, lnoAdr, lat, lon });
async function areaStoresAll(env, get, at, r, got) {
  const cy = (Math.round(at[0] / AREA_GRID) * AREA_GRID).toFixed(4), cx = (Math.round(at[1] / AREA_GRID) * AREA_GRID).toFixed(4);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  // 한 쪽 = {total, items(이름 찾기에 쓰는 칸만)}. 저장에 있으면 그것, 없으면 받아서 하루 저장
  const page = async (n) => {
    const key = new Request(`https://cache.tagohub/sdscpage1/${r}/${cy},${cx}/${n}`);
    const hit = cache && await cache.match(key).catch(() => null);
    let p = hit ? await hit.json().catch(() => null) : null;
    if (!p) {
      const b = await get(`${SDSC}?serviceKey=${encodeKey(env.DATA_GO_KR_KEY)}&` + new URLSearchParams({ radius: String(r), cx, cy, type: "json", numOfRows: String(NAME_ROWS), pageNo: String(n) }));
      p = { total: +(b && b.body && b.body.totalCount) || 0, items: (b && b.body && Array.isArray(b.body.items) ? b.body.items : []).map(slim) };
      if (cache && (p.items.length || n === 1)) await cache.put(key, new Response(JSON.stringify(p), { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${AREA_TTL}` } })).catch(() => {});
    }
    got.push(...p.items);
    return p;
  };
  const first = await page(1);
  got.total = first.total;
  const more = await pagesInTurn(page, Math.max(0, Math.min(NAME_PAGES[r], Math.ceil(first.total / NAME_ROWS)) - 1));
  got.failed = more.filter((p) => !p).length;
  return [first, ...more].flatMap((p) => (p ? p.items : []));
}

/** 키 이름 (없으면 그 요청은 500) */
const NEEDS = { "/w/pub/place": "VWORLD_KEY", "/w/pub/address": "VWORLD_KEY", "/w/pub/where": "VWORLD_KEY", "/w/pub/gas": "OPINET_KEY", "/w/pub/store": "DATA_GO_KR_KEY", "/w/pub/zone": "DATA_GO_KR_KEY", "/w/pub/building": "DATA_GO_KR_KEY", "/w/pub/here": "DATA_GO_KR_KEY", "/w/pub/bldgs": "DATA_GO_KR_KEY" };

/** GET /w/pub/... (src/index.js). limit: 저장에 없을 때만 주소마다 분당 제한 */
export async function handlePub(request, url, env, ctx, { fetcher = fetch, limit = null } = {}) {
  const job = pubRequest(url.pathname, url.search);
  if (!job) return new Response(JSON.stringify({ error: "bad request" }), { status: 400, headers: HEADERS });
  if (!env[NEEDS[url.pathname]]) return new Response(JSON.stringify({ error: "server key missing" }), { status: 500, headers: HEADERS });
  const cache = typeof caches !== "undefined" ? caches.default : null;
  // pub2: 첫 배포 때 브이월드가 막혀 카카오·빈 결과가 저장됐던 것 버림
  const key = new Request("https://cache.tagohub/pub2/" + job.cacheKey);
  const hit = cache && await cache.match(key);
  if (hit) { const out = new Response(hit.body, hit); out.headers.set("X-Cache", "HIT"); return out; }
  if (limit && !(await limit())) return new Response(JSON.stringify({ error: "too many requests" }), { status: 429, headers: { ...HEADERS, "Retry-After": "60" } });
  const get = async (u, headers = {}) => {
    const res = await fetcher(u, { headers: { "User-Agent": "TagoHub", Accept: "application/json", ...headers } });
    // 상가정보 등 공공데이터포털에 물은 수 (/w/use): 키가 든 주소 대신 경로만 넘김
    if (env.DB && u.startsWith("https://apis.data.go.kr/")) ctx.waitUntil(noteUse(env.DB, u.slice(23).split("?")[0], "web").catch(() => false));
    if (!res.ok) throw new Error("HTTP " + res.status);
    return JSON.parse((await res.text()).trim());
  };
  try {
    const data = await job.run(env, get, ctx);
    const short = typeof data.short === "number" ? data.short : !!data.short;
    delete data.short;
    // 빈 결과는 짧게 (공공기관이 잠깐 안 될 때 하루 동안 빈 답이 나가지 않게). 서버 저장뿐 아니라 브라우저에 주는 답도
    // (예전엔 브라우저 답에 하루가 붙어 브이월드가 돌아와도 그 브라우저에선 하루 동안 빈 결과였음, 2026-12-02)
    const empty = Array.isArray(data.places) ? !data.places.length : Array.isArray(data.stations) ? !data.stations.length : !data.name && !data.none;
    const out = new Response(JSON.stringify(data), { headers: { ...HEADERS, "Cache-Control": "public, max-age=" + (typeof short === "number" ? short : short || empty ? 300 : job.ttl), "X-Cache": "MISS" } });
    if (cache) ctx.waitUntil(cache.put(key, out.clone()));
    return out;
  } catch (e) {
    return new Response(JSON.stringify({ error: "upstream", detail: safeError(e) }), { status: 502, headers: HEADERS });
  }
}
