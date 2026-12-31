// 길찾기: 장소 찾기는 공공기관 /w/pub/place (2026-12-01부터 카카오 예비 없음), 대중교통은 국가교통DB 전국 GTFS 로 브라우저에서 직접
// (transitroute.js), 자동차는 국토교통부 표준노드링크(carroute.js), 도보·자전거는 공공 도로중심선(walkroute.js).
// 모두 공공 자료만 (2026-12-22 부터 카카오 예비 없음).
// 앱처럼 수단마다 걸리는 시간을 함께 보여 주고, 경유지 5곳까지. 집·회사·학교 저장, 최근 목적지.
import { getText, getJson, esc, distText, onReturn, tryLater, BASE, cachedText, scheduleDay } from "./core.js";
import { EXFLOW_COLORS, FLOW_OLD_MS, exflowNow, freshHighway, flowFresh, roadTileNow, townTileNow } from "./exflow.js";
import { localPlaces, placeKey, withinKm, addressLike } from "./placefallback.js";
import { rough, roughRange, sortPlaces, tripSpot, meters } from "./rough.js";
import { searchSpot, askSpot, baseHtml, baseMode } from "./searchbase.js";
import { parseStations, matchStations } from "./stations.js";
import { shape as routeShape, stopAt, cardArrivals, officialTimes, searchStops, stopNamesNear, hasInitials, choIndexOf } from "./busdata.js";
import { act, header, note, sectionHead, bindInput, icon, skeleton, staggerIn } from "./ui.js";
import { go, isWide } from "./nav.js";
import { basisOf, rangeOf, walkSec, orderOf, bestTags, rideable, trainToday, trainNos, changedLates, SORTS, BASIS, BASIS_HELP } from "./transitpick.js";
import { toKorean, similar, weak, TIP } from "./suggest.js";
import { MapView } from "./map.js";
import { HomeWork, Recent } from "./store.js";
import { MyTrips, tripOf } from "./mytrips.js";
import { tripsOpen } from "./newpolicy.js";
import { isAdmin } from "./edits.js";
import { currentLocation } from "./alight.js";

/** 「이 경로로 이동」을 누른 경로 → 기록 번호 (오래 열어 둬도 남긴 것으로 보이게) */
const pressed = new WeakMap();
import { autoFrom, MY_PLACE } from "./autofrom.js";
import { roadsideAt } from "./roadlayers.js";
import { carToll, sumTolls } from "./cartoll.js";
import { addTransfers, doorText } from "./subwaytransfer.js";
import { addressOnly } from "./amenity.js";
import { easyWalk, setEasyWalk, addBroken, EASY_NAME, EASY_NOTE } from "./easywalk.js";
import { eventsOnLegs, eventCount, mayBlock } from "./onway.js";
import { spotsNear, parseSpots, spotText } from "./accidentspots.js";
import { eventWhen } from "./eventtime.js";
import { loadFares, applyFares, fareText } from "./trainfare.js";
import { NOW, isPlanned, isPast, whenError, whenText, toInput, fromInput, clockText, dayText, nearNow, spanOf, guessSec, latestStart, dayStart, daySec } from "./tripwhen.js";

// 표 요금은 기차나 고속·시외버스를 타는 경로가 나왔을 때만 받음 (trainfare.js)
const trainFares = async (routes, at) => {
  if (!routes?.length) return false;
  const d = new Date(at + 9 * 3600e3);
  return loadFares(routes, { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() });
};
// 길찾기 계산(약 100KB)은 처음 찾을 때 받음. 첫 화면이 뜬 뒤 한가할 때 app.js 가 미리 받아 두므로 보통은 기다리지 않음
let R = null;
export const routeEngine = async () => (R ||= await import("./routeengine.js"));
const later = (name) => async (...a) => (await routeEngine())[name](...a);
const findRide = later("findRide"), findDrive = later("findDrive"), withLive = later("withLive"), avoidJam = later("avoidJam"), findTransit = later("findTransit"),
  loadSub = later("loadSub"), askTrains = later("askTrains"), walkSteps = later("walkSteps"), coachRoads = later("coachRoads"), refineWaits = later("refineWaits"), officialWaits = later("officialWaits"), freshenLive = later("freshenLive");
// 찾은 길에만 쓰는 것: 길이 있으면 이미 받은 뒤 (아직이면 빈 글)
const now = (name) => (...a) => (R ? R[name](...a) : "");
const addWalks = now("addWalks"), kindText = now("kindText"), liveNote = now("liveNote"), rideLine = now("rideLine"), walkHint = now("walkHint"),
  trackSteps = now("trackSteps"), walkGuide = now("walkGuide"), guideText = now("guideText"), exitText = now("exitText"), waitText = now("waitText"), timeNote = now("timeNote"), longWait = now("longWait"), tightWait = now("tightWait"), coachNote = now("coachNote"), kstDaySec = now("kstDaySec"), retime = now("retime"), dropSameTrains = now("dropSameTrains"), cloneStep = now("cloneStep"), rideKey = now("rideKey");

export { MY_PLACE };
/** 자동차 길 위에 지금 느린 구간만 색으로 (서행 주황 · 정체 빨강, 지도 소통 색과 같음) */
const slowLines = (o) => (o.live?.m && Date.now() - o.at < FLOW_OLD_MS ? o.roads : []).filter((x) => (x.state === 1 || x.state === 3) && x.pts.length > 1).map((x) => ({ pts: x.pts, color: EXFLOW_COLORS[x.state === 1 ? 3 : 2], width: 5 }));
/** 도보·자전거 길 색: 자전거도로 초록, 차도 주황, 인도 표시 없는 터널·지하차도 빨강 (앱 RIDE_COLORS 와 같음). 도보는 터널만 */
const SPAN_COLOR = { good: "#2E9E5B", road: "#E08A00", tunnel: "#D7262E" };
const spanLines = (o, mode) => (o.spans || []).filter((x) => (x.kind === "tunnel" ? x.m >= 5 : mode === "bicycle")).map((x) => ({ pts: x.pts, color: SPAN_COLOR[x.kind], width: 5 }));
/** 지도 색 설명과 조심할 곳 */
const spanNote = (o, mode) => {
  const sum = (k) => (o.spans || []).filter((x) => x.kind === k && x.m >= 5).reduce((s, x) => s + x.m, 0), tunnel = sum("tunnel"), key = (k, t) => `<span><i style="background:${SPAN_COLOR[k]}"></i>${t}</span>`;
  return (mode === "bicycle" && o.spans?.length ? `<p class="spankey">${key("good", "자전거도로")}${key("road", "차도")}${tunnel ? key("tunnel", "터널·지하차도") : ""}</p>` : "") +
    (tunnel ? note(`인도 표시가 없는 터널·지하차도를 ${distText(Math.max(10, Math.round(tunnel)))} 지나요 (지도에 빨간 구간). 차가 가까이 지나가니 조심하고, 밤에는 다른 길을 알아보세요`) : "") + (o.spots ? note(spotText(o.spots, mode)) : "");
};
/** 길찾기 상태 (다른 화면에 다녀와도 남음) */
export const dir = { from: null, to: null, vias: [], editing: "from", q: "", routes: null, status: null, picked: null, locating: null, mode: "transit", other: {}, carOpt: "recommend", sort: "best", when: NOW, whenOpen: false };
/** 자동차 길 고르기 (앱 DriveOption 과 같은 이름). 유료 구간은 carroute.js 가 조각의 표시로 앎 */
const CAR_OPTS = [["recommend", "추천"], ["notoll", "무료도로"], ["nomotorway", "고속도로 제외"], ["shortest", "최단거리"]];
/** 경유지 최대 (앱과 같음) */
export const MAX_VIAS = 5;
/** 경유지마다 대중교통 갈아타기 여유 (앱 TripController.joinVia 와 같게 3분) */
const VIA_BUFFER_S = 180;
const CAR_RENEW_MS = 5 * 60000;
/** 열차 지연을 고친 뒤 이만큼 기다렸다가 다시 찾음 (− / + 를 잇달아 누르는 동안은 기다림) */
const LATE_WAIT_MS = 2000;
const MODES = [["transit", "대중교통"], ["car", "자동차"], ["walk", "도보"], ["bicycle", "자전거"]];
const MODE_COLOR = { car: "#2563eb", walk: "#16A34A", bicycle: "#E08A00" };
const MODE_ICON = { transit: "bus", car: "car", walk: "walk", bicycle: "bike" };
/** 출발 → 경유지들 → 도착 의 구간들 */
const legsOf = () => { const pts = [dir.from, ...dir.vias, dir.to]; return pts.slice(1).map((b, i) => [pts[i], b]); };
/** 출발·경유·도착이 바뀌면 받은 경로를 모두 버림 */
function changed() { dir.routes = null; dir.picked = null; dir.other = {}; }

let stationsP = null;
const stationGroups = () => (stationsP ||= cachedText("data/files/subway_stations.tsv").then(parseStations).catch((e) => { stationsP = null; throw e; }));
/** 초성(ㄱㄴㅇ·강ㄴㅇ): 지하철역·기차역·정류장 이름에서. 검색어를 보내지 않음 (앱 InitialPlaces 와 같음) */
async function initialPlaces(q, near) {
  const [groups, trains, stops] = await Promise.all([stationGroups().catch(() => []),
    cachedText("data/files/train_stations.tsv").then((t) => t.split("\n").map((l) => l.trim().split("\t")).filter((f) => f[1] && f[5] !== "0").map((f) => ({ name: f[1], lat: +f[3], lng: +f[4], train: true }))).catch(() => []),
    searchStops(q, 40).catch(() => [])]);
  // 지하철역과 같은 자리의 기차역은 한 번만
  const own = trains.filter((t) => !groups.some((g) => placeKey(g.name) === placeKey(t.name) && meters(g.lat, g.lng, t.lat, t.lng) < 1000));
  return localPlaces(q, [...groups, ...own], stops, near, 15, choIndexOf);
}
/** 브이월드 대신 이 사이트의 역(subway_stations.tsv)·정류장(data/names) 자료로 (placefallback.js) */
async function fallbackPlaces(q, near) {
  const [groups, stops] = await Promise.all([stationGroups().catch(() => []), searchStops(placeKey(q) || q, 40).catch(() => [])]);
  return localPlaces(q, groups, stops, near);
}

/** 한두 글자 틀린 말과 비슷한 역·정류장 이름 (기기 안 자료로만, 검색어를 보내지 않음) */
export async function similarNames(q) {
  const [groups, stops, trains] = await Promise.all([stationGroups().catch(() => []), stopNamesNear(q).catch(() => []),
    cachedText("data/files/train_stations.tsv").then((t) => t.split("\n").map((l) => l.trim().split("\t")).filter((f) => f[1] && f[5] !== "0").map((f) => f[1])).catch(() => [])]);
  return similar(q, [...new Set([...groups.map((g) => g.name), ...trains].map((n) => (n.endsWith("역") ? n : n + "역"))), ...stops]);
}

/** 홈 검색의 지하철역: 기기 안 역 목록에서 (검색어를 보내지 않음) */
export const findStations = async (q, near = null) => matchStations(await stationGroups(), q, choIndexOf, near);

