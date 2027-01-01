// 버스 자료 (Compose 웹 WebRepo.kt·MetroBus.kt 와 같은 규칙).
// 정류장 찾기는 서버 이름 조각(/data/names), 도착은 웹 통로(/w/dg/1613000 TAGO, /w/bus/seoul|gg 서울·경기).
import { cached, getText, getJson, xmlRows, findRows, num, int, str, meters, cacheGet, cachePut, naturalCompare, scheduleDay, seoulNow } from "./core.js";
import { headingOf, norm360, turnBy, vehicleScale } from "./vehicle3d.js";
import { edgesOf, fitOffset, FIT_DAYS } from "./routerows.js";
import * as Edits from "./edits.js";
import { seoulTime, dropOld } from "./busahead.js";

/** 화면에 보일 노선 번호: 포항 TAGO "206(기본)" → "206", "206(기본-자명경유)" → "206(자명경유)" (앱 Mappers.routeNo 와 같음) */
export const cleanNo = (s) => String(s ?? "").replace(/\(기본\)/g, "").replace(/\(기본-/g, "(").trim();

// ── 자료 조각 주소 (pipeline/build_web_data.py 와 같게) ──
export function bucket(id) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(id)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h % 1024;
}
export const tileName = (lat, lng) => `${Math.floor(lat * 10)}_${Math.floor(lng * 10)}`;
export function tileNames(s, w, n, e) {
  const out = [];
  for (let a = Math.floor(s * 10); a <= Math.floor(n * 10); a++) for (let o = Math.floor(w * 10); o <= Math.floor(e * 10); o++) out.push(`${a}_${o}`);
  return out;
}

// 인천 정류장·노선 id 바뀐 것 맞추기 (TagoIds.kt)
export function currentId(id) {
  if (id.length < 5 || !id.startsWith("ICB")) return id;
  return id[3] === "1" ? "ICB3" + id.slice(4) : id[3] === "2" ? "ICB4" + id.slice(4) : id;
}
export function legacyId(id) {
  if (id.length < 5 || !id.startsWith("ICB")) return id;
  return id[3] === "3" ? "ICB1" + id.slice(4) : id[3] === "4" ? "ICB2" + id.slice(4) : id;
}

/** 조각 한 줄 → 정류장 {id, name, lat, lng, no, city, routes, spot}.
 * spot: 한 점으로 묶인 정류장의 대표 id (pipeline/stop_spots.py — 같은 방면에 시군마다 쪼개진 정류장), 혼자면 null, 옛 자료면 undefined */
function stopOf(a) {
  if (!Array.isArray(a) || a[0] == null) return null;
  let lat = num(a[2]), lng = num(a[3]);
  // 지도에서 손으로 고친 위치가 있으면 그것 (edits.js)
  const fix = Edits.stopFix(String(a[0]));
  if (fix) { lat = fix[0]; lng = fix[1]; }
  if (lat == null || lng == null) return null;
  return { id: String(a[0]), name: String(a[1] ?? ""), lat, lng, no: str(a[4]) && a[4] !== "null" ? String(a[4]) : null, city: String(a[5] ?? ""), routes: (a[6] || []).map(String),
    spot: a.length > 7 ? (a[7] == null ? null : String(a[7])) : undefined };
}
const parseStops = (rows) => (Array.isArray(rows) ? rows.map(stopOf).filter(Boolean) : []);

async function tile(name) { try { const rows = await cached(`data/tiles/${name}.json`); await Edits.ready(); return parseStops(rows); } catch (e) { return []; } }

const SAME_SPOT_M = 30, SAME_NO_M = 500, BORROW_M = 120;
/** 정류장 번호: "0"·빈 값은 번호 없음 (경기 미정차 정류장은 모두 "0" 이라 500m 안이면 서로 다른 정류장이 같은 정류장으로 묶였음, 2026-11-30 삼례IC·익산JC) */
const stopNo = (n) => { const v = String(n ?? "").trim(); return v && !/^0+$/.test(v) ? v : null; };
export function sameStop(a, b) {
  const d = meters(a.lat, a.lng, b.lat, b.lng);
  const an = stopNo(a.no), bn = stopNo(b.no);
  if (an && an === bn && d <= SAME_NO_M) return true;
  // 같은 지역에서 번호가 다르면 다른 정류장 (길 건너 맞은편 정류장은 이름이 같고 20~30m 떨어져 있음)
  if (a.city === b.city && an && bn && an !== bn) return false;
  return a.name === b.name && d <= SAME_SPOT_M;
}
const SAME_NAME_M = 60;
const nameKey = (n) => String(n ?? "").replace(/[\s.·,()[\]\-_]/g, "");
/**
 * 같은 자리 정류장 묶음 (예: 전주 시내버스 정류장과 그 자리에 서는 진안·완주 버스 정류장).
 * 폰 앱 StopMerge.groups · 정류장 짝 표(pipeline/build_stop_companions.js)와 같은 규칙:
 * 다른 시군 정류장이 30m 안이거나 이름이 같고 60m 안이면 후보, 가까운 짝부터 묶고 한 묶음에는 시군마다 하나씩만.
 */
export function spotGroups(stops) {
  const list = [], seen = new Set();
  for (const x of stops) if (x && x.lat != null && x.lng != null && !seen.has(x.id)) { seen.add(x.id); list.push(x); }
  const order = list.map((_, i) => i).sort((a, b) => list[a].lat - list[b].lat);
  const dLat = SAME_NAME_M / 111000, edges = [];
  for (let i = 0; i < order.length; i++) {
    const a = list[order[i]], ka = nameKey(a.name);
    for (let j = i + 1; j < order.length && list[order[j]].lat - a.lat <= dLat; j++) {
      const b = list[order[j]];
      if (a.city === b.city) continue;
      const d = meters(a.lat, a.lng, b.lat, b.lng);
      if (d <= (ka && ka === nameKey(b.name) ? SAME_NAME_M : SAME_SPOT_M)) edges.push([order[i], order[j], d]);
    }
  }
  edges.sort((x, y) => x[2] - y[2] || Math.min(x[0], x[1]) - Math.min(y[0], y[1]) || Math.max(x[0], x[1]) - Math.max(y[0], y[1]));
  const parent = list.map((_, i) => i), cities = list.map((x) => new Set([x.city]));
  const root = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const join = (a, b) => {
    const ra = root(a), rb = root(b);
    if (ra === rb) return;
    const [keep, gone] = ra < rb ? [ra, rb] : [rb, ra];
    parent[gone] = keep;
    for (const c of cities[gone]) cities[keep].add(c);
  };
  // 1) 관리자가 손으로 묶은 것 먼저 (거리·시군 상관없이), 빈 목록은 따로 떼기 (지도 고치기 → 묶기, edits.js)
  // 따로 뗀 정류장이 낀 짝은 뺌: A 에서 B 를 묶은 뒤 B 를 "따로 떼기"하면 A 쪽 기록 때문에 계속 묶여 있었음 (앱 StopMerge.Manual 과 같게)
  const at = new Map(list.map((x, i) => [legacyId(x.id), i])), g = Object.entries(Edits.groupEdits()).filter(([, v]) => Array.isArray(v));
  const apart = new Set(g.filter(([, v]) => !v.length).map(([k]) => legacyId(k)));
  for (const [k, v] of g) {
    if (apart.has(legacyId(k))) continue;
    const a = at.get(legacyId(k));
    for (const o of v) { if (apart.has(legacyId(String(o)))) continue; const b = at.get(legacyId(String(o))); if (a != null && b != null) join(a, b); }
  }
  // 2) 자료에 미리 묶어 둔 점 (방면까지 본 묶음, pipeline/stop_spots.py — 폰 앱 StopMerge 와 같음). 있으면 거리 규칙은 안 씀
  const pre = list.some((x) => x.spot !== undefined);
  if (pre) {
    const first = new Map();
    list.forEach((x, i) => {
      if (!x.spot || apart.has(legacyId(x.id))) return;
      if (first.has(x.spot)) join(first.get(x.spot), i); else first.set(x.spot, i);
    });
  }
  // 3) (옛 자료) 가까운 짝부터. 합칠 두 묶음에 같은 시군이 있으면 안 합침
  for (const [a, b] of pre ? [] : edges) {
    if (apart.has(legacyId(list[a].id)) || apart.has(legacyId(list[b].id))) continue;
    const ra = root(a), rb = root(b);
    if (ra === rb || [...cities[ra]].some((c) => cities[rb].has(c))) continue;
    join(a, b);
  }
  const groups = new Map();
  list.forEach((x, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(x); });
  return [...groups.values()];
}
/**
 * 한 점으로 묶인 정류장 이름을 하나로 ("삼례터미널 · 삼례시외버스터미널"). 이름이 다른데 한 점이면 서는 버스·방면이 같게 보여서
 * 이름도 함께 보여 줌 (2026-11-30). 자기 이름이 먼저, 띄어쓰기·점만 다른 이름이나 다른 이름 안에 든 이름은 빼고, 셋까지
 */
export function joinNames(stop, mates = []) {
  const out = [], keys = [];
  for (const s of [stop, ...mates]) {
    const n = String(s?.name ?? "").trim(), k = nameKey(n);
    if (!k || keys.some((o) => o.includes(k) || k.includes(o))) continue;
    out.push(n); keys.push(k);
    if (out.length >= 3) break;
  }
  return out.join(" · ");
}
/** 그 지역 시내버스 정류장인지 (교통안전공단 TS… 아님. 지도에는 노선 있는 것과 전주·제주 정류장만 들어옴) */
const localStop = (x) => (x.city.startsWith("TS") ? 0 : 1);
/** 노선이 많은 것, 같으면 교통안전공단(TS…) 아닌 것 먼저 */
const byRoutes = (a, b) => b.routes.length - a.routes.length || (a.city.startsWith("TS") ? 1 : 0) - (b.city.startsWith("TS") ? 1 : 0);

/** 같은 이름·같은 자리 정류장 묶기 (노선이 가장 많은 것 하나만) */
function mergeSameSpot(stops) {
  const ordered = [...stops].sort(byRoutes);
  const out = [];
  for (const s of ordered) if (!out.some((o) => sameStop(o, s))) out.push(s);
  return out;
}

/** 자료에서 한 점으로 묶인 정류장(spot 이 같음)은 하나만 (대표 먼저), 다른 이름은 also 에 ("삼례" 검색에 삼례터미널·삼례시외버스터미널이 따로 나왔음) */
function oneBySpot(stops) {
  const out = [], at = new Map();
  for (const s of [...stops].sort((a, b) => (b.spot === b.id ? 1 : 0) - (a.spot === a.id ? 1 : 0) || byRoutes(a, b))) {
    const o = s.spot ? at.get(s.spot) : null;
    if (!o) { out.push(s); if (s.spot) at.set(s.spot, s); continue; }
    (o.mates ||= []).push(s);
  }
  for (const s of out) if (s.mates) { const n = joinNames(s, s.mates); if (n !== s.name) s.also = n; delete s.mates; }
  return out;
}

// ── 초성 검색 ("ㄱㄴㅇ" → 강남역, "강ㄴ" 처럼 섞어도, 2026-12-02. 앱 core/Chosung 과 같은 방식) ──
const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
/** 글자의 초성 번호 (초성 낱자면 그 번호), 한글이 아니면 -1 */
const choIndex = (c) => {
  const i = CHO.indexOf(c);
  if (i >= 0) return i;
  const n = c.charCodeAt(0) - 0xac00;
  return n >= 0 && n < 11172 ? Math.floor(n / 588) : -1;
};
/** 검색어에 초성 낱자(ㄱ~ㅎ)가 있는지 */
export const hasInitials = (q) => [...String(q || "")].some((c) => CHO.includes(c));
/** 이름(띄어쓰기 무시)에서 검색어가 맞는 첫 자리, 없으면 -1. 검색어의 초성 낱자는 그 초성으로 시작하는 글자와 맞음 */
export function choIndexOf(name, q) {
  const n = [...String(name || "").replace(/ /g, "")], k = [...String(q || "").replace(/ /g, "")];
  if (!k.length) return -1;
  outer: for (let i = 0; i + k.length <= n.length; i++) {
    for (let j = 0; j < k.length; j++) {
      const a = n[i + j], b = k[j];
      if (a === b) continue;
      if (CHO.includes(b) && choIndex(a) === CHO.indexOf(b) && !CHO.includes(a)) continue;
      continue outer;
    }
    return i;
  }
  return -1;
}
/** 초성 검색 파일 (앞 두 글자의 초성, pipeline/build_web_data.py cho_keys 와 같음). 두 글자가 안 되면 null */
export function choFile(q) {
  const k = [...String(q || "").replace(/ /g, "")];
  if (k.length < 2) return null;
  const a = choIndex(k[0]), b = choIndex(k[1]);
  return a < 0 || b < 0 ? null : `data/names/cho/${a}_${b}.json`;
}

/**
 * "대전시청" → 대전의 "시청": 검색어 앞이 지역 이름이면 [{code, rest}] (names = 도시코드 → "경기도 광주시").
 * 정류장 이름에는 지역이 안 붙어 있어 대전시청·울산시청·포항시청이 0건이었음 (2026-12-23). 앱 core/CityPrefix 와 같은 규칙
 */
export function cityPrefix(key, names) {
  const out = [];
  for (const [code, full] of Object.entries(names || {})) {
    const short = String(full).split(" ").pop().replace(/(특별자치시|특별자치도|특별시|광역시|시|군)$/, "");
    if (short.length < 2 || !key.startsWith(short)) continue;
    const rest = key.slice(short.length).replace(/^(특별자치|광역|특별)(?=[시도])/, "");
    if (rest.length >= 2) out.push({ code, rest });
  }
  return out;
}
/** 그 지역 안에서 지역 이름을 뺀 나머지로 찾기 (이름 그대로는 하나도 없을 때만) */
async function stopsInCity(key, limit) {
  const parts = cityPrefix(key, (await cities()).names), rows = [];
  for (const { code, rest } of parts) {
    const all = parseStops(await cached(`data/names/${rest.codePointAt(0).toString(16)}.json`).catch(() => []));
    for (const s of all) if (String(s.city) === code && s.name.replace(/ /g, "").includes(rest)) rows.push(s);
  }
  const first = (s) => (parts.some((p) => s.name.replace(/ /g, "").startsWith(p.rest)) ? 0 : 1);
  return oneBySpot(mergeSameSpot(rows))
    .sort((a, b) => first(a) - first(b) || a.name.length - b.name.length || (a.name < b.name ? -1 : 1))
    .slice(0, limit);
}

/** 이름에 검색어가 든 정류장 (이름이 검색어로 시작하는 것 먼저). 초성("ㄱㄴㅇ")도 */
export async function searchStops(query, limit = 60) {
  const q = query.trim();
  if (!q) return [];
  await Edits.ready();
  const key = q.replace(/ /g, "");
  if (hasInitials(key)) {
    const file = choFile(key);
    if (!file) return [];
    const rows = parseStops(await cached(file).catch(() => []));
    const at = new Map(rows.map((s) => [s, choIndexOf(s.name, key)]));
    return oneBySpot(mergeSameSpot(rows.filter((s) => at.get(s) >= 0)))
      .sort((a, b) => ((at.get(a) ?? choIndexOf(a.name, key)) === 0 ? 0 : 1) - ((at.get(b) ?? choIndexOf(b.name, key)) === 0 ? 0 : 1) || a.name.length - b.name.length || (a.name < b.name ? -1 : 1))
      .slice(0, limit);
  }
  const rows = parseStops(await cached(`data/names/${q.codePointAt(0).toString(16)}.json`).catch(() => []));
  const hit = rows.filter((s) => s.name.replace(/ /g, "").includes(key));
  if (!hit.length) return stopsInCity(key, limit);
  return oneBySpot(mergeSameSpot(hit))
    .sort((a, b) => (a.name.startsWith(q) ? 0 : 1) - (b.name.startsWith(q) ? 0 : 1) || a.name.length - b.name.length || (a.name < b.name ? -1 : 1))
    .slice(0, limit);
}

/** 검색어와 첫 글자가 같은 정류장 이름들 (비슷한 이름 추천용, 이름 목록 파일 하나만) */
export async function stopNamesNear(query) {
  const q = query.trim();
  if (!/^[가-힣]/.test(q)) return [];
  return [...new Set(parseStops(await cached(`data/names/${q.codePointAt(0).toString(16)}.json`).catch(() => [])).map((s) => s.name))];
}

/** 정류장 번호(세 자리 이상 숫자)로: 번호가 똑같은 것 먼저, 그다음 그 번호로 시작하는 것 (data/nos/{앞 세 자리}.json, 사용자 요청 2026-12-07) */
export async function searchStopsByNo(query, limit = 20) {
  const q = String(query || "").replace(/[\s-]/g, "");
  if (!/^\d{3,}$/.test(q)) return [];
  await Edits.ready();
  const rows = parseStops(await cached(`data/nos/${q.slice(0, 3)}.json`).catch(() => []));
  // 같은 자리의 다른 시군 정류장(서울·인천에 같은 정류장)은 이름 검색처럼 하나로
  return oneBySpot(mergeSameSpot(rows.filter((s) => String(s.no || "").replace(/\s/g, "").startsWith(q))))
    .sort((a, b) => (a.no === q ? 0 : 1) - (b.no === q ? 0 : 1) || String(a.no).length - String(b.no).length || naturalCompare(String(a.no), String(b.no)))
    .slice(0, limit);
}

/** 노선 번호 표기 맞추기: 띄어쓰기·"-" 빼고 대문자 ("m 4108" → "M4108") */
const routeKey = (s) => String(s || "").replace(/[\s-]/g, "").toUpperCase();
/**
 * 노선 번호가 검색어에 맞는지: 0 똑같음, 1 그 번호로 시작, -1 아님.
 * 검색어에 "-" 가 있으면 "-" 까지 맞아야 함: 예전엔 "3-1" 을 "31" 로 바꿔 찾아 31번이 똑같은 번호로 줄줄이 나왔음 (2026-12-08)
 */
export function routeMatch(no, query) {
  const dash = (s) => String(s || "").replace(/\s/g, "").toUpperCase();
  const q = /-/.test(query) ? dash(query) : routeKey(query);
  const k = /-/.test(query) ? dash(no) : routeKey(no);
  return k === q ? 0 : k.startsWith(q) ? 1 : -1;
}
const SHORT = { 전북: "전라북", 전남: "전라남", 경북: "경상북", 경남: "경상남", 충북: "충청북", 충남: "충청남" };
const bareNo = (s) => s.trim().replace(/([0-9A-Za-z])\s*(번\s*버스|번|버스)$/, "$1");
/**
 * 「임실 201」·「임실201번」·「201 임실」·「전북 임실 201 버스」 → { no: "201", cities: 그 지역 도시 코드 }. 지역이 없으면 cities 는 null.
 * names: 도시 코드 → 이름. 경기 시군은 노선 목록이 한 묶음(GG)이라 "GG" (앱 RouteQuery.kt 와 같음)
 */
export function splitRoute(query, names) {
  const raw = bareNo(String(query || "")), all = Object.entries(names || {}).map(([c, n]) => [c, String(n).split(" ")]);
  const inside = (l, word) => l.filter(([, parts]) => parts.some((x) => x.startsWith(SHORT[word] || word)));
  const words = [], left = [];
  for (const t of raw.split(/\s+/)) (/^[가-힣]{2,}$/.test(t) ? words : left).push(t);
  let no = left.join(" "), hit = words.reduce(inside, all);
  const full = no;   // 「대구 달성6」은 번호가 「달성6」
  // 붙여 쓴 것 (「임실201」). 지역이 아니면(「강남03」·「급행1」) 번호의 일부
  const m = /^([가-힣]{2,})(\d.*)$/.exec(no), glued = m ? inside(hit, m[1]) : [];
  if (glued.length) { words.push(m[1]); no = m[2]; hit = glued; }
  if (!words.length || !hit.length) return { no: raw, cities: null, raw };
  return { no: bareNo(no), cities: new Set(hit.map(([c]) => (/^31/.test(c) ? "GG" : c))), raw: glued.length ? full : raw };
}
/**
 * 번호가 맞는 노선을 차례대로: 적은 말과 번호가 통째로 같은 것(「수성5」·「나주160」은 지역 이름이 든 번호) → 적은 지역 →
 * 번호가 똑같은 것 → 가까이 지나는 것(near: 노선 id) → 짧은 번호. 적은 지역에 똑같은 번호가 없으면(「전주 201」: 전주를 지나지만
 * 임실 노선) 다른 지역 것도. all: data/routes_by_no.json
 */
export function rankRoutes(all, names, query, near = new Set()) {
  const { no: want, cities, raw } = splitRoute(query, names), hits = [];
  for (const [city, nos] of Object.entries(all || {})) {
    const here = !cities || cities.has(city);
    for (const [no, ids] of Object.entries(nos || {})) {
      const a = routeMatch(no, want), b = routeMatch(no, raw);
      if (a < 0 && b < 0) continue;
      for (const id of ids) hits.push({ id, no, city: city === "GG" ? null : city, here, whole: b === 0, exact: a === 0 || b === 0, near: near.has(legacyId(id)) });
    }
  }
  const only = cities && hits.some((h) => h.here && h.exact);
  return (only ? hits.filter((h) => h.here || h.whole) : hits)
    .sort((x, y) => y.whole - x.whole || y.here - x.here || y.exact - x.exact || y.near - x.near || x.no.length - y.no.length || naturalCompare(x.no, y.no));
}
/** 이 둘레(약 8km) 정류장에 서는 노선 id. 자료 조각이 늦으면 기다리지 않음 (가까운 차례만 빠짐) */
const AROUND_WAIT_MS = 1500;
let aroundKey = "", aroundP = null;
function routesAround(at) {
  if (!at) return new Set();
  const d = 0.07, key = at.lat.toFixed(2) + "," + at.lng.toFixed(2);
  if (key !== aroundKey) {
    const s = at.lat - d, n = at.lat + d, w = at.lng - d * 1.2, e = at.lng + d * 1.2;
    aroundKey = key;
    aroundP = Promise.all(tileNames(s, w, n, e).map(tile)).then((l) => {
      const out = new Set();
      for (const x of l.flat()) if (x.lat >= s && x.lat <= n && x.lng >= w && x.lng <= e) for (const id of x.routes) out.add(legacyId(id));
      if (!out.size) aroundKey = "";
      return out;
    });
  }
  return Promise.race([aroundP, new Promise((ok) => setTimeout(() => ok(new Set()), AROUND_WAIT_MS))]);
}
const byNo = () => (byNoP ||= cached("data/routes_by_no.json").catch(() => { byNoP = null; return {}; }));
/**
 * 노선 번호로 (숫자가 든 검색어만, data/routes_by_no.json — 경기 노선은 "GG" 아래). 지역을 함께 적어도 됨 (「임실 201」).
 * at: 가까운 것부터 세울 자리. [{id, no, city, start, end, type, cityName}], more: 번호가 똑같은데 넘쳐서 뺀 수
 */
export async function searchRoutes(query, limit = 30, at = null) {
  const q = routeKey(query);
  if (!q || !/\d/.test(q) || q.length > 24) return [];
  const [all, { names }, near] = await Promise.all([byNo(), cities(), routesAround(at)]);
  const hits = rankRoutes(all, names, query, near), region = !!splitRoute(query, names).cities;
  // 지역을 적었으면 그 지역의 똑같은 번호는 모두 (안동 410 은 49개)
  const top = hits.slice(0, Math.max(limit, region ? hits.filter((h) => h.here && h.exact).length : 0));
  const sums = await routeSums(top.map((h) => h.id)).catch(() => ({}));
  const out = top.map((h) => {
    const s = sums[h.id];
    // 경기(GG…)는 시군을 모름 → "경기"
    return { id: h.id, no: h.no, city: h.city, start: s?.start || null, end: s?.end || null, type: s?.type || null,
      cityName: h.city ? names[h.city] || null : h.id.startsWith("GGB") ? "경기" : null };
  });
  out.sure = !!hits[0]?.exact;   // 적은 번호의 노선이 있음 → 검색 결과에서 노선 탭부터
  out.more = region ? 0 : hits.slice(limit).filter((h) => h.exact).length;
  return out;
}
/** 넘쳐서 못 보인 노선이 있을 때 안내 (없으면 "") */
export const moreRoutes = (l) => (l?.more ? `번호가 같은 노선이 ${l.more}개 더 있어요. 「임실 201」처럼 지역을 함께 적어 보세요.` : "");
/** 번호와 id 를 아는 노선의 도시 {id, no, city} (없으면 null) */
export async function findRoute(id, no) {
  const want = legacyId(id);
  for (const [city, nos] of Object.entries(await byNo())) for (const x of nos?.[no] || []) if (legacyId(x) === want) return { id: x, no, city: city === "GG" ? null : city };
  return null;
}

/** 이 범위 안의 정류장 (지도) */
export async function stopsIn(s, w, n, e, limit = 400) {
  const names = tileNames(s, w, n, e);
  if (names.length > 12) return [];
  const all = (await Promise.all(names.map(tile))).flat();
  // 노선 목록이 없는 정류장은 빼되, 노선을 서버에 물어 채우는 지역은 남김: 교통안전공단(TSB… — 도시 코드가 TS… 인 곳도,
  // 익산 35030·진안 35320 처럼 숫자인 곳도 있음), 제주(JEB), 전주(JUB)
  // 정리된 자료(pipeline/stop_spots.py, 칸 줄에 대표 id 칸이 있음)는 숨길 정류장이 이미 빠져 있어 그대로 (노선 자료가 덜 찬
  // 경기·교통안전공단 정류장, 경기 버스가 서는 서울 정류장도 보이게 — 명동입구B 는 M4108 이 서는데 노선 자료에 없어 안 보였음)
  const inView = all.filter((x) => x.lat >= s && x.lat <= n && x.lng >= w && x.lng <= e &&
    (x.spot !== undefined || x.routes.length || x.city.startsWith("TS") || x.id.startsWith("TSB") || x.id.startsWith("JEB") || x.id.startsWith("JUB")));
  // 같은 자리의 다른 시군 정류장은 점 하나로. 대표는 그 지역 시내버스 정류장(교통안전공단 TS… 아닌 것) — 폰 앱과 같게
  // 미리 묶은 자료면 그 대표(점 자리), 방면이 다른 길 건너 정류장은 이름이 같아도 따로 둠
  const isMain = (x) => (x.spot && x.spot === x.id ? 1 : 0);
  const mainOf = (g) => [...g].sort((x, y) => (isMain(y) - isMain(x)) || (localStop(y) - localStop(x)) || byRoutes(x, y))[0];
  const mains = spotGroups(inView).map(mainOf);
  return (inView.some((x) => x.spot !== undefined) ? mains : mergeSameSpot(mains)).slice(0, limit);
}

/** 자료 조각의 원래 좌표 (손으로 고친 것 적용 전). 못 찾으면 null */
export async function rawStopPos(id, lat, lng) {
  const legacy = legacyId(id);
  for (const name of new Set([tileName(lat, lng), ...tileNames(lat - 0.01, lng - 0.01, lat + 0.01, lng + 0.01)])) {
    const rows = await cached(`data/tiles/${name}.json`).catch(() => []);
    const a = Array.isArray(rows) ? rows.find((x) => Array.isArray(x) && (String(x[0]) === legacy || String(x[0]) === id)) : null;
    if (a && num(a[2]) != null) return [num(a[2]), num(a[3])];
  }
  return null;
}
export async function stopAt(id, lat, lng) {
  const legacy = legacyId(id);
  return (await tile(tileName(lat, lng))).find((s) => s.id === legacy || s.id === id) || null;
}

let citiesP = null;
function cities() {
  if (!citiesP) citiesP = cached("data/cities.json").then((r) => ({ names: r.names || {}, alias: r.alias || {} })).catch(() => ({ names: {}, alias: {} }));
  return citiesP;
}
export async function cityName(code) { return (await cities()).names[code] || null; }

// ── 노선 ──
function sumOf(id, a) {
  if (!Array.isArray(a) || a[0] == null) return null;
  return { id, no: String(a[0]), start: str(a[1]), end: str(a[2]), type: str(a[3]), first: str(a[4]), last: str(a[5]), interval: int(a[6]), intervalSat: int(a[7]), intervalSun: int(a[8]) };
}
/** 오늘(요일 1~7) 배차 간격 */
/** "07:40" → 운행일 기준 분 (03시 전은 전날 운행의 연장, 앱 TagoTime.serviceMinute 와 같음). 못 읽으면 null */
function serviceMin(t) {
  const d = String(t || "").replace(/\D/g, "").padStart(4, "0");
  if (d.length !== 4) return null;
  const h = +d.slice(0, 2), m = +d.slice(2);
  if (m >= 60 || h >= 30) return null;
  const v = h * 60 + m;
  return v < 180 ? v + 1440 : v;
}
/** 시간표상 운행 시간(첫차~막차) 안인지 (앱 TagoTime.inService 와 같음). [nowMin]: 자정 기준 지금 분 (한국 시각) */
export function inService(first, last, nowMin) {
  const f = serviceMin(first), l = serviceMin(last);
  if (f == null || l == null || nowMin == null) return false;
  const n = nowMin < 180 ? nowMin + 1440 : nowMin;
  return f <= n && n <= l;
}
/**
 * 노선 버스가 지금 길 위에 있을 수 있는지: 첫차 20분 전 ~ 막차 + 한 바퀴(정류장 수 × 3분, 적어도 1시간).
 * 전주시 버스 위치 자료는 같은 정류장을 지나는 갈래 노선마다 같은 버스를 붙여 줌: 하루 1번(06:07) 다니는 3-2 동부시장→전주대
 * 노선에 밤에 다니는 3-2 버스 3대가 보였음 (사용자 보고 2026-12-09, 앱 TagoTime.mayRun 과 같음). 첫차·막차를 모르면 true
 */