export async function searchPlaces(q, near, r = null) {
  // 공공기관(브이월드): 서버가 정리한 모양 그대로. r(km)을 주면 그 둘레 안에서만 (「현 지도에서 검색」)
  // 자리는 뭉뚱그려 보내고(rough.js), 거리로 거르고 줄 세우는 것은 여기서 정확한 자리로
  if (hasInitials(q)) { const l = await initialPlaces(q, near); return r ? withinKm(l, near, Number(r)) : l; }
  const at = r && near ? roughRange(near, r) : rough(near);
  // 주소를 쳤으면 그 주소를 맨 앞에 (장소 검색은 "세종대로 110" 을 못 찾음, 2026-12-30)
  const addrP = !r && addressLike(q) ? getText("w/pub/address", { q: q.trim() }).then(JSON.parse).then((b) => (b.places || []).filter((p) => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lng)).map((p) => ({ ...p, addr: true }))).catch(() => []) : [];
  const body = await getText("w/pub/place", { q: q.trim(), x: at?.lng, y: at?.lat, ...(at?.r ? { r: at.r } : {}) }).then(JSON.parse).catch(() => ({ vwerr: "fetch" }));
  let places = (body.places || []).filter((p) => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  places = r ? withinKm(places, near, Number(r)) : [...(await addrP), ...sortPlaces(places, q, near)];
  if (places.length) return places;
  // 범위 검색에서 브이월드가 "없다"고 답했으면 그대로 없음. 못 답한 거면(vwerr) 일반 검색처럼 이 사이트 자료로 (그 범위 안만, 2026-12-20 ChatGPT 점검)
  if (r && !body.vwerr) return places;
  // 브이월드가 답을 못 했거나(점검·HTTP 520) 아무것도 못 찾음 → 이 사이트의 역·정류장 자료로
  let fb = await fallbackPlaces(q, near).catch(() => []);
  if (r) fb = withinKm(fb, near, Number(r));
  // 브이월드가 답을 못 했는데 이 사이트 자료에도 없음 = "없다"가 아니라 "지금 못 찾았다" (화면이 다르게 안내, 2026-12-20)
  // (이 사이트의 정류장만 찾았을 때도 표시: 홈 검색은 정류장을 장소에서 빼서, 못 받은 것을 "장소 없음"으로 보였음, 2026-12-24)
  if (body.vwerr) fb.failed = true;
  return fb;
}

/** 실시간을 받는 곳: 버스는 정류장 도착(busdata.js), 지하철은 서울시 실시간 도착(subride.js, 수도권만) */
const LIVE_DEPS = { stopAt, arrivals: (s) => cardArrivals(s, { patience: 8000, farMs: 6000 }), trains: async (s) => (R.liveLine(s) ? askTrains(s) : null), pick: (s, x, o) => R.trainsFor(s, x, o) };
/** 보고 있는 경로의 실시간이 이보다 오래됐으면 바로 새로 받음 (경로를 막 골랐을 때) */
const FRESH_MS = 20000;
/** 어느 방면을 타야 하는지 한 줄: "시청 방면 (내선순환)", 버스는 "○○ 방면 · 다음 정류장 △△" */
const wayText = (s) => {
  const w = R?.wayOf(s) || {};
  if (s.type === "SUBWAY") return w.toward ? `${w.toward} 열차를 타세요${w.dest ? ` (${w.dest})` : ""}` : "";
  return [w.toward && `${w.toward} 버스를 타세요`, s.stops.length > 2 && s.stops[1] ? `다음 정류장 ${s.stops[1]}` : "", s.stopNo ? `정류장 번호 ${s.stopNo}` : ""].filter(Boolean).join(" · ");
};
/** 단계마다 [시작, 끝] 시각(ms): 떠나는 시각(고른 시각이나 찾은 때)부터 차례로. 기다림은 앞 단계와 이 단계 사이 */
function clocksOf(r) {
  let t = r.leaveAt ?? r.t0;
  if (t == null) return null;
  let rides = 0;
  return r.steps.map((s) => {
    if (s.type === "VIA") rides = 0;
    else if (s.type !== "WALKING") t += ((rides++ ? 60 : 0) + (s.wait || 0)) * 1000;
    const a = t; t += (s.time || 0) * 1000;
    return [a, t];
  });
}
/** "15:58쯤 타서 16:01쯤 충정로에서 내려요" */
const rideClock = (r, si) => { const c = clocksOf(r)?.[si], s = r.steps[si]; return c ? `${clockText(c[0])}쯤 타서 ${clockText(c[1])}쯤 ${s.stops[s.stops.length - 1] || ""}에서 내려요` : ""; };
/** 걷는 방향: 첫 줄은 바로, 꺾는 곳이 더 있으면 눌러서 펼침 */
const guideHtml = (s, si) => {
  const g = s.rough || s.straight || s.passage ? [] : walkGuide(s.points) || [];
  if (!g.length) return "";
  const line = (x) => esc(guideText(x, distText));
  return g.length === 1 ? `<small class="way">${line(g[0])}</small>` : `<small class="way">${line(g[0])} → ${line(g[1])}${g.length > 2 ? " …" : ""}</small>${g.length > 2 ? `<details class="lift" data-op="${si}"${s.open ? " open" : ""}><summary>가는 길 ${g.length}단계 보기</summary><ol>${g.map((x) => `<li>${line(x)}</li>`).join("")}</ol></details>` : ""}`;
};
/** 지나는 역·정류장 이름 (눌러서 펼침) */
const passHtml = (s, si) => (s.stops.length > 2 ? `<details class="lift" data-op="${si}"${s.open ? " open" : ""}><summary>지나는 ${s.type === "BUS" ? "정류장" : "역"} ${s.stops.length - 1}곳 보기</summary><ol>${s.stops.slice(1).map((n, i, l) => `<li>${esc(n)}${i === l.length - 1 ? " <b>(내리는 곳)</b>" : ""}</li>`).join("")}</ol></details>` : "");

/** 마지막으로 찾을 때 쓴 오늘 직접 고친 열차 지연 {번호: {역: 분}} */
let usedLates = {};
/** 탈 차가 없다는 답 (자료를 못 받은 것과 다름): 다음 차를 찾아 줌 */
const NO_RIDE = /^(NO_RESULTS|MISSED)$/;
/** 대중교통 한 구간: 공공 자료(국가교통DB GTFS). 자료를 못 받았으면 오류로 (못 찾은 것과 다르게 알림) */
async function transit(from, to, at = Date.now()) {
  // 기차를 찾을 만큼 먼 길이면 오늘 직접 고친 열차 지연과 바로잡은 시간표도 넘김 (평소 지연은 transitroute.js 가 받음)
  const lates = meters(from.lat, from.lng, to.lat, to.lng) < 14000 ? null : await import("./trainlate.js").then((m) => m.todayLates()).catch(() => null);
  if (lates) usedLates = lates.m;
  const pub = await findTransit(from, to, BASE, at, cachedText, lates);
  if (pub && pub.routes.length) return { status: "OK", lookup: pub.lookup, routes: pub.routes.map((r) => ({ ...r, steps: addWalks(r.steps, from, to) })) };
  return { status: (pub && pub.status) || "NO_RESULTS", routes: [] };
}
/** 버스 구간 선을 노선 도로 모양(공공 노선 모양, busdata.shape)에서 탄 정류장~내린 정류장만 잘라 바꿈 (못 받으면 정류장을 이은 선 그대로) */
async function busShapes(r) {
  if (r.shaped) return false;
  r.shaped = true;
  let changed = false;
  await Promise.all(r.steps.filter((s) => s.type === "BUS" && s.routeId && s.points.length >= 2).map(async (s) => {
    const line = await routeShape(s.routeId, null, null, s.vehicles[0]).catch(() => null);
    const cut = line && rideLine(line, s.points);
    if (cut) { s.points = cut; s.onRoad = true; changed = true; }
  }));
  return changed;
}

/** 대중교통 (경유지가 있으면 구간마다 받아 빠른 3개씩 이어 붙임, 경유마다 3분 여유 — 앱 TripController.plan 과 같게) */
async function transitAll(start = Date.now(), legs = legsOf()) {
  if (legs.length === 1) return transit(...legs[0], start);
  // 뒤 구간은 앞 구간이 끝날 무렵의 시각으로 찾음 (기차·지하철은 시각이 정해져 있음)
  const res = [];
  let at = start;
  for (const [a, b] of legs) {
    const r = await transit(a, b, at);
    res.push(r);
    if (!r.routes.length) break;
    at += (Math.min(...r.routes.map((x) => x.totalTime)) + VIA_BUFFER_S) * 1000;
  }
  const bad = res.find((r) => !r.routes.length);
  if (bad) return { status: bad.status, routes: [] };
  let combos = [{ parts: [], t: 0 }];
  for (const r of res) {
    const top = [...r.routes].sort((x, y) => x.totalTime - y.totalTime).slice(0, 3);
    combos = combos.flatMap((c) => top.map((x) => ({ parts: [...c.parts, x], t: c.t + x.totalTime }))).sort((a, b) => a.t - b.t).slice(0, 9);
  }
  // 이어 붙인 차례대로 시각을 다시 맞추고, 탈 차가 없어진 것은 뺌
  const lookup = new Map(res.flatMap((r) => [...(r.lookup || [])])), now = kstDaySec(start);
  const joined = combos.slice(0, 6).map((c) => joinRoutes(c.parts, legs.slice(1).map((x) => x[0])));
  joined.forEach((r) => retime(r, now, lookup));
  const ok = rideable(joined);
  return ok.length ? { status: "OK", routes: dropSameTrains(ok.sort((a, b) => a.totalTime - b.totalTime), rideKey), lookup, now } : { status: "MISSED", routes: [] };
}
/**
 * 나의 이동 지도에 넣을 경로 후보 (tripedit.js): 곳 [출발, 경유…, 도착]을 그날 그 시각의 시간표로. 길찾기 화면의 상태(dir)는 건드리지 않음
 * → {status, routes} 갈아타는 수를 셈에 넣은 빠른 차례
 */
export async function findTrips(pts, at) {
  await routeEngine();
  const got = await transitAll(at, pts.slice(1).map((b, i) => [pts[i], b]));
  const cost = (r) => r.totalTime + 300 * r.transfers;
  // 걷는 시간을 실제 길로 고친 뒤 탈 수 있는 차를 다시 맞춤 (길찾기 목록과 같게)
  const list = rideable(got.routes).sort((a, b) => cost(a) - cost(b)).slice(0, 8);
  await Promise.all(list.map((r) => walkSteps(r, BASE).catch(() => false)));
  if (got.lookup) list.forEach((r) => retime(r, kstDaySec(at), got.lookup));
  const ok = rideable(list);
  return { status: ok.length || !list.length ? got.status : "MISSED", routes: ok.sort((a, b) => cost(a) - cost(b)) };
}
/** 고른 경로의 선을 도로·선로·걷는 길 모양으로 */
export async function shapeTrip(r) { await Promise.all([busShapes(r).then(() => coachRoads(r, BASE)), walkSteps(r, BASE)]); return r; }
/** 고른 시각의 요일로 시간표를 봄 (공휴일은 일요일) */
const dayOn = (ms) => { const d = new Date(ms + 9 * 3600e3); return scheduleDay({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() }); };
/** 경로 하나를 고른 시각(도착이면 till 까지)에 맞춤. 못 맞추면 보고 있던 시각을 그대로 두고 late 만 표시 */
function fitOne(r, w, till = r.till ?? w.at) {
  const total = (sec) => { retime(r, sec, r.look); return r.missed ? null : r.totalTime; };
  const was = { t: r.totalTime, steps: r.steps.map(cloneStep) };
  const still = r.steps.reduce((a, s) => a + (s.wait || 0), 0);
  const at = w.kind === "dep" ? (total(daySec(w.at, r.day0)) == null ? null : w.at) : latestStart(total, Math.max(60, (r.totalTime - still) * 0.6), till, r.day0);
  r.late = at == null;
  if (r.late) {
    // 맞춰 보느라 바꾼 시각을 되돌림 (걷는 길을 받는 중일 수 있어 단계는 바꿔 끼우지 않고 제자리에서)
    r.totalTime = was.t;
    r.steps.forEach((s, i) => { for (const k of Object.keys(s)) if (!(k in was.steps[i])) delete s[k]; Object.defineProperties(s, Object.getOwnPropertyDescriptors(was.steps[i])); });
    return false;
  }
  Object.assign(r, { till, leaveAt: at, arriveAt: at + r.totalTime * 1000 });
  return true;
}
/**
 * 경로마다 떠날 때(leaveAt)·닿을 때(arriveAt)를 고른 시각에 맞춤 (tripwhen.js). 탈 차가 없거나 늦는 경로는 뺌.
 * 도착 시각이면 그때까지 닿는 가장 늦은 출발로. 걷는 시간·버스 시간표가 바뀔 때마다 다시 부름
 */