export function mayRun(first, last, stopCount, nowMin) {
  // serviceMin 은 빈 값을 00:00 으로 읽으므로 먼저 거름
  if (!/\d/.test(first || "") || !/\d/.test(last || "") || nowMin == null) return true;
  const f = serviceMin(first), l = serviceMin(last);
  if (f == null || l == null) return true;
  const trip = Math.max(60, (stopCount || 0) * 3);
  const n = nowMin < 180 ? nowMin + 1440 : nowMin;
  return f - 20 <= n && n <= l + trip;
}
/** 지금 한국 시각 (자정 기준 분) */
export const kstMinute = (ms = Date.now()) => { const d = new Date(ms + 9 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
export const kstSecond = (ms = Date.now()) => Math.floor(((ms + 9 * 3600e3) % 86400e3) / 1000);
export function intervalOn(s, day) { return day === 6 ? s.intervalSat ?? s.interval : day === 7 ? s.intervalSun ?? s.intervalSat ?? s.interval : s.interval; }

export async function routeSums(ids) {
  const out = {};
  await Promise.all([...new Set(ids.map((id) => bucket(id)))].map(async (b) => {
    let file = {};
    try { file = await cached(`data/routesum/${b}.json`); } catch (e) { /* 없음 */ }
    for (const id of ids) if (bucket(id) === b && file[id]) { const s = sumOf(id, file[id]); if (s) out[id] = s; }
  }));
  return out;
}

/**
 * 정류장 검색 결과마다 서는 노선 번호 몇 개 ("버스 140, 402, 3412 외 5" 또는 null).
 * "강남역"처럼 비슷한 이름이 10곳 넘게 나오면 어느 정류장인지 고르기 어려웠음 (2026-11-22 점검).
 * 노선 요약 파일(data/routesum, 조각마다 1KB 안팎)에서 번호만 찾음. 정류장마다 노선 12개까지 (경기 노선은 요약 파일에 없어 빠질 수 있음)
 */
export async function routeNoLabels(stops, show = 4) {
  const sums = await routeSums(stops.flatMap((s) => s.routes.slice(0, 12)));
  return stops.map((s) => {
    const nos = [...new Set(s.routes.slice(0, 12).map((id) => sums[id]?.no).filter(Boolean))].sort(naturalCompare);
    if (!nos.length) return null;
    const shown = nos.slice(0, show), more = Math.max(0, new Set(s.routes).size - shown.length);
    return "버스 " + shown.join(", ") + (more ? ` 외 ${more}` : "");
  });
}

/** 노선 전체 (정류장 순서·좌표·시간표). 파일의 예전 id 로 찾고 지금 id 로 돌려줌.
 * 파일에 없는 노선(전주·제주·교통안전공단 등)은 [city](TAGO 도시코드)로 TAGO 노선 정류장 목록을 물음 */
export async function route(id, city) {
  const [r] = await Promise.all([routeRaw(id, city), Edits.ready()]);
  // 지도에서 손으로 고친 정류장 위치 (edits.js)
  if (r) for (const s of r.stops || []) { const f = s.id && (Edits.stopFix(s.id) || Edits.stopFix(legacyId(s.id))); if (f) { s.lat = f[0]; s.lng = f[1]; } }
  return r;
}
async function routeRaw(id, city) {
  const legacy = legacyId(id);
  const m = (await cached(`data/routes/${bucket(legacy)}.json`).catch(() => ({})))[legacy];
  if (!m || m.no == null) return ggId(id) || (city && /^\d+$/.test(city)) ? savedRoute(id, city) : null;
  const info = Array.isArray(m.info) ? m.info : null;
  const sum = info ? { id: legacy, no: String(m.no), start: str(m.start), end: str(m.end), type: str(m.rtype), first: str(info[0]), last: str(info[1]), interval: int(info[2]), intervalSat: int(info[3]), intervalSun: int(info[4]) } : null;
  const stops = (m.stops || []).map((a) => ({ seq: int(a[0]) || 0, id: str(a[1]), name: String(a[2] ?? ""), lat: num(a[3]), lng: num(a[4]), upDown: str(a[5]) })).sort((a, b) => a.seq - b.seq);
  return { id: currentId(legacy), no: String(m.no), start: str(m.start), end: str(m.end), city: String(m.city ?? ""), region: str(m.region), type: str(m.rtype), sum, stops };
}

/**
 * 서버에 묻지 않고 아는 노선만 (나의 이동 지도의 완주율: 어떤 노선을 탔는지 서버에 알리지 않게).
 * 자료 파일(경기는 data/ggroutes, 나머지 전국은 data/routes)과, 파일에 없으면 전에 열어 봐서 이 브라우저에 남은 것.
 * 모르면 null, 자료를 받지 못했으면 오류
 */
const GG_BUCKETS = 64;
export async function knownRoute(id, city = null) {
  const legacy = legacyId(id);
  let lost = null;
  if (ggId(legacy)) {
    const g = await cached(`data/ggroutes/${bucket(legacy) % GG_BUCKETS}.json`).then((f) => f[legacy]).catch((e) => { lost = e; return null; });
    if (g) return { id: legacy, no: String(g[0]), start: str(g[1]), end: str(g[2]), city: "31", region: "경기", type: null, sum: null,
      stops: g[3].map((a) => ({ seq: int(a[0]) || 0, id: str(a[1]), name: String(a[2] ?? ""), lat: num(a[3]), lng: num(a[4]), upDown: str(a[5]) })) };
  } else {
    const m = (await cached(`data/routes/${bucket(legacy)}.json`))[legacy];
    if (m && m.no != null) return route(id, city);
  }
  for (const c of new Set([city || "", "", "31"])) {
    const s = await cacheGet("route:" + (ggId(id) ? "g2:" : "") + legacy + ":" + c).catch(() => null);
    if (s?.r?.stops?.length) return s.r;
  }
  if (lost) throw lost;
  return null;
}
/** 정류장(점 하나로 묶인 다른 시군 것까지)에 서는 노선 [{id, no}], 자료 파일로만. 번호를 모르는 노선(경기)은 no 가 null */
export async function knownStopRoutes(id, lat, lng) {
  const s = await stopAt(id, lat, lng);
  if (!s) return [];
  const ids = [...new Set([s, ...await spotMates(s)].flatMap((x) => x.routes))], sums = await routeSums(ids);
  return ids.map((x) => ({ id: x, no: sums[x]?.no ? cleanNo(sums[x].no) : null }));
}

/**
 * 자료 조각에 없는 노선(경기·TAGO 지역)은 서버에 물어야 해서 느림 → 이 브라우저에 저장해 두고 다음부터 바로.
 * 저장한 것이 있으면 그것을 주고 뒤에서 새로 받아 저장 (다음에 열 때 반영). 하루 지나면 기다려서 새로 받음
 */
// 저장해 둔 노선 정류장 목록은 30일까지 바로 보여 줌 (서버 쪽은 열 때마다 뒤에서 다시 받아 저장). 예전 하루: 다음 날 열면 다시 기다렸음
const ROUTE_KEEP_MS = 30 * 24 * 3600 * 1000;
async function savedRoute(id, city) {
  // 경기 노선은 2026-11-25 부터 요약(첫차·막차)이 붙음: 그 전에 저장한 것(요약 없음)은 쓰지 않게 열쇠를 바꿈
  const key = "route:" + (ggId(id) ? "g2:" : "") + legacyId(id) + ":" + (city || "");
  const net = () => (ggId(id) ? ggRoute(id) : tagoRoute(id, city))
    // 전주·제주 노선은 TAGO 가 실패하면(하루 한도 초과 등) 전주시·제주 버스정보로 (앱과 같은 자료)
    .catch((e) => { if (/^(JUB|JEB)\d{9}$/.test(legacyId(id))) return null; throw e; })
    .then((r) => {
      if (r && r.stops && r.stops.length) return r;
      const l = legacyId(id);
      return /^JUB\d{9}$/.test(l) ? jeonjuRoute(l) : /^JEB\d{9}$/.test(l) ? jejuRoute(l) : r;
    })
    .then((r) => {
      if (r && r.stops && r.stops.length) cachePut(key, { at: Date.now(), r });
      return r;
    });
  const saved = await cacheGet(key);
  if (!saved || !saved.r || Date.now() - saved.at > ROUTE_KEEP_MS) return net();
  net().catch(() => {});
  // 정류장 고친 위치는 route() 가 덧씌우므로 저장본은 그대로 복사해서 줌
  return JSON.parse(JSON.stringify(saved.r));
}

/**
 * 전주 노선 정류장 차례를 전주시 버스정보(노선별 버스 위치 응답 = 노선 전체 정류장, 앱과 같은 자료)로.
 * 좌표는 이 응답에 없어 정류장 이름 자료(data/names, 이름 첫 글자별)에서 정류장 id 로 찾음
 */
async function jeonjuRoute(id) {
  const x = await getText("w/bus/jeonju/stops/" + id.slice(3));
  const rows = [...new DOMParser().parseFromString(x, "text/xml").getElementsByTagName("list")].map((el) => {
    const r = {};
    for (const c of el.children) r[c.tagName.toLowerCase()] = c.textContent.trim();
    return r;
  });
  const seen = new Set();
  const raw = rows.map((r) => ({ seq: int(r.brsseqno ?? r.brnseqno) || 0, id: r.stopstandardid ? "JUB" + r.stopstandardid : null, name: r.stopkname || "", no: str(r.stopid) }))
    .filter((s) => s.id && !seen.has(s.seq) && seen.add(s.seq))
    .sort((a, b) => a.seq - b.seq);
  if (raw.length < 2) return null;
  return withCoords(id, "35010", "노선", raw);
}

/** 제주 노선 정류장 차례를 제주 버스정보(bus.jeju.go.kr, 앱과 같은 자료)로. 좌표는 정류장 이름 자료에서 */
async function jejuRoute(id) {
  const rows = JSON.parse(await getText("w/bus/jeju/stops/" + id.slice(3)));
  const seen = new Set();
  const raw = (Array.isArray(rows) ? rows : []).map((r) => ({ seq: int(r.STATION_ORD) || 0, id: r.STATION_ID != null ? "JEB" + r.STATION_ID : null, name: String(r.STATION_NM || ""), no: null }))
    .filter((s) => s.id && !seen.has(s.seq) && seen.add(s.seq))
    .sort((a, b) => a.seq - b.seq);
  if (raw.length < 2) return null;
  const no = rows[0] && rows[0].ROUTE_NUM != null ? String(rows[0].ROUTE_NUM) : "노선";
  return withCoords(id, "39", no, raw);
}

/** 정류장 차례 [{seq, id, name, no}] 에 좌표를 정류장 이름 자료(data/names, 이름 첫 글자별)에서 정류장 id 로 찾아 붙여 노선으로 */
async function withCoords(id, city, no, raw) {
  const files = new Map();
  for (const s of raw) {
    const ch = s.name.codePointAt(0)?.toString(16);
    if (ch && !files.has(ch)) files.set(ch, cached(`data/names/${ch}.json`).then(parseStops).catch(() => []));
  }
  const at = new Map();
  for (const f of files.values()) for (const s of await f) at.set(legacyId(s.id), s);
  const stops = raw.map((s) => {
    const k = at.get(s.id);
    return { seq: s.seq, id: s.id, name: s.name, lat: k ? k.lat : null, lng: k ? k.lng : null, upDown: null, no: s.no || (k && k.no) || null };
  });
  if (stops.filter((s) => s.lat != null).length < 2) return null;
  return { id, no, start: stops[0].name, end: stops[stops.length - 1].name, city, region: null, type: null, sum: null, stops };
}

/** TAGO 노선 정류장 목록·기본 정보로 노선 만들기 (서버 웹 통로, 하루 저장) */
async function tagoRoute(id, city) {
  const q = { cityCode: city, routeId: currentId(id) };
  const [stopsXml, info] = await Promise.all([
    getText("w/dg/1613000/BusRouteInfoInqireService/getRouteAcctoThrghSttnList", q),
    getText("w/dg/1613000/BusRouteInfoInqireService/getRouteInfoIem", q).then(xmlRows).then((r) => r[0] || {}).catch(() => ({})),
  ]);
  const stops = xmlRows(stopsXml).map((r) => ({ seq: int(r.nodeord) || 0, id: str(r.nodeid), name: r.nodenm || "", lat: num(r.gpslati), lng: num(r.gpslong), upDown: str(r.updowncd), no: str(r.nodeno) }))
    .sort((a, b) => a.seq - b.seq);
  if (!stops.length) return null;
  const clockOf = (t) => (t && /^\d{3,4}$/.test(t) ? t.padStart(4, "0").replace(/(\d\d)(\d\d)/, "$1:$2") : null);
  const no = info.routeno ? cleanNo(info.routeno) : "노선";
  const sum = { id, no, start: str(info.startnodenm), end: str(info.endnodenm), type: str(info.routetp), first: clockOf(info.startvehicletime), last: clockOf(info.endvehicletime),
    interval: int(info.intervaltime), intervalSat: int(info.intervalsattime), intervalSun: int(info.intervalsuntime) };
  return { id: currentId(id), no, start: sum.start, end: sum.end, city, region: null, type: sum.type, sum, stops };
}

/** 경기 노선 (경기 GBIS 정류장 목록, 서버 하루 저장): 좌표·순번, 회차점까지 상행 */
/**
 * 경기 노선 정보(GBIS getBusRouteInfoItemv2) → 노선 요약 {id, no, start, end, type, first, last, interval, intervalSat, intervalSun} (첫차·막차는 기점 출발 평일).
 * 못 읽으면 null. 경기 노선은 요약이 없어 정류장 시간표가 비었음 (2026-11-25)
 */
export function ggInfoSum(body, id) {
  const it = body?.response?.msgBody?.busRouteInfoItem;
  const x = Array.isArray(it) ? it[0] : it;
  if (!x || typeof x !== "object") return null;
  const t = (v) => { const m = /^(\d{1,2}):?(\d\d)$/.exec(String(v ?? "").trim()); return m ? m[1].padStart(2, "0") + ":" + m[2] : null; };
  const gap = (v) => { const n = int(v); return n > 0 ? n : null; };
  return { id, no: str(x.routeName), start: str(x.startStationName), end: str(x.endStationName), type: str(x.routeTypeName) || GG_TYPES[int(x.routeTypeCd)] || null,
    first: t(x.upFirstTime), last: t(x.upLastTime), interval: gap(x.peekAlloc), intervalSat: gap(x.satPeekAlloc), intervalSun: gap(x.sunPeekAlloc) };
}

async function ggRoute(id) {
  // 노선 정보(첫차·막차·배차)는 같이 물되 못 받아도 정류장 목록은 보여 줌
  const infoP = getText("w/bus/gg/info/" + ggId(id)).then((t) => ggInfoSum(JSON.parse(t), id)).catch(() => null);
  const body = JSON.parse(await getText("w/bus/gg/stops/" + ggId(id)));
  // 정류장이 없다는 답(resultCode 4 "결과가 존재하지 않습니다")만 '없음'(null). 한도·오류 답은 실패로
  const code = body?.response?.msgHeader?.resultCode;
  if (code != null && +code !== 0 && +code !== 4) throw new Error("gbis " + code);
  const rows = findRows(body, "stationId")
    .map((r) => ({ seq: int(r.stationSeq) || 0, id: r.stationId != null ? "GGB" + r.stationId : null, name: String(r.stationName ?? ""), lat: num(r.y), lng: num(r.x), turn: String(r.turnYn || "").toUpperCase() === "Y", no: str(r.mobileNo) }))
    .sort((a, b) => a.seq - b.seq);
  if (!rows.length) return null;
  const t = rows.findIndex((r) => r.turn);
  const stops = rows.map((r, i) => ({ ...r, upDown: t < 0 ? null : i <= t ? "0" : "1" }));
  const start = stops[0].name, end = t >= 0 ? stops[t].name : stops[stops.length - 1].name;
  const sum = await infoP;
  return { id, no: (sum && sum.no) || "노선", start, end, city: "31", region: "경기", type: (sum && sum.type) || null, sum: sum && sum.first ? sum : null, stops };
}

// 정류장 노선 목록은 이 브라우저에 하루 저장해 두고 바로 보여 줌 (서버 확인은 뒤에서, 달라졌으면 onNewer 로 알림).
// 전주시 정류장처럼 자료에 노선 목록이 없는 곳은 서버에 물어야 해서 처음엔 몇 초 걸림
// 정류장을 지나는 노선도 30일까지 바로 (뒤에서 다시 받아 달라졌으면 onNewer)
const STOP_ROUTES_KEEP_MS = 30 * 24 * 3600 * 1000;
const stopRoutesMemo = new Map();
// 누가 지도를 고치면(정류장 묶기·떼기·옮기기) 묶음이 달라지므로 다시 물음
Edits.onChange(() => stopRoutesMemo.clear());
/** 정류장에 서는 노선 요약 (같은 자리 정류장 것까지). 저장해 둔 것이 있으면 바로 */
export async function stopRoutes(stop, { onNewer = null } = {}) {
  // 저장 열쇠에 지도 고치기 판 번호: 정류장을 합치거나 떼면 예전 목록을 쓰지 않음
  await Edits.ready();
  const key = "stoproutes:" + legacyId(stop.id) + ":" + Edits.version();
  // 같은 화면에서 여러 곳이 물어도(지도 카드 방면·정류장 화면) 한 번만
  let m = stopRoutesMemo.get(key);
  if (!m || Date.now() - m.at > 60000) {
    m = { at: Date.now(), p: stopRoutesNet(stop) };
    stopRoutesMemo.set(key, m);
    m.p.then((v) => cachePut(key, { at: Date.now(), v }), () => stopRoutesMemo.delete(key));
  }
  const saved = await cacheGet(key);
  const sig = (l) => l.map((r) => r.id).sort().join(",");
  if (saved && Array.isArray(saved.v) && saved.v.length && Date.now() - saved.at < STOP_ROUTES_KEEP_MS) {
    m.p.then((v) => { if (onNewer && sig(v) !== sig(saved.v)) onNewer(v); }).catch(() => {});
    return saved.v;
  }
  // 처음 보는 정류장: 서버(경기 GBIS 등)에 묻는 목록이 [QUICK_ROUTES_MS] 안에 안 오면 자료 파일 목록부터.
  // 서울 정류장도 같은 자리 경기 정류장 노선을 경기도 자료에 물어(3초 넘게 걸리곤 함) 도착 정보가 그만큼 늦게 떴음 (2026-12-21)
  const quick = stopRoutesNet(stop, { live: false }).catch(() => []);
  const first = await Promise.race([m.p.then((v) => ({ v })), new Promise((r) => setTimeout(() => r(null), QUICK_ROUTES_MS))]).catch(() => null);
  if (first) return first.v;
  const q = await quick;
  if (!q.length) return m.p;
  m.p.then((v) => { if (onNewer && sig(v) !== sig(q)) onNewer(v); }).catch(() => {});
  return q;
}
const QUICK_ROUTES_MS = 800;
async function stopRoutesNet(stop, { live: askLive = true } = {}) {
  const same = await sameSpot(stop);
  const ids = [...new Set([stop, ...same].flatMap((s) => s.routes))];
  const sums = await routeSums(ids);
  // 경기 노선 요약(번호·기점·종점만, 2026-11-23부터)은 서버 실시간 목록(종류·방면, 지금 다니는 노선)이 안 될 때만 씀
  const ggSums = Object.values(sums).filter((s) => ggId(s.id));
  const seen = new Set();
  const out = Object.values(sums).filter((s) => !ggId(s.id)).map((s) => ({ ...s, id: currentId(s.id) })).filter((s) => !seen.has(s.id) && seen.add(s.id));
  // 같은 번호라도 본선·지선·분선처럼 기점·종점이 다르면 다른 노선 → 번호가 아니라 노선 ID(없으면 번호+기점+종점)로 구분
  const sig = (s) => [s.no, (s.start || "").replace(/ /g, ""), (s.end || "").replace(/ /g, "")].join("|");
  const seenSig = new Set(out.map(sig));
  // 자료 조각에 요약이 없는 노선이 있거나, 같은 자리 정류장 중 노선 목록이 비어 있는 곳(전주시 정류장 등)이 있으면
  // 정류장을 지나는 노선을 서버로 물어 채움 (운행 안 하는 노선도 보이게).
  // 노선 목록이 빈 정류장을 묻지 않으면 그 지역 노선은 실시간 도착이 와야 뒤늦게 따로 나타남
  if (!askLive) { for (const s of ggSums) if (!seen.has(s.id)) { seen.add(s.id); out.push({ ...s, city: "31" }); } return out; }
  if (!ids.length || ids.some((id) => !sums[id] || ggId(id)) || [stop, ...same].some((s) => !(s.routes || []).length)) {
    const live = await liveStopRoutes(stop, same).catch(() => []);
    for (const s of live) {
      // 자료 파일 노선과 겹치는지만 번호+기점+종점으로 봄 (받아 온 노선끼리는 ID 가 다르면 경유지만 다른 다른 노선)
      if (seen.has(s.id) || seenSig.has(sig(s))) continue;
      seen.add(s.id); out.push(s);
    }
    // 경기 실시간 목록을 못 받았으면 자료 파일 요약으로라도 (예전엔 경기 노선이 통째로 안 보였음)
    if (!live.some((s) => ggId(s.id))) for (const s of ggSums) if (!seen.has(s.id)) { seen.add(s.id); out.push({ ...s, city: "31" }); }
  }
  return out;
}

/** 정류장을 지나는 노선 (경기 GBIS, TAGO). 시간표는 없고 번호·종류·방향만 */
async function liveStopRoutes(stop, same) {
  const jobs = [];
  for (const g of new Set([stop, ...same].map((s) => ggId(s.id)).filter(Boolean))) {
    jobs.push(getText("w/bus/gg/routes/" + g).then((b) => findRows(JSON.parse(b), "routeId").map((r) => ({
      id: "GGB" + r.routeId, no: String(r.routeName ?? ""), start: null, end: str(r.routeDestName) ? str(r.routeDestName) + " 방면" : null,
      type: str(r.routeTypeName) || GG_TYPES[int(r.routeTypeCd)] || null, city: "31",
    }))));
  }
  // 전주: 전주시 버스정보 (JUB + 9자리, 줄 이름 <list>)
  for (const j of new Set([stop, ...same].map((s) => (/^JUB\d{9}$/.test(s.id) ? s.id.slice(3) : null)).filter(Boolean))) {
    jobs.push(getText("w/bus/jeonju/routes/" + j).then((x) => [...new DOMParser().parseFromString(x, "text/xml").getElementsByTagName("list")].map((el) => {
      const r = {};
      for (const c of el.children) r[c.tagName.toLowerCase()] = c.textContent.trim();
      const no = jeonjuNo(r.brtid, r.brtclass);
      return { id: "JUB" + (r.brtstdid || ""), no, start: str(r.brtsname), end: str(r.brtename), type: jeonjuType(r.brtclass, no, r.brtsname, r.brtename), city: "35010" };
    })));
  }
  for (const [city, node] of (await targets(stop)).tago) {
    jobs.push(getText("w/dg/1613000/BusSttnInfoInqireService/getSttnThrghRouteList", { cityCode: city, nodeid: currentId(node) }).then((x) => xmlRows(x).map((r) => ({
      id: String(r.routeid || ""), no: cleanNo(r.routeno), start: str(r.startnodenm), end: str(r.endnodenm), type: str(r.routetp), city,
    }))));
  }
  const res = await Promise.allSettled(jobs);
  return res.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).filter((s) => s.id && s.no);
}

/** 노선 도로 모양 (서버가 만들어 저장). 못 받으면 null. [city] 는 자료 조각에 없는 노선(전주 등)을 TAGO 로 만들 때 */
/**
 * 노선 모양. 이 브라우저에 저장해 둔 것이 있으면 바로 주고, 서버 쪽은 뒤에서 다시 받아
 * 달라졌으면 저장하고 onNewer(새 모양) 로 알려 줌 (폰 앱처럼 열자마자 그림).
 */
export async function shape(routeId, city, stops, no, { noEdit = false, onNewer = null } = {}) {
  const key = "shape:" + legacyId(routeId) + (noEdit ? ":auto" : "");
  const saved = await cacheGet(key);
  const fresh = shapeNet(routeId, city, stops, no, { noEdit }).then((pts) => {
    if (pts && pts.length >= 2) cachePut(key, Edits.encodePolyline(pts));
    return pts;
  });
  const old = typeof saved === "string" ? decodePolyline(saved, 5) : [];
  if (old.length < 2) return fresh;
  fresh.then((pts) => {
    if (onNewer && pts && pts.length >= 2 && Edits.encodePolyline(pts) !== saved) onNewer(pts);
  }).catch(() => {});
  return old;
}
async function shapeNet(routeId, city, stops, no, { noEdit = false } = {}) {
  // 지도에서 손으로 고친 노선 모양이 있으면 그것 (edits.js)
  if (!noEdit) {
    await Edits.ready();
    const fixed = Edits.busFix(routeId) || Edits.busFix(legacyId(routeId));
    if (fixed) { const pts = decodePolyline(String(fixed), 5); if (pts.length >= 2) return pts; }
  }
  // 앱(폰)이 만들어 서버에 올린 모양이 있으면 그것 → 앱과 웹의 노선 선이 같음 (서버 src/appshape.js)
  try {
    const got = await getJson("w/shape/" + legacyId(routeId), { only: "app" });
    const pts = got && got.poly ? decodePolyline(String(got.poly), 5) : [];
    if (pts.length >= 2) return pts;
  } catch (e) { /* 아직 앱 모양 없음 */ }
  // 앱 안에 든 실제 경로 자료(서울 TBIS·경기 GBIS 경로이력, 자료 조각 shapes/).
  // 정류장과 맞을 때만: 앱과 같은 기준 (정류장 90% 가 선에서 100m 안, 앱 Shapes.fitsStops)
  try {
    const legacy = legacyId(routeId);
    const poly = (await cached(`data/shapes/${bucket(legacy)}.json`).catch(() => ({})))[legacy];
    const pts = poly ? decodePolyline(String(poly), 5) : [];
    if (pts.length >= 2 && (!stops || fitsStops(pts, stops, 100, 0.9))) return pts;
  } catch (e) { /* 서버에서 */ }
  try {
    // v=12: 정류장이 바뀐 노선을 서버가 다시 만든 모양 (브라우저가 하루 들고 있던 예전 응답을 쓰지 않게, 2026-12-01). v=11(예전에 직선으로 저장된 모양을 다시 만든 것, 브라우저가 하루 저장한 예전 응답을 쓰지 않게. v=10: 회차에서 끊어 다시 만든 모양): 노선 번호를 주면 서버가 카카오 경로(앱과 같은 방법)로. 골목으로 돌아 들어가지 않게 다시 만든 모양 (브라우저에 저장된 예전 모양을 쓰지 않게)
    const poly = (await getJson("w/shape/" + legacyId(routeId), /^\d+$/.test(city || "") ? { city, v: 12, no: no || undefined } : { v: 12, no: no || undefined })).poly;
    const pts = decodePolyline(String(poly), 5);
    return pts.length >= 2 ? pts : null;
  } catch (e) { return null; }
}
/** 정류장의 90% 이상이 선에서 maxM 안이면 true */
export function fitsStops(line, stops, maxM = 30, ratio = 0.9) {
  const pts = stops.filter((s) => s.lat != null && s.lng != null);
  if (!pts.length) return true;
  // 정류장을 차례로 이은 거리의 3배+3km 보다 길면 잘못 이어 붙은 모양 (서울 마을버스 강서01: 8km 노선에 200km). 서버 shape.js tooLong 과 같음
  const m = (a, b) => Math.hypot((a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180), (a[0] - b[0]) * 110540);
  let chain = 0, len = 0;
  for (let i = 1; i < pts.length; i++) chain += m([pts[i - 1].lat, pts[i - 1].lng], [pts[i].lat, pts[i].lng]);
  for (let i = 1; i < line.length; i++) len += m(line[i - 1], line[i]);
  if (pts.length >= 2 && len > chain * 3 + 3000) return false;
  let ok = 0;
  for (const s of pts) {
    const kx = 111320 * Math.cos((s.lat * Math.PI) / 180), ky = 110540;
    let best = Infinity;
    for (let i = 0; i < line.length - 1 && best > maxM; i++) {
      const ax = (line[i][1] - s.lng) * kx, ay = (line[i][0] - s.lat) * ky, bx = (line[i + 1][1] - s.lng) * kx, by = (line[i + 1][0] - s.lat) * ky;
      const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    if (best <= maxM) ok++;
  }
  return ok / pts.length >= ratio;
}
export function decodePolyline(s, precision) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let shift = 0, result = 0, b;
    do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < s.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) { lat += next(); if (i >= s.length) break; lng += next(); out.push([lat / f, lng / f]); }
  return out;
}

// ── 서울·경기 (TAGO 에 없음) ──
const ggCity = (c) => c.startsWith("31") || c === "11" || c === "23";
const ggId = (id) => { const r = id.slice(3); return id.startsWith("GGB") && /^\d{9}$/.test(r) ? r : null; };
const seoulId = (id) => { const r = id.slice(3); return id.startsWith("SEB") && /^\d{1,12}$/.test(r) ? r : null; };
const ars = (no) => (no && /^\d{1,5}$/.test(no.trim()) ? no.trim().padStart(5, "0") : null);
const metroId = (id, city) => id.startsWith("SEB") || (id.startsWith("GGB") && ggCity(city));
const tagoStop = (s) => s.city && !metroId(s.id, s.city);

const SEOUL_TYPES = { 1: "공항", 2: "마을", 3: "간선", 4: "지선", 5: "순환", 6: "광역", 7: "인천", 8: "경기", 10: "관광", 13: "동행", 14: "한강", 15: "심야", 0: "공용" };
const GG_TYPES = { 11: "직행좌석형시내버스", 12: "좌석형시내버스", 13: "일반형시내버스", 14: "광역급행형시내버스", 15: "따복형시내버스", 16: "경기순환버스", 21: "직행좌석형농어촌버스", 22: "좌석형농어촌버스", 23: "일반형농어촌버스", 30: "마을버스", 41: "고속형시외버스", 42: "좌석형시외버스", 43: "일반형시외버스", 51: "리무진공항버스", 52: "좌석형공항버스", 53: "일반형공항버스" };
const GG_VEHICLE = { 1: "저상버스", 2: "2층버스", 5: "전세버스", 6: "예약버스", 7: "트롤리" };

/** "8분2초후[4번째 전]", "곧 도착" → [초, 정류장 수] (운행종료 등은 null) */
export function parseArrMsg(m) {
  m = (m || "").trim();
  if (!m || /운행종료|출발대기|회차대기/.test(m)) return null;
  const stops = int(/\[(\d+)번째/.exec(m)?.[1]);
  if (m.includes("곧 도착")) return [30, stops ?? 0];
  const min = int(/(\d+)분/.exec(m)?.[1]), sec = int(/(\d+)초/.exec(m)?.[1]);
  if (min == null && sec == null) return null;
  return [(min || 0) * 60 + (sec || 0), stops];
}
/** 아직 떠나지 않은 버스: "회차대기" → "회차 대기", "출발대기" → "출발 대기", 그 밖은 null (앱 SeoulBus.waitState 와 같음) */
export const waitState = (m) => (/회차대기/.test(m || "") ? "회차 대기" : /출발대기/.test(m || "") ? "출발 대기" : null);

// ── 차 안 혼잡·빈자리 (Crowd, ArrivalText.kt 와 같은 규칙). 없으면 null ──
/** 서울: congestion 0 정보없음 3 여유 4 보통 5 혼잡 6 매우혼잡, isFullFlag 1 만차 */
export function crowdSeoul(c, full) {
  if (String(full ?? "").trim() === "1") return "만차";
  return { 3: "여유", 4: "보통", 5: "혼잡", 6: "매우혼잡" }[String(c ?? "").trim()] || null;
}
/** 경기: 빈자리(-1 정보없음, 좌석 없는 시내버스 0)가 1 이상이면 그것만, 아니면 crowded 1 여유 2 보통 3 혼잡 4 매우혼잡 */
export function crowdGyeonggi(crowded, seats) {
  if (seats != null && seats > 0) return "빈자리 " + seats;
  return { 1: "여유", 2: "보통", 3: "혼잡", 4: "매우혼잡" }[crowded] || null;
}
export function seoulArrivals(body) {
  return findRows(JSON.parse(body), "arrmsg1").flatMap((r) => [1, 2].map((n) => {
    // 회차지·기점에서 기다리는 버스는 시간 없이 그 상태만 (예전엔 "도착 정보 없음"으로 보였음). 두 대 다 기다리면 한 줄만
    const got = parseArrMsg(r["arrmsg" + n]), hold = got ? null : waitState(r["arrmsg" + n]);
    if (!got && (!hold || (n === 2 && waitState(r.arrmsg1)))) return null;
    const p = got || [null, null];
    return { routeId: "SEB" + r.busRouteId, routeNo: str(r.busRouteAbrv) || String(r.rtNm ?? ""), routeType: SEOUL_TYPES[r.routeType] || null,
      vehicleType: r["busType" + n] === "1" ? "저상버스" : r["busType" + n] === "2" ? "굴절버스" : null, prevStops: p[1], arrSeconds: p[0], towards: str(r.adirection), crowd: hold ? null : crowdSeoul(r["congestion" + n], r["isFullFlag" + n]), ...(hold ? { hold } : {}) };
  }).filter(Boolean));
}
function ggArrivals(body) {
  return findRows(JSON.parse(body), "routeId").flatMap((r) => {
    if (String(r.flag || "").toUpperCase() === "STOP") return [];
    return [1, 2].map((n) => {
      const sec = int(r["predictTimeSec" + n]) ?? (int(r["predictTime" + n]) != null ? int(r["predictTime" + n]) * 60 : null);
      if (sec == null) return null;
      return { routeId: "GGB" + r.routeId, routeNo: String(r.routeName ?? ""), routeType: str(r.routeTypeName) || GG_TYPES[int(r.routeTypeCd)] || null,
        vehicleType: GG_VEHICLE[int(r["lowPlate" + n])] || null, prevStops: int(r["locationNo" + n]), arrSeconds: sec, towards: str(r.routeDestName),
        crowd: crowdGyeonggi(int(r["crowded" + n]), int(r["remainSeatCnt" + n])) };
    }).filter(Boolean);
  });
}

// ── 도착 ──
/** [near] 안에서 [stop] 과 한 점으로 묶이는 정류장 (stop 은 빼고) */
function matesIn(stop, near) {
  const g = spotGroups([stop, ...near.filter((o) => o.id !== stop.id)]).find((l) => l.some((o) => o.id === stop.id)) || [];
  return g.filter((o) => o.id !== stop.id);
}
/** 지도에서 이 정류장과 한 점으로 묶인 정류장 (지도 고치기 창에 보여 줌) */
export async function spotMates(stop) {
  const d = 0.005;
  const near = (await Promise.all(tileNames(stop.lat - d, stop.lng - d, stop.lat + d, stop.lng + d).map(tile))).flat();
  return matesIn(stop, near);
}

/** 같은 자리의 다른 시군 정류장 (시군마다 가장 가까운 하나) */
export async function sameSpot(stop) {
  const d = 0.005;
  const near = (await Promise.all(tileNames(stop.lat - d, stop.lng - d, stop.lat + d, stop.lng + d).map(tile))).flat();
  const groups = new Map();
  // 경기 밖에 있는 경기 버스 정류장(인천·서울·청주 등의 GGB): 그 지역 시내버스 정류장이 조금 떨어져 따로 있어 가까운 것 하나씩 함께 봄
  const borrowed = stop.id.startsWith("GGB") && !stop.city.startsWith("31");
  // 지도에서 점 하나로 묶인 같은 자리 정류장 (spotGroups)
  const mine = new Set(matesIn(stop, near).map((o) => o.id));
  for (const o of near) {
    if (o.id === stop.id) continue;
    const m = meters(stop.lat, stop.lng, o.lat, o.lng);
    if (borrowed && !o.id.startsWith("GGB") && o.routes.length && m <= BORROW_M) {
      const k = "near|" + o.id.slice(0, 3), best = groups.get(k);
      if (!best || meters(stop.lat, stop.lng, best.lat, best.lng) > m) groups.set(k, o);
      continue;
    }
    if (!((stopNo(stop.no) && o.no === stop.no && m <= SAME_NO_M) || mine.has(o.id))) continue;
    const k = o.city + "|" + (o.no || o.id);
    const best = groups.get(k);
    if (!best || meters(stop.lat, stop.lng, best.lat, best.lng) > m) groups.set(k, o);
  }
  const out = [...groups.values()];
  // 노선 자료가 없는 TAGO 지역 정류장(교통안전공단 TSB 등): TAGO 는 정류장 파일에 없는 같은 자리 정류장(익산 ISB… 등)으로만 노선을 줌
  if (!stop.routes.length && tagoStop(stop) && !/^(JUB|JEB)/.test(stop.id)) {
    for (const t of await tagoTwins(stop)) if (!out.some((o) => o.id === t.id)) out.push(t);
  }
  return out;
}

/** 이 정류장 자리 150m 안의 같은 이름 TAGO 정류장 (가까운 3곳). 정류장 좌표로만 물음 */
const twinMemo = new Map();
function tagoTwins(stop) {
  if (!twinMemo.has(stop.id)) {
    twinMemo.set(stop.id, (async () => {
      const rows = xmlRows(await getText("w/dg/1613000/BusSttnInfoInqireService/getCrdntPrxmtSttnList", { gpsLati: stop.lat.toFixed(6), gpsLong: stop.lng.toFixed(6) }));
      const key = stop.name.replace(/ /g, "");
      return rows.map((r) => ({ id: str(r.nodeid), name: r.nodenm || "", lat: num(r.gpslati), lng: num(r.gpslong), no: str(r.nodeno), city: String(r.citycode || ""), routes: [] }))
        // 같은 이름은 150m 안, 이름이 달라도 30m 안이면 같은 자리 (예: 익산역 TSB ↔ 2m 옆 "익산역남부" ISB)
        .filter((o) => o.id && o.id !== stop.id && /^\d+$/.test(o.city) && o.lat != null && o.lng != null &&
          meters(stop.lat, stop.lng, o.lat, o.lng) <= (o.name.replace(/ /g, "") === key ? 150 : SAME_SPOT_M))
        .sort((a, b) => meters(stop.lat, stop.lng, a.lat, a.lng) - meters(stop.lat, stop.lng, b.lat, b.lng))
        .slice(0, 3);
    })().catch(() => []));
  }
  return twinMemo.get(stop.id);
}

/** TAGO 에 물을 도시코드 후보 (교통안전공단 TS… 시군은 대응표 → 근처 시군) */
/** 교통안전공단 노선 id 앞번호(TSB 다음 3자리) → 그 노선을 운영하는 시군의 TAGO 코드 (노선 자료 7,035개에서 앞번호마다 시군이 하나뿐, 2026-12-24) */
const TSB_CITY = { 254: "32050", 257: "32310", 259: "32330", 262: "32360", 277: "33340", 279: "33350", 280: "33360", 281: "33370", 282: "33380", 290: "34060", 294: "34330", 300: "34390", 309: "35040", 311: "35060", 313: "35320", 314: "35330", 315: "35340", 316: "35350", 317: "35360", 318: "35370", 319: "35380", 331: "36330", 332: "36350", 335: "36380", 337: "36400", 338: "36410", 342: "36450", 343: "36460", 344: "36470", 345: "36480", 356: "37060", 358: "37080", 359: "37090", 362: "37320", 366: "37360", 367: "37370", 368: "37380", 369: "37390", 371: "37410", 372: "37420", 373: "37430", 383: "38050", 389: "38310", 390: "38320", 391: "38330", 392: "38340", 393: "38350", 394: "38360", 395: "38370", 396: "38380", 397: "38390", 398: "38400" };
/**
 * 정류장에 서는 교통안전공단 노선들을 운영하는 시군. 정류장이 자리한 시군과 달라서(전주 안 진안 버스 정류장 등 전국 2,944곳)
 * 자리한 시군으로만 물으면 도착이 안 왔고, 여러 시군이 서는 곳은 한 시군 버스만 보였음 (앱 StopDb.citiesAt 과 같음)
 */
export const tsbCities = (routes) => [...new Set((routes || []).map((id) => (/^TSB\d{9}$/.test(id) ? TSB_CITY[id.slice(3, 6)] : null)).filter(Boolean))];
async function cityCandidates(stop) {
  const real = stop.id.startsWith("TSB") ? tsbCities(stop.routes) : [];
  if (real.length) return real;
  if (!stop.city.startsWith("TS")) return [stop.city];
  const out = new Set();
  const c = await cities();
  if (c.alias[stop.city]) out.add(c.alias[stop.city]);
  const near = (await Promise.all(tileNames(stop.lat - 0.07, stop.lng - 0.07, stop.lat + 0.07, stop.lng + 0.07).map(tile))).flat()
    .filter((x) => x.id.startsWith("TSB") && /^\d+$/.test(x.city));
  const best = new Map();
  for (const x of near) { const d = (x.lat - stop.lat) ** 2 + (x.lng - stop.lng) ** 2; if (!best.has(x.city) || best.get(x.city) > d) best.set(x.city, d); }
  [...best.entries()].sort((a, b) => a[1] - b[1]).forEach(([k]) => out.add(k));
  return [...out].slice(0, 3);
}

async function targets(stop) {
  const out = [], seen = new Set();
  const same = await sameSpot(stop);
  for (const s of [...same.filter(tagoStop), ...(tagoStop(stop) ? [stop] : [])]) {
    for (const c of await cityCandidates(s)) { const k = c + "|" + s.id; if (!seen.has(k)) { seen.add(k); out.push([c, s.id]); } }
  }
  const metro = new Set();
  for (const s of [stop, ...same]) {
    if (s.id.startsWith("SEB") && ars(s.no)) metro.add("w/bus/seoul/arrival/" + ars(s.no));
  }
  // 같은 자리의 모든 정류장 (예전엔 TAGO 5곳·서울 3곳까지만)
  return { tago: out, metro: [...metro] };
}

/** TAGO 가 같은 버스를 똑같은 두 줄로 줄 때(전주 61 "4정류장 전 · 1203초" 두 번) 한 줄만 (앱 dropRepeated 와 같음, 2026-12-23) */
export function dropRepeated(list) {
  const seen = new Set();
  return list.filter((a) => {
    if (a.arrSeconds == null || a.prevStops == null) return true;
    const k = `${a.routeId}|${a.prevStops}|${a.arrSeconds}`;
    return !seen.has(k) && !!seen.add(k);
  });
}
async function tagoArrivals(city, node) {
  const rows = xmlRows(await getText("w/dg/1613000/ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList", { cityCode: city, nodeId: currentId(node) }));
  return holdRepeats(dropRepeated(rows.map((r) => ({ routeId: r.routeid || "", routeNo: cleanNo(r.routeno), routeType: str(r.routetp), vehicleType: str(r.vehicletp), prevStops: int(r.arrprevstationcnt), arrSeconds: int(r.arrtime), city }))), "T" + node);
}

// ── 교통안전공단 정류장(TSB…) 도착: 전국 52개 시군 ──
// 공공데이터포털(TAGO)은 이 지역 답이 보통 2~3초, 길면 9초 걸리고 1~2분 옛것인데 교통안전공단 버스정보시스템은 0.1초
// (2026-12-30 구례 사용자 보고 "늦게 뜬다", 12곳 같은 순간 비교). 다만 먼 버스(약 20정류장 밖)는 TAGO 에만 있어 뒤에서 받아 더함
/** 공단의 노선 종류 이름("일반형농어촌버스") → 색이 같은 우리 이름 */
const tsbisType = (t) => (/농어촌/.test(t || "") ? "농어촌" : /마을/.test(t || "") ? "마을버스" : /좌석|직행|급행|광역/.test(t || "") ? t : "일반버스");
/** tsbis.kr 정류장 도착 응답 → 도착 목록. 남은 초는 자료 시각(procTime) 기준이라 지난 만큼 뺌. success 가 아니면 null (앱 Tsbis.arrivals 와 같음) */
export function tsbisArrivalList(j, now = Date.now()) {
  if (!j || j.success !== true || !Array.isArray(j.data)) return null;
  const out = [];
  for (const r of j.data) for (const b of r.buses || []) {
    const at = tsbisTime(b.procTime), sec = int(b.arrvTimeSeconds);
    if (at == null || sec == null || !r.routeId || now - at > TSBIS_FRESH_MS) continue;
    // 이미 지나간 버스(다 줄었고 바로 앞이던 것, 1분 넘게 지난 것)는 뺌
    const left = sec - Math.max(0, Math.floor((now - at) / 1000)), stops = int(b.remainStaCnt);
    if (left < -60 || (left < -3 && (stops == null || stops <= 1))) continue;
    // 지금 있는 정류장(curStationNm)은 넣지 않음: 기점 이름과 같으면 "기점 출발 전"으로 바뀌는데, 구례 노선은 기점·종점이 모두 터미널이고 출발 시각표도 없음
    out.push({ routeId: "TSB" + r.routeId, routeNo: cleanNo(r.routeNm), routeType: tsbisType(r.routeTyNm), vehicleType: null, prevStops: stops,
      arrSeconds: Math.max(0, left), city: TSB_CITY[String(r.routeId).slice(0, 3)] || null });
  }
  return out.sort((a, b) => a.arrSeconds - b.arrSeconds);
}
/** 공단 자료가 보여 주는 거리 밖으로 보는 정류장 수 (구례·거창에서 18~20정류장 앞 버스까지 줌) */
export const TSB_FAR_STOPS = 20;
/**
 * TAGO 도착([far], [ageSec]초 전에 받음)에서 공단 자료([near])에 없는 먼 버스만. TAGO 가 1~2분 옛것이라 같은 버스가 두 번 보이지 않게:
 * 공단에 그 노선 버스가 n대 있으면 TAGO 의 앞 n대와, 그새(받은 뒤 + TAGO 가 늦는 2분) 옮겨 왔을 만큼 가까운 것은 같은 버스로 봄, 한 대도 없으면 [TSB_FAR_STOPS]정류장 밖만 (가까운데 공단에 없으면 이미 지나간 버스)
 */
export function tsbFarOnly(near, far, ageSec = 0) {
  const near2 = 2 + Math.ceil((ageSec + 120) / 30);   // 30초에 한 정류장
  const n = new Map(), last = new Map(), seen = new Map(), out = [];
  for (const a of near) { n.set(a.routeId, (n.get(a.routeId) || 0) + 1); last.set(a.routeId, Math.max(last.get(a.routeId) ?? 0, a.prevStops ?? 0)); }
  for (const a of [...far].sort((x, y) => (x.arrSeconds ?? 1e9) - (y.arrSeconds ?? 1e9))) {
    const k = (seen.get(a.routeId) || 0) + 1;
    seen.set(a.routeId, k);
    if (a.arrSeconds == null || a.prevStops == null) continue;
    if (n.has(a.routeId) ? k <= n.get(a.routeId) || a.prevStops <= last.get(a.routeId) + near2 : a.prevStops < TSB_FAR_STOPS) continue;
    const s = a.arrSeconds - ageSec;
    if (s > 0) out.push({ ...a, arrSeconds: s });
  }
  return out;
}
/** 교통안전공단 노선만 서는 정류장 (강릉 GNB 등 다른 지역 노선도 서는 교통안전공단 정류장은 공단 도착에 그 노선이 없어 예전대로 TAGO) */
export const tsbOnly = (s) => /^TSB\d{9}$/.test(s.id) && !!s.routes?.length && s.routes.every((id) => /^TSB\d{9}$/.test(id));
async function tsbisArrivals(id) {
  const l = tsbisArrivalList(JSON.parse(await getText("w/tsbis/arrivals/" + id.slice(3))));
  if (!l) throw new Error("교통안전공단 도착 응답 실패");
  return l;
}
/** TAGO 에서 뒤로 받아 둔 먼 버스 (시군|정류장 → {at, list, p}). 못 받아도 at 을 남겨 잇달아 묻지 않음 */
const tsbFar = new Map(), TSB_FAR_ASK_MS = 25000, TSB_FAR_KEEP_MS = 120000;
/** 먼 버스를 새로 받을 때가 됐으면 받는 Promise (아니면 null) */
function askTsbFar(city, id) {
  const k = city + "|" + id, m = tsbFar.get(k);
  if (m?.p) return m.p;
  if (m && Date.now() - m.at < TSB_FAR_ASK_MS) return null;
  const v = { at: m?.at ?? 0, list: m?.list || [], got: m?.got ?? 0 };
  v.p = tagoArrivals(city, id).then((l) => { v.list = l; v.got = Date.now(); }, () => {}).finally(() => { v.at = Date.now(); v.p = null; });
  tsbFar.set(k, v);
  if (tsbFar.size > 100) for (const [q, x] of tsbFar) if (!x.p && Date.now() - x.at > TSB_FAR_KEEP_MS) tsbFar.delete(q);
  return v.p;
}
function heldTsbFar(city, id, near) {
  const m = tsbFar.get(city + "|" + id), age = m?.got ? Date.now() - m.got : Infinity;
  return age <= TSB_FAR_KEEP_MS ? tsbFarOnly(near, m.list, Math.floor(age / 1000)) : [];
}

/** 정류장 실시간 도착: {state: "ok"|"unsupported"|"failed", list, at} */
/** 전주 노선 종류 (앱 JeonjuMappers.routeType): 간선(4자리 번호, 6001·6002 처럼 기점=종점이어도) / 순환(기점과 종점이 같은 노선, 예: 2번) / 일반.
 *  cls(brtClass)는 종류가 아니라 가지 번호(3-1 의 1)라 쓰지 않음 */
/** 화면에 보일 전주 노선 번호 (앱 JeonjuMappers.routeNo): brtid 에 가지 번호를 붙임 (3 + brtclass 1 → 3-1, 0·빈 값은 그대로) */
export function jeonjuNo(no, cls) {
  const n = String(no ?? "").trim(), c = String(cls ?? "").trim();
  return !n || !c || c === "0" || n.includes("-") ? n : `${n}-${c}`;
}
export function jeonjuType(cls, no, start, end) {
  if (/^\d{4}/.test(String(no || "").trim())) return "간선";
  const s = String(start || "").trim();
  return s && s === String(end || "").trim() ? "순환" : "일반";
}
/**
 * 전주 도착 시간을 이어 셈 (2026-12-18 사용자 "이미 도착했는데 1분 28초"). 전주시 RTime 은 버스가 정류장을 옮길 때만 바뀜
 * (62번 "남부시장 · 1정류장 전 · 153초"가 1분 40초 넘게 그대로였다가 목록에서 빠짐). 받을 때마다 그 값부터 다시 세면 줄지 않으니,
 * 같은 버스(bidNo)가 남은 정류장·RTime 이 그대로면 처음 본 때부터 지난 초를 뺌 (정류장·홈 카드·즐겨찾기 모두).
 * 0 아래로도 셈: 그대로 다 지나면 passed() 가 뺌 (carryArrivals 와 같은 규칙). 앱 JeonjuClock 과 같음
 */
export function holdClock(seen, key, rstop, rtime, now) {
  if (!key || rtime == null) return rtime;
  const v = seen.get(key);
  if (!v || v.rstop !== rstop || v.rtime !== rtime) {
    if (seen.size > 2000) for (const [k, x] of seen) if (now - x.at > 1800000) seen.delete(k);
    seen.set(key, { rstop, rtime, at: now });
    return rtime;
  }
  return rtime - Math.floor((now - v.at) / 1000);
}
const jeonjuSeen = new Map();
/**
 * 자료 시각이 없는 곳(TAGO·서울·경기·부산·광주·울산·대전·제주·여수): 버스가 다음 자리에 닿을 때까지 똑같은 남은 시간을 되풀이해 줌.
 * 새로고침할 때마다 줄어든 시간이 그 값으로 되돌아가 늘어났음 (사용자 신고 2026-12-30) → 같은 줄(노선·남은 정류장·남은 초)이 다시 오면 처음 본 때부터 지난 초를 뺌.
 * [REPEAT_KEEP_MS] 넘게 안 물었으면 새로 셈. floorSec = 화면에서도 이 아래로는 안 줄임 ([leftSec]): 두 정류장 넘게 남으면 정류장마다 20초,
 * 바로 앞이면 0 ("곧 도착"인 채로 두고, 시간만 보고 빼지 않음 → 신호에 걸려 아직 안 온 버스가 사라지지 않게. [REPEAT_LATE_SEC] 넘게 그대로면 옛 자료로 보고 뺌).
 * 버스가 있는 정류장(atStop)을 주는 곳은 전주처럼 다 줄면 뺌 (carryArrivals). 서울 "곧 도착"은 늘 30초로 바꾼 말이라 이어 세지 않음. 앱 RepeatClock 과 같음
 */
const repeatSeen = new Map(), REPEAT_KEEP_MS = 90000, REPEAT_LATE_SEC = 120;
export function holdRepeats(list, stopId, now = Date.now(), seen = repeatSeen) {
  if (seen.size > 2000) for (const [k, x] of seen) if (now - x.last > REPEAT_KEEP_MS) seen.delete(k);
  return list.map((a) => {
    if (a.arrSeconds == null || (a.arrSeconds === 30 && String(a.routeId).startsWith("SEB"))) return a;
    const floor = a.prevStops >= 2 ? Math.min(a.arrSeconds, a.prevStops * 20) : a.atStop ? null : 0;
    const key = [stopId, a.routeId, a.prevStops, a.atStop, a.arrSeconds].join("|"), v = seen.get(key);
    if (!v || now - v.last > REPEAT_KEEP_MS) { seen.set(key, { at: now, last: now }); return { ...a, floorSec: floor }; }
    v.last = now;
    const left = a.arrSeconds - Math.floor((now - v.at) / 1000);
    if (floor == null || (floor === 0 && left < -REPEAT_LATE_SEC)) return { ...a, arrSeconds: left, rideSec: a.rideSec ?? a.arrSeconds };
    return { ...a, arrSeconds: Math.max(floor, left), floorSec: floor, rideSec: a.rideSec ?? a.arrSeconds };
  });
}
/** 전주시 버스정보 정류장 도착 (줄 이름 <list>, RTime 초, RStop 남은 정류장, bidNo 버스) */
async function jeonjuArrivals(id) {
  const x = await getText("w/bus/jeonju/arrival/" + id.slice(3));
  const now = Date.now();
  return [...new DOMParser().parseFromString(x, "text/xml").getElementsByTagName("list")].map((el) => {
    const r = {};
    for (const c of el.children) r[c.tagName.toLowerCase()] = c.textContent.trim();
    const no = jeonjuNo(r.brtid, r.brtclass);
    return { routeId: "JUB" + (r.brtstdid || ""), routeNo: no, routeType: jeonjuType(r.brtclass, no, ...(r.brtvianame || "").split("->")),
      vehicleType: r.buslow === "1" ? "저상버스" : null, prevStops: int(r.rstop), arrSeconds: holdClock(jeonjuSeen, r.bidno ? id + "|" + r.bidno : null, int(r.rstop), int(r.rtime), now), rideSec: int(r.rtime), city: "35010",
      towards: str((r.brtvianame || "").split("->")[1]), atStop: str(r.viastopname) };
  }).filter((a) => a.routeNo && a.arrSeconds != null);
}

/** 제주 버스정보 정류장 도착 (bus.jeju.go.kr, 앱과 같은 자료). predict_trav_tm 분, remain_station 남은 정류장 */
async function jejuArrivals(id) {
  const rows = JSON.parse(await getText("w/bus/jeju/arrival/" + id.slice(3)));
  return (Array.isArray(rows) ? rows : findRows(rows, "ROUTE_NUM")).map((r) => {
    const g = (k) => r[k] ?? r[k.toLowerCase()];
    const min = int(g("PREDICT_TRAV_TM"));
    return { routeId: g("ROUTE_ID") != null ? "JEB" + g("ROUTE_ID") : "", routeNo: String(g("ROUTE_NUM") ?? ""), routeType: null,
      vehicleType: g("LOW_PLATE_TP") === "Y" ? "저상버스" : null, prevStops: int(g("REMAIN_STATION")), arrSeconds: min == null ? null : min * 60, city: "39",
      towards: str(g("ROUTE_SUB_NM")) };
  }).filter((a) => a.routeNo && a.arrSeconds != null);
}

/**
 * 울산 BIS 정류장 도착 (공공데이터포털 "울산광역시_BIS 정보_GW", 앱과 같은 자료). ARRIVALTIME 초, PREVSTOPCNT 남은 정류장,
 * ROUTENM 노선번호(예전 형식은 "527(태화강역방면)"), REMARK "○○ 방면", ROUTEID 는 TAGO 와 같은 번호(앞에 USB)
 */
async function ulsanArrivals(id) {
  const x = await getText("w/bus/ulsan/arrival/" + id.slice(3));
  const doc = new DOMParser().parseFromString(x, "text/xml");
  const code = doc.querySelector("resultCode")?.textContent?.trim();
  if (code && code !== "200") throw new Error("울산 오류 " + code);
  return [...doc.getElementsByTagName("row")].map((el) => {
    const r = {};
    for (const c of el.children) r[c.tagName.toUpperCase()] = c.textContent.trim();
    const m = /^(.*?)\s*\((.*?)\)\s*$/.exec(r.ROUTENM || "");
    const no = (m ? m[1] : r.ROUTENM || "").trim();
    const toward = (m ? m[2] : r.REMARK || "").replace(/\s*방면$/, "").trim();
    return { routeId: r.ROUTEID ? "USB" + r.ROUTEID : "", routeNo: no, routeType: null, vehicleType: null, prevStops: int(r.PREVSTOPCNT),
      arrSeconds: int(r.ARRIVALTIME), city: "26", towards: toward || null, atStop: str(r.PRESENTSTOPNM) };
  }).filter((a) => a.routeNo && a.arrSeconds != null);
}

/** 대전 BIS XML(<ServiceResult>…<itemList>) → [{태그: 값}]. headerCd 가 0·4(결과 없음)가 아니면 오류 */
export function daejeonRows(xml) {
  const code = /<headerCd>\s*(\d+)\s*<\/headerCd>/.exec(xml)?.[1];
  if (code !== "0" && code !== "4") throw new Error("대전 오류 " + (code ?? "형식"));
  return [...String(xml).matchAll(/<itemList>([\s\S]*?)<\/itemList>/g)].map((m) => {
    const o = {};
    for (const [, k, v] of m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)) o[k] = v.trim();
    return o;
  });
}