function fitWhen(list, w) {
  const ok = list.filter((r) => fitOne(r, w, w.at));
  const cost = w.kind === "dep" ? (r) => r.totalTime + 300 * r.transfers : (r) => (w.at - r.leaveAt) / 1000 + 300 * r.transfers;
  ok.sort((a, b) => cost(a) - cost(b));
  // 도착 시각: 기차 경로는 그 앞 기차도 두 편까지 (모두 마지막에 탈 수 있는 기차 하나로 모이므로)
  const rail = w.kind === "arr" && ok.find((r) => r.steps.some((s) => s.type === "TRAIN"));
  for (let k = 0, r = rail; r && k < 2; k++) {
    r = { ...r, steps: r.steps.map(cloneStep) };
    if (!fitOne(r, w, r.arriveAt - 60e3)) break;
    ok.push(r);
  }
  return dropSameTrains(ok.sort((a, b) => cost(a) - cost(b)), rideKey);
}
/** 고른 시각의 대중교통 → {status, routes, all}. all: 맞추기 전 후보 모두 (걷는 시간을 고친 뒤 다시 맞춤) */
async function transitWhen(w, early = () => {}) {
  const take = async (at) => {
    const r = await transitAll(at), day0 = dayStart(at);
    r.routes.forEach((x) => { x.day0 = day0; x.look = r.lookup; });
    return r;
  };
  const soon = (sec) => Math.max(Date.now(), w.at - sec * 1000);
  if (w.kind === "dep") { const r = await take(w.at); return { status: r.status, all: r.routes, routes: fitWhen(r.routes, w) }; }
  // 도착 시각: 걸리는 시간을 어림해 그만큼 앞에서 한 번 찾고, 실제로 걸리는 시간을 안 뒤 한 번 더
  const pts = [dir.from, ...dir.vias, dir.to], guess = guessSec(pts.slice(1).reduce((a, p, i) => a + meters(pts[i].lat, pts[i].lng, p.lat, p.lng), 0) / 1000);
  const t0 = Date.now(), a = await take(soon(guess));
  if (!a.routes.length && !NO_RIDE.test(a.status)) return { status: a.status, all: [], routes: [] };
  const best = a.routes.length ? Math.min(...a.routes.map((r) => r.totalTime)) : guess * 0.6;
  // 먼 길은 오래 걸리니 첫 결과부터 보여 줌
  if (Date.now() - t0 > 2500) early(fitWhen(a.routes, w));
  const b = await take(soon(best + 300)), all = [...a.routes, ...b.routes];
  let routes = fitWhen(all, w);
  // 둘 다 막차 뒤라 없을 수 있음: 더 일찍 떠나 봄 (새벽 2시까지면 전날 밤 막차로)
  for (const h of [2, 3, 5]) {
    if (routes.length || soon(guess) <= Date.now()) break;
    if (h * 3600 <= guess) continue;
    all.push(...(await take(soon(h * 3600))).routes);
    routes = fitWhen(all, w);
    if (soon(h * 3600) <= Date.now()) break;
  }
  return { status: routes.length ? "OK" : all.length ? "LATE" : b.status, all, routes };
}
/**
 * 탈 차가 없을 때 다음에 떠나면 되는 때 (밀리초, 없으면 null). 경로마다 3시간까지 기다려 보므로 3시간씩 하루 뒤까지 봄.
 * 첫 차가 오기 2분 앞에 정류장에 닿게
 */
async function nextStart(from, live = () => true) {
  for (let at = from + 3 * 3600e3; at <= from + 86400e3 && live(); at += 3 * 3600e3) {
    const r = await transitAll(at);
    if (!r.routes.length && !NO_RIDE.test(r.status)) return null;
    const ok = rideable(r.routes);
    // 기차는 늦더라도 계획 출발 5분 앞에 (railroute.js BOARD_S)
    const spare = (s) => (s?.type === "TRAIN" ? 300 + (s.late?.dep || 0) * 60 : 120);
    if (ok.length) return Math.floor((at + Math.min(...ok.map((x) => { const s = x.steps.find((q) => q.type !== "WALKING"); return Math.max(0, (s?.wait || 0) - spare(s)); })) * 1000) / 60e3) * 60e3;
  }
  return null;
}
function joinRoutes(parts, vias = dir.vias) {
  const steps = [];
  parts.forEach((p, i) => {
    if (i) steps.push({ type: "VIA", name: vias[i - 1]?.name || "경유지", time: VIA_BUFFER_S, distance: 0, stops: [], vehicles: [], points: [] });
    steps.push(...p.steps.map(cloneStep));   // 조합마다 따로 시각을 맞추므로 복사
  });
  const sum = (f) => parts.reduce((a, p) => a + f(p), 0);
  return {
    totalTime: sum((p) => p.totalTime) + VIA_BUFFER_S * (parts.length - 1), totalDistance: sum((p) => p.totalDistance),
    transfers: sum((p) => p.transfers), fare: parts.every((p) => p.fare != null) ? sum((p) => p.fare) : null, steps,
  };
}

/** 도보·자전거 한 구간 {sec, m, pts} (못 찾으면 null) */
async function rideLeg(kind, a, b) {
  const pub = await findRide([a.lat, a.lng], [b.lat, b.lng], kind === "walk" && easyWalk() ? "easy" : kind, BASE);
  return pub;
}
let spotsP = null;
const accidentSpots = () => (spotsP ||= cachedText("data/files/accident_spots.csv").then(parseSpots).catch(() => { spotsP = null; return null; }));
/** 도보·자전거: 경유지가 있으면 구간을 이어 붙임 */
const RIDE_MAX_M = { walk: 20000, bicycle: 50000 };   // walkroute.js MAX_M 과 같음
async function ride(kind) {
  accidentSpots();   // 길을 찾는 동안 함께 받음
  const legs = await Promise.all(legsOf().map(([a, b]) => rideLeg(kind, a, b)));
  if (legs.some((x) => !x)) return { none: true, far: legsOf().some(([a, b]) => meters(a.lat, a.lng, b.lat, b.lng) > RIDE_MAX_M[kind]) };
  // 사고가 잦았던 곳은 알리기만 (길은 그대로). 자료가 늦거나 없으면 그 줄만 빠짐
  const spots = await Promise.race([accidentSpots(), new Promise((ok) => setTimeout(ok, 2500, null))]).catch(() => null);
  return { sec: legs.reduce((a, x) => a + x.sec, 0), m: legs.reduce((a, x) => a + x.m, 0), pts: legs.flatMap((x) => x.pts), spots: spotsNear(legs.flatMap((x) => x.pts), spots, kind), gaps: legs.flatMap((x) => x.gaps || []), spans: legs.flatMap((x) => x.spans || []),
    ...Object.fromEntries(["side", "bike", "over", "tunnel"].map((k) => [k, legs.reduce((a, x) => a + (x[k] || 0), 0)])) };
}
/** 자동차 시간에 넣을 지금 도로 속도 (carlive.js). 20분 넘은 것은 쓰지 않음 */
const LIVE_IO = {
  text: cachedText,
  highway: async () => freshHighway(await exflowNow(), Date.now()),
  road: async (tile, city) => { const x = await (city ? townTileNow : roadTileNow)(tile); return x?.s && flowFresh(x.t, Date.now()) ? x.s : null; },
};
/** 휴게소·졸음쉼터면 고속도로로 들어가게 (carroute.js highwayOnly). 이름이 주소뿐이어도 자리로 알아봄 */
const restKind = async (p) => (/휴게소|졸음쉼터/.test(p.name || "") || (await roadsideAt(p).catch(() => null)) ? "area" : false);
/** 출발·도착이 고속도로 위라 알려 줄 말 (없으면 "") */
export function highwayNote(legs) {
  const a = legs[0]?.hw?.[0], b = legs[legs.length - 1]?.hw?.[1];
  if (b && !b.ok) return "도착 지점이 고속도로에 있어서 가까운 일반도로까지만 안내해요. 그 길에서는 차로 들어갈 수 없으니 '추천'으로 찾아보세요";
  if (a && !a.ok) return "출발 지점이 고속도로에 있어서 가까운 일반도로에서 출발하는 길이에요";
  if (b?.kind === "on") return "도착 지점이 고속도로 위예요. 고속도로에는 차를 세울 수 없으니 그 자리를 지나가는 길로 봐 주세요";
  return "";
}
/** 지금 전국 사고·공사·통제 (못 받거나 늦으면 없는 것으로: 길 안내를 막지 않음) */
const roadEvents = () => Promise.race([getJson("w/its/event").then((v) => v?.items || []), new Promise((ok) => setTimeout(ok, 5000, []))]).catch(() => []);
/** 자동차: 공공 표준노드링크로 구간마다 찾아 이어 붙임 (한 구간이라도 못 찾으면 없음) */
async function car(opt = dir.carOpt) {
  const when = dir.when;
  const find = legsOf().map(([a, b]) => { const rest = Promise.all([restKind(a), restKind(b)]); return async (live) => findDrive([a.lat, a.lng], [b.lat, b.lng], opt, BASE, await rest, live); });
  let legs = await Promise.all(find.map((f) => f(null)));
  // 한참 뒤에 떠나면 지금 속도는 맞지 않음
  const near = legs.every(Boolean) && nearNow(when, legs.reduce((s, x) => s + x.sec, 0));
  const live = (r) => withLive(r, LIVE_IO), events = near ? roadEvents() : [];
  // 막혀서 늦어지면 다른 길도 찾아 지금 더 빠른 쪽 (최단거리는 거리로 고르는 것이라 그대로)
  if (near) legs = await Promise.all(legs.map(async (r, i) => { const x = await live(r); return opt === "shortest" ? x : avoidJam(x, async (known) => { const n = await find[i](known); return opt === "notoll" && n?.toll && !r.toll ? null : n; }, live); }));   // 무료도로를 골랐으면 막혀도 유료 길로 바꾸지 않음
  if (legs.every(Boolean)) {
    // 통행료는 이 기기에서 표를 찾아 셈 (지난 요금소를 서버로 보내지 않음)
    await Promise.all(legs.map(async (x) => { if (x.toll && x.parts) x.fare = await carToll(x.parts); }));
    return { sec: legs.reduce((s, x) => s + x.sec, 0), m: legs.reduce((s, x) => s + x.m, 0), pts: legs.flatMap((x) => x.pts), gaps: legs.flatMap((x) => x.gaps), hwNote: highwayNote(legs), plain: legs.some((x) => x.plain),
      at: Date.now(), near, saved: legs.reduce((s, x) => s + (x.saved || 0), 0), events: eventsOnLegs(legs, await events), roads: legs.flatMap((x) => x.roads), live: { m: legs.reduce((s, x) => s + (x.live?.m || 0), 0), all: legs.reduce((s, x) => s + (x.live?.all || x.m), 0) },
      tollRoad: legs.some((x) => x.toll) ? true : legs.some((x) => x.toll == null) ? null : false, fare: sumTolls(legs),
      // 회전 안내: 구간마다 출발·도착을 빼고 이어 붙임 (경유지 도착은 경유로)
      guides: legs.flatMap((x, i) => x.guides.filter((g) => g.type !== 100 && (g.type !== 101 || i === legs.length - 1))
        .map((g) => (g.type === 101 && i < legs.length - 1 ? { ...g, guidance: "경유지" } : g))) };
  }
  return { none: true };
}

const MESSAGES = { EQUAL_POINTS: "출발지와 도착지가 같아요", STARTNODES_NULL: "출발지 근처에 대중교통이 없어요", ENDNODES_NULL: "도착지 근처에 대중교통이 없어요", NO_RESULTS: "대중교통 경로를 찾지 못했어요", FAR: "너무 멀어서 대중교통 경로를 찾지 못했어요", LATE: "그 시각까지 닿는 대중교통 경로를 찾지 못했어요. 도착 시각을 늦춰 보세요", MISSED: "그 시각에는 탈 수 있는 대중교통이 없어요. 시각을 바꿔 보세요" };
/** "08:12 출발 → 08:57 도착" (어림이면 "쯤", 날이 다르면 날짜도) */
const spanText = (leave, arrive, rough = false) => `${dayText(leave) === "오늘" ? "" : dayText(leave) + " "}${clockText(leave)} 출발 → ${dayStart(leave) === dayStart(arrive) ? "" : dayText(arrive) + " "}${clockText(arrive)}${rough ? "쯤" : ""} 도착`;
const duration = (min) => (min >= 60 ? `${Math.floor(min / 60)}시간${min % 60 ? " " + (min % 60) + "분" : ""}` : min + "분");
/** 무엇으로 맞춘 시간인지 표시 */
const basisTag = (r) => { const b = basisOf(r); return `<span class="tbadge ${b}" title="${esc(BASIS_HELP[b])}">${BASIS[b]}</span>`; };
/** "약 " (기다림을 어림한 경로만): 어림한 시간을 정해진 시간처럼 보이지 않게 */
const about = (r) => (/^(live|sched)$/.test(basisOf(r)) ? "" : "약 ");
const rangeText = (r) => { const g = rangeOf(r); return g ? `기다림에 따라 ${duration(g[0])}~${duration(g[1])}` : ""; };
/** 지하철 갈아타기 안내 (빨리 갈아타는 칸·문, 엘리베이터 길은 눌러서 펼침) */
const changeHtml = (c, si) => `${c.doors.length ? `<small class="live">${esc(`${doorText(c.doors)}에서 내리면 ${c.to} 갈아타기가 빨라요`)}</small>` : ""}${c.lift.length
  ? `<details class="lift" data-ch="${si}"${c.open ?? easyWalk() ? " open" : ""}><summary>엘리베이터로 ${esc(c.to)} 갈아타기</summary><ol>${c.lift.map((t) => `<li>${esc(t)}</li>`).join("")}</ol></details>` : ""}`;
const sumHtml = (r) => `${about(r)}${duration(Math.ceil(r.totalTime / 60))} · 환승 ${r.transfers}번 · ${walkText(r)} · ${fareText(r, true)}`;
/** 떠나는·닿는 시각 (지금 출발은 찾은 때부터, 실시간을 받은 뒤에) */
const spanHtml = (r) => (r.leaveAt ? esc(spanText(r.leaveAt, r.arriveAt, !!about(r))) : r.t0 != null ? esc(spanText(r.t0, r.t0 + r.totalTime * 1000, true)) : "");
const basisHtml = (r) => `${basisTag(r)}<small>${esc([BASIS_HELP[basisOf(r)], rangeText(r) && rangeText(r) + " 걸릴 수 있어요."].filter(Boolean).join(" "))} 길이 막히면 더 걸려요.</small>`;
const walkText = (r) => `도보 ${duration(Math.ceil(walkSec(r) / 60))}`;
const won = (n) => n.toLocaleString("ko-KR") + "원";
/** 출발·도착 점과 가장 가까운 길 사이(길이 없는 곳): 옅고 가는 점선 */
const GAP_LINE = (pts) => ({ pts, color: "#9CA3AF", width: 2, dash: true });
const stepColor = (t) => (t === "BUS" ? "#2E9E5B" : t === "SUBWAY" ? "#3B7DDD" : t === "TRAIN" ? "#6D4FC2" : t === "VIA" ? "#E08A00" : "#9E9E9E");
const label = (s) => (s.type === "BUS" ? "버스 " + (s.vehicles[0] || s.guidance || "") : s.type === "SUBWAY" || s.type === "TRAIN" ? s.vehicles[0] || s.guidance || "지하철" : s.type === "VIA" ? "경유 " + s.name : `걷기 ${Math.ceil(s.time / 60)}분`);

/**
 * 지도에서 고른 곳(오른쪽 클릭·꾹 누르기, app.js)을 출발(from)·경유(via)·도착(to)으로 넣고 길찾기 화면으로.
 * 도착만 정했고 출발이 없으면 내 위치를 출발로 (startDirections 와 같게)
 */
export function pickPlace(kind, pl) {
  if (kind === "via") { if (dir.vias.length < MAX_VIAS) dir.vias.push(pl); } else dir[kind] = pl;
  dir.q = ""; changed();
  dir.editing = !dir.from ? "from" : !dir.to ? "to" : null;
  const redraw = () => { if (location.hash.startsWith("#/navi")) window.dispatchEvent(new Event("hashchange")); else go("navi"); };
  if (kind === "to") fillFrom(redraw);
  redraw();
}

/** 도착만 정했으면 출발을 내 위치로 (autofrom.js) */
const fillFrom = (redraw) => { autoFrom(dir, currentLocation, () => { changed(); redraw(); }); };

/** 홈·집/회사에서: 도착은 고른 곳, 출발은 내 위치 (못 받으면 출발을 고르게) */
export function startDirections(to) {
  Object.assign(dir, { to, from: null, vias: [], editing: "from", q: "", routes: null, picked: null, other: {}, when: NOW });
  fillFrom(() => window.dispatchEvent(new Event("hashchange")));
  go("navi");
}