/** 대전 ROUTE_TP → TAGO 와 같은 이름 (앱 RegionalMappers.daejeonType 과 같음) */
const DAEJEON_TYPES = { 1: "급행버스", 2: "간선버스", 3: "광역버스", 4: "지선버스", 5: "마을버스", 7: "광역버스" };

/**
 * 대전 BIS 정류장 도착 (앱과 같은 자료): EXTIME_SEC 남은 초, STATUS_POS 남은 정류장, DESTINATION 방면.
 * MSG_TP 07 은 아직 출발하지 않은 차(EXTIME_SEC 에 출발 시각 1440 = 14:40 이 들어 있음)라 뺌. 같은 순간 TAGO 보다 40~130초 새로움
 */
export function daejeonArrivalList(xml) {
  return daejeonRows(xml).filter((r) => r.MSG_TP !== "07").map((r) => ({
    routeId: r.ROUTE_CD ? "DJB" + r.ROUTE_CD : "", routeNo: str(r.ROUTE_NO), routeType: DAEJEON_TYPES[int(r.ROUTE_TP)] || null, vehicleType: null,
    prevStops: int(r.STATUS_POS), arrSeconds: int(r.EXTIME_SEC), city: "25", towards: str(r.DESTINATION),
  })).filter((a) => a.routeNo && a.arrSeconds != null);
}

/** 대전 BIS 노선 버스 위치: 정류장 좌표(TAGO 와 같음, 한 정류장쯤 새로움), dir 0 가는 길·1 오는 길 (같은 정류장이 두 번이면 뒤쪽) */
export function daejeonBusList(xml) {
  return daejeonRows(xml).filter((x) => x.PLATE_NO).map((x) => ({
    nodeId: x.BUS_NODE_ID ? "DJB" + x.BUS_NODE_ID : null, ord: null, vehicleNo: x.PLATE_NO, lat: num(x.GPS_LATI), lng: num(x.GPS_LONG), dir: int(x.DIR),
  }));
}

/** 부산 BIMS 정류장 도착 (앱 RegionalMappers.busan): 한 줄에 앞차(min1·station1)·뒷차(min2·station2), 분 단위 */
/** XML 의 <item> 들 → [{태그: 값}] (브라우저 밖 시험에서도 돌게 DOMParser 없이) */
function xmlItems(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const o = {};
    for (const [, k, v] of m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)) o[k] = v.trim();
    return o;
  });
}
export function busanArrivalList(xml) {
  const code = /<resultCode>\s*(\w+)\s*<\/resultCode>/.exec(xml)?.[1];
  if (code && code !== "00") throw new Error("부산 오류 " + code);
  return xmlItems(xml).flatMap((r) => {
    return [1, 2].map((n) => {
      const min = int(r["min" + n]);
      return min == null ? null : { routeId: "BSB" + (r.lineid || ""), routeNo: cleanNo(r.lineno), routeType: str(r.bustype), vehicleType: r["lowplate" + n] === "1" ? "저상버스" : null,
        prevStops: int(r["station" + n]), arrSeconds: min * 60, city: "21" };
    }).filter(Boolean);
  }).filter((a) => a.routeNo);
}
/** 광주 BIS 정류장 도착 (앱 RegionalMappers.gwangju, JSON): REMAIN_MIN 분, REMAIN_STOP 남은 정류장, BUSSTOP_NAME 현재 정류장, DIR_END 방면 */
export function gwangjuArrivalList(text) {
  const j = JSON.parse(text);
  const res = j.RESPONSE || j.response || {};
  const code = res.RESULT?.RESULT_CODE;
  if (code && code !== "SUCCESS") throw new Error("광주 오류 " + code);
  const items = res.ARRIVE_LIST?.ITEM || [];
  return (Array.isArray(items) ? items : [items]).map((r) => {
    const min = int(r.REMAIN_MIN);
    return { routeId: "KJB" + (r.LINE_ID ?? ""), routeNo: str(r.LINE_NAME) || str(r.SHORT_LINE_NAME), routeType: null, vehicleType: String(r.LOW_BUS) === "1" ? "저상버스" : null,
      prevStops: int(r.REMAIN_STOP), arrSeconds: min == null ? null : min * 60, city: "24", atStop: str(r.BUSSTOP_NAME), towards: str(r.DIR_END) };
  }).filter((a) => a.routeNo && a.arrSeconds != null);
}
/** 여수 BIS 정류장 도착 (앱 RegionalMappers.yeosu): PROVIDE_TYPE "3분 후 도착"(차가 없으면 "15시 35분 출발 예정" → 뺌), RSTOP 남은 정류장 */
export function yeosuArrivalList(xml) {
  const err = /<returnReasonCode>\s*(\w+)\s*<\/returnReasonCode>/.exec(xml)?.[1];
  if (err) throw new Error("여수 오류 " + err);
  return xmlItems(xml).map((x) => {
    const r = Object.fromEntries(Object.entries(x).map(([k, v]) => [k.toUpperCase(), v]));
    const p = r.PROVIDE_TYPE || "", m = /(\d+)\s*분/.exec(p);
    return { routeId: "YEB" + (r.ROUTE_ID || ""), routeNo: str(r.ROUTE_NAME), routeType: null, vehicleType: null, prevStops: int(r.RSTOP),
      arrSeconds: m && !p.includes("출발") ? +m[1] * 60 : null, city: "36020", atStop: str(r.LAST_STOP_NAME), towards: str(r.ED_STOP_NAME) };
  }).filter((a) => a.routeNo && a.arrSeconds != null);
}

/**
 * 정류장의 지역 자체 도착 (경기 GBIS·전주시·제주 BIS·울산·대전·부산 BIMS·광주 BIS·여수, 교통안전공단 52개 시군). 없으면 null.
 * 지역 API 가 있으면 TAGO 보다 먼저, 못 받거나 비었을 때만 TAGO (2026-12-07 사용자: "각 지역 api 있으면 그걸로")
 */
function localArrivals(s) {
  if (/^BSB\d{9,10}$/.test(s.id)) return getText("w/dg/6260000/BusanBIMS/stopArrByBstopid", { bstopid: s.id.slice(3) }).then((x) => holdRepeats(busanArrivalList(x), s.id));
  if (/^KJB\d{1,6}$/.test(s.id) && String(s.city) === "24") return getText("w/dg/6290000/gj_bis/arriveInfo", { BUSSTOP_ID: s.id.slice(3) }).then((x) => holdRepeats(gwangjuArrivalList(x), s.id));
  if (/^YEB\d{9}$/.test(s.id)) return getText("w/dg/4810000/arrive/getArrInfoByStopID", { busStopID: s.id.slice(3) }).then((x) => holdRepeats(yeosuArrivalList(x), s.id));
  if (/^JUB\d{9}$/.test(s.id)) return jeonjuArrivals(s.id);
  if (/^JEB\d{9}$/.test(s.id)) return jejuArrivals(s.id).then((l) => holdRepeats(l, s.id));
  if (/^USB\d{9}$/.test(s.id)) return ulsanArrivals(s.id).then((l) => holdRepeats(l, s.id));
  if (tsbOnly(s)) return tsbisArrivals(s.id);
  if (/^DJB\d{7}$/.test(s.id)) return getText("w/bus/daejeon/arrival/" + s.id.slice(3)).then((x) => holdRepeats(daejeonArrivalList(x), s.id));
  if (ggId(s.id) && ggCity(s.city)) return getText("w/bus/gg/arrival/" + ggId(s.id)).then((x) => holdRepeats(ggArrivals(x), s.id));
  return null;
}

/**
 * TAGO 를 아예 쓰지 않는 정류장: 전주시. TAGO 의 전주 도착은 크게 늦어 이미 지나간 버스가 "곧 도착"으로 남고 6분 뒤 버스가 20분으로 나왔음
 * (같은 순간 비교, 사용자 신고 2026-12-23). 전주시 답이 늦으면 기다리고, 빈 목록이면 오는 버스가 없는 것 (앱 ArrivalMerge.localOnly 와 같음)
 */
export const localOnly = (id) => /^JUB\d{9}$/.test(id);

/**
 * 정류장 도착. quickMs 를 주면(화면을 처음 열 때) 지역 도착이 그 안에 안 오는 정류장은 TAGO 도착을 먼저 쓰고,
 * 결과의 later(Promise) 가 지역 도착까지 받은 결과를 줌 — 전주시 서버가 가끔 6~7초 걸려 첫 화면이 10초쯤 비었음
 */
export async function arrivals(stop, { quickMs = null, reuse = null, farMs = 0 } = {}) {
  try {
    const t = await targets(stop);
    // 경기·전주·제주 정류장: 지역 자체 도착을 먼저 (앱과 같음). 같은 정류장·같은 순간에 비교하니 TAGO 보다 1~2분 새롭고 버스가 더 많았음.
    // 그 정류장의 TAGO 도착은 지역 도착을 못 받았거나 비었을 때만 씀 (둘 다 쓰면 같은 버스가 시간이 달라 두 번 보였음)
    const locals = new Map();
    for (const s of [stop, ...(await sameSpot(stop))]) if (!locals.has(s.id)) { const p = reuse?.get(s.id) || localArrivals(s); if (p) locals.set(s.id, p); }
    if (!t.tago.length && !t.metro.length && !locals.size) return { state: "unsupported", list: [], at: Date.now() };
    // 처음 열 때: quickMs 안에 안 오는 지역 도착은 "늦음"으로 보고 그 정류장은 TAGO 를 먼저 (지역 도착은 later 로)
    const SLOW = Symbol("slow"), slow = new Set(), shown = new Map();
    for (const [id, p] of locals) shown.set(id, quickMs == null || localOnly(id) ? p : Promise.race([p, new Promise((r) => setTimeout(() => r(SLOW), quickMs))]).then((l) => { if (l === SLOW) slow.add(id); return l; }));
    // 교통안전공단 정류장: 공단 도착을 바로 보여 주고, TAGO 에만 있는 먼 버스는 받아 둔 것을 더함. 처음이면 TAGO 가 온 뒤 later 로 한 번 더
    const tsb = new Set([stop, ...(await sameSpot(stop))].filter(tsbOnly).map((s) => s.id)), farFirst = [];
    const withFar = (c, id, l) => { const p = askTsbFar(c, id); if (p && Date.now() - (tsbFar.get(c + "|" + id)?.got || 0) > TSB_FAR_KEEP_MS) farFirst.push(p); return heldTsbFar(c, id, l); };
    // 지역마다 한꺼번에 물음 (차례로 물으면 느린 지역들의 시간을 더한 만큼 늦음)
    const res = await Promise.allSettled([
      ...[...shown.values()].map((p) => p.then((l) => (l === SLOW ? [] : l))),
      ...t.tago.map(([c, id]) => {
        const p = shown.get(id);
        if (p && localOnly(id)) return p.then(() => []);   // 못 받으면 이것도 실패 → 화면이 못 받았다고 알림
        if (p && tsb.has(id)) return p.then((l) => (l === SLOW ? tagoArrivals(c, id) : withFar(c, id, l)), () => tagoArrivals(c, id));
        return p ? p.then((l) => (l !== SLOW && l.length ? [] : tagoArrivals(c, id)), () => tagoArrivals(c, id)) : tagoArrivals(c, id);
      }),
      ...t.metro.map(async (p) => holdRepeats(seoulArrivals(await getText(p)), p)),
    ]);
    if (res.every((r) => r.status === "rejected")) throw res[0].reason;
    const seen1 = new Set(), seen2 = new Set();
    const list = res.flatMap((r) => (r.status === "fulfilled" ? r.value : []))
      .filter((a) => { const k = a.routeId + "|" + a.arrSeconds; return !seen1.has(k) && seen1.add(k); })
      // 같은 버스가 두 곳(시군)에서 다른 노선 ID 로 올 때만 하나로: 번호·분·남은 정류장이 다 같을 때 (본선·지선이 같은 분에 와도 남겨 둠)
      .filter((a) => { const k = a.routeNo + "|" + Math.floor((a.arrSeconds ?? -60) / 60) + "|" + (a.prevStops ?? ""); return !seen2.has(k) && seen2.add(k); })
      .sort((a, b) => (a.arrSeconds ?? 1e9) - (b.arrSeconds ?? 1e9));
    // 한 번만 묻는 길찾기는 먼 버스까지 [farMs] 동안 기다렸다 줌 (later 를 보지 않음)
    if (farMs && farFirst.length) { await Promise.race([Promise.allSettled(farFirst), new Promise((r) => setTimeout(r, farMs))]); return arrivals(stop); }
    // 이미 받은 지역 도착을 그대로 씀 (다시 묻지 않음). 먼 버스만 기다린 것이면 공단 도착을 새로 (몇 초 지났고 0.1초면 옴)
    const later = slow.size ? Promise.allSettled([...slow].map((id) => locals.get(id))).then(() => arrivals(stop, { reuse: locals }))
      : farFirst.length ? Promise.allSettled(farFirst).then(() => arrivals(stop)) : null;
    // 일부(다른 시군 TAGO 등)를 못 받았으면 partial: 화면이 원인(막힌 자료)을 함께 보여 줌
    return { state: "ok", list, at: Date.now(), later, partial: res.some((r) => r.status === "rejected") };
  } catch (e) {
    return { state: "failed", list: [], at: Date.now(), why: String(e.message || e) };
  }
}

// ── 버스 위치로 도착 정보 고치기 (앱 PassedByPosition 과 같은 규칙) ──
// 도착 예측은 늦게 갱신되고 버스 위치가 더 새로운 경우가 많아서: 막 지나간 버스는 빼고, 위치가 더 가까우면 남은 정류장·시간을 줄임
// 다가오는 모든 노선의 버스 위치를 봄 (예전엔 한도를 아끼려고 6개 노선까지만 → 나머지 노선은 막 지나간 버스가 남아 보였음)
// 지난 것으로 보는 범위: 앞쪽에 오는 버스가 없고 이만큼 안에 지나간 버스가 있으면 낡은 도착 (예전 2 → 3정류장 지난 버스가 "도착"으로 남았음)
const APPROACH_STOPS = 6, JUST_PASSED_STOPS = APPROACH_STOPS;
const memo = new Map();
function remembered(key, ms, make) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.p;
  const p = make().catch((e) => { memo.delete(key); throw e; });
  memo.set(key, { at: Date.now(), p });
  return p;
}
export function verdict(stop, busOrds, claimed) {
  const window = Math.max(APPROACH_STOPS, (claimed ?? 0) + 2);
  if (busOrds.some((o) => o >= stop - window && o <= stop - 1)) return "keep";
  if (busOrds.includes(stop)) return (claimed ?? 0) > 0 ? "at" : "keep";
  return busOrds.some((o) => o >= stop + 1 && o <= stop + JUST_PASSED_STOPS) ? "passed" : "keep";
}
export function closer(stop, busOrds, claimed, sec) {
  if (!(claimed > 1)) return null;
  const window = Math.max(APPROACH_STOPS, claimed + 2);
  const near = busOrds.filter((o) => o >= stop - window && o <= stop - 1);
  if (!near.length) return null;
  const k = stop - Math.max(...near);
  if (k >= claimed) return null;
  let s = sec == null ? null : Math.floor((sec * k) / claimed);
  if (s != null && k === 1) s = Math.min(s, 60);
  return [k, s];
}
/** 노선 요약(기점·종점·첫차·막차·배차)만: 자료 파일에 있으면 파일에서, 없으면 TAGO 노선 정보 한 번 (정류장 목록은 받지 않음) */
export function routeInfo(id, city) {
  return remembered("info|" + id, 3600000, async () => {
    const legacy = legacyId(id);
    const m = (await cached(`data/routes/${bucket(legacy)}.json`).catch(() => ({})))[legacy];
    if (m && m.no != null) {
      const info = Array.isArray(m.info) ? m.info : [];
      return { id, no: String(m.no), start: str(m.start), end: str(m.end), type: str(m.rtype), first: str(info[0]), last: str(info[1]), interval: int(info[2]), intervalSat: int(info[3]), intervalSun: int(info[4]) };
    }
    if (!city || !/^\d+$/.test(city)) return null;
    const r = xmlRows(await getText("w/dg/1613000/BusRouteInfoInqireService/getRouteInfoIem", { cityCode: city, routeId: currentId(id) }))[0];
    if (!r) return null;
    const clockOf = (t) => (t && /^\d{3,4}$/.test(t) ? t.padStart(4, "0").replace(/(\d\d)(\d\d)/, "$1:$2") : null);
    return { id, no: cleanNo(r.routeno) || null, start: str(r.startnodenm), end: str(r.endnodenm), type: str(r.routetp), first: clockOf(r.startvehicletime), last: clockOf(r.endvehicletime),
      interval: int(r.intervaltime), intervalSat: int(r.intervalsattime), intervalSun: int(r.intervalsuntime) };
  });
}

// ── 정류장 시간표 (지난 운행 기록: 앱·웹이 본 버스가 이 정류장에 도착한 시각, 최근 6주) ──
/**
 * 이 정류장(같은 자리 정류장 포함)의 기록 {노선 id: [분(1970년부터)...]}.
 * routeIds(이 정류장 노선)를 주면 서버가 그 노선만 찾아 가볍고, fresh 면 브라우저 저장을 건너뜀 (15초 새로고침)
 */
export async function stopLog(stop, routeIds = null, fresh = false) {
  const ids = [stop, ...(await sameSpot(stop))].map((s) => s.id).slice(0, 4);
  const rs = [...new Set((routeIds || []).flatMap((r) => [r, currentId(r), legacyId(r)]))].slice(0, 60);
  const qs = [...ids.map((i) => "node=" + encodeURIComponent(i)), ...rs.map((r) => "route=" + encodeURIComponent(r)), ...(fresh ? ["t=" + Math.floor(Date.now() / 15000)] : [])];
  return (await getJson("w/log/stop?" + qs.join("&"))).routes || {};
}
const KST_MIN = 9 * 60, CLUSTER_MIN = 5, SAME_PASS_MIN = 3;
/** 1970년부터 날 수 → 요일 (월 1 … 일 7). 1970-01-01 은 목요일 */
export const isoDayOf = (day) => ((day + 3) % 7) + 1;
/**
 * 기록 분 목록 → 이 요일(isoDay)의 시간표 (앱 ArrivalStats.table 과 같은 계산):
 * 같은 날 3분 안의 기록은 한 번, 시각별로 묶되 묶음 첫 시각에서 5분 넘게 벌어지거나 같은 날이 두 번 나오면 다음 운행.
 * {days: 기록이 있는 날 수, slots: [{expected 가운데, earliest, latest, days}]} (시각은 하루 중 분)
 */
export function timetable(minutes, isoDay) {
  const rows = [];
  for (const m of minutes) {
    const local = m + KST_MIN, day = Math.floor(local / 1440);
    if (isoDayOf(day) === isoDay) rows.push([day, ((local % 1440) + 1440) % 1440]);
  }
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const uniq = [];
  for (const r of rows) { const l = uniq[uniq.length - 1]; if (!l || l[0] !== r[0] || r[1] - l[1] > SAME_PASS_MIN) uniq.push(r); }
  uniq.sort((a, b) => a[1] - b[1]);
  const groups = [];
  for (const r of uniq) {
    const g = groups[groups.length - 1];
    if (g && r[1] - g[0][1] <= CLUSTER_MIN && !g.some((x) => x[0] === r[0])) g.push(r); else groups.push([r]);
  }
  const slots = groups.map((g) => {
    const m = g.map((x) => x[1]).sort((a, b) => a - b);
    return { expected: m[m.length >> 1], earliest: m[0], latest: m[m.length - 1], days: new Set(g.map((x) => x[0])).size };
  });
  return { days: new Set(uniq.map((x) => x[0])).size, slots };
}

// ── 예상 시간표 (기록이 모자란 노선): 첫차·막차·배차 간격 + 기점에서 이 정류장까지 걸리는 시간 ──
/** 농어촌(교통안전공단 통합 BIS, 정류장 ID TSB)은 신호와 타고 내리는 사람이 적어 도시 어림의 1.6배쯤 빠름. 군 21곳 자취 43개를 군마다 하나씩 빼고 확인: 오차 0.85 → 0.26 */
const RURAL_FACTOR = 0.65;
/** 정류장 사이 직선거리 m → 분: 배수 × (18초 + 800m 까지 시속 18km + 그 뒤 시속 43km). 앱 RouteTravel.gapMinutes 와 같은 식.
 * 먼 간격도 시속 18km 로 치던 것을 고침 (자취 1,805개: 1.2km 넘는 간격이 있는 도시 노선 오차 0.31 → 0.22. 진안67 이 1시간 21분 거리를 2시간 40분으로 보였음, 2026-12-31) */
const gapMinutes = (m, factor = 1) => (factor * (18 + Math.min(m, 800) / 5 + Math.max(0, m - 800) / 12)) / 60;
const clockMin = (t) => { const m = /^(\d{1,2}):?(\d\d)$/.exec(String(t || "").trim()); return m ? +m[1] * 60 + +m[2] : null; };
/**
 * 노선 요약(sum)과 기점→정류장 걸리는 분(offset)으로 이 요일(day)의 예상 도착 시각(하루 중 분) 목록.
 * 첫차=막차면 한 번, 배차 간격이 3~180분이면 첫차부터 막차까지, 간격이 없으면 첫차·막차만. 모르면 []
 */
export function plannedTimes(sum, offset, day, downOffset = null) {
  if (!sum) return [];
  // 지자체 공식 배차시간표(기점 출발 시각 전체)가 있으면 그것을 씀. 종점에서도 출발하는 노선은 돌아오는 쪽 정류장에 그 버스도 더함
  if (sum.deps) {
    // 토·일 시각이 비면 토 → 평일 순으로 (앱 CityTimetable.parse 와 같음). 종점 출발은 그 요일 것만.
    // exact: 빈 칸이 그날 운행 없음 (제천은 평일만 다니는 노선이 많아 휴일에 평일 시각을 보이면 안 됨)
    const arr = (l) => (Array.isArray(l) ? l : []);
    const pick = (k) => {
      const d = sum.deps, wd = arr(d[k]), sat = arr(d[k.replace("weekday", "sat")]), holi = arr(d[k.replace("weekday", "holi")]);
      if (k !== "weekday" || d.exact) return day === 6 ? sat : day === 7 ? holi : wd;
      return day === 6 ? (sat.length ? sat : wd) : day === 7 ? (holi.length ? holi : sat.length ? sat : wd) : wd;
    };
    const off = Math.max(0, Math.round(offset || 0));
    const out = pick("weekday").map((m) => m + off);
    if (downOffset != null) for (const m of pick("weekdayDown")) out.push(m + Math.max(0, Math.round(downOffset)));
    return [...new Set(out)].sort((a, b) => a - b);
  }
  const first = clockMin(sum.first);
  let last = clockMin(sum.last);
  if (first == null) return [];
  if (last == null) last = first;
  if (last < first) last += 1440;   // 자정 넘어 막차
  const iv = intervalOn(sum, day);
  const off = Math.max(0, Math.round(offset || 0));
  if (last === first) return [first + off];
  if (!(iv >= 3 && iv <= 180)) return [first + off, last + off];
  const out = [];
  for (let t = first; t <= last && out.length < 200; t += iv) out.push(t + off);
  if (out[out.length - 1] !== last + off && last - (out[out.length - 1] - off) >= 2) out.push(last + off);
  return out;
}
/**
 * 실시간 버스가 없는 노선 줄의 "다음 시간표 시각": plannedFor 결과로 이 정류장 시각 중 지금(nowMin) 뒤 첫 것 → {at: 분, wait: 분}.
 * 공식 배차시간표(deps)가 있거나 배차 간격으로 세 번 넘게 계산될 때만 (첫차·막차만 알면 null: 아침에 "막차 22:25"를 다음 차처럼 보이게 하지 않게).
 * 오늘 남은 것이 없으면 null (2026-11-26 전주 풍남중 74번: 아침 7시에 "막차 22:25 · 15시간 후"로 나왔음)
 * passedMin: 방금 이 정류장을 지나간 실시간 버스의 시각(분). 그 버스의 시간표 시각이 조금 뒤로 남아 있으면 건너뜀
 */
export function nextPlanned(plan, day, nowMin, passedMin = null) {
  if (!plan || !plan.sum) return null;
  const ts = plannedTimes(plan.sum, offsetOn(plan, day), day, plan.downOffset);
  if (!plan.sum.deps && ts.length < 3) return null;
  let i = ts.findIndex((t) => t >= nowMin);
  if (i >= 0 && passedMin != null && nowMin >= passedMin) {
    const gap = i + 1 < ts.length ? ts[i + 1] - ts[i] : 60;
    if (ts[i] - passedMin <= Math.min(10, gap / 2)) i++;
  }
  const at = ts[i];
  return at == null ? null : { at, wait: at - nowMin };
}
/** 기점에서 이 정류장까지 걸리는 분: 그 요일의 실제 통과 기록에 맞춘 값이 있으면 그것 (plannedFor 의 fit) */
export const offsetOn = (plan, day) => (plan.fit && plan.fit[day >= 6 ? day : 1]) ?? plan.offset;
/** 이 정류장을 지나는 노선의 최근 통과 기록 [분…]: 같은 정류장의 노선을 모아 한 번만 묻고 1시간 기억 */
async function stopPasses(stop, routeId) {
  const all = (await stopRoutes(stop).catch(() => [])).map((s) => s.id).filter((id) => TIME_AREAS[String(id).slice(0, 3)]);
  const ids = [...new Set([...all, routeId])].sort().slice(0, 60);
  if (!ids.includes(routeId)) return null;
  const nodes = [...new Set([stop.id, currentId(stop.id)])].sort();
  const qs = [...nodes.map((n) => "node=" + encodeURIComponent(n)), ...ids.map((r) => "route=" + encodeURIComponent(r)), "days=" + FIT_DAYS].join("&");
  const r = await remembered("passes|" + qs, 3600000, () => getJson("w/log/stop?" + qs));
  return (r && r.routes && r.routes[routeId]) || null;
}
const gapM = (a, b) => (a.lat != null && b.lat != null ? meters(a.lat, a.lng, b.lat, b.lng) : 0);
/** k 번째 정류장 → 다음 정류장의 실제 운행 기록 평균(초). 없으면 null */
function segMeasured(stops, k) {
  const a = stops[k], b = stops[k + 1], segs = stops.segs;
  if (!segs || !a.id || !b.id) return null;
  return segs.get(a.id + "|" + b.id) ?? segs.get(currentId(a.id) + "|" + currentId(b.id)) ?? segs.get(legacyId(a.id) + "|" + legacyId(b.id)) ?? null;
}
/**
 * k 번째 정류장 → 다음 정류장까지 걸리는 분: 실제 운행 기록으로 잰 평균(stops.segs, 서버 /w/log/segs)이 있으면 그것,
 * 없으면 거리 어림 gapMinutes (앱 RouteTravel.timetableFn 과 같음, 2026-12-17)
 */
export function segMinutes(stops, k) {
  const a = stops[k], b = stops[k + 1], sec = segMeasured(stops, k);
  if (sec != null) return sec / 60;
  return gapMinutes(gapM(a, b), String(a.id || "").startsWith("TSB") ? RURAL_FACTOR : 1);
}
/**
 * 세종 예상 시간표만 다르게 어림 (앱 RouteTravel.SEJONG_* 와 같은 값). 정류장 사이가 멀고 전용차로가 많아 위 어림이 실제의 두 배 가까이 나왔음.
 * gapMinutes 의 배수만 다름. 배수는 2026-12-22 저녁·12-24 낮에 잰 버스 자취 97개로 맞춤. 출퇴근 시간은 재지 못함.
 * 세종을 다니지만 ID 앞 글자가 다른 B1(대전)·B7(청주)도 넣고, 재 보니 오히려 나빠진 205·273·M1(대전 구간)은 뺌
 */
const SEJONG_FACTOR = 0.668, SEJONG_ALSO = new Set(["DJB30300128", "CJB270029300"]), SEJONG_NOT = new Set(["SJB293000315", "SJB293000345", "SJB293000347"]);
export const sejongPlan = (routeId) => { const id = String(routeId || ""); return SEJONG_ALSO.has(id) || (id.startsWith("SJB") && !SEJONG_NOT.has(id)); };
/** 예상 시간표용 걸리는 분: 실제 기록이 있으면 그것, 세종 노선은 세종 어림, 나머지는 segMinutes 그대로. 실시간 남은 시간에는 쓰지 않음 */
export function planMinutes(stops, k, routeId) {
  if (!sejongPlan(routeId)) return segMinutes(stops, k);
  const sec = segMeasured(stops, k);
  if (sec != null) return sec / 60;
  return gapMinutes(gapM(stops[k], stops[k + 1]), SEJONG_FACTOR);
}
/** 서버가 모은 정류장 사이 실제 소요시간 → "정류장a|정류장b" → 초 */
export function segMap(body) {
  const m = new Map();
  for (const s of (body && body.segs) || []) if (Array.isArray(s) && s.length >= 3 && Number.isFinite(s[2])) m.set(s[0] + "|" + s[1], s[2]);
  return m;
}
/** 노선 r 에 정류장 사이 실제 소요시간을 붙임 (r.stops.segs). 1시간 기억, 못 받으면 거리 어림 그대로 */
export async function withSegs(r, routeId) {
  if (!r || !Array.isArray(r.stops) || r.stops.segs || !routeId) return r;
  const segs = await remembered("segs|" + routeId, 3600000, async () => segMap(await getJson("w/log/segs", { route: routeId }))).catch(() => null);
  if (segs && !r.stops.segs) Object.defineProperty(r.stops, "segs", { value: segs, enumerable: false, configurable: true });
  return r;
}
/** 노선 정류장마다 최근 2주 실제 첫·마지막 통과 [[첫…], [마지막…]] (오늘과 같은 종류의 요일만: 평일·토·일). 못 받으면 null. 1시간 기억 */
export async function routeEdges(stops, routeId, day = scheduleDay()) {
  const body = await remembered("edges|" + routeId, 3600000, () => getJson("w/log/edges", { route: routeId })).catch(() => null);
  return body && body.nodes ? edgesOf(stops, body.nodes, day, (id) => [currentId(id), legacyId(id)]) : null;
}
/** 노선 정류장 목록에서 from 번째 정류장부터 이 정류장(ids 중 하나)까지 걸리는 분 (정류장 사이마다 segMinutes, 예상 시간표는 planRoute 에 노선 ID 를 줘서 planMinutes). 못 찾으면 null */
export function offsetMinutes(stops, ids, from = 0, planRoute = null) {
  const i = stops.findIndex((s, k) => k >= from && (ids.has(s.id) || ids.has(currentId(s.id || ""))));
  if (i < 0) return null;
  let m = 0;
  for (let k = from; k < i; k++) m += planMinutes(stops, k, planRoute);
  return m;
}
/** 노선 ID 앞 글자 → 공식 배차시간표를 주는 지역 (서버 src/timetable.js) */
const TIME_AREAS = { JUB: "jeonju", USB: "ulsan", CAB: "cheonan", CWB: "changwon", DGB: "daegu", JEB: "jeju", JJB: "jinju", GMB: "gumi", ADB: "andong", GJB: "geoje", GNB: "gangneung", SKB: "sokcho", JCB: "jecheon", MYB: "miryang", GHB: "gimhae" };
/** 배포할 때 받아 둔 자료 조각(data/times/<지역>.json)으로 보는 지역: 천안·구미(서버 접속 막힘), 안동·거제(데이터 PC 에서 받음, 2026-11-24) */
const FILE_TIME_AREAS = new Set(["cheonan", "gumi", "andong", "geoje", "gangneung", "sokcho", "jecheon", "miryang", "gimhae"]);
/** 서버에 묻지 않고 자료 조각만 보는 지역 (강릉·김해: 공공데이터포털 시간표 파일, 2026-11-25·12-26 / 속초·제천: 군·시 버스정보 시간표) */
const FILE_ONLY_AREAS = new Set(["andong", "geoje", "gangneung", "sokcho", "jecheon", "miryang", "gimhae"]);
/**
 * 우리가 옮겨 보여 줄 수 없는 시간표: 원본 사이트 링크만 (정류장 화면·정류장 시간표).
 * 완주 고산북부권 공영마을버스(고산·비봉·화산·동상·경천·운주)는 완주군시설관리공단 자료가 공공누리 제4유형(출처표시·상업적 이용금지·변경금지)이라
 * 노선·시각을 옮기지 않고 원본으로 보냄 (사용자 결정 2026-11-27, 예전 PR 456a8b4 는 구간별 노선으로 옮겼었음)
 */
export const OUTSIDE_TIMES = [
  // 완주군 정류장만: 사각형만 보면 금산(용진)·논산·대전·익산·진안 정류장에도 떴음 (2026-12-08). 전주 자료(35010)로 들어온 완주 정류장은 고산 쪽(동경 127.17 이상)만 — 봉동은 아님
  { areas: [{ box: [35.95, 36.20, 127.10, 127.45], cities: ["TS312", "35310"] }, { box: [35.95, 36.20, 127.17, 127.45], cities: ["35010"] }],
    label: "완주 고산북부권 마을버스 시간표 (완주군시설관리공단)", url: "https://www.wjss.or.kr/index.do?contentsSid=262" },
  // 영덕군 시내버스 운행시간표 (영덕군 누리집, CC 저작자표시-비영리-변경금지라 옮기지 않음)
  { city: "37350", label: "영덕 시내버스 운행시간표 (영덕군)", url: "https://www.yd.go.kr/?p=32933" },
  // 곡성·무안 군내버스: 군청 누리집 표가 방면별 출발·회차표라 우리 노선(갈래 번호)과 1:1 로 안 맞음 → 틀린 시간을 넣지 않고 링크만 (2026-12-01)
  { city: "36320", label: "곡성 군내버스 시간표 (곡성군)", url: "https://gokseong.go.kr/kr/subPage.do?menuNo=103003001000" },
  { city: "36420", label: "무안 군내버스 운행시간표 (무안군)", url: "https://www.muan.go.kr/www/information/traffic" },
  // 군산·함평: 누리집 시간표가 공공누리 제4유형(변경금지)이라 옮기지 않음 (2026-12-23)
  { city: "35020", label: "군산 시내버스 시간표 (군산시)", url: "https://www.gunsan.go.kr/main/m140/view/1022002" },
  { city: "36430", label: "함평 농어촌버스 시간표 (함평군)", url: "https://www.hampyeong.go.kr/contentsView.do?pageId=www341" },
];
/** 이 정류장에 붙일 원본 시간표 링크들: city 는 정류장 도시 코드, areas 는 [자리 사각형 + 그 안에서 맞는 도시 코드] 중 하나에 들면 (이웃 군과 겹치지 않게) */
const inBox = (b, lat, lng) => lat != null && lng != null && lat >= b[0] && lat <= b[1] && lng >= b[2] && lng <= b[3];
export const outsideTimes = (lat, lng, city) => OUTSIDE_TIMES.filter((x) => (x.city ? x.city === city :
  x.areas.some((a) => inBox(a.box, lat, lng) && a.cities.includes(String(city)))));
/**
 * 노선의 공식 배차시간표 {weekday, sat, holi:[분], source, tables?} — 지자체 버스정보 사이트(서버 하루 저장) 또는 배포 때 받은 자료 조각. 없으면 null
 */
export async function routeDeps(id, no) {
  const area = TIME_AREAS[String(id).slice(0, 3)];
  if (!area || !/^[A-Z]{3}\d{1,12}$/.test(id)) return null;
  const q = area === "daegu" || area === "jeju" ? "?no=" + encodeURIComponent(no || "") : "";
  let deps = FILE_ONLY_AREAS.has(area) ? null : await remembered("bustime|" + id, 3600000, () => getJson(`w/bus/time/${area}/${id.slice(3)}${q}`)).catch(() => null);
  if ((!deps || !Array.isArray(deps.weekday)) && FILE_TIME_AREAS.has(area)) deps = (await cached(`data/times/${area}.json`).catch(() => ({})))[id.slice(3)] || null;
  return deps && Array.isArray(deps.weekday) && (deps.weekday.length || (deps.holi || []).length) ? deps : null;
}
/**
 * 길찾기의 버스 단계(정류장 stopIds[0], 노선 routeId): 오늘 그 정류장 시각(하루 중 분) 목록.
 * 지자체 공식 배차시간표나 고친 시간표가 있는 노선만, 배차 어림뿐이면 null (transitlive.js)
 */
export async function officialTimes(s, day = scheduleDay()) {
  const id = s.routeId, no = s.vehicles?.[0] || "";
  if (!TIME_AREAS[String(id).slice(0, 3)] && !Edits.busTimeFix(id)) return null;
  const stop = await stopAt(s.stopIds[0], s.points[0][0], s.points[0][1]);
  const p = stop && await plannedFor(stop, { id, no });
  return p && p.sum && p.sum.deps && !p.alightOnly ? plannedTimes(p.sum, offsetOn(p, day), day, p.downOffset) : null;
}
/** 오늘(한국 시각 요일) 시간표 칸: 토 → sat, 일·공휴일 → holi, 나머지 weekday. 빈 칸은 평일 것으로 (exact 면 빈 채로) */
export function todayDeps(deps, dow = scheduleDay() % 7) {
  if (!deps) return [];
  const k = dow === 6 ? "sat" : dow === 0 ? "holi" : "weekday";
  // exact(제천): 빈 칸은 그날 운행 없음
  return (deps[k] && (deps[k].length || deps.exact) ? deps[k] : deps.weekday) || [];
}
/** 지도 버스 진행 방향: 같은 차의 앞 위치에서 15m 넘게 움직였으면 그 방향(북쪽 0도, 시계 방향), 아니면 앞서 잰 방향 */
export function headingTracker() {
  const last = new Map();
  return (id, lat, lng) => {
    if (!id || lat == null || lng == null) return null;
    const p = last.get(id);
    if (!p) { last.set(id, { lat, lng, dir: null }); return null; }
    if (meters(p.lat, p.lng, lat, lng) < 15) return p.dir;
    const y = Math.sin((lng - p.lng) * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
    const x = Math.cos(p.lat * Math.PI / 180) * Math.sin(lat * Math.PI / 180) - Math.sin(p.lat * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.cos((lng - p.lng) * Math.PI / 180);
    const dir = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    last.set(id, { lat, lng, dir });
    return dir;
  };
}
/**
 * 지도 버스 이름표 겹침 줄이기: 줌 15 아래는 이름표 없이 번호만, 15부터는 이미 이름표를 단 버스 가까이(가로 70px·세로 26px 안)의 이름표는 숨김.
 * 상태(출발 대기)도 같은 말풍선이라 함께 셈: 기점에 여러 대가 서 있으면 빨간 말풍선이 서로 덮었음 (상태가 있는 차 먼저).
 * dots 의 bus3d.caption·state 만 바꾼 새 배열
 */
export function declutterCaptions(dots, zoom, metersPerPx) {
  const mpp = metersPerPx > 0 ? metersPerPx : 1;
  // 열차 이름표(KTX 101·성수행)는 topis.js 가 축척마다 따로 정함
  const own = (d) => d.bus3d && (d.bus3d.train || d.bus3d.rail);
  if (zoom < 15) dots = dots.map((d) => (d.bus3d && d.bus3d.caption && !own(d) ? { ...d, bus3d: { ...d.bus3d, caption: null } } : d));
  // 어느 버스가 이름표를 달지는 id 순서로 정함: 받은 순서대로 정하면 5초마다 순서가 바뀌어 이름표가 이 버스 저 버스로 옮겨 다녔음
  const kept = [], show = new Set();
  const says = (d) => !!d.bus3d && (!!d.bus3d.state || (!!d.bus3d.caption && (zoom >= 15 || !own(d))));
  for (const d of dots.filter(says).sort((a, b) => !!b.bus3d.state - !!a.bus3d.state || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (kept.some((k) => Math.abs(meters(k.lat, d.lng, k.lat, k.lng)) / mpp < 84 && Math.abs(meters(d.lat, d.lng, k.lat, d.lng)) / mpp < 26)) continue;
    kept.push(d); show.add(d);
  }
  return tagPlaces(dots.map((d) => (!says(d) || show.has(d) ? d : { ...d, bus3d: { ...d.bus3d, caption: null, state: null } })), mpp, vehicleScale(zoom));
}
/**
 * 번호표 자리: 차가 작아 번호를 말풍선에 쓰므로(vehicle3d.js TAG_ZOOM) 몰려 있는 버스의 번호표가 서로 덮지 않게.
 * 위가 막혔으면 차 아래(tag "low"), 아래도 막혔으면 번호 없이 차만("none", 확대하면 나옴)
 */
function tagPlaces(dots, mpp, k) {
  const wide = (s, per) => [...String(s || "")].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? per * 1.6 : per), 0), used = [], tag = new Map();
  const lat0 = dots.length ? dots[0].lat : 0, kx = 111320 * Math.cos((lat0 * Math.PI) / 180) / mpp, ky = 110540 / mpp;
  const put = (d, side) => {
    const b = d.bus3d, more = b.state || b.caption, w = (wide(b.no, 7) + (more ? wide(b.state, 6.5) + wide(b.caption, 6.5) + 22 : 14)) / 2, x = d.lng * kx, y = -d.lat * ky + side * (24 * k + 13);
    if (used.some((u) => Math.abs(u.x - x) < u.w + w && Math.abs(u.y - y) < 19)) return false;
    used.push({ x, y, w });
    return true;
  };
  const cars = dots.filter((d) => d.bus3d && !d.bus3d.train && !d.bus3d.rail), says = (d) => !!(d.bus3d.state || d.bus3d.caption);
  for (const d of cars.filter(says)) put(d, -1);
  for (const d of cars.filter((d) => !says(d)).sort((a, b) => (a.id < b.id ? -1 : 1))) if (!put(d, -1)) tag.set(d, put(d, 1) ? "low" : "none");
  return tag.size ? dots.map((d) => (tag.has(d) ? { ...d, bus3d: { ...d.bus3d, tag: tag.get(d) } } : d)) : dots;
}
/** 저상버스만 보기 (이 브라우저에 기억, 정류장 도착·지도 버스) */
export const LowFloor = {
  on() { try { return localStorage.getItem("tagohub.lowOnly") === "1"; } catch (e) { return false; } },
  set(v) { try { localStorage.setItem("tagohub.lowOnly", v ? "1" : "0"); } catch (e) { /* 저장 못 하면 이번만 */ } },
};
/** 도착 정보가 저상버스인지 (vehicleType "저상버스"). 지역 자료가 차 종류를 아예 안 주면 null */
export const isLowArrival = (a) => (a && a.vehicleType ? /저상/.test(a.vehicleType) : null);
/** 시간표 주요 정류장 이름 ↔ 노선 정류장 이름 맞추기용: 괄호 안·띄어쓰기·종점 표시를 빼고 학교 이름은 줄임말로 */
const normName = (s) => String(s || "").replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/[\s.·]/g, "")
  .replace(/초등학교/g, "초교").replace(/중학교/g, "중").replace(/고등학교/g, "고").replace(/(종점|기점|정류장|정류소|가상)$/g, "");
const sameName = (a, b) => !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 2 && (a.startsWith(b) || b.startsWith(a) || (Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a))))));
/**
 * 회차별 주요 정류장 통과 시각표 {points, trips} → 노선 정류장 목록의 i 번째 정류장 도착 시각들.
 * 주요 정류장을 노선 순서대로 이름으로 맞추고, 앞뒤 주요 정류장 시각을 거리(예상 걸리는 시간) 비율로 나눔.
 * 앞뒤 주요 정류장 중 한쪽 시각이 없는 회차(이 정류장을 안 지나는 짧은 운행)는 뺌
 */
export function timesAtStop(table, stops, i) {
  if (!table || !Array.isArray(table.points) || !Array.isArray(table.trips) || i < 0) return [];
  const cum = [0];
  for (let k = 1; k < stops.length; k++) cum.push(cum[k - 1] + segMinutes(stops, k - 1));
  let from = 0;
  const at = table.points.map((p) => {
    const n = normName(p);
    const k = stops.findIndex((s, j) => j >= from && sameName(normName(s.name), n));
    if (k >= 0) from = k + 1;
    return k;
  });
  if (at.filter((k) => k >= 0).length < 2) return [];
  const out = new Set();
  for (const trip of table.trips) {
    let a = null, b = null;
    trip.forEach((m, c) => {
      const k = at[c];
      if (m == null || k < 0) return;
      if (k <= i && (!a || k >= a.k)) a = { k, m };
      if (k >= i && (!b || k < b.k)) b = { k, m };
    });
    if (!a || !b) continue;
    if (a.k === b.k) { out.add(a.m); continue; }
    const span = cum[b.k] - cum[a.k];
    out.add(Math.round(a.m + (b.m - a.m) * (span > 0 ? (cum[i] - cum[a.k]) / span : 0)));
  }
  return [...out].sort((x, y) => x - y);
}
/** 이 정류장(id 하나, 같은 자리 묶음 말고)이 노선 맨 끝(종점)에만 있는지: 여기서는 내리기만 함 */
export function alightOnlyAt(stops, stopId) {
  if (!stopId || !Array.isArray(stops) || stops.length < 2) return false;
  const own = new Set([stopId, currentId(stopId)]);
  const at = stops.map((s, i) => (s.id && (own.has(s.id) || own.has(currentId(s.id))) ? i : -1)).filter((i) => i >= 0);
  return at.length > 0 && at.every((i) => i === stops.length - 1);
}
/** 이 정류장을 지나는 노선 하나의 예상 시간표 재료 {sum, offset, downOffset, alightOnly?} (노선 정보는 10분 기억). 모르면 null.
 * alightOnly: 이 정류장이 노선 종점(내리는 곳)일 뿐 — offset 은 기점에서 여기까지(도착 예상), sum 이 없을 수 있음 */
export async function plannedFor(stop, rt) {
  const ids = new Set([stop, ...(await sameSpot(stop))].flatMap((s) => [s.id, currentId(s.id)]));
  const r = await remembered("route|" + rt.id, 600000, () => route(rt.id, rt.city || (/^\d+$/.test(stop.city) ? stop.city : null)));
  if (!r) return null;
  // 정류장 사이 실제 소요시간 (서버가 버스 위치로 잰 것). 2.5초 안에 못 받으면 거리 어림으로
  await Promise.race([withSegs(r, rt.id), new Promise((ok) => setTimeout(ok, 2500))]);
  // 이 정류장(같은 자리 묶음 말고 이 id 만)이 노선 맨 끝에만 있으면 종점 내리는 곳: 기점 출발 문구 대신 도착 예상으로
  // (구례공영버스터미널: 타는 곳 3310262 가 모든 노선 첫 정류장, 내리는 곳 3310054 가 마지막. 20m 라 같은 자리로 묶여 둘 다 "기점"으로 보였음, 2026-11-27)
  const own = new Set([stop.id, currentId(stop.id)]);
  const alightOnly = alightOnlyAt(r.stops, stop.id);
  let sum = rt.first ? rt : r.sum;
  // 지자체 버스정보시스템 배차시간표 (전주·울산·천안·창원·대구·제주·진주·구미, 서버가 하루 저장)
  {
    // 서버가 못 받는 지역(천안·구미·안동·거제)은 배포할 때 받아 둔 자료 조각 (pipeline/fetch_city_times.py)
    const deps = await routeDeps(rt.id, rt.no || r.no || "");
    if (deps && Array.isArray(deps.weekday) && deps.weekday.length) {
      const fmt = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
      sum = { ...(sum || {}), first: fmt(deps.weekday[0]), last: fmt(deps.weekday[deps.weekday.length - 1]), deps, source: deps.source };
    }
  }
  // 사람이 고친 기점 출발 시각 (시간표 고치기 제안을 관리자가 승인, src/timefix.js): 공식·예상 시각 대신 이것.
  // 정류장마다 시각은 이 출발 시각 + 기점에서 걸리는 시간(거리)으로 다시 계산됨
  const fix = Edits.busTimeFix(rt.id);
  if (fix) {
    const all = [...(fix.weekday || []), ...(fix.sat || []), ...(fix.holi || [])].sort((a, b) => a - b);
    const fmt = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
    const keepDown = sum && sum.deps ? Object.fromEntries(["weekdayDown", "satDown", "holiDown"].filter((k) => sum.deps[k]).map((k) => [k, sum.deps[k]])) : {};
    sum = { ...(sum || {}), first: all.length ? fmt(all[0]) : (sum && sum.first) || null, last: all.length ? fmt(all[all.length - 1]) : (sum && sum.last) || null, deps: { ...keepDown, ...fix, source: "고친 시간표" }, source: "고친 시간표", fixed: true };
  }
  if (!sum || !sum.first) return alightOnly ? { alightOnly: true, sum: null, offset: null, downOffset: null } : null;
  if (alightOnly) return { alightOnly: true, sum, offset: offsetMinutes(r.stops, own, 0, rt.id), baseOffset: offsetMinutes(r.stops, own, 0, rt.id), downOffset: null };
  const offset = offsetMinutes(r.stops, ids, 0, rt.id);
  if (offset == null) return null;
  // 주요 정류장 통과 시각표가 있으면 (대구·제주) 이 정류장 시각을 바로 계산. 방향별 표 여러 개면 정류장 순서가 맞는 표만
  if (!sum.fixed && sum.deps && Array.isArray(sum.deps.tables) && sum.deps.tables.length) {
    const i = r.stops.findIndex((s) => ids.has(s.id) || ids.has(currentId(s.id || "")));
    const dayTimes = (key) => [...new Set(sum.deps.tables.filter((t) => (t.days || []).includes(key)).flatMap((t) => timesAtStop(t, r.stops, i)))].sort((a, b) => a - b);
    const at = { weekday: dayTimes("weekday"), sat: dayTimes("sat"), holi: dayTimes("holi") };
    if (at.weekday.length || at.sat.length) return { sum: { ...sum, deps: { ...at, source: sum.deps.source } }, offset: 0, baseOffset: offset, downOffset: null };
  }
  // 종점에서도 출발하는 노선: 종점(회차) 정류장 뒤쪽이면 종점 출발 버스는 회차점부터 걸리는 시간
  let downOffset = null;
  if (sum.deps && Array.isArray(sum.deps.weekdayDown) && sum.deps.weekdayDown.length) {
    // 회차점 찾기는 앱 CityTimetable.stopTimes 와 같게 (이름 다듬어 맞춤)
    const endName = normName(r.end || sum.end || "");
    const turn = endName ? r.stops.findIndex((s, k) => k > 0 && sameName(normName(s.name), endName)) : -1;
    if (turn > 0) downOffset = offsetMinutes(r.stops, ids, turn, rt.id);
  }
  // 공식 출발 시각이 있으면 실제 통과 기록으로 걸리는 시간을 맞춤 (3초 안에 못 받으면 어림 그대로)
  let fit = null;
  if (sum.deps && downOffset == null) {
    const passes = await Promise.race([stopPasses(stop, rt.id).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 3000))]);
    if (passes) fit = Object.fromEntries([1, 6, 7].map((d) => [d, fitOffset(offset, (k) => plannedTimes(sum, 0, k), passes, d)]));
  }
  return { sum, offset, baseOffset: offset, downOffset, fit };
}