/** 지금 보이는 길찾기 화면 다시 그리기: 시간을 받는 사이 화면이 새로 만들어져도 받은 시간이 보이게 (예전엔 "…"에 멈춤, 2026-12-25) */
let drawNow = null;
let keepView = false;   // 자동차 시간만 새로 넣을 때 확대해 둔 지도를 그대로
export function directionsScreen(root, p, ctx) {
  let alive = true, seq = 0;
  // 움직임: 출발·도착 바꾸기 단추 돌기, 수단 탭 밑줄이 옮겨 가는 출발점, 처음 보이는 목록만 차례로 떠오르게
  let swapSpin = false, lastMode = -1, enteredList = null, enteredDetail = null, movedMap = null;
  // 지도에서 고르기: 지도를 누른 자리 [위도, 경도]와 그 이름·주소
  dir.whenOpen = false;
  let picking = false, pickAt = null, pickName = null, pickSeq = 0;
  // 시각 고르기 칸을 열어 둔 채 곳을 바꾸면 칸을 닫고 바꾼 것을 보임
  const box = (k, title, place) => `<button class="pbox ${dir.editing === k ? "on" : ""}" ${act(() => { dir.whenOpen = false; dir.editing = k; dir.q = ""; draw(); })}><small>${title}</small><b>${esc(place?.name || (k === "from" && dir.locating === "wait" && !dir.editing ? "내 위치 확인 중…" : "장소 찾기"))}</b></button>`;
  const use = (pl) => {
    if (dir.editing === "via") { if (dir.vias.length < MAX_VIAS) dir.vias.push(pl); }
    else if (dir.editing === "from") dir.from = pl; else dir.to = pl;
    dir.editing = dir.editing === "from" && !dir.to ? "to" : null;
    dir.q = ""; changed();
    // 도착을 골랐는데 출발이 없으면 내 위치로. 받는 사이 다른 화면에 다녀왔어도 지금 화면을 다시 그림
    if (dir.to && !dir.from) fillFrom(() => drawNow?.());
    draw();
  };
  const sig = () => JSON.stringify([[dir.from, ...dir.vias, dir.to].map((x) => x && [x.lat, x.lng]), dir.when, easyWalk()]);
  /** 자동차 시간은 5분 지나면 지금 도로 속도로 다시 (받는 동안은 있던 것 그대로). 예전엔 몇 시간 전 속도를 "지금 도로 속도"라고 했음 (2026-12-25) */
  function renewCar() {
    const o = dir.other.car, key = sig(), opt = dir.carOpt;
    if (!o || o.none || o.plain || o.renewing || !nearNow(dir.when, o.sec) || !(Date.now() - o.at > CAR_RENEW_MS)) return;
    o.renewing = true;
    car().then((r) => { if (r && !r.none && (r.live?.m || Date.now() - o.at > FLOW_OLD_MS) && dir.other.car === o && sig() === key && opt === dir.carOpt) { dir.other.car = r; dir.other.cars = { [opt]: r }; return true; } return false; })
      .catch(() => false).then((changed) => {
        // 못 바꿨으면 있던 것을 두고, 20분이 넘었을 때 한 번만 글을 "몇 분 전"으로
        if (!changed && (o.told || Date.now() - o.at < FLOW_OLD_MS)) return;
        o.told = true;
        if (dir.mode !== "car" || dir.editing) return;
        keepView = true;
        try { drawNow?.(); } finally { keepView = false; }
      }).finally(() => { setTimeout(() => { o.renewing = false; }, CAR_RENEW_MS); });
  }
  /** 자동차·도보·자전거 시간도 함께 받음 (수단 칩에 시간, 앱 PlanList 처럼) */
  function loadOthers() {
    const key = sig();
    renewCar();
    for (const k of ["car", "walk", "bicycle"]) {
      if (k in dir.other) continue;
      dir.other[k] = null;
      const opt = dir.carOpt;
      (k === "car" ? car() : ride(k)).catch(() => ({ none: true, err: true })).then((r) => {
        if (sig() !== key || (k === "car" && opt !== dir.carOpt)) return;   // 그사이 곳이나 자동차 조건을 바꿈
        dir.other[k] = r;
        if (k === "car") dir.other.cars = { ...dir.other.cars, [opt]: r };
        drawNow?.();
      });
    }
    compareCars();
  }
  /** 자동차를 보고 있으면 나머지 조건도 차례로 찾아 단추에 시간·통행료를 함께 (앱은 카드 네 장) */
  let comparing = false;
  async function compareCars() {
    if (comparing || dir.mode !== "car" || !dir.other.car || dir.other.car.err) return;
    comparing = true;
    try {
      for (;;) {
        const key = sig(), other = dir.other, todo = CAR_OPTS.map(([k]) => k).find((k) => !other.cars?.[k]);
        if (!todo || !alive || dir.mode !== "car" || !other.car) return;
        const cars = other.cars, r = await car(todo).catch(() => ({ none: true, err: true }));
        if (sig() !== key || dir.other !== other || other.cars !== cars) continue;   // 그사이 곳을 바꾸거나 새로 받음
        cars[todo] = r;
        if (alive && dir.mode === "car" && !dir.editing) carChips();
      }
    } finally { comparing = false; }
  }
  /** 자동차 조건 단추: 이름 아래 시간·통행료 */
  const carChip = ([k, l]) => {
    const r = dir.other.cars?.[k], toll = !r || r.none ? "" : r.fare ? ` · ${won(r.fare.won)}${r.fare.more ? "+" : ""}` : r.tollRoad ? " · 유료" : r.tollRoad === false ? " · 무료" : "";
    return `${l}<small>${!r ? "…" : r.err ? "못 받음" : r.none ? "없음" : duration(Math.max(1, Math.ceil(r.sec / 60))) + toll}</small>`;
  };
  const carChips = () => CAR_OPTS.forEach((o) => { const el = root.querySelector(`[data-car="${o[0]}"]`); if (el) el.innerHTML = carChip(o); });
  const minutesOf = (k) => {
    if (k === "transit") return dir.routes && dir.routes.length ? Math.ceil(Math.min(...dir.routes.map((r) => r.totalTime)) / 60) : null;
    const o = dir.other[k];
    return o && !o.none ? Math.max(1, Math.ceil(o.sec / 60)) : null;
  };
  /** 막차가 지났거나 첫차 전이면 다음에 언제 떠나면 되는지 찾아 안내 */
  function askNext(from) {
    dir.next = undefined;
    if (dir.routes?.length || !NO_RIDE.test(dir.status)) return;
    // 찾는 사이 다른 화면에 다녀와도 그대로 이어지게 곳·시각으로 견줌
    const key = sig(), same = () => sig() === key && dir.routes?.length === 0;
    dir.next = null;
    nextStart(from, same).catch(() => null).then((at) => { if (!same()) return; dir.next = at && !whenError(at) ? at : undefined; drawNow?.(); });
  }
  /** 기차·고속·시외버스 요금을 받아 지금 보이는 목록에 (그사이 다른 화면에 다녀와도. 곳을 고치는 중이면 치던 글자를 지우지 않게 다음에 그릴 때) */
  function askFares(routes, at) { trainFares(routes, at).then((ch) => { if (ch && dir.mode === "transit" && !dir.editing && dir.routes?.length) drawNow?.(); }).catch(() => {}); }
  async function load() {
    if (!dir.from || !dir.to || dir.routes) return;
    const my = ++seq;
    try {
      if (isPlanned(dir.when)) { await loadWhen(my, dir.when); return; }
      const r = await transitAll();
      if (my !== seq) return;
      // 모두 막차가 지났으면 갈 수 있는 길처럼 보이지 않게 비우고 다음 차를 찾아 줌
      const all = r.routes, list = rideable(all);
      dir.status = list.length || !all.length ? r.status : "MISSED"; dir.routes = list; dir.lates = usedLates;
      askNext(Date.now());
      askFares(list, Date.now());
      if (all.length && dir.to.name !== MY_PLACE) Recent.addPlace(dir.to);
      // 버스·지하철 기다림을 실시간 도착으로 (갈아타는 것도, transitlive.js). 목록을 보고 있으면 빠른 순으로 다시 늘어놓음
      if (all.length) {
        settle(all, r.lookup).then((left) => {
          if (my !== seq || dir.routes !== list) return;
          if (dir.picked != null) { if (alive && !dir.editing) draw(); return; }
          // 다시 맞춰 보니 막차가 지난 경로는 빼고, 늦게 오는 막차를 탈 수 있게 된 경로는 넣음
          const none = !left.length;
          if (none && !list.length) return;
          list.splice(0, list.length, ...left);
          dir.status = none ? "MISSED" : "OK";
          if (none) askNext(Date.now()); else dir.next = undefined;
          if (alive && !dir.editing) draw();
        }).catch(() => { /* 처음 찾은 목록 그대로 */ });
      }
    } catch (e) { if (my === seq && !(isPlanned(dir.when) && dir.routes?.length)) { dir.status = "ERROR"; dir.routes = []; dir.next = undefined; } }
    if (alive) draw();
  }
  /** 걷는 길과 실시간·시간표까지 맞춘 뒤 탈 수 있는 경로만 빠른 순으로 */
  async function settle(all, lookup) {
    const vias = dir.vias.length > 0;
    // 걷는 시간을 실제 길로 먼저 고쳐야 어느 버스를 탈 수 있는지 맞음
    await Promise.all(all.map((x) => walkSteps(x, BASE)));
    await refineWaits(all, { ...LIVE_DEPS, timesAt: officialTimes }, lookup, kstDaySec());
    const left = dropSameTrains(rideable(all), vias ? rideKey : undefined);   // 버스가 늦어 같은 기차를 타게 된 경로
    return left.sort((a, b) => a.totalTime + 300 * a.transfers - (b.totalTime + 300 * b.transfers));
  }
  // ── 오늘 직접 고친 열차 지연이 바뀌면: 보고 있는 목록은 뒤에서 다시 찾아 바꾸고, 고른 경로는 저절로 바꾸지 않고 알리기만 (앱 TripController.checkLates 와 같음) ──
  let lateTimer = 0, offLates = null, lateBusy = false, lateTried = null;
  const lateSoon = () => { clearTimeout(lateTimer); lateTimer = setTimeout(() => checkLates().catch(() => { /* 다음에 */ }), LATE_WAIT_MS); };
  async function checkLates() {
    if (!alive || dir.editing || lateBusy || !dir.routes?.some((r) => trainToday(r))) return;
    const T = await import("./trainlate.js");
    if (!alive) return;
    offLates ||= T.onTodayLates(lateSoon);
    const now = (await T.todayLates()).m, nos = changedLates(dir.lates, now), before = dir.routes;
    if (!alive || dir.editing || lateBusy || !before) return;
    const r = dir.picked != null ? before[dir.picked] : null;
    if (r) {
      const hit = trainToday(r) && trainNos(r).some((no) => nos.has(no));
      if (!!r.lateChanged !== hit) { r.lateChanged = hit; if (dir.mode === "transit") draw(); }
      return;
    }
    const key = JSON.stringify(now);
    if (!nos.size) { lateTried = null; return; }
    if (key === lateTried) return;   // 이 지연으로는 다시 찾지 못했음: 또 바뀔 때까지 그대로
    lateBusy = true; lateTried = key;
    try { if (await loadAgain(before)) lateTried = null; } finally { lateBusy = false; }
    lateSoon();   // 찾는 사이 또 바뀌었는지 한 번 더
  }
  /** 보던 목록([before])을 그대로 둔 채 다시 찾아, 다 맞춘 뒤 한 번에 바꿈. 자료를 못 받았으면 false (보던 것 그대로) */
  async function loadAgain(before) {
    const my = seq, w = dir.when, same = () => my === seq && dir.routes === before && dir.when === w && dir.picked == null && !dir.editing;
    let left, status;
    if (isPlanned(w)) {
      if (isPast(w)) return false;
      const r = await transitWhen(w);
      if (!r.all.length && !NO_RIDE.test(r.status)) return false;
      await settleWhen(r.all);
      left = fitWhen(r.all, w).slice(0, 6); status = left.length ? "OK" : w.kind === "dep" ? "MISSED" : "LATE";
    } else {
      const r = await transitAll();
      if (!r.routes.length && !NO_RIDE.test(r.status)) return false;
      left = await settle(r.routes, r.lookup); status = left.length ? "OK" : "MISSED";
    }
    if (!same()) return true;
    dir.lates = usedLates; dir.routes = enteredList = left; dir.status = status;
    if (!isPlanned(w) || w.kind === "dep") askNext(isPlanned(w) ? w.at : Date.now());
    askFares(left, isPlanned(w) ? w.at : Date.now());
    if (alive && dir.mode === "transit") draw();
    return true;
  }
  /** 고른 시각의 경로들에 걷는 길과 그날 버스 시간표를 붙임. 버스 시간표는 떠나는 날 것으로 (밤 12시 넘어 도착하면 떠나는 날은 전날) */
  async function settleWhen(every) {
    await Promise.all(every.map((x) => walkSteps(x, BASE)));
    await Promise.all([...new Set(every.map((x) => x.day0))].map((d) => officialWaits(every.filter((x) => x.day0 === d), (s) => officialTimes(s, dayOn(d)))));
  }
  /** 고른 시각의 경로: 먼저 보여 주고, 걷는 길과 그날 버스 시간표를 받아 다시 맞춤 (실시간 도착은 쓰지 않음) */
  async function loadWhen(my, w) {
    const five = (l) => l.slice(0, 6), mine = () => my === seq && dir.when === w;
    const r = await transitWhen(w, (l) => { if (l.length && mine()) { dir.routes = five(l); dir.status = "OK"; if (alive) draw(); } });
    if (!mine()) return;
    dir.lates = usedLates;
    // 첫 결과에서 벌써 하나를 골라 보고 있으면 목록은 그대로 둠
    if (dir.picked == null) dir.routes = five(r.routes);
    dir.status = dir.routes.length ? "OK" : r.all.length && w.kind === "dep" ? "MISSED" : r.status;
    if (w.kind === "dep" && !r.all.length) askNext(w.at);
    if (dir.routes.length && dir.to.name !== MY_PLACE) Recent.addPlace(dir.to);
    if (alive) draw();
    if (!r.all.length) return;
    askFares([...r.all, ...dir.routes], w.at);
    const list = dir.routes, every = [...new Set([...r.all, ...list])];
    await settleWhen(every);
    // 이미 하나를 골라 보고 있으면 차례는 그대로 두고 시각만
    if (my !== seq || dir.routes !== list) return;
    if (dir.picked != null) list.forEach((x) => fitOne(x, w));
    else { const again = fitWhen(r.all, w); dir.routes = five(again); dir.status = again.length ? "OK" : w.kind === "dep" ? "MISSED" : "LATE"; enteredList = dir.routes; if (w.kind === "dep") askNext(w.at); }
    if (alive) draw();
  }
  /** 출발·도착 시각을 바꿈 (자동차 시간도 다시) */
  function setWhen(w) { dir.when = w; dir.whenOpen = false; changed(); draw(); }
  /** 출발·도착 시각 고르기 칸 */
  let pickKind = "dep", pickMs = 0, pickErr = null;
  function openWhen() {
    pickKind = isPlanned(dir.when) ? dir.when.kind : "dep"; pickErr = null;
    pickMs = isPlanned(dir.when) && !isPast(dir.when) ? dir.when.at : Math.ceil((Date.now() + 10 * 60e3) / 600e3) * 600e3;
    dir.whenOpen = true; draw(true);
  }
  function whenPanel() {
    const later = (min) => { pickMs = Math.ceil(Date.now() / 60e3) * 60e3 + min * 60e3; setWhen({ kind: "dep", at: pickMs }); };
    return `<div class="whenbox"><div class="chips" role="group" aria-label="출발·도착 시각"><button class="chip" ${act(() => setWhen(NOW))}>지금 출발</button>${[["dep", "나중에 출발"], ["arr", "도착 시각"]].map(([k, l]) => `<button class="chip ${pickKind === k ? "on" : ""}" aria-pressed="${pickKind === k}" ${act(() => { pickKind = k; draw(true); })}>${l}</button>`).join("")}</div>
      <label class="whenin"><span>${pickKind === "arr" ? "언제까지 도착해야 하나요?" : "언제 출발하나요?"}</span><input id="wat" type="datetime-local" value="${toInput(pickMs)}" min="${toInput(Date.now())}" step="60"></label>
      ${pickErr ? `<p class="warnline" role="alert">${esc(pickErr)}</p>` : ""}
      ${pickKind === "dep" ? `<div class="quick">${[[10, "10분 뒤"], [30, "30분 뒤"], [60, "1시간 뒤"]].map(([m, l]) => `<button class="pillbtn" ${act(() => later(m))}>${l}</button>`).join("")}</div>` : ""}
      <div class="whenbtns"><button class="pillbtn" ${act(() => { dir.whenOpen = false; draw(); })}>닫기</button><button class="btn" ${act(() => { pickErr = whenError(pickMs); if (pickErr) draw(true); else setWhen({ kind: pickKind, at: pickMs }); })}>이 시각으로 찾기</button></div></div>`;
  }
  /** 지금 출발인데 실시간으로 다시 맞춰 보니 탈 차가 없는 경로 (고른 시각은 late 로 따로 알림) */
  const gone = (r) => !!r.missed && r.leaveAt == null;
  /** 경로를 보는 사이 막차가 지난 것은 목록으로 돌아올 때 뺌. 하나도 안 남으면 처음부터 다시 찾음 */
  function dropMissed() {
    if (!dir.routes?.some(gone)) return;
    const left = dir.routes.filter((x) => !gone(x));
    dir.routes = left.length ? left : null;
    if (left.length) enteredList = left;
  }
  drawNow = draw;
  let tripFull = false;
  function draw(force) {
    if (!alive) return;
    // 시각을 고르는 동안에는 뒤에서 받은 시간으로 다시 그리지 않음 (열려 있는 날짜 창이 닫힘)
    if (dir.whenOpen && force !== true && root.querySelector("#wat")) return;
    // 출발·도착 칸: 지도 앱처럼 위아래로 쌓고 왼쪽에 초록·빨강 점을 점선으로 이음, 오른쪽에 바꾸기 (디자인 개편 4단계)
    let html = header("길찾기", "대중교통·자동차·도보·자전거") + `<div class="pboxes v"><span class="pdots" aria-hidden="true"><i class="g"></i><b></b><i class="r"></i></span><div class="pcol">${box("from", "출발", dir.from)}${box("to", "도착", dir.to)}</div><button class="swap" aria-label="출발·도착 바꾸기" ${act(() => { dir.whenOpen = false; [dir.from, dir.to] = [dir.to, dir.from]; dir.vias.reverse(); changed(); swapSpin = true; draw(); })}>${icon("swap", 20)}</button></div>` +
      // 경유지 (5곳까지): 이름 옆 ✕ 로 빼기
      `<div class="vias">${dir.vias.map((v, i) => `<span class="via"><small>경유${dir.vias.length > 1 ? i + 1 : ""}</small>${esc(v.name)}<button class="mini" aria-label="경유지 빼기" ${act(() => { dir.whenOpen = false; dir.vias.splice(i, 1); changed(); draw(); })}>✕</button></span>`).join("")}` +
      `${dir.vias.length < MAX_VIAS ? `<button class="mini ${dir.editing === "via" ? "on" : ""}" ${act(() => { dir.whenOpen = false; dir.editing = "via"; dir.q = ""; draw(); })}>+ 경유지 추가</button>` : ""}</div>`;
    if (swapSpin) { swapSpin = false; requestAnimationFrame(() => root.querySelector(".pboxes .swap")?.classList.add("spin")); }
    if (dir.editing && picking) { drawPick(html); return; }
    if (dir.editing) {
      if (dir.editing === "from" && dir.locating === "fail") html += note("내 위치를 받지 못했어요. 출발지를 골라 주세요");
      html += `<div class="searchbox"><input id="pq" type="search" placeholder="${dir.editing === "from" ? "출발" : dir.editing === "via" ? "경유지" : "도착"} 장소·주소·역 이름" value="${esc(dir.q)}" autocomplete="off"></div>` +
        `<button class="link pad" ${act(() => { picking = true; pickAt = null; pickName = null; draw(); })}>지도에서 고르기</button><div id="pl"></div>`;
      root.innerHTML = html;
      const inp = bindInput(root, "#pq", (v) => { dir.q = v; places(); }, 400);
      inp?.focus({ preventScroll: true });
      places();
      return;
    }
    if (dir.whenOpen) {
      root.innerHTML = html + whenPanel();
      root.querySelector("#wat").addEventListener("input", (e) => { pickMs = fromInput(e.target.value); });
      return;
    }
    // 고른 시각이 지났으면 지금 출발로
    if (isPast(dir.when) && (dir.picked == null || !dir.routes)) { dir.when = NOW; changed(); }
    html += `<div class="whenbar"><button class="pillbtn ${isPlanned(dir.when) ? "on" : ""}" aria-label="출발·도착 시각 정하기: ${esc(whenText(dir.when))}" ${act(openWhen)}>${icon("clock", 16)}<span>${esc(whenText(dir.when))}</span><i aria-hidden="true">▾</i></button>${dir.mode === "transit" || dir.mode === "walk" ? `<button class="pillbtn ${easyWalk() ? "on" : ""}" aria-pressed="${easyWalk()}" title="${EASY_NOTE}" ${act(() => { setEasyWalk(!easyWalk()); changed(); draw(); })}>${EASY_NAME}</button>` : ""}</div>${easyWalk() && (dir.mode === "transit" || dir.mode === "walk") ? `<small class="easynote">${EASY_NOTE}</small>` : ""}`;
    if (!dir.from || !dir.to) { root.innerHTML = html + note(dir.locating === "wait" ? "내 위치를 출발지로 정하는 중이에요" : "출발·도착 장소를 골라 주세요"); return; }
    // 수단 고르기: 받은 수단은 걸리는 시간도 (앱처럼)
    // 수단 탭: 아이콘·이름 아래 걸리는 시간, 고른 탭 밑줄이 옆으로 미끄러져 옮겨 감 (지난 자리 --x0 → 지금 --x)
    const mi = MODES.findIndex(([k]) => k === dir.mode);
    html += `<div class="modetabs" style="--n:${MODES.length};--x:${mi};--x0:${lastMode < 0 ? mi : lastMode}">${MODES.map(([k, l]) => { const m = minutesOf(k);
      return `<button class="mtab ${dir.mode === k ? "on" : ""}" ${act(() => { dir.mode = k; dir.picked = null; dropMissed(); draw(); })}>${icon(MODE_ICON[k], 20)}<span>${l}</span><small>${m != null ? duration(m) : dir.other[k] === null || (k === "transit" && !dir.routes) ? "…" : "–"}</small></button>`; }).join("")}<i class="mbar"></i></div>`;
    lastMode = mi;
    loadOthers();
    if (!dir.routes) load();
    if (dir.mode !== "transit") { drawRide(html); return; }
    if (!dir.routes) { root.innerHTML = html + skeleton(4, "trips"); return; }
    // 가까우면 걷기 안내 (누르면 도보 탭으로)
    const wh = walkHint(minutesOf("walk"), minutesOf("transit"));
    const walkRow = wh ? `<div class="list"><button class="row walkhint" ${act(() => { dir.mode = "walk"; dir.picked = null; draw(); })}>${icon("walk", 18)}<span class="grow"><b>${esc(wh.text)}</b><small>도보 길 보기</small></span></button></div>` : "";
    if (!dir.routes.length && dir.next) {
      const t = `${dayText(dir.next)} ${clockText(dir.next)}`, at = dir.next;
      root.innerHTML = html + walkRow + note(`${isPlanned(dir.when) ? "그 시각에는" : "지금은"} 탈 수 있는 대중교통이 없어요. 다음 차는 ${t}쯤 나가면 탈 수 있어요`) +
        `<button class="btn" ${act(() => setWhen({ kind: "dep", at }))}>${t} 출발로 찾기</button>`;
      return;
    }
    if (!dir.routes.length) { root.innerHTML = html + walkRow + (dir.next === null ? note("탈 차가 없어 다음 차를 찾고 있어요") : note(dir.status === "MISSED" && !isPlanned(dir.when) ? "지금은 탈 수 있는 대중교통이 없어요. 시각을 바꿔 보세요" : MESSAGES[dir.status] || "경로를 받지 못했어요. " + tryLater())); return; }
    applyFares(dir.routes);
    if (dir.routes.some((x) => trainToday(x))) lateSoon();
    const r = dir.routes[dir.picked];
    if (r) {
      html += `<button class="link pad" ${act(() => { dir.picked = null; dropMissed(); draw(); })}>← 다른 경로</button><div class="map-slot"></div>
        <div class="list tl"><div class="sum" data-t="sum">${sumHtml(r)}</div>
        <div class="span" data-t="span">${spanHtml(r)}</div>
        ${gone(r) || r.lateChanged ? `<div class="step"><small class="warnline">⚠ ${gone(r) ? "이 경로로는 지금 탈 수 있는 차가 없어요" : "열차 지연이 바뀌었어요"}</small><button class="pillbtn" ${act(() => { dir.routes = null; dir.picked = null; draw(); })}>다시 찾기</button></div>` : ""}
        ${r.late ? `<div class="step"><small class="warnline">⚠ 걷는 길과 시간표를 다시 맞춰 보니 이 경로로는 고른 시각에 맞추기 어려워요. 다른 경로를 골라 주세요</small></div>` : ""}
        ${r.steps.some((s) => s.type === "SUBWAY" && s.weekday && s.sched != null) ? `<div class="step"><small class="warnline">⚠ 이 지하철역은 평일 시간표밖에 없어 평일 시각으로 맞췄어요. 주말·공휴일에는 다를 수 있으니 막차를 꼭 확인하세요</small></div>` : ""}
        ${coachNote(r) ? `<div class="step"><small class="warnline">⚠ ${esc(coachNote(r, dayOn(isPlanned(dir.when) ? dir.when.at : Date.now()) > 5))}</small></div>` : ""}
        <div class="basis" data-t="basis">${basisHtml(r)}</div>
        ${tripHtml(r)}
        ${[longWait(r), tightWait(r), ...(easyWalk() && r.broken || [])].filter(Boolean).map((t) => `<div class="step"><small class="warnline">⚠ ${esc(t)}</small></div>`).join("")}
        <div class="step start"><span class="sico" style="--c:#2E9E5B">${icon("pin", 14)}</span><span class="grow"><b>${esc(dir.from.name)}</b><small>출발</small></span></div>
        ${r.steps.map((s, si) => `<div class="step ${s.type.toLowerCase()}" style="--c:${stepColor(s.type)}"><span class="sico">${icon(s.type === "BUS" ? "bus" : s.type === "SUBWAY" ? "subway" : s.type === "TRAIN" ? "train" : s.type === "VIA" ? "pin" : "walk", 14)}</span><span class="grow">${
          s.type === "VIA" ? `<b>${esc(s.name)}</b><small>들렀다 가기 (갈아타기 여유 ${VIA_BUFFER_S / 60}분 포함)</small>` :
          s.type === "WALKING" ? `${distText(s.distance)} 걷기 (약 ${Math.ceil(s.time / 60)}분)${s.guidance ? `<small>${esc(s.guidance)}</small>` : ""}${exitText(s) ? `<small class="way"><b>${esc(exitText(s))}</b></small>` : ""}${guideHtml(s, si)}${s.straight ? `<small class="warnline">걷는 길을 찾지 못해 직선으로 표시했어요. 거리와 시간이 실제와 다를 수 있어요</small>` : s.passage ? `<small class="warnline">역 출구·통로 자료가 없어 직선거리로 어림했어요</small>` : s.detour ? `<small class="warnline">역·건물 안 통로는 자료에 없어 바깥 길로 계산했어요. 실제로는 더 가까울 수 있어요</small>` : ""}${s.tunnel ? `<small class="warnline">인도 표시 없는 터널·지하차도 ${s.tunnel}곳을 지나요. 차를 조심하세요</small>` : ""}` :
          `<b>${esc((s.vehicles[0] || s.guidance || "") + (s.vehicles.length > 1 ? `  (또는 ${s.vehicles.slice(1, 4).join(", ")})` : "") + (s.dest ? ` ${s.dest}행` : ""))}</b>${s.type !== "TRAIN" && wayText(s) ? `<small class="way" data-t="way:${si}">${esc(wayText(s))}</small>` : ""}<small>${esc(`${s.stops[0] || ""} → ${s.stops[s.stops.length - 1] || ""} · ${Math.max(0, s.stops.length - 1)}${s.type === "SUBWAY" || s.type === "TRAIN" ? "개 역" : "정거장"} · 약 ${Math.ceil(s.time / 60)}분`)}</small><small class="${s.live || s.sched != null ? "live" : ""}" data-w="${dir.picked}:${si}">${esc(waitText(s))}</small><small data-t="clock:${si}">${esc(rideClock(r, si))}</small>${passHtml(s, si)}${s.straight ? `<small class="warnline">도로를 찾지 못한 구간은 직선으로 표시했어요</small>` : ""}${s.change ? changeHtml(s.change, si) : ""}`}</span></div>`).join("")}
        <div class="step end"><span class="sico" style="--c:#D7262E">${icon("pin", 14)}</span><span class="grow"><b>${esc(dir.to.name)}</b><small>도착</small></span></div>
        <div data-t="note">${note(timeNote(r))}</div></div>`;
      root.innerHTML = html;
      const shown = () => alive && dir.routes?.[dir.picked] === r;
      if (tripsOpen(isAdmin())) MyTrips.refresh(tripNow(r), r.leaveAt != null, pressed.get(r));
      if (enteredDetail !== r) { enteredDetail = r; staggerIn(root.querySelector(".list:last-of-type")); }
      const slot = root.querySelector(".map-slot");
      ctx.useMap(slot);
      // 선을 받아 다시 그릴 때, 그 사이 손으로 옮기거나 확대한 지도는 되돌리지 않음
      for (const ev of ["pointerdown", "wheel"]) slot.addEventListener(ev, () => { movedMap = r; }, { capture: true, passive: true });
      MapView.lines([
        ...r.steps.filter((s) => s.points.length >= 2).map((s) => ({ pts: s.points, color: stepColor(s.type), width: s.type === "WALKING" ? 4 : 6, dash: s.type === "WALKING" })),
        ...r.steps.flatMap((s) => s.gaps || []).map((g) => GAP_LINE(g)),
      ]);
      root.querySelectorAll("details[data-op]").forEach((d) => d.addEventListener("toggle", () => { r.steps[d.dataset.op].open = d.open; }));
      root.querySelectorAll("details[data-ch]").forEach((d) => d.addEventListener("toggle", () => { r.steps[d.dataset.ch].change.open = d.open; }));
      if (r.steps.some((s) => s.type === "SUBWAY" && !s.tracked)) loadSub().then((d) => { if (trackSteps(r, d) && shown()) draw(); });
      if (r.steps.some((s) => s.lives && Date.now() - s.lives.at > FRESH_MS)) renewLive();
      addBroken(r).then((ch) => { if (ch && shown()) draw(); });
      addTransfers(r).then((ch) => { if (ch && alive && dir.routes?.[dir.picked] === r) draw(); });
      walkSteps(r, BASE).then((ch) => { if (ch && r.leaveAt && isPlanned(dir.when)) fitOne(r, dir.when); if (ch && alive && dir.routes?.[dir.picked] === r) draw(); });
      busShapes(r).then((ch) => {
        if (ch && shown()) draw();
        return shown() && coachRoads(r, BASE);
      }).then((ch) => { if (ch && shown()) draw(); });
      MapView.dots(endDots());
      if (movedMap !== r) MapView.fit([...r.steps.flatMap((s) => s.points), ...[dir.from, ...dir.vias, dir.to].map((x) => [x.lat, x.lng])]);
      return;
    }
    // 견주기: 줄 세우기 + 가장 나은 점. 단추 번호(i)는 받은 차례 그대로
    const best = bestTags(dir.routes);
    const sorts = dir.routes.length > 1 ? `<div class="chips" role="group" aria-label="경로 순서">${SORTS.filter(([k]) => k !== "fare" || dir.routes.some((x) => x.fare != null)).map(([k, l]) => `<button class="chip ${dir.sort === k ? "on" : ""}" ${act(() => { dir.sort = k; draw(); })}>${l}</button>`).join("")}</div>` : "";
    root.innerHTML = html + walkRow + sorts + `<div class="list routes">${orderOf(dir.routes, dir.sort).map((i) => {
      const x = dir.routes[i];
      const total = Math.max(1, x.steps.reduce((a, s) => a + s.time, 0));
      return `<button class="row col" ${act(() => { dir.picked = i; draw(); })}>
        ${best[i].length ? `<span class="besttags">${best[i].map((t) => `<i>${t}</i>`).join("")}</span>` : ""}<span><b class="dur">${about(x)}${duration(Math.ceil(x.totalTime / 60))}</b> <small class="inl">환승 ${x.transfers}번 · <b class="wk">${walkText(x)}</b> · ${fareText(x)} · ${distText(x.totalDistance)}</small></span>
        <span class="span">${spanHtml(x)}</span>
        <span class="basisrow">${basisTag(x)}<small class="inl">${esc(rangeText(x))}</small></span>
        <span class="bar8">${x.steps.map((s) => { const mn = Math.ceil(s.time / 60), f = Math.max(1, s.time) / total; return `<i${s.type === "WALKING" ? ' class="w"' : ""} style="flex:${f};background:${stepColor(s.type)}">${f > 0.12 && mn > 0 ? `<em>${mn}분</em>` : ""}</i>`; }).join("")}</span>
        <small>${esc(x.steps.filter((s) => s.type !== "WALKING").map((s) => label(s) + (s.stops[0] ? ` (${s.stops[0]})` : "")).join("  →  "))}</small>${(() => { const f = x.steps.find((s) => s.type === "TRAIN") || x.steps.find((s) => s.type === "BUS" || s.type === "SUBWAY"); return f && (f.live || f.sched != null) ? `<small class="live"${f.live ? ` data-w="${i}:${x.steps.indexOf(f)}"` : ""}>${esc((f.type === "TRAIN" ? f.vehicles[0] + " " : "") + waitText(f))}</small>` : ""; })()}${longWait(x) ? `<small class="warnline">⚠ ${esc(longWait(x))}</small>` : ""}</button>`;
    }).join("")}</div>`;
    if (enteredList !== dir.routes) { enteredList = dir.routes; staggerIn(root.querySelector(".list:last-of-type")); }
  }
  /** 나의 이동 지도에 남길 기록 (고른 시각이 있으면 그때 떠나는 것으로) */
  const tripNow = (r, at = r.leaveAt ?? r.t0 ?? Date.now()) => tripOf(r, dir.from.name, dir.to.name, at, at,
    // 찾아 두고 한참 뒤에 누르면 그때의 예상 시각은 맞지 않음
    r.leaveAt != null || Math.abs(at - (r.t0 ?? 0)) < 3 * 60_000 ? clocksOf(r) : null);
  /** 「이 경로로 이동」: 누를 때만 이 브라우저에 남김 */
  function tripHtml(r) {
    if (!tripsOpen(isAdmin())) return "";
    const was = MyTrips.find(tripNow(r), r.leaveAt != null, pressed.get(r));
    if (was) return `<div class="tripgo"><span class="grow"><b>나의 이동 지도에 남겼어요</b><small>이 브라우저에만 저장돼요</small></span><button class="pillbtn" ${act(() => go("mytrips", String(was.id)))}>지도 보기</button><button class="pillbtn" ${act(() => { MyTrips.remove(was.id); tripFull = false; draw(); })}>취소</button></div>`;
    if (gone(r) || r.late) return "";
    return `<div class="tripgo"><button class="btn" ${act(() => { const id = MyTrips.add(tripNow(r, r.leaveAt ?? Date.now())); tripFull = id == null; if (id != null) pressed.set(r, id); draw(); })}>이 경로로 이동</button><small class="grow">${tripFull ? "이 브라우저의 저장 공간이 없어 남기지 못했어요" : "누르면 나의 이동 지도에 남아요"}</small></div>`;
  }
  /** 지도에서 고르기: 지도를 누르면 그 자리에 점, 이름·주소를 받아 "이 위치로" */
  function drawPick(html) {
    const what = dir.editing === "from" ? "출발" : dir.editing === "via" ? "경유지" : "도착";
    root.innerHTML = html + `<div class="list"><div class="row"><span class="grow">지도를 눌러 ${what} 위치를 고르세요</span><button class="link" ${act(() => { picking = false; MapView.onTap(null); draw(); })}>검색으로</button></div></div>` +
      `<div class="map-slot"></div><div id="pickinfo" class="list"></div>`;
    ctx.useMap(root.querySelector(".map-slot"));
    const other = dir.editing === "to" ? dir.from : dir.to;
    if (!pickAt && other) MapView.view(other.lat, other.lng, 15);
    const paint = () => {
      MapView.lines([]);
      MapView.dots(pickAt ? [{ id: "pick", lat: pickAt[0], lng: pickAt[1], color: dir.editing === "from" ? "#2E9E5B" : dir.editing === "via" ? "#E08A00" : "#D7262E", ring: "#fff", r: 8, label: what, labelUp: true }] : []);
      const info = root.querySelector("#pickinfo");
      if (!info) return;
      info.innerHTML = pickAt ? `<div class="row"><span class="grow"><b>${esc(pickName?.name || "이름 찾는 중...")}</b><small>${esc(pickName?.address && pickName.address !== pickName.name ? pickName.address : "")}</small></span>` +
        `<button class="btn" ${act(() => { const pl = { name: pickName?.name || "지도에서 고른 곳", lat: pickAt[0], lng: pickAt[1], address: pickName?.address || null }; picking = false; MapView.onTap(null); use(pl); })}>이 위치로</button></div>` : "";
    };
    MapView.onTap((ll) => {
      if (!ll || !picking) return;
      pickAt = [+ll[0].toFixed(6), +ll[1].toFixed(6)]; pickName = null;
      const my = ++pickSeq;
      paint();
      // 주소(quick) 먼저, 이어서 건물·장소 이름까지 (app.js 고르기 카드와 같음, 2026-12-20)
      const ask = (quick) => getText("w/pub/where", { lat: pickAt[0].toFixed(6), lng: pickAt[1].toFixed(6), quick: quick ? 1 : null });
      let full = false;
      const take = (t, last) => {
        const w = JSON.parse(t) || {};
        if (my !== pickSeq || full) return;
        if (last) full = true;
        pickName = { name: w.name || w.road || w.parcel || "지도에서 고른 곳", address: w.road || w.parcel || null };
        paint();
        // 주소뿐인 자리가 휴게소·졸음쉼터면 그 이름으로 (app.js 고르기 카드와 같음)
        const at = pickName;
        if (last && addressOnly(at.name)) roadsideAt({ ...at, lat: pickAt[0], lng: pickAt[1] }).then((x) => { if (x && my === pickSeq && pickName === at) { pickName = { name: x.name, address: at.address }; paint(); } }).catch(() => {});
      };
      ask(true).then((t) => take(t, false)).catch(() => {})
        .then(() => ask(false)).then((t) => take(t, true))
        .catch(() => { if (my === pickSeq && !pickName) { pickName = { name: "지도에서 고른 곳", address: null }; paint(); } });
    });
    paint();
  }
  /** 출발·경유·도착 점 */
  const endDots = () => [{ id: "from", lat: dir.from.lat, lng: dir.from.lng, color: "#2E9E5B", ring: "#fff", r: 7, label: "출발" },
    ...dir.vias.map((v, i) => ({ id: "via" + i, lat: v.lat, lng: v.lng, color: "#E08A00", ring: "#fff", r: 6, label: "경유" + (dir.vias.length > 1 ? i + 1 : "") })),
    { id: "to", lat: dir.to.lat, lng: dir.to.lng, color: "#D7262E", ring: "#fff", r: 7, label: "도착" }];
  /** 가는 길의 사고·공사 (눌러서 펼침) */
  const eventsHtml = (list) => (!list?.length ? "" : (list.some(mayBlock) ? note("가는 길에 전면 통제 안내가 있어요. 아래에서 내용을 확인하고 출발하세요") : "") +
    `<details class="onway"><summary>가는 길에 ${esc(eventCount(list))}</summary>${list.map((x) => `<div class="step"><span class="grow">${esc([x.kind === "교통사고" ? "사고" : x.kind, x.detail].filter(Boolean).join(" · "))}<small>${esc([distText(x.at) + " 지점", x.road, x.msg, eventWhen(x)].filter(Boolean).join(" · "))}</small></span></div>`).join("")}${note("국가교통정보센터·경찰청 자료예요. 방향이 적혀 있지 않아 반대쪽 차로의 일이 섞일 수 있어요")}</details>`);
  /** 자동차·도보·자전거 결과 */
  function drawRide(html) {
    const o = dir.other[dir.mode], name = MODES.find(([k]) => k === dir.mode)[1];
    if (dir.mode === "car") html += `<div class="chips">${CAR_OPTS.map(([k, l]) => `<button class="chip two ${dir.carOpt === k ? "on" : ""}" aria-pressed="${dir.carOpt === k}" data-car="${k}" ${act(() => { if (dir.carOpt === k) return; dir.carOpt = k; const r = dir.other.cars?.[k]; if (r && !r.err) dir.other.car = r; else delete dir.other.car; draw(); })}>${carChip([k, l])}</button>`).join("")}</div>`;
    if (!o) { root.innerHTML = html + skeleton(3, "trips"); return; }
    if (o.none) {
      root.innerHTML = html + note(o.err ? "경로를 받지 못했어요. " + tryLater() : o.far ? `너무 멀어서 ${name} 경로는 찾지 않아요 (직선거리 ${RIDE_MAX_M[dir.mode] / 1000}km 까지)` : `${name} 경로를 찾지 못했어요` + (dir.mode === "car" ? "" : ". 자동차만 다닐 수 있는 다리나 도로로만 이어진 곳일 수 있어요"));
      return;
    }
    const forced = dir.mode === "car" && dir.carOpt === "notoll" && o.tollRoad ? note("유료도로를 안 지나고는 갈 수 없거나 아주 멀리 돌아야 해서, 유료 구간이 들어 있어요") : "";
    const extra = dir.mode === "car" ? (o.fare ? `통행료 약 ${won(o.fare.won)}${o.fare.more ? " + 다른 유료도로" : ""}` : o.tollRoad ? "유료도로 지나요" : o.tollRoad === false ? "통행료 없음" : "") : kindText(o, dir.mode);
    const sp = spanOf(dir.when, o.sec);
    const span = sp ? `<div class="span">${esc(spanText(sp.leave, sp.arrive, true))}</div>${sp.late ? note("지금 나가도 고른 시각보다 늦어요") : ""}${dir.mode === "car" && !o.near ? note("그때 길이 얼마나 막힐지는 알 수 없어요. 출퇴근 시간이면 더 일찍 나서세요") : ""}` : "";
    // 도보·자전거: 꺾는 길 (눌러서 펼침). 자동차는 아래에 바로 (앱 MapScreen.kt 도 같음)
    const ways = dir.mode === "car" ? [] : walkGuide(o.pts) || [];
    const turns = ways.length > 1 ? `<details class="lift"><summary>가는 길 ${ways.length}단계 보기</summary><ol>${ways.map((g) => `<li>${esc(guideText(g, distText))}</li>`).join("")}</ol></details>` : (o.guides || []).map((g) => `<div class="step"><span class="grow">${esc(g.type === 101 ? "도착" : g.guidance)}<small>${g.dist ? distText(g.dist) + " 가서" : ""}</small></span></div>`).join("");
    root.innerHTML = html + `<div class="map-slot"></div><div class="list"><div class="sum">${duration(Math.max(1, Math.ceil(o.sec / 60)))} · ${distText(o.m)}${extra ? " · " + extra : ""}</div>${span}${o.fare ? note("통행료는 한국도로공사 요금표의 승용차(1종) 정상 요금이에요. 경차·전기차·출퇴근·주말 할인과 할증은 넣지 않아 실제와 다를 수 있어요." + (o.fare.more ? " 터널·다리처럼 요금표에 없는 유료도로 요금은 따로 내요." : "")) : ""}${o.hwNote ? note(o.hwNote) : ""}${forced}${o.saved ? note(`지금 막히는 길을 피해 약 ${duration(Math.max(1, Math.round(o.saved / 60)))} 빠른 길로 골랐어요`) : ""}${eventsHtml(o.events)}${dir.mode === "car" ? "" : spanNote(o, dir.mode)}${turns}` +
      note(dir.mode === "car" ? (o.plain ? "국토지리정보원 도로중심선(공공 자료)으로 찾은 길이에요. 이 구간은 일방통행·회전 금지 자료가 없으니 표지판을 꼭 확인하세요" : "국토교통부 표준노드링크(공공 자료)로 찾은 자동차 길이에요. 일방통행·회전 금지는 지켜요. " + liveNote(o.live, o.at)) : `국토지리정보원 도로중심선·인도·자전거도로·육교(공공 자료)로 찾은 ${name} 길이에요. ${dir.mode === "walk" ? "인도 있는 길을" : "자전거도로를"} 먼저 골라요. 횡단보도·지하도 위치는 전국 자료가 모자라 나오지 않아요. ${dir.mode === "walk" ? "자동차 전용도로는 뺐지만 자료가 틀릴 수 있으니, 보행자 통행 금지 표지가 있으면 들어가지 마세요" : "자동차 전용도로는 뺐지만 자료가 틀릴 수 있으니, 자전거 통행 금지 표지를 꼭 확인하세요"}`) + `</div>`;
    ctx.useMap(root.querySelector(".map-slot"));
    MapView.lines([{ pts: o.pts, color: MODE_COLOR[dir.mode], width: 5, dash: dir.mode === "walk" }, ...(dir.mode === "car" ? [] : spanLines(o, dir.mode)), ...slowLines(o), ...(o.gaps || []).map((g) => GAP_LINE(g))]);
    MapView.dots([...(o.events || []).map((x, i) => ({ id: "ev" + i, lat: x.lat, lng: x.lng, color: mayBlock(x) || x.kind !== "공사" ? "#D7262E" : "#E08A00", ring: "#fff", r: 5 })), ...endDots()]);
    if (!keepView) MapView.fit([...o.pts, ...[dir.from, ...dir.vias, dir.to].map((x) => [x.lat, x.lng])]);
  }
  async function places() {
    const out = root.querySelector("#pl");
    if (!out) return;
    const q = dir.q.trim();
    if (!q) {
      const hw = [["집", HomeWork.home], ["회사", HomeWork.work], ["학교", HomeWork.school]];
      out.innerHTML = sectionHead("자주 가는 곳") + `<div class="list">${hw.map(([l, pl]) => `<button class="row" ${pl ? act(() => use(pl)) : ""}><b class="w3">${l}</b><span class="grow ${pl ? "" : "muted"}">${esc(pl?.name || `장소를 찾아 결과 줄의 ${l} 단추로 정해요`)}</span></button>`).join("")}</div>` +
        (Recent.places.items.length ? sectionHead("최근 목적지") + `<div class="list">${Recent.places.items.map((pl) => `<div class="row"><button class="grow plain" ${act(() => use(pl))}><b>${esc(pl.name)}</b><small>${esc(pl.address || "")}</small></button><button class="mini" aria-label="${esc(pl.name)} 최근 목적지에서 지우기" ${act(() => { Recent.removePlace(pl); places(); })}>✕</button></div>`).join("")}</div>` : "") + (tripsOpen(isAdmin()) ? `<div class="list"><button class="row" ${act(() => go("mytrips"))}>${icon("route", 18)}<span class="grow"><b>나의 이동 지도</b><small>대중교통으로 다닌 길을 지도에서 봐요</small></span></button></div>` : "");
      return;
    }
    if (q.length < 2) { out.innerHTML = note("두 글자 이상 입력해 주세요"); return; }
    const my = ++seq;
    out.innerHTML = note("찾는 중...");
    // 내 위치나 지도 가운데 가운데 고른 쪽에서 가까운 순 (searchbase.js, 2026-12-23 사용자)
    const got = await searchPlaces(q, askSpot()).catch(() => []);
    if (my !== seq || !alive) return;
    // 도착·경유는 정해 둔 출발에서 가까운 순. 줄마다 거리도 (이름이 같은 다른 도시의 곳을 고르지 않게)
    const spot = tripSpot(searchSpot(), baseMode(), dir.editing, dir.from, dir.to);
    const far = (pl) => (spot ? distText(meters(spot.lat, spot.lng, pl.lat, pl.lng)) : null);
    const r = sortPlaces(got, q, spot);
    r.failed = got.failed;
    out.innerHTML = baseHtml(() => draw()) + (spot && r.length ? `<p class="muted chipnote">${esc(spot.label || (spot.mine ? "내 위치" : "지도 가운데"))}에서 가까운 순</p>` : "") + `<div id="plsay"></div>` + (!r.length && r.failed ? note("장소 검색이 지금 잘 안 돼요. 잠시 뒤에 다시 눌러 주세요 (역·정류장 이름은 찾을 수 있어요)") : r.length ? `<div class="list">${r.map((pl) => `<div class="row"><button class="grow plain" ${act(() => use(pl))}><b>${esc(pl.name)}</b><small>${esc([far(pl), pl.address].filter(Boolean).join(" · "))}</small></button>
      ${pl.category ? `<small class="cat">${esc(pl.category)}</small>` : ""}<button class="mini" ${act((e, t) => { HomeWork.saveHome(pl); t.textContent = "집 ✓"; })}>집</button><button class="mini" ${act((e, t) => { HomeWork.saveWork(pl); t.textContent = "회사 ✓"; })}>회사</button><button class="mini" ${act((e, t) => { HomeWork.saveSchool(pl); t.textContent = "학교 ✓"; })}>학교</button></div>`).join("")}</div>` : note("찾는 장소가 없어요. " + TIP));
    // 영어 자판으로 친 한글이면 그 말로 찾게
    const ko = toKorean(q);
    if (ko) out.insertAdjacentHTML("afterbegin", `<div class="didyou">혹시 <button class="pillbtn" ${act(() => { dir.q = ko; draw(); })}>${esc(ko)}</button></div>`);
    // 한두 글자 틀린 이름이면 비슷한 역·정류장 이름 추천 (홈 검색과 같음)
    else if (weak(q, r.map((p) => p.name))) similarNames(q).then((l) => {
      const say = out.querySelector("#plsay");
      if (say && l.length && alive && my === seq) say.innerHTML = `<div class="didyou">혹시 ${l.map((w) => `<button class="pillbtn" ${act(() => { dir.q = w; draw(); })}>${esc(w)}</button>`).join("")} 을(를) 찾으세요?</div>`;
    }).catch(() => {});
  }
  /** 보고 있는 경로의 실시간을 새로 받아 기다림·걸리는 시간·도착 시각 글자만 바꿈 (펼친 것과 지도는 그대로) */
  let renewing = false;
  async function renewLive() {
    const r = dir.mode === "transit" && dir.picked != null && dir.routes?.[dir.picked];
    if (!r || renewing || r.leaveAt) return;
    renewing = true;
    const was = gone(r);
    try { await freshenLive(r, LIVE_DEPS); } finally { renewing = false; }
    if (alive && dir.routes?.[dir.picked] === r) { if (gone(r) !== was && dir.mode === "transit" && !dir.editing && !dir.whenOpen) draw(); else liveTexts(r); }
  }
  function liveTexts(r) {
    applyFares([r]);
    const set = (el, h) => { if (el.innerHTML !== h) el.innerHTML = h; };
    root.querySelectorAll("[data-t]").forEach((el) => {
      const [k, i] = el.dataset.t.split(":");
      set(el, k === "sum" ? sumHtml(r) : k === "span" ? spanHtml(r) : k === "basis" ? basisHtml(r) : k === "note" ? note(timeNote(r)) : k === "way" ? esc(wayText(r.steps[i])) : esc(rideClock(r, +i)));
    });
  }
  draw();
  // 못 받은 채로 다른 앱에 갔다 돌아오거나 인터넷이 다시 켜지면 다시 받음 (onReturn)
  const offReturn = onReturn(() => { if (alive && dir.status === "ERROR" && dir.routes && !dir.routes.length) { dir.routes = null; draw(); } });
  // 실시간 도착 문구는 화면을 다시 그리지 않고 30초마다 글자만 새로 (지난 만큼 줄이고, 오래되면 "n분 전 실시간 자료")
  // 보고 있는 경로의 첫 버스는 그때마다 새로 받음: 기점에 선 버스가 떠났는지·늦는지 (앱은 20초마다)
  const waitTimer = setInterval(async () => {
    if (alive && !document.hidden && dir.mode === "car" && !dir.editing) renewCar();
    if (!alive || document.hidden || !dir.routes) return;
    await renewLive();
    if (!alive || !dir.routes) return;
    root.querySelectorAll("small[data-w]").forEach((el) => {
      const [ri, si] = el.dataset.w.split(":").map(Number), st = dir.routes[ri]?.steps[si];
      if (st) { const t = waitText(st), c = st.live || st.sched != null ? "live" : ""; if (el.textContent !== t) el.textContent = t; if (el.className !== c) el.className = c; }
    });
  }, 30000);
  return () => { alive = false; clearInterval(waitTimer); clearTimeout(lateTimer); offLates?.(); offReturn(); MapView.onTap(null); };
}