/** 정류장 방면: 이 정류장을 지나는 노선에서 바로 다음 정류장 이름 (노선 몇 개를 보고 가장 많이 나온 것). 모르면 null */
export async function towardOf(stop, routes) {
  const ids = new Set([stop, ...(await sameSpot(stop))].map((s) => s.id));
  const names = new Map();
  for (const rt of routes.slice(0, 4)) {
    try {
      const r = await remembered("route|" + rt.id, 600000, () => route(rt.id, rt.city || (/^\d+$/.test(stop.city) ? stop.city : null)));
      const i = r ? r.stops.findIndex((s) => ids.has(s.id)) : -1;
      const next = i >= 0 ? r.stops.slice(i + 1).find((s) => s.name && s.name !== stop.name) : null;
      if (next) names.set(next.name, (names.get(next.name) || 0) + 1);
    } catch (e) { /* 다음 노선 */ }
  }
  return [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/**
 * 도착 예측이 버스 위치보다 늦게 바뀌는 것을 재서 확인한 지역만 버스 위치로 고침 (노선 id 앞 세 글자, 앱 PassedByPosition.LAGGING 과 같게).
 * 나머지는 받은 그대로: 2026-12-07 에 모두 껐던 것은 위치·도착 자료의 정류장 순번이 어긋나면 오는 버스가 빠졌기 때문 (사용자: 옛 앱이 더 정확).
 * 전주(JUB)는 이미 지나간 버스가 "9분 · 9정류장 전"으로 남아 2026-12-21 부터 (사용자 보고, 평화골드클래스).
 * 나머지는 2026-12-27(일) 15:4x~16:46 에 20분씩 재서 넣음: 포항 목포 천안 세종 청주 원주 충주 아산 익산 순천 여수 구미 경주 경산 진주 제천.
 *   버스는 지나갔는데 "1정류장 전 186초"가 몇 분씩 그대로. 첫 버스가 5분 넘게 늦은 예측 44% → 2~3%, 뺀 265줄 가운데 오는 버스를 잘못 뺀 것 0 (다시 재기: tools/arrival_check.mjs).
 *   넣지 않음: 양산·춘천(이미 맞음), 김해(잰 수 9), 통영(TSB 는 다른 군들도 쓰는 앞자리), 재지 못한 강릉·서산·군산·안동·거제
 */
const LAGGING = new Set(["JUB", "PHB", "MPB", "CAB", "SJB", "CJB", "WJB", "CHB", "ASB", "ISB", "SCB", "YEB", "GMB", "KUB", "GYB", "JJB", "JCB"]);
export const lagging = (routeId) => /^[A-Z]{3}\d/.test(routeId || "") && LAGGING.has(routeId.slice(0, 3));
/** 이만큼(정류장)까지 남았다고 한 첫 버스를 위치로 확인. 홈 카드·길찾기는 여러 정류장을 한꺼번에 봐서 가까운 것만 (지난 버스는 거의 0~1정류장 전으로 남음) */
const CLAIM_MAX = 10, CARD_CLAIM_MAX = 3;
/** 위치를 이만큼 기다림. 공공데이터포털이 3~9초 걸릴 때가 있어(2026-12-27 청주) 늦으면 POS_KEEP_MS 안의 지난 위치로 고치고, 늦게 온 것은 다음 새로고침에 씀 */
const POS_WAIT_MS = 1300, POS_KEEP_MS = 45000;
const lastOrds = new Map();   // 노선 → {at, ords}
async function ordsOf(r, waitMs) {
  const fresh = remembered("pos|" + r.id, 12000, () => positions(r)).then((pos) => {
    if (pos.state !== "ok") return null;
    const seqOf = new Map(r.stops.map((s) => [s.id, s.seq]));
    const ords = pos.buses.map((b) => (b.nodeId && seqOf.has(b.nodeId) ? seqOf.get(b.nodeId) : b.ord)).filter((o) => o != null);
    const had = lastOrds.get(r.id);
    if (had?.pos !== pos) lastOrds.set(r.id, { at: Date.now(), ords, pos });
    if (lastOrds.size > 300) for (const [k, v] of lastOrds) if (Date.now() - v.at > POS_KEEP_MS) lastOrds.delete(k);
    return ords;
  }).catch(() => null);
  const got = await Promise.race([fresh, new Promise((ok) => setTimeout(() => ok(null), waitMs))]);
  const old = lastOrds.get(r.id);
  return got || (old && Date.now() - old.at < POS_KEEP_MS ? old.ords : []);
}
export function refineArrivals(stop, list, claimMax = CLAIM_MAX, waitMs = POS_WAIT_MS) {
  return list.some((a) => lagging(a.routeId)) ? fixByPosition(stop, list, claimMax, waitMs).catch(() => list) : Promise.resolve(list);
}
export async function fixByPosition(stop, list, claimMax = CLAIM_MAX, waitMs = POS_WAIT_MS) {
  const firsts = new Map();
  for (const a of list) {
    if (a.prevStops == null || a.prevStops > claimMax || a.waiting || a.departing || !lagging(a.routeId)) continue;
    const b = firsts.get(a.routeId);
    if (!b || (a.arrSeconds ?? 1e9) < (b.arrSeconds ?? 1e9)) firsts.set(a.routeId, a);
  }
  if (!firsts.size) return list;
  const ids = new Set([stop, ...(await sameSpot(stop))].map((s) => s.id));
  const out = new Map();
  await Promise.all([...firsts.values()].map(async (a) => {
    try {
      const r = await remembered("route|" + a.routeId, 600000, () => route(a.routeId, a.city || null));
      if (!r || !r.stops.length) return;
      const ords = r.stops.filter((s) => ids.has(s.id)).map((s) => s.seq);
      if (ords.length !== 1) return; // 순환 노선처럼 두 번 나오면 판단하지 않음
      const busOrds = await ordsOf(r, waitMs);
      if (!busOrds.length) return;
      if (verdict(ords[0], busOrds, a.prevStops) !== "keep") { out.set(a, null); return; }
      const c = closer(ords[0], busOrds, a.prevStops, a.arrSeconds);
      if (c) out.set(a, { ...a, prevStops: c[0], arrSeconds: c[1] ?? a.arrSeconds });
    } catch (e) { /* 모르면 그대로 */ }
  }));
  if (!out.size) return list;
  return list.flatMap((a) => (out.has(a) ? (out.get(a) ? [out.get(a)] : []) : [a])).sort((a, b) => (a.arrSeconds ?? 1e9) - (b.arrSeconds ?? 1e9));
}

/**
 * 이 정류장 도착에 쓰는 자료 중 지금 막혀 있는 것 [{label, since}] (서버가 30분마다 확인하는 /w/health, 1분 저장).
 * 예: 2026-11-16 TAGO 도착이 30분 넘게 "가용한 세션이 없습니다"(오류 99)였는데 화면엔 "받지 못했어요"만 보였음
 */
let healthMemo = null;
export async function downFor(stop) {
  if (!healthMemo || Date.now() - healthMemo.at > 60000) healthMemo = { at: Date.now(), p: getJson("w/health").catch(() => null) };
  const h = await healthMemo.p;
  if (!h?.checks) return [];
  const id = stop.id || "";
  const names = id.startsWith("SEB") ? ["seoul_bus"] : ["tago_arrival"];
  if (id.startsWith("JUB")) names.push("jeonju_bus");
  else if (id.startsWith("JEB")) names.push("jeju_bus");
  else if (id.startsWith("USB")) names.push("ulsan_bus");
  else if (id.startsWith("DJB")) names.push("daejeon_bus");
  else if (id.startsWith("BSB")) names.push("busan_bus");
  else if (id.startsWith("KJB") && String(stop.city) === "24") names.push("gwangju_bus");
  else if (id.startsWith("TSB")) names.push("tsbis");
  else if (ggId(id) && ggCity(stop.city || "")) names.push("gyeonggi_bus");
  return h.checks.filter((c) => names.includes(c.name) && !c.ok).map((c) => ({ label: c.label, since: c.failSince || c.at }));
}

/** 서울 버스 위치 busType → 차 종류 (0 일반, 1 저상, 2 굴절) */
export const seoulKind = (t) => ({ 0: "일반", 1: "저상", 2: "굴절" })[String(t ?? "").trim()] || null;
/** 경기 버스 위치 lowPlate → 차 종류 (0 일반, 1 저상, 2 2층, 5 전세, 6 예약, 7 트롤리) */
export const ggKind = (t) => ({ 0: "일반", 1: "저상", 2: "2층", 5: "전세", 6: "예약", 7: "트롤리" })[String(t ?? "").trim()] || null;
/**
 * 요청 줄 세우기: 동시에 max 개까지, 시작 사이 gapMs 넘게. 급한 것(run, true)이 기다리는 배경 것보다 먼저
 * (TAGO 버스 위치를 한꺼번에 40개씩 보내면 초당 요청 한도(까닭 23)에 걸려 보고 있던 노선까지 몇 분씩 못 받았음, 2026-11-26 전주 102번)
 */
export function pacer(max, gapMs, now = () => Date.now(), wait = (ms) => new Promise((ok) => setTimeout(ok, ms))) {
  const urgentQ = [], laterQ = [];
  let busy = 0, lastStart = -Infinity, pumping = false;
  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (busy < max && (urgentQ.length || laterQ.length)) {
        const gap = lastStart + gapMs - now();
        if (gap > 0) await wait(gap);
        const job = urgentQ.shift() || laterQ.shift();
        if (!job) break;
        busy++; lastStart = now();
        let p;
        try { p = Promise.resolve(job.run()); } catch (e) { p = Promise.reject(e); }
        p.then(job.ok, job.no).finally(() => { busy--; pump(); });
      }
    } finally { pumping = false; }
  };
  return (run, urgent = false) => new Promise((ok, no) => { (urgent ? urgentQ : laterQ).push({ run, ok, no }); pump(); });
}
/** TAGO 버스 위치: 시작 사이 0.25초 (1초에 4개까지), 답을 기다리는 건 8개까지 (중계를 거치면 한 번에 1~5초라 3개면 노선 40개에 1분 가까이). 지도 화면 노선 40개도 15초 안쪽 */
export const TAGO_POS_MAX = 8, TAGO_POS_GAP_MS = 250;
const tagoPos = pacer(TAGO_POS_MAX, TAGO_POS_GAP_MS);
/** 같은 노선을 같은 급함으로 이미 묻는 중이면 그 답을 같이 씀 (지도 버스가 15초마다 다시 물어도 줄이 길어지지 않게) */
const tagoPosAsking = new Map();
function tagoPositions(city, id, urgent) {
  const k = (urgent ? "!" : "") + city + "|" + id;
  if (!tagoPosAsking.has(k)) {
    tagoPosAsking.set(k, tagoPos(() => getText("w/dg/1613000/BusLcInfoInqireService/getRouteAcctoBusLcList", { cityCode: city, routeId: id }), urgent)
      .finally(() => tagoPosAsking.delete(k)));
  }
  return tagoPosAsking.get(k);
}
/**
 * 전주시 버스정보 노선 버스 위치 응답(XML) → [{nodeId, ord, vehicleNo, kind, name}] (버스가 있는 정류장 줄만). 정상(code 000)이 아니면 null.
 * busNo 는 뒤에 빈칸이 붙어 옴, busLow 1 = 저상
 */
export function jeonjuBusRows(xml) {
  if (!/<code[^>]*>000</.test(xml || "")) return null;
  const out = [];
  for (const m of xml.matchAll(/<list\b[^>]*>([\s\S]*?)<\/list>/g)) {
    const r = {};
    for (const t of m[1].matchAll(/<(\w+)\b[^>]*?(?:\/>|>([^<]*)<\/\1>)/g)) r[t[1].toLowerCase()] = (t[2] || "").trim();
    if (!r.busno || !r.stopstandardid) continue;
    out.push({ nodeId: "JUB" + r.stopstandardid, ord: int(r.brsseqno ?? r.brnseqno), vehicleNo: r.busno, kind: r.buslow === "1" ? "저상" : r.buslow === "0" ? "일반" : null, name: r.stopkname || "" });
  }
  return out;
}
/**
 * 부산 BIMS 노선 버스 위치 응답(XML, busInfoByRouteId) → 버스 목록. 정상(resultCode 00)이 아니면 null.
 * 줄마다 노선 정류장이고 버스가 있는 줄만 carno 가 있음. gpsym = 자료 시각(한국 시각 HHMMSS), lowplate 1 = 저상.
 * TAGO 와 같은 정류장 id(BSB + nodeid)·순번(bstopidx). 2026-11-26 1001번을 같은 순간 비교: 한 정류장쯤 먼저 바뀜
 */
export function busanBusRows(xml, nowMs = Date.now()) {
  if (!/<resultCode>00<\/resultCode>/.test(xml || "")) return null;
  const rows = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const o = {};
    for (const [, k, v] of m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)) o[k] = v.trim();
    return o;
  });
  return rows.filter((x) => str(x.carno)).map((x) => {
    const t = /^(\d{2})(\d{2})(\d{2})$/.exec(String(x.gpsym || "").trim());
    let dataAt = null;
    if (t) {
      const k = new Date(nowMs + 9 * 3600000);
      dataAt = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), +t[1], +t[2], +t[3]) - 9 * 3600000;
      if (dataAt > nowMs + 3600000) dataAt -= 86400000;   // 자정 넘어 받은 어제 자료
    }
    return { nodeId: x.nodeid ? "BSB" + str(x.nodeid) : null, ord: int(x.bstopidx), vehicleNo: str(x.carno), lat: num(x.lat), lng: num(x.lin), dataAt,
      kind: String(x.lowplate ?? "").trim() === "1" ? "저상" : String(x.lowplate ?? "").trim() === "0" ? "일반" : null };
  });
}
/**
 * 광주 BIS 노선 버스 위치 응답(JSON, busLocationInfo) → [{nodeId, vehicleNo, kind}]. 정상(RESULT_CODE SUCCESS)이 아니면 null.
 * CURR_STOP_ID 는 TAGO 정류장 id(KJB + 숫자)와 같음. SEQ 는 TAGO 순번과 달라(정류장 아닌 점도 셈) 쓰지 않음. LOW_BUS 1 = 저상
 */
export function gwangjuBusRows(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return null; }
  const res = j && j.RESPONSE;
  if (!res || !res.RESULT || res.RESULT.RESULT_CODE !== "SUCCESS") return null;
  const items = res.BUSLOCATION_LIST ? res.BUSLOCATION_LIST.ITEM : [];
  return (Array.isArray(items) ? items : items ? [items] : []).filter((b) => b && b.CARNO && b.CURR_STOP_ID != null)
    .map((b) => ({ nodeId: "KJB" + b.CURR_STOP_ID, vehicleNo: String(b.CARNO), kind: String(b.LOW_BUS) === "1" ? "저상" : String(b.LOW_BUS) === "0" ? "일반" : null }));
}
/** 노선 정류장 (노선 화면은 r.stops, 지도 화면은 노선을 한 번 받아 이 페이지 동안 둠) */
const stopsMemo = new Map();
function routeStopsOf(r) {
  if (r.stops) return Promise.resolve(r.stops);
  if (!stopsMemo.has(r.id)) stopsMemo.set(r.id, route(r.id, r.city).then((x) => (x && x.stops) || []).catch(() => { stopsMemo.delete(r.id); return []; }));
  return stopsMemo.get(r.id);
}
/**
 * 광주 노선 버스 위치를 광주 BIS 로 (TAGO 는 같은 자료를 12~25초 늦게 줌, 2026-11-26 518번). 좌표가 없어 버스가 있는 정류장 자리.
 * 못 받으면 null (→ TAGO)
 */
async function gwangjuPositions(r) {
  const rows = gwangjuBusRows(await getText("w/dg/6290000/gj_bis/busLocationInfo", { LINE_ID: r.id.slice(3) }).catch(() => ""));
  if (!rows) return null;
  const at = new Map();
  if (rows.length) for (const s of await routeStopsOf(r)) if (s.id && !at.has(s.id)) at.set(s.id, s);
  return rows.map((b) => { const s = at.get(b.nodeId); return { nodeId: b.nodeId, ord: s ? s.seq : null, vehicleNo: b.vehicleNo, lat: s && s.lat != null ? s.lat : null, lng: s && s.lng != null ? s.lng : null, kind: b.kind }; });
}
/**
 * 전주 노선 버스 위치를 전주시 버스정보로 (TAGO 는 같은 자료를 10~20초 늦게 줌: 2026-11-26 165번이 새로고침해도 한 정류장 늦게 보였음).
 * 좌표가 없어 버스가 있는 정류장 자리: 노선 화면은 받은 노선 정류장(r.stops), 지도 화면은 정류장 이름 자료(data/names)에서.
 * 못 받으면 null (→ TAGO)
 */
async function jeonjuPositions(r, gps = false) {
  const held = gps ? jeonjuGpsAsk(r) : null;
  const rows = jeonjuBusRows(await getText("w/bus/jeonju/pos/" + r.id.slice(3)).catch(() => ""));
  if (!rows) return null;
  const at = new Map();
  for (const s of r.stops || []) if (s.id && s.lat != null) at.set(s.id, s);
  const files = new Map();
  for (const b of rows) {
    const ch = at.has(b.nodeId) ? null : b.name.codePointAt(0)?.toString(16);
    if (ch && !files.has(ch)) files.set(ch, cached(`data/names/${ch}.json`).then(parseStops).catch(() => []));
  }
  for (const f of files.values()) for (const s of await f) if (!at.has(s.id)) at.set(s.id, s);
  // atStop: 좌표가 아니라 버스가 있는 정류장 자리 (전주시 자료엔 GPS 가 없음). 노선 화면은 그 정류장을 지난 때부터 움직임을 어림
  const buses = rows.map((b) => { const s = at.get(b.nodeId); return { nodeId: b.nodeId, ord: b.ord, vehicleNo: b.vehicleNo, lat: s ? s.lat : null, lng: s ? s.lng : null, kind: b.kind, atStop: !!s }; });
  if (held) await held;
  return gps ? withGps(buses, JEONJU_GPS, Date.now()) : buses;
}
/** 전주 버스 GPS (차량 번호 끝 4자리 → {nodeId, lat, lng, at}): TAGO 가 가끔 빈 답을 줘서 GPS_HOLD_MS 동안 이어 씀 */
const JEONJU_GPS = new Map(), GPS_HOLD_MS = 40000, GPS_WAIT_MS = 1200;
const plateTail = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 4 ? d.slice(-4) : null; };
/** TAGO 의 전주 버스 GPS 를 물음. 전주시 자료를 오래 붙잡지 않게 GPS_WAIT_MS 까지만 기다리고, 늦게 온 것은 다음 갱신에 씀 */
function jeonjuGpsAsk(r) {
  const ask = tagoPositions(r.city || "35010", r.id, true).then((t) => {
    const at = Date.now();
    for (const x of xmlItems(t)) { const k = plateTail(x.vehicleno), lat = num(x.gpslati), lng = num(x.gpslong); if (k && lat && lng) JEONJU_GPS.set(k, { nodeId: str(x.nodeid), lat, lng, at }); }
    for (const [k, v] of JEONJU_GPS) if (at - v.at > GPS_HOLD_MS) JEONJU_GPS.delete(k);
  }).catch(() => {});
  return Promise.race([ask, new Promise((ok) => setTimeout(ok, GPS_WAIT_MS))]);
}
/**
 * 전주시 위치(정류장만, TAGO 보다 빠름)에 TAGO GPS 를 붙임: 두 자료가 같은 정류장이라고 할 때만.
 * 뒤처진 GPS 를 붙이면 버스가 이전 정류장에 그려짐 (앱 jeonjuWithGps 와 같음, 2026-12-31)
 */
export function withGps(buses, gps, now, holdMs = GPS_HOLD_MS) {
  return buses.map((b) => {
    const g = gps.get(plateTail(b.vehicleNo));
    return g && g.nodeId === b.nodeId && now - g.at <= holdMs ? { ...b, lat: g.lat, lng: g.lng, atStop: false } : b;
  });
}
/**
 * 노선 버스 위치: {state, buses:[{nodeId, ord, vehicleNo, lat, lng, dataAt, kind}]} (dataAt = 자료 시각 ms, 서울만)
 * kind: 차 종류("저상"·"일반"·"굴절"·"2층"…), 위치 자료가 알려 주는 서울·경기·전주·부산·광주만 (대전 BIS·TAGO 위치 자료에는 없어 null)
 * gps: 보고 있는 노선 화면. 전주는 이때만 TAGO GPS 도 물음 (TAGO 위치 하루 한도를 아끼려고)
 * background: 지도 화면 노선들처럼 급하지 않은 것 (TAGO 요청 줄에서 노선 화면·고른 정류장 뒤로)
 */
export async function positions(r, opts = {}) {
  const got = await positionsRaw(r, opts);
  if (got && got.state === "ok" && r && r.id) {
    lastPos.set(r.id, { at: Date.now(), got });
    if (lastPos.size > 400) for (const [k, v] of lastPos) if (Date.now() - v.at > LAST_POS_MS) lastPos.delete(k);
  }
  return got;
}
/**
 * 마지막으로 받은 노선 버스 위치 ({at, got}, LAST_POS_MS 안의 것만): 지도에 이미 띄운 노선을 누르면 노선 화면이 "버스 위치를 받는 중..."
 * 없이 바로 그 위치를 보여 주고 뒤에서 새로 받음 (사용자 보고 2026-12-09 목포 66-1)
 */
const lastPos = new Map(), LAST_POS_MS = 30000;
export function recentPositions(id) {
  const m = lastPos.get(id);
  return m && Date.now() - m.at < LAST_POS_MS ? m : null;
}
async function positionsRaw(r, { background = false, gps = false } = {}) {
  try {
    const sid = seoulId(r.id), gid = ggId(r.id);
    if (sid) {
      const rows = findRows(JSON.parse(await getText("w/bus/seoul/pos/" + sid)), "vehId");
      return { state: "ok", buses: dropOld(rows.filter((x) => x.isrunyn !== "0").map((x) => ({ nodeId: x.lastStnId ? "SEB" + x.lastStnId : null, ord: int(x.sectOrd), vehicleNo: str(x.plainNo) || str(x.vehId), lat: num(x.gpsY), lng: num(x.gpsX), dataAt: seoulTime(x.dataTm), crowd: crowdSeoul(x.congetion ?? x.congestion, x.isFullFlag), kind: seoulKind(x.busType) }))) };
    }
    // 경기 노선 id(GGB+9자리)는 경기 버스(GBIS)로. 대전 터미널에 서는 경기 시외버스(8302 시흥-대전 등)는 도시가 대전이라
    // TAGO 에 묻고 있었는데 TAGO 에는 그 노선이 없어 늘 빈 답 — TAGO 위치 하루 한도만 썼음 (2026-11-25)
    if (gid) {
      const rows = findRows(JSON.parse(await getText("w/bus/gg/pos/" + gid)), "plateNo");
      return { state: "ok", buses: rows.map((x) => ({ nodeId: x.stationId != null ? "GGB" + x.stationId : null, ord: int(x.stationSeq), vehicleNo: str(x.plateNo), lat: null, lng: null, kind: ggKind(x.lowPlate) })) };
    }
    // 대전 BIS (앱과 같음): 못 받거나 비면 아래 TAGO
    if (/^DJB\d{8}$/.test(r.id)) {
      const dj = await getText("w/bus/daejeon/pos/" + r.id.slice(3)).then(daejeonBusList).catch(() => []);
      if (dj.length) return { state: "ok", buses: dj };
    }
    // 부산: 부산 BIMS 먼저 (TAGO 보다 빠르고 GPS·자료 시각·저상을 줌), 못 받으면 아래 TAGO
    if (/^BSB\d{10}$/.test(r.id)) {
      const bs = busanBusRows(await getText("w/dg/6260000/BusanBIMS/busInfoByRouteId", { lineid: r.id.slice(3) }).catch(() => ""));
      if (bs) return { state: "ok", buses: dropOld(bs) };
    }
    // 광주: 광주 BIS 먼저 (TAGO 보다 빠름), 못 받으면 아래 TAGO
    let regionFailed = false;
    if (/^KJB\d{1,6}$/.test(r.id)) {
      const gj = await gwangjuPositions(r);
      if (gj) return { state: "ok", buses: gj };
      regionFailed = true;
    }
    // 전주: 전주시 버스정보 먼저 (TAGO 보다 빠름), 못 받으면 아래 TAGO
    if (/^JUB\d{9}$/.test(r.id)) {
      // 운행 시간 밖의 갈래 노선에는 다른 갈래 버스가 붙어 옴 (mayRun): 다니는 버스 없음으로
      const raw = r.sum && r.stops ? r : await routeRaw(r.id, r.city).catch(() => null);
      if (raw && raw.sum && !mayRun(raw.sum.first, raw.sum.last, (raw.stops || []).length, kstMinute())) return { state: "ok", buses: [] };
      const jj = await jeonjuPositions(r, gps);
      if (jj) return { state: "ok", buses: jj };
    }
    // 교통안전공단 노선(TSB…): 교통안전공단 버스정보시스템을 먼저. 같은 순간 비교하니 0.07초(TAGO 는 보통 2.7초, 길면 12초)이고
    // 영동·진천·괴산·진안·무주는 TAGO 가 0대인데 여기에는 다니는 버스가 있었음 (2026-12-30 구례 사용자 보고, 52개 시군 408개 노선).
    // 못 받을 때만 아래 TAGO
    if (/^TSB\d{9}$/.test(r.id)) {
      const tb = await tsbisPositions(r).catch(() => null);
      if (tb) return { state: "ok", buses: tb.length || background ? tb : heldTsbTago(r) };
    }
    // 교통안전공단 노선(TSB…)도 TAGO 도시 코드가 있으면 TAGO 에 물음: 구례(36330) 6-1번처럼 TAGO 가 같은 id 로 버스 위치를 줌
    // (예전엔 TSB 를 통째로 막아 "실시간 버스 위치는 웹 버전에서 볼 수 없어요"로 보였음, 2026-11-27)
    if (!r.city || !/^\d+$/.test(r.city) || metroId(r.id, r.city)) return { state: "unsupported", buses: [] };
    // 인천: 정류장 조각·DB 의 노선 id 는 옛 번호(ICB1…/ICB2…)라 그대로 물으면 TAGO 가 늘 빈 답 → 지도에 인천 버스가 하나도 안 보였음 (2026-12-08)
    let text = "", rows = [], tagoBad = false;
    try {
      text = await tagoPositions(r.city, currentId(r.id), !background);
      // 한도 오류(OpenAPI_ServiceResponse·errMsg)는 줄이 없어 예전엔 "다니는 버스 없음"처럼 보였음 → 받지 못함으로 (다음 갱신 때 다시 물음)
      tagoBad = /<errMsg>|<returnReasonCode>/.test(text.slice(0, 2000));
      if (!tagoBad) rows = xmlRows(text);
    } catch { tagoBad = true; }
    // TAGO 가 비거나 못 받으면(세션 없음 99 등) 초정밀 버스(한국지역정보개발원) 지역은 그 자료로: 춘천·무안·충주 등 15곳 (2026-12-08)
    if (!rows.length) {
      const kb = await klidRoutePositions(r).catch(() => null);
      if (kb && kb.length) return { state: "ok", buses: kb };
    }
    if (tagoBad) return { state: "failed", buses: [] };
    // 지역 BIS 를 못 받았는데(광주 BIS 하루 한도 초과 등) TAGO 도 비었으면 "다니는 버스 없음"이 아니라 받지 못함:
    // 화순218 처럼 TAGO 에는 위치가 아예 안 오는 노선은 도착정보에 버스가 있는데 "운행 중인 버스가 없어요"로 보였음 (2026-12-08)
    if (!rows.length && regionFailed) return { state: "failed", buses: [] };
    const buses = rows.map((x) => ({ nodeId: str(x.nodeid), ord: int(x.nodeord), vehicleNo: str(x.vehicleno), lat: num(x.gpslati), lng: num(x.gpslong) }));
    if (klidRegionsFor(r).length || /^TSB/.test(r.id)) rememberOrds(r.id, buses);
    return { state: "ok", buses: klidRegionsFor(r).length ? await klidEnrich(r, buses).catch(() => buses) : buses };
  } catch (e) {
    return { state: "failed", buses: [] };
  }
}

/** 버스가 노선의 어느 정류장(목록 자리)에 있는지 */
export function busAtStops(stops, buses) {
  const at = new Map();
  for (const b of buses) {
    // 같은 정류장이 노선에 두 번 있으면(오가는 길이 같은 정류장) 오는 길(dir 1, 대전) 버스는 뒤쪽
    const same = (s) => s.id && currentId(s.id) === currentId(b.nodeId);
    // 순번까지 맞는 자리가 있으면 그것 (목포·춘천처럼 순번을 아는 곳: 앞쪽 자리로 잡으면 반대 방향으로 보임, 2026-12-22)
    let i = b.nodeId && b.ord != null ? stops.findIndex((s) => s.seq === b.ord && same(s)) : -1;
    if (i < 0 && b.nodeId) i = b.dir === 1 ? stops.findLastIndex(same) : stops.findIndex(same);
    if (i < 0 && b.ord != null) i = stops.findIndex((s) => s.seq === b.ord);
    if (i < 0) continue;
    if (!at.has(i)) at.set(i, []);
    at.get(i).push(b);
  }
  return at;
}

/**
 * 진행 방향을 모르는 버스가 볼 쪽 (도): 앞 정류장에서 온 방향과 다음 정류장으로 갈 방향을 가까운 정류장 쪽에 더 맞춰 섞음 (끝이면 한쪽만). 모르면 null.
 * 다음 정류장만 보면 사거리 앞에 선 버스가 옆으로 누웠음: 노선 선과 60도 넘게 어긋난 곳 6.9% → 3.1% (70개 노선 1,140곳, 2026-12-31)
 * 정류장 자리만 오는 지역(전주 등)은 버스가 옮겨 가기 전까지 모두 위를 보고 서 있었음 (앱 VehicleLook.aheadDir 과 같음)
 */
export function aheadDir(stops, bus) {
  const i = [...busAtStops(stops, [bus]).keys()][0];
  if (i == null) return null;
  const ok = (s) => s && s.lat != null && s.lng != null;
  const a = stops[i], b = stops[i + 1], p = stops[i - 1];
  const dir = (x, y) => (ok(x) && ok(y) ? headingOf([x.lat, x.lng], [y.lat, y.lng], 15) : null);
  const go = dir(a, b), came = dir(p, a);
  if (go == null || came == null) return go ?? came;
  const turn = turnBy(came, go), dp = meters(p.lat, p.lng, a.lat, a.lng), dn = meters(a.lat, a.lng, b.lat, b.lng);
  return Math.abs(turn) > 120 ? go : norm360(came + (turn * dp) / (dp + dn));   // 되돌아가는 곳은 갈 쪽
}

/**
 * 지도 버스가 노선을 거꾸로 가지 않게: 전주시 자료가 초당 한도로 거절되면 10~20초 늦은 TAGO 자료를 대신 받아 버스가 한 정류장 뒤로 갔다 왔음
 * (사용자 보고 2026-12-31 "왜 역주행을 하냐", 110번). 정류장 차례 [i] 가 BACK_STOPS 안으로 줄면 앞서 받은 위치를 BACK_HOLD_MS 동안 그대로.
 * 더 많이 줄거나(새 운행) 오래 이어지면 받아들임. 앱 VehicleLook.Onward 와 같음
 */
export const BACK_STOPS = 3, BACK_HOLD_MS = 45000;
export function onwardTracker() {
  const last = new Map();
  return (key, i, bus, now = Date.now()) => {
    const p = last.get(key);
    if (p && i < p.i && p.i - i <= BACK_STOPS && now - p.at < BACK_HOLD_MS) return p.bus;
    last.set(key, { i, bus, at: now });
    if (last.size > 600) for (const [k, v] of last) if (now - v.at > BACK_HOLD_MS) last.delete(k);
    return bus;
  };
}
/**
 * 지도 버스의 자리와 볼 쪽: {bus: 그릴 위치, dir}. [moved] = 움직임으로 잰 방향(bus → 도 또는 null).
 * 정류장 자리만 오면 노선 차례의 방향, GPS 면 움직인 방향이되 노선과 90도 넘게 어긋나면 노선 쪽 (늦은 자료로 뒤로 간 것)
 */
export function placeBus(stops, x, key, onward, moved, now = Date.now()) {
  const i = [...busAtStops(stops, [x]).keys()][0], bus = i == null ? x : onward(key, i, x, now);
  const hd = moved(bus), g = aheadDir(stops, bus);
  return { bus, dir: g == null ? hd : bus.atStop || hd == null || Math.abs(turnBy(hd, g)) > 90 ? g : hd };
}

/**
 * 화면 안 노선 [cands]([{id, city}], 가운데에서 가까운 것부터) 중 이번에 위치를 물을 것 [max] 개.
 * 전에는 늘 가까운 40개만 물어, 지도를 옮기면 40개가 바뀌면서 빠진 노선의 버스가 사라졌음 (2026-12-31 사용자 "지도를 움직일때마다 몇몇 버스가 사라졌다가").
 * 버스가 보이는 노선 → 아직 안 물은 노선 → 물은 지 오래된 노선. [freshMs] 안에 물은 것은 뺌. [seen]: id → {asked, live}
 * 버스가 보이는 노선이 아주 많아도 [max] 의 1/4 은 새 노선 몫
 */
export function routeTurns(cands, seen, max, freshMs, now = Date.now()) {
  const live = [], fresh = [], old = [];
  for (const c of cands) {
    const r = seen.get(c.id);
    if (!r) fresh.push(c); else if (now - r.asked >= freshMs) (r.live ? live : old).push(c);
  }
  const early = (a, b) => seen.get(a.id).asked - seen.get(b.id).asked;
  live.sort(early); old.sort(early);
  const other = [...fresh, ...old], keep = Math.min(other.length, Math.ceil(max / 4)), first = live.slice(0, max - keep);
  return { ask: [...first, ...other.slice(0, max - first.length)], left: Math.max(0, fresh.length - (max - first.length)) };
}

// ── 도착 문구 (ArrivalText.kt) ──
export function timeText(sec) {
  if (sec == null) return "정보없음";
  if (sec <= 30) return "곧 도착";
  if (sec < 60) return sec + "초";
  if (sec < 180) return `${Math.floor(sec / 60)}분 ${String(sec % 60).padStart(2, "0")}초`;
  return Math.floor(sec / 60) + "분";
}
/** 정류장 화면 도착 예정 정보를 이만큼(초) 넘게 못 새로 받았으면 노선 화면 머리줄에 안 씀 (앱 RouteLive.OFFICIAL_MAX_AGE_SEC) */
export const OFFICIAL_MAX_AGE_SEC = 120;
/**
 * 노선 화면 머리줄을 정류장 화면과 같은 도착 예정 정보로 (앱 RouteLive.officialHeadline 과 같음, 사용자 요청 2026-11-30):
 * "○○까지 · 2정류장 전 · 2분 44초 / 다음 5정류장 전 · 11분", 서 있으면 "○○ 도착 / 다음 …".
 * 위치 어림(estimated)·배차 어림(scheduled)·지나간 버스는 빼고, 쓸 것이 없거나 오래됐으면 null (버스 위치 어림으로)
 */
export function officialHeadline(name, list, elapsed, aways = null) {
  if (elapsed > OFFICIAL_MAX_AGE_SEC) return null;
  const live = (list || []).filter((a) => !a.estimated && !a.scheduled && a.arrSeconds != null && !passed(a, elapsed) && !implausibleTime(a))
    .sort((x, y) => x.arrSeconds - y.arrSeconds).slice(0, 2);
  if (!live.length) return null;
  // 버스 위치로 센 정류장 수와 1정류장 넘게 다르면(다른 버스이거나 늦게 갱신됨) 쓰지 않음 (앱 RouteLive.useApiAtFocus 와 같음)
  if (aways && !useApiAtFocus(live[0].prevStops, aways)) return null;
  const part = (a) => {
    const sec = Math.max(0, leftSec(a, elapsed));
    if (a.waiting) return a.departInSec != null ? departText(a.departInSec - elapsed) : "출발 대기";
    // 기점에 아직 서 있는 버스를 달리는 버스처럼 보이지 않게 (전주 385, 사용자 신고 2026-12-23, 앱 RouteLive 와 같음)
    const leaves = a.departing && a.departInSec != null ? a.departInSec - elapsed : null;
    if (a.departing && leaves == null) return ["기점 출발 전", a.prevStops > 0 ? a.prevStops + "정류장 전" : null].filter(Boolean).join(" · ");
    if (a.prevStops === 0 && sec <= 30) return "도착";
    return [a.prevStops > 0 ? a.prevStops + "정류장 전" : null, timeText(sec)].filter(Boolean).join(" · ") + (leaves != null ? originNote(leaves) : "");
  };
  const first = part(live[0]), rest = live.slice(1).map((a) => " / 다음 " + part(a)).join("");
  return first === "도착" || live[0].waiting ? `${name} ${first}${rest}` : `${name}까지 · ${first}${rest}`;
}
/** 한 정류장에 이 초보다 덜 걸린다는 도착 시간은 믿지 않음 (앱 ArrivalText.MIN_SEC_PER_STOP) */
export const MIN_SEC_PER_STOP = 20;
/**
 * 남은 정류장 수에 비해 말이 안 되게 짧은 도착 시간: 금산 940 "31정류장 전 · 43초", "20정류장 전 · 곧 도착"
 * (TAGO 가 지난 예측을 그대로 줌, 2026-12-08). 시간은 버리고 정류장 수만 (앱 ArrivalText.implausible 과 같음)
 */
export const implausibleTime = (a) => a.arrSeconds != null && a.prevStops != null && !a.waiting && !a.departing && a.prevStops >= 3 && a.arrSeconds < a.prevStops * MIN_SEC_PER_STOP;
/** 버스 위치로 가장 가까운 버스가 도착정보보다 3정류장 넘게 가깝거나 이미 와 있으면 위치를 따름 (앱 RouteLive.preferPosition) */
export function preferPosition(apiPrev, aways) {
  if (!aways.length) return false;
  const nearest = Math.min(...aways);
  if (apiPrev == null || nearest === 0 || nearest <= apiPrev - 3) return true;
  return nearest < apiPrev && aways.some((x) => x !== nearest && Math.abs(x - apiPrev) <= 1);
}
/** 고른 정류장에 도착정보를 그대로 쓸지: 위치로 센 가장 가까운 버스와 1정류장 안으로 맞을 때만 (위치가 없으면 씀, 앱 RouteLive.useApiAtFocus) */
export function useApiAtFocus(apiPrev, aways) {
  if (!aways.length) return true;
  if (preferPosition(apiPrev, aways)) return false;
  return apiPrev != null && Math.abs(apiPrev - Math.min(...aways)) <= 1;
}
export function arrivalParts(a, elapsed = 0) {
  if (a.hold) return [a.hold];
  if (implausibleTime(a)) return arrivalParts({ ...a, arrSeconds: null }, elapsed).filter((x) => x !== "정보없음");
  const sec = a.arrSeconds == null ? null : Math.max(0, leftSec(a, elapsed));
  const low = a.vehicleType && a.vehicleType.includes("저상") ? "저상" : null;
  const due = a.departInSec != null && a.departMin != null ? clockText(a.departMin) + " 예정" : null;   // 언제쯤 떠나는지 시각도 (사용자 요청 2026-12-24)
  if (a.waiting) return [a.departInSec != null ? departText(a.departInSec - elapsed) : "출발 대기", due, low, a.crowd].filter(Boolean);
  // 노선 기점에 아직 서 있는 버스: 출발 시각표로 "12분 후 출발", 모르면 "기점 출발 전" (앱 ArrivalText.kt 와 같음, 2026-12-01)
  if (a.departing) return [a.departInSec != null ? departText(a.departInSec - elapsed) : "기점 출발 전", due, a.prevStops > 0 ? a.prevStops + "정류장 전" : null, low, a.crowd].filter(Boolean);
  if (a.prevStops === 0 && (sec == null || sec <= 30)) return ["정류장 도착", low, a.crowd].filter(Boolean);
  // 예상 시간이 다 줄었는데 아직 두 정류장 넘게 남음: "곧 도착" 대신 "잠시 후" (전주 "곧 도착 (2개 전)")
  const late = sec != null && sec <= 30 && (a.prevStops ?? 0) >= 2;
  // 버스 위치로 어림한 시간은 "약 5분" (앱 ArrivalText.line 과 같음)
  const about = a.estimated && sec != null && sec > 30 ? `약 ${Math.max(1, Math.floor((sec + 30) / 60))}분` : null;
  return [late ? "잠시 후" : about || timeText(sec), a.prevStops == null ? null : a.prevStops <= 0 ? "이번 정류장" : a.prevStops + "정류장 전", low, a.crowd].filter(Boolean);
}
/**
 * 홈 카드·즐겨찾기 한 줄의 시간: 기점에서 기다리는 버스도 이 정류장에 올 때까지 남은 시간 (앱 홈과 같게, 2026-12-23).
 * "곧 출발"만 보이면 50분 뒤에 올 버스가 곧 오는 것처럼 읽혔음. 정류장이 기점이면(waiting) 출발 시간 그대로
 */
export const homeEta = (a, elapsed = 0) => arrivalParts(a.departing && a.departInSec != null && a.arrSeconds != null ? { ...a, departing: false } : a, elapsed)[0];
/** 남은 초 → "곧 출발" / "12분 후 출발" / "1시간 5분 후 출발" (앱 OriginWait.departText) */
export function departText(sec) {
  if (sec <= 30) return "곧 출발";
  const m = Math.ceil(sec / 60);
  return m < 60 ? `${m}분 후 출발` : `${Math.floor(m / 60)}시간${m % 60 ? " " + (m % 60) + "분" : ""} 후 출발`;
}
/** 머리줄에서 아직 기점에 서 있는 버스임을 함께: " (기점에서 5분 후 출발)" (앱 RouteLive 와 같음, 사용자 요청 2026-12-23) */
export const originNote = (sec) => ` (기점에서 ${departText(sec)})`;
/** 늦게 떠나는 버스를 기다려 보는 시간(초): 전주 기록 364번에서 5분 넘게 늦은 것은 0.3% (2026-12-24) */
export const LATE_SEC = 300;
/** 지난 출발 시각([age]초 전)의 버스가 이미 떠났는지: 그 사이 갈 만한 곳(기점 다음 정류장부터)에 이 노선 버스가 있음. ords = 지금 버스들의 정류장 순번(기점 1) */
const hasLeft = (ords, age) => ords.some((o) => o >= 2 && o <= 3 + age / 30);
/**
 * 기점에 선 버스가 떠날 시각(하루 중 분). 출발 시각(하루 중 분) 목록에서 지금(하루 중 초) 다음 것. 없으면 null (앱 OriginWait.departMinute 와 같음)
 * skip: 기점에 여러 대가 서 있으면 앞에 선 버스 수만큼 건너뜀.
 * ords: 지금 이 노선 버스들의 정류장 순번 → 막 지난 출발 시각의 버스가 떠났으면 다음 시각, 5분 안이고 아직 안 떠났으면 그 시각(늦는 중).
 * 위치를 모르면 2분 안에 지난 출발까지
 */
export function departMinute(mins, nowSec, skip = 0, ords = null) {
  return [...(mins || [])].sort((x, y) => x - y).filter((x) => {
    const age = nowSec - x * 60;
    return age <= 0 || (ords ? age <= LATE_SEC && !hasLeft(ords, age) : age <= 120);
  })[skip] ?? null;
}
/** departMinute 까지 남은 초. 이미 지난 시각이면 0 (곧 출발) */
export function nextDeparture(mins, nowSec, skip = 0, ords = null) {
  const m = departMinute(mins, nowSec, skip, ords);
  return m == null ? null : Math.max(0, m * 60 - nowSec);
}
/** 막 지난 출발 시각이 있어 버스가 떠났는지 위치로 봐야 하는지 */
export const needsLeftCheck = (mins, nowSec) => (mins || []).some((x) => nowSec - x * 60 > 0 && nowSec - x * 60 <= LATE_SEC);
/**
 * 버스가 있는 정류장(전주시 API)이 노선 기점이고 이 정류장보다 앞이면 아직 출발 전 (앱 OriginWait.markDeparting).
 * 전주시 API 는 기점에 서 있는 버스도 "5정류장 전 · 312초"처럼 바로 출발할 것처럼 줌
 */
export function markDeparting(start, list) {
  const s = normName(start);
  if (!s) return list;
  return list.map((x) => (!x.waiting && !x.estimated && !x.scheduled && (x.prevStops ?? 0) > 0 && x.atStop && normName(x.atStop) === s ? { ...x, departing: true } : x));
}
/**
 * 홈 카드·노선 머리줄의 도착: arrivals 에 정류장 화면처럼 기점에서 기다리는 시간을 더함 (홈은 "6분", 정류장은 "3분 후 출발"로 달랐음, 2026-12-23).
 * 시간표가 2.5초(opt.patience ms) 넘게 늦으면 받은 그대로 먼저. 길찾기·도착 알림도 이것을 씀 (2026-12-24). 앱 cardArrivalsFor 와 같음
 */
export async function cardArrivals(stop, opt) {
  const fix = async (g) => {
    if (!g || g.state !== "ok" || !g.list.some((a) => a.atStop)) return g;
    const work = (async () => {
      const sums = await routeSums([...new Set(g.list.map((a) => a.routeId).filter(Boolean))]);
      const at = (a) => { const s = sums[a.routeId]; return !!s && markWaiting(stop.name, s.start, s.end, [a])[0].waiting === true; };
      const list = await withDepartures(g.list, (id) => sums[id]?.start || null, at);
      return { ...g, list: [...list].sort((a, b) => (a.arrSeconds ?? 1e9) - (b.arrSeconds ?? 1e9)) };
    })().catch(() => g);
    return Promise.race([work, new Promise((ok) => setTimeout(() => ok(g), opt?.patience ?? 2500))]);
  };
  // 정류장 화면처럼 지나간 버스를 뺌 (홈 카드·길찾기·도착 알림에만 남으면 서로 다름). 위치가 늦으면 받은 그대로
  const near = async (g) => (g?.state === "ok" && g.list.length ? { ...g, list: await Promise.race([refineArrivals(stop, g.list, CARD_CLAIM_MAX), new Promise((ok) => setTimeout(() => ok(g.list), 1500))]) } : g);
  const done = async (g) => near(await fix(g));
  const got = await arrivals(stop, opt), out = await done(got);
  return got.later ? { ...out, later: got.later.then(done) } : out;
}
/** 이 노선 버스들의 지금 정류장 순번. 못 받으면 null (방금 받은 위치가 있으면 그것으로) */
async function busOrds(a) {
  const got = recentPositions(a.routeId)?.got || await positions({ id: a.routeId, no: a.routeNo, city: a.city }, { background: true }).catch(() => null);
  return got?.state === "ok" ? (got.buses || []).map((b) => b.ord).filter((o) => o != null) : null;
}
/** 기점에 선 버스에 노선 출발 시각표(routeDeps)로 다음 출발까지 남은 초를 붙임. startOf(노선 id) → 기점 이름, waitingAt(도착) → 이 정류장이 그 노선 기점이고 거기서 기다리는 버스인지 */
export async function withDepartures(list, startOf, waitingAt = () => false) {
  if (!list.some((a) => a.atStop)) return list;
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const nowSec = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
  const standing = new Map();   // 노선마다 기점에 서 있는 버스 수: 둘째 버스는 그다음 출발
  return Promise.all(list.map(async (a) => {
    const m = waitingAt(a) ? { ...a, waiting: true } : markDeparting(startOf(a.routeId), [a])[0];
    if (!m.departing && !m.waiting) return a;
    const skip = standing.get(a.routeId) || 0;
    standing.set(a.routeId, skip + 1);
    const deps = await routeDeps(a.routeId, a.routeNo).catch(() => null);
    const mins = todayDeps(deps);
    const ords = needsLeftCheck(mins, nowSec) ? await busOrds(a) : null;
    const wait = nextDeparture(mins, nowSec, skip, ords);
    return wait == null ? m : { ...m, departInSec: wait, departMin: departMinute(mins, nowSec, skip, ords), arrSeconds: m.waiting ? wait : wait + (a.rideSec ?? a.arrSeconds ?? 0) };
  }));
}
/**
 * 전주처럼 버스가 다음 정류장에 닿을 때까지 같은 값(같은 정류장·남은 정류장 수)을 주는 곳: 새로 받아도 다 줄어든 값을
 * 처음 값으로 되돌리지 않고 0 아래로 이어 셈 → 지나간 버스가 빠짐.
 * 예전엔 새로 받을 때마다 "1분 35초 (1개 전)"로 돌아가 "곧 도착"이 몇 분씩 되풀이됐음 (2026-12-01 전주 녹화)
 */
export function carryArrivals(prev, list, now = Date.now()) {
  if (!prev || prev.state !== "ok" || !prev.list?.length) return list;
  const el = Math.max(0, Math.floor((now - prev.at) / 1000));
  return list.map((a) => {
    if (!a.atStop || a.arrSeconds == null) return a;
    const p = prev.list.find((q) => q.routeId === a.routeId && q.atStop === a.atStop && q.prevStops === a.prevStops && q.arrSeconds != null);
    if (!p) return a;
    const shown = p.arrSeconds - el;
    return shown <= 0 ? { ...a, arrSeconds: shown } : a;
  });
}
/**
 * 여러 시군이 함께 서는 정류장에서 한 곳만 못 받았을 때(partial): 새 답에 없는 노선은 직전에 받은 것을 이어 셈 → 그 줄이 지워졌다 다시 뜨지 않게
 * (앱 loadCompanions 와 같음, 사용자 신고 2026-12-24 전주역 진안 버스). [keepMs] 넘게 계속 못 받으면 뺌
 */
export function keepMissing(prev, got, keepMs = 120000) {
  if (!got?.partial || got.state !== "ok" || prev?.state !== "ok" || !prev.list?.length) return got;
  const have = new Set(got.list.map((a) => a.routeId)), el = Math.max(0, Math.floor((got.at - prev.at) / 1000));
  const old = prev.list.filter((a) => !have.has(a.routeId) && got.at - (a.keptFrom ?? prev.at) < keepMs)
    .map((a) => ({ ...a, keptFrom: a.keptFrom ?? prev.at, arrSeconds: a.arrSeconds == null ? null : leftSec(a, el) }));
  if (!old.length) return got;
  return { ...got, list: [...got.list, ...old].sort((a, b) => (a.arrSeconds ?? 1e9) - (b.arrSeconds ?? 1e9)) };
}
/**
 * 도착 정보가 없는데 아직 달리고 있을 수 있는 노선(막차·하루 한 번 버스가 기점을 떠난 뒤)을 버스 위치로: 도착 목록에 더할 줄.
 * 13:40 에 떠난 진안67 이 달려오는데 정류장에는 "운행 종료 · 내일 13:40"으로 보였음 (앱 withPositions 와 같음, 2026-12-24).
 * 기점에 서 있는 버스는 언제 떠날지 몰라 뺌. 노선은 [max]개까지만 물음 (막차가 떠난 것 먼저).
 * 운행 시간 안인 노선도 봄: 홍성·보령·서천·청양은 버스 위치는 오는데 도착 정보는 늘 0건이라 달려오는 버스가 하나도 안 보였음
 * (2026-12-24 전국 점검). 도착을 빠짐없이 주는 지역(LOCAL_FEED)은 뺌. 버스가 없던 노선은 1분 쉬었다 다시 물음. [onPart]: 찾는 대로 알림
 */
const LOCAL_FEED = /^(SEB|GGB|JUB|JEB|USB|BSB|DJB|KJB|DGB|ICB)/;
const lateIdle = new Map(), LATE_IDLE_MS = 60000;
export async function lateRuns(stop, sums, list, { max = 24, nowMin = kstMinute(), pos = (r) => positions(r, { background: true }), load = route, onPart = null } = {}) {
  const have = new Set(list.flatMap((a) => [a.routeId, a.routeNo]));
  const past = (s) => { const f = toMin(s.first); let l = toMin(s.last), n = nowMin; if (f == null || l == null) return false; if (l < f) { l += 1440; if (n < f) n += 1440; } return n > l; };
  const now = Date.now();
  const due = (sums || []).filter((s) => !have.has(s.id) && !have.has(s.no) && (past(s) || !LOCAL_FEED.test(s.id)) && mayRun(s.first, s.last, 80, nowMin) && !(now - lateIdle.get(s.id) < LATE_IDLE_MS))
    .sort((a, b) => past(b) - past(a)).slice(0, max);
  const found = [];
  const got = await Promise.all(due.map(async (s) => {
    try {
      const city = tsbCities([s.id])[0] || s.city || stop.city;
      const r = await load(s.id, city);
      if (!r || !r.stops?.length || !mayRun(s.first, s.last, r.stops.length, nowMin)) return null;
      const p = await pos(r);
      if (p.state !== "ok") return null;
      if (!p.buses.length) { lateIdle.set(s.id, Date.now()); return null; }
      const fi = r.stops.findIndex((x) => x.id && currentId(x.id) === currentId(stop.id));
      const at = [...busAtStops(r.stops, p.buses).keys()].filter((i) => i > 0 && i <= fi);
      if (fi < 0 || !at.length) return null;
      const i = Math.max(...at), m = i === fi ? 0 : offsetMinutes(r.stops, new Set([r.stops[fi].id]), i);
      if (m == null) return null;
      const a = { routeId: s.id, routeNo: s.no, routeType: s.type ?? null, vehicleType: null, prevStops: fi - i, arrSeconds: Math.round(m * 60), city, estimated: true };
      found.push(a); onPart?.([...found]);
      return a;
    } catch { return null; }
  }));
  return got.filter(Boolean);
}
/** "운행 중 1대"인데 오는 버스가 없을 때 그 까닭 (앱 RouteLive.noneWhy). at: 버스들의 정류장 자리, fi: 고른 정류장 */
export function noneWhy(at, fi) {
  const w = at.filter((i) => i === 0 && fi > 0).length, p = at.filter((i) => i > fi).length;
  const t = [w ? `기점에서 기다리는 버스 ${w}대` : "", p ? `${p}대는 이미 지나감` : ""].filter(Boolean).join(" · ");
  return t ? ` (${t})` : "";
}
/**
 * 기점에서 출발을 기다리는 버스 (앱 ArrivalText.kt OriginWait): 도착정보는 기점에 서 있는 버스를 "0정류장 전 · 곧 도착"으로 줘서
 * 기점 정류장에 출발도 안 한 버스가 "정류장 도착"으로 보였음. 정류장 이름이 노선 기점과 같으면 "출발 대기".
 * 기점과 종점 이름이 같은 노선(회차)은 그 정류장에 닿는 버스일 수도 있어 그대로 둠
 */
export function atOrigin(stopName, start, end) {
  const s = normName(stopName), a = normName(start);
  return !!s && s === a && a !== normName(end);
}
export const markWaiting = (stopName, start, end, list) =>
  atOrigin(stopName, start, end) ? list.map((x) => (x.prevStops === 0 && !x.estimated ? { ...x, waiting: true } : x)) : list;
/** 이미 지나간 버스 (남은 시간이 0 아래로 3초 넘게, 바로 앞이거나 이번 정류장) */
export const passed = (a, elapsed) => !a.waiting && !a.departing && a.arrSeconds != null && a.arrSeconds - elapsed < -3 && (a.prevStops == null || a.prevStops <= 1) &&
  !(a.floorSec === 0 && elapsed <= 30);   // 막 받은 목록에 아직 있으면 안 온 버스 (holdRepeats)
/** 받은 지 elapsed 초 뒤의 남은 초. 이어 센 줄은 floorSec 아래로 안 내려감 (새로고침 때 다시 늘지 않게, 앱 BusArrival.leftSec 과 같음) */
export const leftSec = (a, elapsed) => (a.floorSec > 0 ? Math.max(a.floorSec, a.arrSeconds - elapsed) : a.arrSeconds - elapsed);

// ── 실시간 도착이 없는 노선 줄: "정보없음" 대신 첫차·막차·배차(기점 출발)로 (앱 NoLiveText 와 같은 규칙) ──
// 운행 시간 밖이면 "운행 종료" + 첫차까지 남은 시간, 운행 중이면 다음 출발 어림(배차를 알면)·막차. 첫차·막차를 모르면 null
const toMin = (t) => { const m = /(\d{1,2}):(\d{2})/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; };
/** "22:30" → 1350 (못 읽으면 null) */
export const toMinutes = (t) => toMin(t);
const clockOf = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
/** 하루 중 분 → "07:40" (자정 넘은 분도) */
export const clockText = (m) => clockOf(m);
/** 분 → "곧" / "25분" / "1시간" / "8시간 20분" */
export function waitText(m) { return m <= 0 ? "곧" : m < 60 ? `${m}분` : m % 60 === 0 ? `${m / 60}시간` : `${Math.floor(m / 60)}시간 ${m % 60}분`; }
const afterText = (m) => (m <= 0 ? "곧" : `${waitText(m)} 후`);
/** 노선 운행 문구: "첫차 06:00 · 막차 22:20 · 배차 15분", 하루 한 번만 다니면 "하루 1번 06:00" */
export function planText(s, day) {
  if (!s) return "";
  const f = toMin(s.first);
  if (f != null && f === toMin(s.last)) return `하루 1번 ${clockOf(f)}`;
  const iv = intervalOn(s, day);
  return [s.first && "첫차 " + s.first, s.last && "막차 " + s.last, iv > 0 && "배차 " + iv + "분"].filter(Boolean).join(" · ");
}
export function noLive(first, last, interval, nowMin) {
  const f = toMin(first);
  let l = toMin(last), n = nowMin;
  if (f == null || l == null) return null;
  if (l < f) { l += 1440; if (n < f) n += 1440; }
  const fc = clockOf(f);
  // 하루 한 번만 다니는 갈래 노선(첫차 = 막차, 전주 165 효자로전북도청→전주동물원 06:00 등): "첫차 06:00 · 막차 06:00" 대신 (앱 NoLiveText 와 같음)
  if (f === l) {
    if (n <= f) return { main: `하루 1번 ${fc}`, sub: `${afterText(f - n)} · 기점`, ended: false };
    return { main: "운행 종료", sub: `내일 ${fc} · 하루 1번 · ${afterText(f + 1440 - n)}`, ended: n > l + 90 };
  }
  if (n < f - 30) return { main: "운행 종료", sub: `첫차 ${fc} · ${afterText(f - n)}`, ended: true };
  if (n > l + 90) return { main: "운행 종료", sub: `내일 첫차 ${fc} · ${afterText(f + 1440 - n)}`, ended: true };
  if (n > l) return { main: "운행 종료", sub: `내일 첫차 ${fc} · ${afterText(f + 1440 - n)}`, ended: false };
  if (n < f) return { main: `첫차 ${fc}`, sub: `${afterText(f - n)} · 기점`, ended: false };
  if (interval > 0) {
    const t = f + Math.ceil((n - f) / interval) * interval;
    if (t <= l) return { main: `다음 출발 약 ${clockOf(t)}`, sub: `${afterText(t - n)} · 기점`, ended: false };
  }
  return { main: `막차 ${clockOf(l)}`, sub: `${afterText(l - n)} · 기점`, ended: false };
}
/**
 * 정류장에 서는 노선 모두의 첫차·막차로 지금 다닐 때가 아닌지: "운행 종료 · 내일 첫차 05:40" / "첫차 전 · 첫차 05:40".
 * 한 노선이라도 다닐 때이거나 첫차·막차를 모르면 null (그때는 "오는 버스 없음"). 앱 NoLiveText.stopRest 와 같은 규칙 (2026-12-30)
 */
export function stopRest(times, nowMin) {
  let best = null;
  for (const [first, last] of times || []) {
    const f = toMin(first), l0 = toMin(last);
    if (f == null || l0 == null) return null;
    const l = l0 < f ? l0 + 1440 : l0;
    // 어제 떠난 막차가 자정 넘어 아직 다님
    if (nowMin >= f - 30 && nowMin <= l + 90 || nowMin + 1440 <= l + 90) return null;
    const wait = nowMin < f ? f - nowMin : f + 1440 - nowMin;
    if (!best || wait < best.wait) best = { wait, at: f, before: nowMin < f };
  }
  if (!best) return null;
  return best.before && nowMin >= 180 ? `첫차 전 · 첫차 ${clockOf(best.at)}` : `운행 종료 · ${best.before ? "" : "내일 "}첫차 ${clockOf(best.at)}`;
}
/** 이 정류장이 지금 운행 시간 밖이면 그 글, 아니면 null (노선 목록은 자료 파일·저장본) */
export async function restOf(stop, now = seoulNow()) {
  const full = stop.routes?.length ? stop : await stopAt(stop.id, stop.lat, stop.lng).catch(() => null) || stop;
  return stopRest((await stopRoutes(full)).map((r) => [r.first, r.last]), now.h * 60 + now.mi);
}
/**
 * 오는 버스가 첫차·막차인지 (앱 NoLiveText.tripTag 와 같은 규칙). index: 오는 차 중 몇 번째(0부터), count: 오는 차 수.
 * 첫차: 맨 앞 차이고 첫차 출발 1시간 전 ~ 첫차 뒤 배차 간격(모르면 10분) 안. 막차: 막차가 기점을 떠난 뒤(4시간 안) 오는 차가 하나뿐.
 * 하루 한 번 노선이나 첫차·막차를 모르면 null (사용자 요청 2026-12-17)
 */
export function tripTag(first, last, interval, nowMin, index, count) {
  const f = toMin(first);
  let l = toMin(last), n = nowMin;
  if (f == null || l == null || f === l || index < 0 || index >= count) return null;
  const gap = interval >= 3 && interval <= 180 ? interval : 10;
  if (index === 0 && n >= f - 60 && n < f + gap) return "첫차";
  if (l < f) { l += 1440; if (n < f) n += 1440; }
  if (count === 1 && n >= l && n <= l + 240) return "막차";
  return null;
}


// ── 지도 범위 버스 (초정밀 버스, 서버 /w/klid) ──
/**
 * 자료를 주는 지역 (2026-11-25 전국 시·군 코드를 모두 물어 찾음. 서울·광역시·경기 대부분·전북·제주 등은 없음).
 * prefix: 우리 노선 id = prefix + rteId (울산 USB192000001, 창원 CWB379000010, 고양·오산은 경기 GGB, 함양은 교통안전공단 TSB).
 * prefix 가 null 인 곳(구미·양산)은 rteId 가 우리 id 와 달라 노선 번호로 찾음 (data/routes_by_no.json). 지도 범위는 그 지역 정류장 좌표
 */
export const KLID_REGIONS = [
  { code: "3100000000", name: "울산", city: "26", prefix: "USB", s: 35.30, w: 128.95, n: 35.75, e: 129.48 },
  { code: "4128000000", name: "고양", city: "31100", prefix: "GGB", s: 37.56, w: 126.68, n: 37.75, e: 126.94 },
  { code: "4137000000", name: "오산", city: "31140", prefix: "GGB", s: 37.11, w: 126.99, n: 37.22, e: 127.11 },
  { code: "4313000000", name: "충주", city: "33020", prefix: "CHB", s: 36.86, w: 127.73, n: 37.04, e: 128.04 },
  { code: "4315000000", name: "제천", city: "33030", prefix: "JCB", s: 36.94, w: 128.16, n: 37.20, e: 128.40 },
  { code: "4611000000", name: "목포", city: "36010", prefix: "MPB", s: 34.74, w: 126.32, n: 35.04, e: 126.54 },
  { code: "4613000000", name: "여수", city: "36020", prefix: "YEB", s: 34.64, w: 127.52, n: 34.83, e: 127.79 },
  { code: "4623000000", name: "광양", city: "36060", prefix: "KYB", s: 34.87, w: 127.52, n: 35.03, e: 127.76 },
  { code: "4684000000", name: "무안", city: "36420", prefix: "MPB", s: 34.77, w: 126.25, n: 35.16, e: 126.55 },
  { code: "4686000000", name: "함평", city: "36430", prefix: "HPB", s: 34.98, w: 126.34, n: 35.31, e: 126.92 },
  { code: "4719000000", name: "구미", city: "37050", prefix: null, s: 35.95, w: 128.13, n: 36.35, e: 128.56 },
  { code: "4812000000", name: "창원", city: "38010", prefix: "CWB", s: 35.02, w: 128.39, n: 35.40, e: 128.76 },
  { code: "4833000000", name: "양산", city: "38100", prefix: null, s: 35.21, w: 128.90, n: 35.58, e: 129.33 },
  { code: "4887000000", name: "함양", city: "38380", prefix: "TSB", s: 35.38, w: 127.60, n: 35.74, e: 127.88 },
  { code: "5111000000", name: "춘천", city: "32010", prefix: "CCB", s: 37.67, w: 127.52, n: 38.06, e: 127.90 },
];
const overlaps = (r, b) => b.n > r.s && b.s < r.n && b.e > r.w && b.w < r.e;
/**
 * 지도 가운데가 초정밀 버스 지역 안인지 (그 지역은 화면 안 노선마다 따로 묻지 않음).
 * city: 가운데에서 가장 가까운 정류장의 시군 코드. 알면 네모 범위 대신 이것으로 — 양산 시내는 울산, 함평읍은 무안 범위와도 겹쳐서
 * 자료가 끊긴 곳인데 옆 지역이 살아 있다고 버스를 묻지 않았음 (2026-12-24)
 */
export const klidCovers = (b, city = null) => {
  if (city) return KLID_REGIONS.some((r) => r.city === String(city) && !klidQuiet(r.code));
  const la = (b.s + b.n) / 2, lo = (b.w + b.e) / 2; return KLID_REGIONS.some((r) => la >= r.s && la <= r.n && lo >= r.w && lo <= r.e && !klidQuiet(r.code));
};
/**
 * 자료를 주다가 멈춘 지역: 지금 다니는 차가 이보다 적게 오면 화면 안 노선마다 따로 물음. 받아 보기 전에는 false.
 * 제천은 11월 26일부터, 양산·함평은 자료가 끊겼는데도 초정밀 지역이라며 묻지 않아 지도에 버스가 한 대도 없었음 (2026-12-24 전국 점검, 함양은 3대뿐)
 */
export const KLID_QUIET_CARS = 10;
const klidCars = new Map();
export const klidQuiet = (code) => klidCars.has(code) && klidCars.get(code) < KLID_QUIET_CARS;
/** 위치 줄 중 지금 다니는 차 수를 적어 둠 (받지 못했으면 rows 없이 → 0대) */
export function noteKlidCars(code, rows = [], now = Date.now()) {
  klidCars.set(code, new Set(rows.filter((x) => { const at = klidTime(x.gthrDt); return at != null && now - at <= KLID_FRESH_MS; }).map((x) => x.vhclNo)).size);
}
/** 서울 (서울 버스는 하루 한도 때문에 화면 안 노선마다 묻지 않음 — 사용자 결정 2026-11-25) */
const SEOUL_BOX = { s: 37.41, n: 37.72, w: 126.76, e: 127.19 };
export const inSeoulView = (b) => { const la = (b.s + b.n) / 2, lo = (b.w + b.e) / 2; return la >= SEOUL_BOX.s && la <= SEOUL_BOX.n && lo >= SEOUL_BOX.w && lo <= SEOUL_BOX.e; };
let byNoP = null;
/** 노선 번호 → 우리 노선 id (rteId 가 다른 지역: 구미·양산). 같은 번호가 여럿이면 첫 것. 못 찾으면 null */
export async function routeIdByNo(city, no) {
  if (!byNoP) byNoP = cached("data/routes_by_no.json").catch(() => { byNoP = null; return {}; });
  const ids = ((await byNoP)[city] || {})[String(no || "")];
  return ids && ids.length ? ids[0] : null;
}
/** 이보다 오래전에 보낸 위치는 지금 안 다니는 차의 마지막 위치 (울산 2,675대 중 하루 넘은 것 1,554대) */
export const KLID_FRESH_MS = 3 * 60 * 1000;
export const KLID_MAX_PAGES = 30;
const klidItems = (j) => { const it = j?.body?.items?.item; return Array.isArray(it) ? it : it ? [it] : []; };
/** "2026-11-24 21:00:34.099502"(한국 시각) → ms */
export const klidTime = (s) => { const t = Date.parse(String(s || "").slice(0, 19).replace(" ", "T") + "+09:00"); return Number.isFinite(t) ? t : null; };
const klidRouteMemo = new Map();
/**
 * 지도 범위 안 버스 [{key, routeId, city, no, type, lat, lng, at, spd(km/h), dir(도)}] — 최근 위치만, 노선 번호·종류는 노선 기준정보로 (위치 자료의 rteNo 는 비어 옴)
 * b: {s, w, n, e}. 자료를 주는 지역이 아니면 []
 */
export async function klidBuses(b, now = Date.now()) {
  // 지도가 걸친 지역 모두 (목포·무안처럼 붙어 있는 곳). 같은 차는 한 번만
  const lists = await Promise.all(KLID_REGIONS.filter((r) => overlaps(r, b)).map((r) => klidRegionBuses(r, b, now).catch(() => [])));
  const seen = new Set();
  // 지난 위치 줄이 섞여 있어 같은 차는 가장 새 것 (초정밀 버스를 앞으로 움직여 그릴 때 옛 자리에서 다시 시작하지 않게)
  return lists.flat().sort((a, b) => (b.at || 0) - (a.at || 0)).filter((x) => !seen.has(x.key) && seen.add(x.key));
}
async function klidRegionBuses(reg, b, now) {
  if (!klidRouteMemo.has(reg.code)) {
    klidRouteMemo.set(reg.code, getText(`w/klid/routes/${reg.code}/1`).then((t) => new Map(klidItems(JSON.parse(t)).map((x) => [String(x.rteId), x])))
      .catch(() => { klidRouteMemo.delete(reg.code); return new Map(); }));
  }
  const [routes, rows] = await Promise.all([klidRouteMemo.get(reg.code), klidRegionRows(reg)]);
  return klidPick(rows, routes, reg, b, now);
}
const klidRowsMemo = new Map();
export const KLID_ROWS_MS = 12000;
/** 그 지역 위치 줄 모두 (지도 버스·노선 버스가 같이 씀, KLID_ROWS_MS 동안 다시 묻지 않음: 자료는 1분마다 오는데 지도를 옮길 때마다 30쪽까지 다시 받아 늦었음) */
function klidRegionRows(reg) {
  const m = klidRowsMemo.get(reg.code);
  if (m && Date.now() - m.at < KLID_ROWS_MS) return m.p;
  const p = (async () => {
    const first = JSON.parse(await getText(`w/klid/pos/${reg.code}/1`));
    const rows = klidItems(first);
    // 지난 위치가 섞여 있어 새 위치가 모든 쪽에 흩어져 있음: 30쪽까지 다 받음 (충주 19쪽, 2026-11-25)
    const pages = Math.min(KLID_MAX_PAGES, Math.ceil((+first?.body?.totalCount || 0) / 1000));
    for (const more of await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => getText(`w/klid/pos/${reg.code}/${i + 2}`).then((t) => klidItems(JSON.parse(t))).catch(() => [])))) rows.push(...more);
    noteKlidCars(reg.code, rows);
    return rows;
  })();
  klidRowsMemo.set(reg.code, { at: Date.now(), p });
  p.catch(() => { klidRowsMemo.delete(reg.code); noteKlidCars(reg.code); });
  return p;
}
/**
 * 노선 id 로 물을 초정밀 버스 지역: 접두가 같은 곳 중 도시가 같은 곳 먼저 (목포·무안은 둘 다 MPB). 경기(GGB)는 GBIS 가 있어 뺌.
 * 교통안전공단(TSB)은 전국 공통 접두라 도시가 같을 때만 (철원 TSB 노선이 함양 자료를 30쪽씩 받지 않게)
 */
export function klidRegionsFor(r) {
  const id = String(r?.id || "");
  return KLID_REGIONS.filter((g) => g.prefix && g.prefix !== "GGB" && id.startsWith(g.prefix) && /^\d+$/.test(id.slice(g.prefix.length)) && (g.prefix !== "TSB" || g.city === r.city))
    .sort((a, b) => (b.city === r.city) - (a.city === r.city));
}
/** 조금 전 이 버스가 있던 정류장 순번 ("노선 id|번호판 끝 4자리" → {ord, at}): 예비 위치 자료로 바뀌었을 때 가는 쪽을 앎 */
const lastOrd = new Map(), LAST_ORD_MS = 10 * 60 * 1000;
const ordKey = (id, vehicleNo) => { const p = plate4(vehicleNo); return p && `${id}|${p}`; };
function rememberOrds(id, buses, now = Date.now()) {
  for (const b of buses) { const k = ordKey(id, b.vehicleNo); if (k && b.ord != null) lastOrd.set(k, { ord: b.ord, at: now }); }
  if (lastOrd.size > 3000) for (const [k, v] of lastOrd) if (now - v.at > LAST_ORD_MS) lastOrd.delete(k);
}
/**
 * 좌표만 있는 버스를 노선의 어느 정류장에 둘지 → {stop, sure} (300m 안에 없으면 stop null).
 * 오가는 길이 같은 노선은 가까운 정류장만 보면 반대쪽 정류장이 골라짐 (목포 3번: 22번째에 있는 버스가 81번째로 보였음, 2026-12-22).
 * 정류장 사이 구간 중 가까운 것들에서 진행 방향(dir, 90° 안)과 조금 전 자리(last {ord, at})에 맞는 쪽을 고름.
 * 둘 다 몰라 어느 쪽인지 모르면 sure false
 */
export function placeOnStops(stops, lat, lng, dir = null, last = null, now = Date.now()) {
  const pts = (stops || []).filter((s) => s.lat != null && s.lng != null);
  let near = null, nd = 300;
  for (const s of pts) { const d = meters(lat, lng, s.lat, s.lng); if (d < nd) { nd = d; near = s; } }
  if (!near) return { stop: null, sure: false };
  const kx = Math.cos((lat * Math.PI) / 180), segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], bx = (b.lng - a.lng) * kx, by = b.lat - a.lat, l2 = bx * bx + by * by;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((lng - a.lng) * kx * bx + (lat - a.lat) * by) / l2)) : 0;
    const off = ((Math.atan2(bx, by) * 180) / Math.PI - (dir ?? 0) + 720) % 360;
    segs.push({ i, d: meters(lat, lng, a.lat + by * t, a.lng + (bx * t) / kx), same: dir != null && Math.min(off, 360 - off) <= 90 });
  }
  if (!segs.length) return { stop: near, sure: true };
  const best = Math.min(...segs.map((x) => x.d)), all = segs.filter((x) => x.d <= Math.max(best + 100, nd));
  const mins = last ? (now - last.at) / 60000 : 0;
  const after = !last || mins > LAST_ORD_MS / 60000 ? [] : all.filter((x) => { const o = pts[x.i].seq; return o != null && o >= last.ord - 2 && o <= last.ord + 3 + mins * 2; });
  const ahead = all.filter((x) => x.same), both = after.filter((x) => x.same);
  // 방향·조금 전 자리로 못 고르면 가장 가까운 정류장 (오가는 길이 갈라진 곳이면 그것으로 맞음)
  const pick = both.length ? both : ahead.length ? ahead : after.length ? after : all;
  const sure = Math.max(...all.map((x) => x.i)) - Math.min(...all.map((x) => x.i)) <= 6;
  if (pick === all) return { stop: near, sure };
  const seg = pick.reduce((a, b) => (b.d < a.d ? b : a)), a = pts[seg.i], b = pts[seg.i + 1];
  return { stop: meters(lat, lng, a.lat, a.lng) <= meters(lat, lng, b.lat, b.lng) ? a : b, sure: true };
}
/**
 * 초정밀 버스 위치 줄 → 이 노선 버스 [{nodeId, ord, vehicleNo, lat, lng, dataAt}] (최근 위치만).
 * 정류장 id·순번은 오지 않아 [placeOnStops] 로 고름 (정류장이 없으면 좌표만). id = 우리 노선 id (조금 전 자리를 찾을 때)
 */
export function klidRouteBuses(rows, rteId, stops = [], now = Date.now(), id = rteId) {
  const out = [], seen = new Set();
  for (const x of rows) {
    if (String(x.rteId) !== rteId) continue;
    const lat = num(x.lat), lng = num(x.lot), at = klidTime(x.gthrDt);
    if (lat == null || lng == null || at == null || now - at > KLID_FRESH_MS) continue;
    const v = str(x.vhclNo) || `${lat},${lng}`;
    if (seen.has(v)) continue;
    seen.add(v);
    // 서 있으면 방향이 -1 로 옴
    const dir = num(x.oprDrct);
    const { stop: best, sure } = placeOnStops(stops, lat, lng, dir != null && dir >= 0 ? dir : null, lastOrd.get(ordKey(id, x.vhclNo)), now);
    // spd(km/h)·dir(도): 노선 화면이 지도 탭처럼 버스를 선 따라 앞으로 그릴 때 씀 (klidlive.js)
    out.push({ nodeId: best ? best.id : null, ord: best ? best.seq ?? null : null, vehicleNo: str(x.vhclNo), lat, lng, dataAt: at, spd: num(x.oprSpd), dir });
    if (sure && best) rememberOrds(id, out.slice(-1), now);
  }
  return out;
}
/** tsbis 시각 "20261208183353"(한국 시각) → ms */
export const tsbisTime = (s) => { const t = String(s ?? ""); if (!/^\d{14}$/.test(t)) return null; const v = Date.parse(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:${t.slice(12, 14)}+09:00`); return Number.isFinite(v) ? v : null; };
/** 이보다 오래된 위치는 지금 안 다니는 차 (철원 노선에 4월에 멈춘 차가 그대로 옴) */
export const TSBIS_FRESH_MS = 5 * 60 * 1000;
/**
 * tsbis.kr 노선 버스 응답 → [{nodeId, ord, vehicleNo, lat, lng, dataAt, kind}] (최근 위치만).
 * 지금 정류장(curStationId)이 있으면 그것, 없으면 노선 정류장 중 300m 안 가장 가까운 곳
 */
export function tsbisBuses(j, stops = [], now = Date.now(), id = "") {
  if (!j || j.success !== true || !Array.isArray(j.data)) return null;
  const out = [];
  for (const v of j.data) {
    const lat = num(v.coordsY), lng = num(v.coordsX), at = tsbisTime(v.eventTime);
    if (lat == null || lng == null || at == null || now - at > TSBIS_FRESH_MS) continue;
    let nodeId = v.curStationId ? "TSB" + v.curStationId : null, ord = null;
    if (nodeId) {
      // curPnodeRouteSeq 는 정류장 순번이 아니라 도로 지점까지 센 번호 (진안67: 14번째 정류장인데 52) → 정류장 id 로.
      // 같은 정류장을 두 번 지나는 노선은 다음 정류장까지 맞는 자리 (앱 Tsbis.kt 와 같음)
      const same = stops.map((s, i) => (s.id === nodeId ? i : -1)).filter((i) => i >= 0);
      const i = same.find((k) => stops[k + 1]?.id === "TSB" + v.nextStationId) ?? same[0];
      ord = i == null ? null : stops[i].seq ?? null;
    } else {
      const { stop } = placeOnStops(stops, lat, lng, null, lastOrd.get(ordKey(id, v.plateNo)), now);
      if (stop) { nodeId = stop.id; ord = stop.seq ?? null; }
    }
    out.push({ nodeId, ord, vehicleNo: str(v.plateNo) || str(v.vehId), lat, lng, dataAt: at, spd: num(v.vehVelocity), dir: num(v.vehAngle), kind: v.lowYn === "Y" ? "저상" : v.lowYn === "N" ? "일반" : null });
  }
  return out;
}
async function tsbisPositions(r) {
  return tsbisBuses(JSON.parse(await getText("w/tsbis/vehicles/" + r.id.slice(3))), r.stops, Date.now(), r.id);
}
/**
 * 노선 화면에서 공단 자료에 버스가 없을 때: 바로 "없음"으로 답하고, 혹시 TAGO 에만 있는지는 뒤에서 물어 다음 새로고침에 씀.
 * 마지막 정류장에 있는 버스는 이미 다 돈 버스라 뺌 (구례 4-10: 공단은 0대, TAGO 는 터미널에 도착한 버스가 남아 있었음)
 */
const tsbTago = new Map(), TSB_TAGO_MS = 40000;
function heldTsbTago(r) {
  const m = tsbTago.get(r.id), now = Date.now();
  if (r.city && /^\d+$/.test(r.city) && (!m || (!m.busy && now - m.at > 30000))) {
    const v = { at: now, got: m?.got ?? 0, buses: m?.buses || [], busy: true };
    tsbTago.set(r.id, v);
    tagoPositions(r.city, currentId(r.id), false).then((t) => {
      if (/<errMsg>|<returnReasonCode>/.test(t.slice(0, 2000))) return;
      v.buses = xmlRows(t).map((x) => ({ nodeId: str(x.nodeid), ord: int(x.nodeord), vehicleNo: str(x.vehicleno), lat: num(x.gpslati), lng: num(x.gpslong) }));
      v.got = Date.now();
    }).catch(() => {}).finally(() => { v.at = Date.now(); v.busy = false; });
    if (tsbTago.size > 100) for (const [k, x] of tsbTago) if (!x.busy && now - x.at > TSB_TAGO_MS) tsbTago.delete(k);
  }
  return m && now - m.got <= TSB_TAGO_MS ? tsbUnfinished(m.buses, r.stops) : [];
}
/** 마지막 정류장에 도착한 버스를 뺀 것 */
export function tsbUnfinished(buses, stops = []) {
  const last = stops.length ? stops[stops.length - 1] : null;
  return last ? buses.filter((b) => (b.ord != null && last.seq != null ? b.ord < last.seq : b.nodeId !== last.id)) : buses;
}
/**
 * 같은 번호의 다른 갈래 노선 중 지금 버스가 다니는 것 [{id, city, no, type, first, last, n}] (교통안전공단 노선만).
 * 구례 7-4 는 갈래가 셋이라 하나를 열면 "운행 중인 버스가 없어요"인데 다른 갈래로 두 대가 다니고 있었음 (사용자 보고 2026-12-30)
 */
export async function siblingBuses(r, { max = 8, pos = (x) => positions(x, { background: true }) } = {}) {
  if (!/^TSB\d{9}$/.test(r.id) || !r.city || !r.no) return [];
  if (!byNoP) byNoP = cached("data/routes_by_no.json").catch(() => { byNoP = null; return {}; });
  const ids = (((await byNoP) || {})[r.city]?.[r.no] || []).filter((id) => id !== r.id && /^TSB\d{9}$/.test(id)).slice(0, max);
  if (!ids.length) return [];
  const [sums, got] = await Promise.all([routeSums(ids).catch(() => ({})), Promise.all(ids.map((id) => pos({ id, city: r.city }).catch(() => null)))]);
  return ids.map((id, i) => ({ id, city: r.city, no: r.no, type: sums[id]?.type || r.type || null, first: sums[id]?.first || null, last: sums[id]?.last || null, n: got[i]?.state === "ok" ? got[i].buses.length : 0 })).filter((x) => x.n);
}
/**
 * 차고지에 서 있는 차 빼기: 같은 정류장 자리에 3대 넘게 몰린 차는 운행 중이 아님.
 * 초정밀 버스는 차고지에 세운 차도 위치를 보냄 (목포 66-1: 12대 중 8대가 석현동차고지 옆 같은 정류장, TAGO 는 운행 중 5대, 2026-12-09)
 */
export function dropDepot(buses) {
  const n = new Map();
  for (const b of buses) if (b.nodeId) n.set(b.nodeId, (n.get(b.nodeId) || 0) + 1);
  return buses.filter((b) => !b.nodeId || n.get(b.nodeId) < 3);
}
/**
 * 지도가 이미 받아 둔 초정밀 버스 지역 자료(1분 안)에서 이 노선 버스 — 새로 묻지 않음. 없으면 null.
 * 지도에 버스가 떠 있는 노선을 누르면 노선 화면이 TAGO 답(1초 남짓)을 기다리지 않고 먼저 그림 (사용자 보고 2026-12-09 목포 66-1:
 * 지도는 목포 전체 위치(/w/klid/pos)로 그리고 노선 화면은 TAGO 에 따로 물어 "버스 위치를 받는 중..."이 다시 보였음)
 */
export async function klidMemoPositions(r) {
  for (const reg of klidRegionsFor(r)) {
    const m = klidRowsMemo.get(reg.code);
    if (!m || Date.now() - m.at > 60000) continue;
    const buses = dropDepot(klidRouteBuses(await m.p.catch(() => []), r.id.slice(reg.prefix.length), r.stops, Date.now(), r.id));
    if (buses.length) return { state: "ok", buses };
  }
  return null;
}
/** 번호판 끝 4자리 ("전남70아1265" · 초정밀 버스 "324031265" → "1265") */
const plate4 = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 4 ? d.slice(-4) : null; };
/**
 * TAGO 버스 목록(정류장 순번은 맞지만 좌표가 늦고 속도가 없음)에 초정밀 버스 좌표·속도·방향을 번호판 끝 4자리로 붙임.
 * 지도 탭이 같은 자료로 버스를 매초 움직여 그리는데 노선 화면은 TAGO 좌표에 세워 둬서 멈춰 보였음 (사용자 보고 2026-12-09 목포).
 * 같은 끝 4자리가 둘이면 붙이지 않음. 초정밀 자료가 더 옛것이면 그대로
 */
export function klidMatch(buses, kb) {
  const by = new Map(), dup = new Set();
  for (const k of kb) { const p = plate4(k.vehicleNo); if (!p) continue; if (by.has(p)) dup.add(p); else by.set(p, k); }
  return buses.map((b) => {
    const p = plate4(b.vehicleNo), k = p && !dup.has(p) ? by.get(p) : null;
    if (!k || (b.dataAt && k.dataAt && k.dataAt < b.dataAt)) return b;
    return { ...b, lat: k.lat, lng: k.lng, dataAt: k.dataAt, spd: k.spd, dir: k.dir };
  });
}
async function klidEnrich(r, buses) {
  if (!buses.length) return buses;
  for (const reg of klidRegionsFor(r)) {
    const kb = klidRouteBuses(await klidRegionRows(reg), r.id.slice(reg.prefix.length), r.stops, Date.now(), r.id);
    if (kb.length) return klidMatch(buses, kb);
  }
  return buses;
}
async function klidRoutePositions(r) {
  for (const reg of klidRegionsFor(r)) {
    const buses = dropDepot(klidRouteBuses(await klidRegionRows(reg), r.id.slice(reg.prefix.length), r.stops, Date.now(), r.id));
    if (buses.length) return buses;
  }
  return [];
}
/** 위치 줄 → 지도에 그릴 버스 (최근 위치·지도 범위 안만) */
export function klidPick(rows, routes, reg, b, now = Date.now()) {
  const out = [];
  for (const x of rows) {
    const lat = num(x.lat), lng = num(x.lot), at = klidTime(x.gthrDt);
    if (lat == null || lng == null || (at != null && now - at > KLID_FRESH_MS)) continue;
    if (lat < b.s || lat > b.n || lng < b.w || lng > b.e) continue;
    const r = routes.get(String(x.rteId));
    // 번호는 노선 기준정보 것 먼저: 위치 줄의 rteNo 는 구미·제천·충주에서 "355000175" 같은 내부 id 라 지도에 그대로 나오고
    // 구미·양산은 번호로 노선을 못 찾아 눌러도 안 열렸음 (2026-11-25). 위치 줄 번호는 id 꼴(9자리 이상 숫자)이 아닐 때만
    const posNo = str(x.rteNo);
    out.push({ key: `${x.rteId}:${x.vhclNo}`, routeId: reg.prefix ? reg.prefix + x.rteId : null, city: reg.city, no: (r && str(r.rteNo)) || (posNo && !/^\d{9,}$/.test(posNo) ? posNo : ""), type: (r && str(r.rteType)) || null, lat, lng, at, spd: num(x.oprSpd), dir: num(x.oprDrct) });
  }
  return out;
}

// ── 다음 저상버스·도착 알림·버스 몰림·막차 뒤 (2026-11-25) ──
/** 다음 저상버스: 지나가지 않은 도착 중 첫 차가 저상이 아닐 때 그 뒤 첫 저상버스. 저상이 하나도 없으면 false, 해당 없음(첫 차가 저상·차 종류 모름)이면 null */
export function nextLow(arr, elapsed = 0) {
  const live = (arr || []).filter((a) => !passed(a, elapsed));
  if (!live.length || isLowArrival(live[0]) !== false) return null;
  return live.find((a) => isLowArrival(a)) || false;
}
/** 줄 세울 때 쓰는 남은 초: 모르거나, 기점에서 언제 떠날지 모르는 버스는 맨 뒤 */
export const sureSec = (a) => (a.departing && a.departInSec == null ? 1e9 : a.arrSeconds ?? 1e9);
/** 도착 알림 단계: 2 = 곧 도착(90초·1정류장 안), 1 = 다가옴(5분·3정류장 안), 0 = 아직. 기점에서 출발 대기 중인 차는 0 */
export function arriveStage(a, elapsed = 0) {
  if (!a || a.waiting) return 0;
  if (a.departing && a.departInSec == null) return 0;
  // 두 정류장 넘게 남은 버스는 이어 센 값이 아니라 받은 값으로 (멈춰 선 버스에 "곧 도착"을 알리지 않게)
  const raw = a.floorSec > 0 ? a.rideSec ?? a.arrSeconds : a.arrSeconds;
  const sec = raw != null ? raw - elapsed : null, n = a.departing ? null : a.prevStops;   // 출발 전이면 정류장 수로는 가깝다고 안 봄
  if ((sec != null && sec <= 90) || (n != null && n <= 1)) return 2;
  if ((sec != null && sec <= 300) || (n != null && n <= 3)) return 1;
  return 0;
}
/** 노선 첫 정류장부터 각 정류장까지 걸리는 분 (offsetMinutes 와 같은 계산, 예상 시각에 쓸 때는 planRoute 에 노선 ID) */
export function cumMinutes(stops, planRoute = null) {
  const out = [0];
  for (let k = 0; k < stops.length - 1; k++) out.push(out[k] + planMinutes(stops, k, planRoute));
  return out;
}
/**
 * 버스 몰림·빈 구간: 버스들의 노선 정류장 순번(idxs) → 이웃한 두 버스 사이 걸리는 분.
 * bunched: 2분 안에 붙어 다니는 쌍 [{i, j, min}] (i 가 뒤차), gap: 가장 긴 간격 {i, j, min} (15분 넘고 배차 간격의 2배 넘을 때만, 아니면 null)
 */
export function busSpacing(stops, idxs, interval = null) {
  const xs = (idxs || []).filter((i) => i >= 0 && i < stops.length).sort((a, b) => a - b);
  if (xs.length < 2) return { bunched: [], gap: null };
  const cum = cumMinutes(stops), bunched = [];
  let gap = null;
  for (let k = 0; k < xs.length - 1; k++) {
    const i = xs[k], j = xs[k + 1], min = cum[j] - cum[i];
    if (min <= 2) bunched.push({ i, j, min });
    if (!gap || min > gap.min) gap = { i, j, min };
  }
  if (gap && !(gap.min > 15 && (!(interval > 0) || gap.min > interval * 2))) gap = null;
  return { bunched, gap };
}
/** 첫차~막차 안인지 (막차가 자정을 넘으면 넘긴 만큼도, 03시 넘어 끝나는 심야 노선 포함) */
function runsAt(s, n) {
  const f = toMin(s.first), l = toMin(s.last);
  if (f == null || l == null) return false;
  return l >= f ? n >= f && n <= l : n >= f || n <= l;
}
/** 첫차·막차를 아는 노선 중 지금 다니는 것 */
export const runningNow = (sums, nowMin) => (sums || []).filter((s) => s && s.first && s.last && runsAt(s, nowMin));
/** 이 정류장 노선이 다 끊겼는지: 첫차·막차를 아는 노선이 있고, 그중 지금 다니는 것이 하나도 없음 */
export function allEnded(sums, nowMin) {
  const k = (sums || []).filter((s) => s && s.first && s.last);
  return k.length > 0 && !k.some((s) => runsAt(s, nowMin));
}
