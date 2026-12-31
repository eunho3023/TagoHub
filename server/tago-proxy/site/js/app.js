// 틀: 주소(#…)로 화면 바꾸기(브라우저 뒤로 가기도 됨), 아래 탭, 넓은 화면은 왼쪽 목록 + 오른쪽 지도.
// 지도 탭은 없음: 홈에 지도가 바로 보임 (좁으면 홈 안, 넓으면 오른쪽)
import { MapView } from "./map.js";
import { thinDots } from "./mapdiff.js";
import { unfold, go, isWide, startFold, wideQ } from "./nav.js";
import { resetActs, icon, act, esc } from "./ui.js";
import { cachedText, subwayColor, getText, busColor, livePoll } from "./core.js";
import { hereStores, shopsHtml, GO_CARDS, cardName } from "./stores.js";
import { addrLine, roadOnly } from "./addrline.js";
import { stationsAt } from "./placestations.js";
import { trainStations, trainFrom } from "./trips.js";
import { liveInfo, waitOf, waitText } from "./liveinfo.js";
import { cardPlacesNear, CARD_NAMES, restNear, roadsideStop, addressOnly, tapSlack, cardDesc, telLinks } from "./amenity.js";
import { restAll, restCard } from "./roadlayers.js";
import { pickPlace, routeEngine } from "./places.js";
import { parseStations, stationsIn, pickSearchRow, stationPos } from "./stations.js";
import { applyTheme } from "./store.js";
import { stopsIn, stopRoutes, positions, route as routeInfo, shape as routeShape, klidBuses, klidCovers, inSeoulView, routeIdByNo, routeSums, headingTracker, onwardTracker, placeBus, routeTurns, declutterCaptions, LowFloor } from "./busdata.js";
/** 버스 정류장 아이콘 바탕색 (파란 둥근 네모, 폰 앱 정류장 아이콘과 같게) */
export const BUS_STOP_COLOR = "#2F7CF6";
import { trafficLayer } from "./topis.js";
import { ChipResults, SearchPins } from "./chips.js";
import { liveTracker, lineOf, project, follow, pointAt, noseAt, cornersBetween } from "./klidlive.js";
import { busCar, turnBy, norm360 } from "./vehicle3d.js";
import * as home from "./home.js";
import * as bus from "./bus.js";
import * as more from "./more.js";
import { Alight } from "./alight.js";
import * as subway from "./subway.js";
import * as air from "./air.js";
import { favsScreen } from "./favs.js";
import * as Edits from "./edits.js";
import * as Sync from "./sync.js";
import "./modes.js";
import { installBadges, refNote } from "./databadge.js";
import { installMarquee } from "./marquee.js";
installBadges();
installMarquee();
import { onboardSeen, showOnboarding } from "./onboard.js";
import { watchFresh, reopenIfNew } from "./fresh.js";

const TABS = [
  { id: "", label: "홈", icon: "home" },
  { id: "transit", label: "대중교통", icon: "bus" },
  { id: "navi", label: "길찾기", icon: "route" },
  { id: "settings", label: "설정", icon: "gear" },
];

/** 첫 화면에 필요 없는 화면은 열 때 받음 (2026-12-25 "웹 여는데 느려졌다"). 첫 화면이 뜬 뒤 한가할 때 미리 받아 두므로 보통은 바로 열림 */
const later = (load, name) => (root, p, ctx) => {
  let alive = true, done = null;
  load().then((m) => { if (alive) done = m[name](root, p, ctx) || null; }, async () => {
    // 배포로 옛 파일이 없어진 것이면 새 판으로 저절로 다시 엶 (주소가 그대로라 같은 화면이 열림)
    if (!alive || await reopenIfNew(() => alive) || !alive) return;
    root.innerHTML = `<p class="note">화면을 받지 못했어요. 인터넷 연결을 확인해 주세요.</p><button class="link pad" ${act(() => location.reload())}>다시 열기</button>`;
  });
  return () => { alive = false; done?.(); };
};
const FIX = () => import("./fixstops.js"), LOGIN = () => import("./login.js"), TRAINS = () => import("./traintimes.js"), COACH = () => import("./coachmap.js"), MYTRIPS = () => import("./mytripsui.js"), TRIPEDIT = () => import("./tripedit.js"), PHRASES = () => import("./phraseui.js");
const fixStopsScreen = later(FIX, "fixStopsScreen"), loginScreen = later(LOGIN, "loginScreen"), trainStation = later(TRAINS, "trainStation"), trainTrip = later(TRAINS, "trainTrip"), coachMap = later(COACH, "coachMap"), myTrips = later(MYTRIPS, "myTripsScreen"), phraseScreen = later(PHRASES, "phraseScreen"), tripEdit = later(TRIPEDIT, "tripEditScreen");

/** 화면 이름 → 그리는 함수 (root, params, ctx) → 정리 함수 */
const SCREENS = {
  "": home.render,
  transit: (root, p, ctx) => more.transit(root, p, ctx),
  map: bus.mapTab,
  navi: (root, p, ctx) => more.navi(root, p, ctx),
  settings: more.settings,
  notices: more.notices,
  stop: bus.stopScreen,
  stoptable: bus.stopTable,
  route: bus.routeScreen,
  subway: subway.stationScreen,
  subwaymap: subway.subwayMap,
  subwayline: subway.lineScreen,
  airport: air.airportScreen,
  report: more.reportScreen,
  // 예전 주소 #/fix/<노선 id>?kind=bus (노선 모양) · ?kind=stop (정류장 위치): 하나로 합친 지도 고치기로 (fixstops.js)
  fix: (root, p, ctx) => fixStopsScreen(root, p.kind === "stop" ? p : { ...p, route: p.id, id: undefined }, ctx),
  fixstops: fixStopsScreen,
  login: loginScreen,
  favs: favsScreen,
  trainstation: trainStation,
  traintrip: trainTrip,
  coachmap: coachMap,
  timefixes: more.timefixScreen,
  phrases: phraseScreen,
  mytrips: myTrips,
  tripedit: tripEdit,
};
/** 다른 모듈이 화면을 더함 (지하철·기차 등) */
export function addScreen(name, fn) { SCREENS[name] = fn; }

const app = document.getElementById("app");
const panel = document.getElementById("panel");
const side = document.getElementById("side");
const nav = document.getElementById("nav");
startFold();

/** 지금 주소: #/stop/ID?lat=… → {name, id, params} */
function parse() {
  const h = location.hash.replace(/^#\/?/, "");
  const [path, q] = h.split("?");
  const [name, ...rest] = path.split("/");
  return { name: name || "", id: rest.map(decodeURIComponent).join("/") || null, params: Object.fromEntries(new URLSearchParams(q || "")) };
}


let lastTab = "";
let cleanup = null;
let mapOwned = false;
let sideCleanup = null;
/** 오른쪽 지도가 한 정류장에 맞춘 지도(정류장 화면)인지 */
let sideFocused = false;

function drawNav() {
  // 이미 그 탭이면 해시가 그대로라 아무 일도 없었음: 홈에서 검색 결과를 보다가 「홈」을 눌러도 홈으로 안 돌아감 (2026-12-17) → 직접 다시 그림
  nav.innerHTML = TABS.map((t) => `<button class="nav-b ${t.id === lastTab ? "on" : ""}" ${t.id === lastTab ? 'aria-current="page"' : ""} ${act(() => {
    if (t.id === "") home.reset();
    const want = "#/" + t.id;
    if (location.hash === want || (t.id === "" && !location.hash)) show(); else location.hash = want;
  })}>
    <span class="pill">${icon(t.icon, 22)}</span><span>${t.label}</span></button>`).join("");
}

let lastScreen = null, scrInT = 0;
function show() {
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  resetActs();
  Alight.redraw();
  const { name, id, params } = parse();
  if (TABS.some((t) => t.id === name)) lastTab = name;
  drawNav();
  mapOwned = false;
  // 넓은 화면: 지도를 쓰지 않는 화면끼리 옮길 때(홈·대중교통·설정 …)는 오른쪽 지도를 그대로 둠.
  // 예전엔 탭마다 지우고 처음부터 다시 받아 그려 지도가 깜빡였음 (사용자 제보 2026-12-08)
  const focus = name === "stop" ? params : null;
  const keepSide = isWide() && !!sideCleanup && !sideFocused && !(focus && focus.lat);
  if (!keepSide) MapView.clear();
  panel.innerHTML = "";
  panel.scrollTop = 0;
  const ctx = {
    /** 이 화면이 지도를 씀: 넓으면 오른쪽 칸, 좁으면 [slot] 안 */
    useMap(slot) { mapOwned = true; if (sideCleanup) { stopSide(); MapView.clear(); } if (isWide()) MapView.mount(side); else if (slot) MapView.mount(slot); },
    wide: isWide(),
  };
  const fn = SCREENS[name] || SCREENS[""];
  try { cleanup = fn(panel, { id, ...params }, ctx) || null; } catch (e) { console.error(e); panel.innerHTML = `<p class="note">화면을 그리지 못했어요</p>`; }
  // 다른 화면으로 옮겼을 때만: 제목이 먼저, 내용이 뒤따라 떠오름 (사용법 안내 쪽 넘김처럼). 같은 화면을 다시 그릴 때는 그대로
  if (name !== lastScreen) {
    // 키보드·화면 읽기: 새 화면의 처음부터 읽게 (첫 화면과, 화면이 스스로 입력칸을 고른 때는 그대로)
    const title = panel.querySelector(".bar-title b")?.textContent;
    if (title) panel.setAttribute("aria-label", title); else panel.removeAttribute("aria-label");
    if (lastScreen !== null && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    lastScreen = name;
    if (!panel.classList.contains("homemap") && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      panel.classList.remove("scr-in"); void panel.offsetWidth; panel.classList.add("scr-in");
      clearTimeout(scrInT); scrInT = setTimeout(() => panel.classList.remove("scr-in"), 700);
    }
  }
  if (!mapOwned) {
    if (isWide()) { if (!keepSide) startSide(focus); }
    else { stopSide(); MapView.el.remove(); }
  }
}

// ── 넓은 화면 오른쪽: 화면이 지도를 쓰지 않으면 정류장 지도 ──
function stopSide() { if (sideCleanup) { sideCleanup(); sideCleanup = null; } side.querySelector(".side-card")?.remove(); }
function startSide(focus) {
  stopSide();
  MapView.mount(side);
  if (focus && focus.lat) MapView.view(+focus.lat, +focus.lng, 17);
  sideFocused = !!(focus && focus.lat);
  sideCleanup = stopsMap(side, focus && focus.lat ? { id: parse().id, lat: +focus.lat, lng: +focus.lng } : null);
}

// 지하철역 점 (data/files/subway_stations.tsv, 이 브라우저에 저장). 지도 고치기 중에만, 줌 12부터.
// 평소엔 그리지 않음: 역은 지도를 오른쪽 클릭(꾹 누르기)하면 주소 카드의 역 단추로 엶 (사용자 요청 2026-12-24)
const STATION_ZOOM = 12;
let stationsP = null;
const stationGroups = () => (stationsP ||= cachedText("data/files/subway_stations.tsv").then(parseStations).catch(() => { stationsP = null; return []; }));
/** 지금 지도 화면 안 정류장 (지도 탭과 같은 기준: 줌 15부터). 노선 화면이 함께 보여 줌 */
export async function nearbyMarks() {
  const b = MapView.bounds();
  if (!b) return { stops: [] };
  return { stops: MapView.zoom() < 15 ? [] : await stopsIn(b.s, b.w, b.n, b.e).catch(() => []) };
}
/** 역 카드에서 노선을 누르면: 역 찾기로 그 노선 역 번호를 찾아 역 화면 */
export async function openStation(g, line, still = () => true) {
  try {
    const row = pickSearchRow(await subway.searchStations(g.name), g.name, line);
    if (!still()) return false;   // 그사이 다른 화면으로 감
    // 여러 노선이 서는 역이면 역 화면 위에서 노선을 바꿀 수 있게 노선 목록도 넘김
    if (row) { go("subway", row.id, { name: row.name, line: row.line, lines: g.lines && g.lines.length > 1 ? g.lines.join("|") : null }); return true; }
  } catch (e) { /* 아래 */ }
  if (still()) alert("역 정보를 받지 못했어요. 잠시 뒤 다시 해 주세요.");
}
/** 정류장 지도: 확대하면 보이는 곳 정류장, 누르면 바로 정류장 화면(고치기 중엔 카드) (지도 위에 겹쳐 그림) */
/** 지도 버스 다시 받는 주기: 15초 (사용자 요청 2026-11-25, 5초였을 때 TAGO 버스 위치 하루 한도가 아침에 바닥남). 사이엔 새로고침 단추 */
const MAP_BUS_MS = 15000;
/** 초정밀 버스가 없는 지역: 이 확대부터 화면 안 정류장 노선마다 버스 위치를 물음, 노선은 가운데 정류장부터 이만큼 (한 번에 묻는 수) */
const VIEW_BUS_ZOOM = 14, VIEW_ROUTES = 40;
/** 화면 안 노선이 VIEW_ROUTES 보다 많으면 나머지를 이어서 묻기까지 */
const VIEW_MORE_MS = 3000;
/** 한 번 받은 버스를 새 답 없이 보여 두는 시간: 지도를 옮기거나 한 번 못 받아도 사라지지 않게 */
const BUS_KEEP_MS = 75000;
/** 노선 버스 위치를 다시 묻지 않는 시간 (지도를 옮길 때. 15초마다 새로 받는 것보다 짧게) */
const POS_MEMO_MS = 12000;
export function stopsMap(host, focus) {
  let stops = [], picked = focus, stations = [];
  let timer = null, alive = true;
  /**
   * 지도 버스 (입체 버스 모양, 15초마다·새로고침 단추): 정류장을 골랐으면 그 정류장 노선들의 버스(차량번호·저상까지),
   * 아니면 지도 범위 버스(초정밀 버스, 울산). 누르면 그 노선 화면 (정류장에서 노선 번호를 누른 것처럼)
   */
  let busDots = [], busSeq = 0;
  const heading = headingTracker(), onward = onwardTracker();
  // 초정밀 버스: 1분마다 오는 위치를 노선 선 따라 매초 앞으로 (klidlive.js). 노선 선은 처음 보일 때 한 번 받음 (한 번에 4개씩)
  const live = liveTracker(), liveLines = new Map(), lineWait = [], linePending = new Set();
  let lineBusy = 0;
  const lineKey = (g) => g.routeId || (g.no ? "no:" + g.city + ":" + g.no : null);
  const loadLine = async (g) => {
    const id = g.routeId || await routeIdByNo(g.city, g.no).catch(() => null);
    if (!id) return null;
    const r = await routeInfo(id, g.city).catch(() => null);
    if (!r || !r.stops || r.stops.length < 2) return null;
    const pts = await routeShape(id, g.city, r.stops, r.no).catch(() => null);
    return pts && pts.length >= 2 ? lineOf(pts) : null;
  };
  const pumpLines = () => {
    while (lineBusy < 4 && lineWait.length) {
      const g = lineWait.shift(), k = lineKey(g);
      lineBusy++;
      loadLine(g).then((l) => { liveLines.set(k, l); if (l && g.routeId && routes.has(g.routeId)) { place(g.routeId); showSoon(); } }, () => {}).finally(() => { linePending.delete(k); lineBusy--; if (alive) pumpLines(); });
    }
  };
  const lineGet = (g) => {
    const k = lineKey(g);
    if (!k) return null;
    if (!liveLines.has(k)) { liveLines.set(k, null); linePending.add(k); lineWait.push(g); pumpLines(); }
    return liveLines.get(k);
  };
  /** 지금 그릴 지도 버스 (초정밀 버스는 지금 자리로) */
  const shownBuses = () => {
    const now = Date.now();
    return busDots.flatMap((d) => {
      if (!d.live) return [d];
      const l = lineGet(d.live);
      // 막 보인 차는 노선 선을 받는 동안(4초까지) 숨김: 받은 자리에 그렸다가 선을 받으면 수백 m 뛰어 보였음
      if (!l && linePending.has(lineKey(d.live)) && (live.age(d.live.key, now) ?? 0) < 4000) return [];
      const p = live.pos(d.live.key, l, now);
      return [p ? { ...d, lat: p.lat, lng: p.lng, bus3d: { ...d.bus3d, dir: p.dir ?? d.bus3d.dir } } : d];
    });
  };
  /**
   * 노선 버스: 노선 id → {asked 물은 때, at 받은 때, live 버스가 있는지, items: [{d: 지도 점, x: 받은 위치, key}]}.
   * 지도를 옮겨도 버리지 않고 BUS_KEEP_MS 동안 둠. 화면 밖 버스도 함께 두어 지도를 끌면 바로 보임
   */
  const routes = new Map();
  /** 보일 노선: null 이면 노선 버스 없음(초정밀 지역·서울·멀리 봄), true 모두, Set 고른 정류장 노선만 */
  let viewCity, only = null, klidDots = [], showT = 0, moreT = 0, busStops = [];
  const stopsMemo = new Map(), stopsGot = new Map();
  // 한 번에 4개 노선씩만 받음: 버스 위치·도착 정보를 받는 것을 막지 않게
  let aimBusy = 0;
  const aimWait = [];
  const aimTurn = (job) => new Promise((ok, no) => {
    aimWait.push(() => job().then(ok, no).finally(() => { aimBusy--; aimNext(); }));
    aimNext();
  });
  const aimNext = () => { while (alive && aimBusy < 4 && aimWait.length) { aimBusy++; aimWait.shift()(); } };
  /** 노선 선 위에서 마지막으로 그린 거리 (차마다): 다음 자리까지 모퉁이를 따라가게 */
  const lineAt = new Map();
  /**
   * 노선 [id] 의 버스 자리와 볼 쪽을 정함: 노선 차례(busdata.js placeBus) → 노선 선을 받았으면 선 위로 옮기고 길 방향을 봄.
   * 정류장 자리(길가)에 정류장끼리 이은 방향으로 그려, 차가 길을 가로로 막고 서 있었음 (2026-12-31 사용자 "버스 도로에 맞게")
   */
  const place = (id) => {
    const r = routes.get(id);
    if (!r || !r.live) return;
    const list = stopsGot.get(id) || [], line = lineGet({ routeId: id, city: r.city });
    for (const { d, x, key } of r.items) {
      const p = placeBus(list, x, key, onward, (b) => heading(key, b.lat, b.lng)), at = [p.bus.lat, p.bus.lng];
      let to = at, dir = p.dir;
      if (line) {
        // 한동안 안 보던 차의 옛 자리에서는 잇지 않음
        const old = lineAt.get(key), was = old && Date.now() - old.t < BUS_KEEP_MS ? old.m : null;
        const m = was != null ? follow(line, at, p.dir, was) : project(line, at, p.dir);
        if (m != null) {
          const q = pointAt(line, m), nose = noseAt(line, m);
          // 선을 거꾸로 그린 노선이면 반대로
          const flip = nose != null && p.dir != null && Math.abs(turnBy(p.dir, nose)) > 120;
          dir = nose == null ? dir : flip ? norm360(nose + 180) : nose;
          to = [q.lat, q.lng];
          // 뒤로 조금 간 것(GPS 흔들림)은 길 방향을 따라 돌지 않게 back
          if (was != null && was !== m) { d.via = Math.abs(m - was) < 4000 ? cornersBetween(line, was, m) : null; d.back = m < was !== flip; }
          lineAt.set(key, { m, t: Date.now() });
        } else lineAt.delete(key);
      }
      d.lat = to[0]; d.lng = to[1]; d.bus3d.dir = dir;
    }
  };
  /** 지금 보일 버스: 초정밀 버스 + 노선 버스(화면과 그 둘레 절반까지) */
  const shownBy = new Map();
  const known = () => {
    if (!only) return klidDots;
    const now = Date.now(), b = MapView.bounds(), out = [], has = new Set(), low = LowFloor.on(), pick = only !== true;
    if (!b) return klidDots;
    // 같은 버스가 형제 노선(같은 번호, 다른 노선 id) 답에 함께 들어 있음: 한 대로. 앞서 보이던 노선 것을 이어서 (자리가 왔다 갔다 하지 않게)
    const cars = new Map(), rank = (id, o) => (now - routes.get(id).at < 30000 ? 4 : 0) + (shownBy.get(o.d.id) === id ? 2 : 0) + (lineAt.has(o.key) ? 1 : 0);
    const dy = (b.n - b.s) / 2, dx = (b.e - b.w) / 2;
    for (const [id, r] of routes) {
      if (!r.live || now - r.at > BUS_KEEP_MS || (pick && !only.has(id))) continue;
      for (const o of r.items) {
        const was = cars.get(o.d.id);
        if (was && rank(was.id, was.o) >= rank(id, o)) continue;
        cars.set(o.d.id, { id, o });
      }
    }
    for (const [car, { id, o }] of cars) {
      const { d, x } = o;
      shownBy.set(car, id);
      // 저상버스만 보기: 차 종류를 아는 지역만 거름 (모르는 지역은 그대로)
      if (low && x.kind && x.kind !== "저상") continue;
      if (!pick && (d.lat < b.s - dy || d.lat > b.n + dy || d.lng < b.w - dx || d.lng > b.e + dx)) continue;
      out.push(pick && picked?.id ? { ...d, go: { ...d.go, from: picked.id } } : d); has.add(id);
    }
    // 초정밀 자료가 조금만 오는 지역: 따로 물어 버스가 나온 노선은 그것만 (같은 버스가 두 번 보이지 않게)
    return [...(pick ? [] : klidDots.filter((k) => !has.has(k.go.id))), ...out];
  };
  const showSoon = () => { if (!showT) showT = setTimeout(() => { showT = 0; if (alive) { busDots = known(); draw(); } }, 120); };
  /** 노선 [list]([{id, city}]) 의 버스 위치를 물음. 노선마다 답이 오는 대로 그림. 못 받은 노선은 있던 버스를 그대로 둠 (전엔 못 받으면 "버스 없음"으로 보고 지웠음) */
  const askRoutes = async (list, urgent) => {
    const now = Date.now();
    for (const { id, city } of list) { const r = routes.get(id); if (r) r.asked = now; else routes.set(id, { asked: now, at: 0, live: false, items: [], city }); }
    const sums = await routeSums(list.map((c) => c.id)).catch(() => ({}));
    await Promise.all(list.map(async ({ id, city }) => {
      const got = await positions({ id, city }, urgent ? undefined : { background: true }).catch(() => null), r = routes.get(id);
      if (!alive || !r || !got || got.state !== "ok") return;
      const s = sums[id] || {};
      r.items = got.buses.filter((x) => x.lat != null && x.lng != null).map((x, i) => {
        const key = id + "|" + (x.vehicleNo || i);
        return { x, key, d: { car: busCar(id, s.no, x.vehicleNo), id: "vb:" + (x.vehicleNo && s.no ? city + "|" + s.no + "|" + x.vehicleNo : key), lat: x.lat, lng: x.lng, color: busColor(s.type), ring: "#fff", r: 8, slow: true,
          bus3d: { no: s.no || "버스", caption: [x.kind, x.vehicleNo].filter(Boolean).join(" · ") || null, dir: null }, go: { id, city, no: s.no, type: s.type } } };
      });
      r.at = Date.now(); r.live = r.items.length > 0;
      if (r.live && !stopsGot.has(id) && !stopsMemo.has(id)) stopsMemo.set(id, aimTurn(() => routeInfo(id, city)).then((v) => { if (v?.stops?.length) { stopsGot.set(id, v.stops); place(id); showSoon(); } else stopsMemo.delete(id); }, () => stopsMemo.delete(id)));
      place(id); showSoon();
    }));
  };
  const busTick = async () => {
    if (!alive) return true;
    clearTimeout(moreT);
    const my = ++busSeq, p0 = picked, b = MapView.bounds(), z = MapView.zoom(), off = () => my !== busSeq || !alive || picked !== p0;
    try {
      if (p0 && p0.name && p0.id) {
        const sums = (await stopRoutes(p0).catch(() => [])).filter((s) => s.id);
        if (off()) return true;
        only = new Set(sums.map((s) => s.id));
        busDots = known(); draw();
        const now = Date.now();
        await askRoutes(sums.map((s) => ({ id: s.id, city: s.city || p0.city })).filter((c) => now - (routes.get(c.id)?.asked || 0) > 4000), true);
      } else if (b && z >= 13) {
        const ks = await klidBuses(b).catch(() => null);
        if (off()) return true;
        if (ks) {
          for (const k of ks) live.update(k.key, { lat: k.lat, lng: k.lng, at: k.at || Date.now(), spd: k.spd, dir: k.dir });
          live.keep(new Set(ks.map((k) => k.key)));
          klidDots = ks.map((k) => ({ id: "kb:" + k.key, car: busCar(k.routeId, k.no, k.key.slice(k.key.indexOf(":") + 1)), lat: k.lat, lng: k.lng, color: busColor(k.type), ring: "#fff", r: 8,
            bus3d: { no: k.no || "버스", caption: null, dir: k.dir != null && k.dir >= 0 ? k.dir : heading(k.key, k.lat, k.lng) }, go: { id: k.routeId, city: k.city, no: k.no, type: k.type },
            live: { key: k.key, routeId: k.routeId, city: k.city, no: k.no } }));
        }
        // 초정밀 버스가 없는 지역(서울 빼고): 화면 안 정류장에 서는 노선마다 버스 위치. 줌 13에서는 이미 보이던 노선만 이어서
        const cla = (b.s + b.n) / 2, clo = (b.w + b.e) / 2, far = (s) => Math.hypot(s.lat - cla, s.lng - clo);
        const near = busStops.filter((s) => s.city && s.lat >= b.s && s.lat <= b.n && s.lng >= b.w && s.lng <= b.e).sort((x, y) => far(x) - far(y));
        // 줌 13은 정류장을 안 받아 지역을 모름: 앞서 알던 지역으로 (모르면 이웃 지역 네모에 걸려 양산 버스가 모두 사라졌음)
        if (near[0]) viewCity = near[0].city;
        only = klidCovers(b, viewCity) || inSeoulView(b) ? null : true;
        busDots = known(); draw();
        if (only) {
          const cands = new Map();
          // 지금 보이는 버스의 노선은 정류장이 화면 밖이어도. 경기 노선(GGB)은 위치 좌표를 주지 않아 지도에 못 그림: 묻지 않음
          for (const d of busDots) if (!d.live) cands.set(d.go.id, d.go.city);
          if (z >= VIEW_BUS_ZOOM) for (const s of near) for (const id of s.routes || []) if (!cands.has(id) && !id.startsWith("GGB")) cands.set(id, s.city);
          const { ask, left } = routeTurns([...cands].map(([id, city]) => ({ id, city })), routes, VIEW_ROUTES, POS_MEMO_MS);
          if (ask.length) await askRoutes(ask, false);
          if (left && !off()) moreT = setTimeout(() => { if (alive && !document.hidden) busTick(); }, VIEW_MORE_MS);
        }
        if (ks == null) return false;
      } else { only = null; klidDots = []; }
      for (const [id, r] of routes) if (Date.now() - r.asked > 600000) routes.delete(id);
      if (lineAt.size > 2000) lineAt.clear();
      if (shownBy.size > 2000) shownBy.clear();
    } catch (e) { return false; }
    if (off()) return true;
    busDots = known();
    draw();
    return true;
  };
  /** 서울 실시간 교통 점(돌발·교통량 지점)을 눌렀을 때 카드 내용 */
  let info = null, cardSeq = 0;
  /** 관리자: 정류장 카드에 붙는 "묶기·노선 고치기" (지도 고치기 중, fixstops.js) */
  let infoFix = "";
  /** 시설 카드의 출발·경유·도착 단추 { name, lat, lng } (앱 카드와 같게, 2026-12-30: 전에는 같은 자리를 꾹 눌러야 했음) */
  let infoGo = null;
  // 지도 고치기 중: 정류장·역·자전거·주차장·편의시설 점을 누르고 → 지도에서 새 자리를 누르면 옮김. 옮긴 것은 모았다가 "저장하기"로 한 번에.
  // (예전엔 점마다 "위치 고치기" 화면으로 가서 하나씩 저장하거나, "정류장 한꺼번에" 화면으로 따로 가야 했음)
  /** 옮겼지만 아직 저장 안 한 점: 키 → {kind, ids, orig, to, name} */
  const moves = new Map();
  /** 옮기려고 고른 점 {key, kind, ids, orig, name} */
  let moving = null, saving = false, editMsg = "";
  const movedAt = (key, lat, lng) => moves.get(key)?.to || [lat, lng];
  const pickMove = (key, kind, ids, lat, lng, name) => {
    if (!Edits.editing() || !ids.length) { moving = null; return; }
    moving = { key, kind, ids, orig: moves.get(key)?.orig || [lat, lng], name };
    editMsg = "";
  };
  const card = document.createElement("div");
  card.className = "side-card";
  host.appendChild(card);
  // 지도 고치기 중 표시 (설정에서 켬): 점을 누르면 카드에 위치 고치기, 끝내기
  const banner = document.createElement("div");
  banner.className = "editbanner";
  host.appendChild(banner);
  const drawBanner = () => {
    const on = Edits.editing();
    banner.style.display = on ? "flex" : "none";
    if (!on) { moves.clear(); moving = null; return; }
    const hint = saving ? "저장 중..." : editMsg ? editMsg : moving ? `「${moving.name || "고른 점"}」의 새 자리를 지도에서 누르세요`
      : moves.size ? `${moves.size}곳 옮김 · 저장하기를 눌러야 반영돼요` : "점을 누르고 지도에서 새 자리를 누르면 옮겨져요";
    banner.innerHTML = `<b>지도 고치기</b><span class="grow">${esc(hint)}</span>` +
      `<button class="btn" ${act(() => saveMoves())} ${saving || !moves.size ? "disabled" : ""}>저장하기${moves.size ? ` (${moves.size})` : ""}</button>` +
      `<button class="link" ${act(() => endEdit())}>끝내기</button>`;
  };
  async function saveMoves() {
    if (saving || !moves.size) return;
    saving = true; moving = null; drawBanner();
    let done = 0, err = "";
    for (const [key, m] of [...moves]) {
      try {
        const at = [+m.to[0].toFixed(6), +m.to[1].toFixed(6)];
        for (const id of m.ids) await Edits.save(m.kind, id, at);
        moves.delete(key); done++;
      } catch (e) { err = e.message || "저장하지 못했어요"; break; }
    }
    saving = false;
    editMsg = err ? (done ? `${done}곳 저장, ` : "") + err : `${done}곳 저장했어요. 웹과 폰 앱에 모두 보여요`;
    drawBanner(); draw(); load();
  }
  function endEdit() {
    if (moves.size && !confirm(`저장하지 않은 ${moves.size}곳이 있어요. 저장하지 않고 끝낼까요?`)) return;
    moves.clear(); moving = null; editMsg = "";
    Edits.setEditing(false);
    draw();
  }
  drawBanner();
  // 서울 실시간 교통 (켜기 버튼은 지도 오른쪽 위, 내 위치 아래): 확대하면 도로 소통 색, 돌발·교통량 지점 (topis.js). 아래 draw 를 만든 뒤에 만듦
  let traffic = null;
  let dotHandler = null;   // 점을 눌렀을 때 (분류 단추 목록에서 고른 곳도 같은 카드로, home.js → ChipResults.open)
  const draw = () => {
    MapView.flow(traffic ? traffic.flows() : []);
    MapView.lines([...moves.values()].map((m) => ({ pts: [m.orig, m.to], color: "#9aa3b2", width: 2, dash: true })));
    // 점이 빽빽하면(300개 넘게) 화면 22px 칸마다 하나만 (mapdiff.js thinDots): 확대·축소 때 지도가 점 수백 개를 다시 맞추느라 멈췄음.
    // 정류장을 먼저 (교통 점보다 앞에), 고른 정류장(이름표)은 늘 남김
    MapView.dots(thinDots(
      // 지하철역이 맨 앞 (솎을 때 남게): 노선 색 점(정류장보다 크게), 줌 14부터 노선 색 이름표 (흰 점·흰 이름표는 지도에 묻혀 안 보였음)
      [...declutterCaptions(shownBuses(), MapView.zoom(), MapView.metersPerPx()), ...stations.map((g, i) => { const k = "station:" + g.keys.join("|"), at0 = stationPos(g, Edits.stationFix), at = movedAt(k, at0[0], at0[1]); return { id: "sub:" + i, lat: at[0], lng: at[1], color: subwayColor(g.lines[0]), ring: moves.has(k) ? "#E08A00" : "#fff", r: 8, station: true, label: MapView.zoom() >= 14 ? g.name + "역" : null }; }),
      ...[...stops.filter((s) => !picked || s.id !== picked.id), ...(picked && picked.name ? [picked] : [])]
        // 고른 정류장은 앱처럼 아이콘 위에 이름
        .map((s) => { const on = picked && s.id === picked.id, at = movedAt("stop:" + s.id, s.lat, s.lng); return { id: s.id, lat: at[0], lng: at[1], color: on ? "#D7262E" : moves.has("stop:" + s.id) ? "#E08A00" : BUS_STOP_COLOR, ring: "#fff", r: on ? 11 : 8, bus: true, label: on ? s.name : null, labelUp: on }; }),
      ...(traffic ? traffic.dots() : []).map((d) => { const m = moves.get("place:" + d.id); return m ? { ...d, lat: m.to[0], lng: m.to[1], ring: "#E08A00" } : d; }),
      ...SearchPins.dots], MapView.metersPerPx()),
      dotHandler = (d) => {
        // 검색 결과 핀 (home.js 검색 결과 탭)
        if (d.id.startsWith("sp:")) { SearchPins.pick(d); return; }
        // 지도 버스: 그 노선 화면 (정류장에서 노선 번호를 누른 것처럼)
        if (d.go) {
          // 초정밀 버스 노선 id 가 우리 id 와 다른 지역(구미·양산)은 노선 번호로 찾음
          const open = (id) => { if (id) go("route", id, { from: d.go.from, city: d.go.city, no: d.go.no, type: d.go.type }); };
          if (d.go.id) open(d.go.id); else routeIdByNo(d.go.city, d.go.no).then(open);
          return;
        }
        cardSeq++; infoGo = null;
        // 돌발·공영자전거·주차장·편의시설·주유소·휴게소·CCTV 점은 카드 (topis.js card)
        if (d.id.startsWith("sub:")) {
          const g = stations[+d.id.slice(4)];
          if (!g) return;
          // 역도 정류장처럼 누르면 바로 역 화면 (사용자 요청 2026-11-30: 노선 단추를 한 번 더 누르지 않게, 첫 노선 → 화면 위에서 노선 바꾸기).
          // 지도 고치기 중에는 예전처럼 카드(옮기기)
          if (!Edits.editing()) { openStation(g, g.lines[0]); return; }
          picked = null;
          info = `<div><b>${esc(g.name)}역</b><small>${esc(g.lines.join(" · "))}</small></div><div class="flexrow" style="flex-wrap:wrap">${g.lines.map((l) =>
            `<button class="btn" ${act(() => openStation(g, l))}>${esc(l)}</button>`).join("")}</div>`;
          infoFix = "";
          pickMove("station:" + g.keys.join("|"), "station", g.keys, d.lat, d.lng, g.name + "역");
          drawBanner(); draw();
          return;
        }
        // 열차는 대중교통 › 기차 탭에서 크게 (사용자 요청 2026-12-08)
        if (d.id.startsWith("tr:") && traffic && traffic.openTrain(d.id)) return;
        if (/^(acc|ev|bu|jm|sl|rk|sg|dam|rv|fy|wr|bike|park|pl|cctv|rest|gas|st|bd|tr):/.test(d.id)) {
          picked = null;
          // 늦게 채워지는 카드(휴게소 상세)는 그사이 다른 점을 눌렀으면 버림
          const asked = cardSeq;
          info = traffic && traffic.card(d.id, (h) => { if (info != null && asked === cardSeq) { info = h; draw(); } });
          infoFix = "";
          if (info && !Edits.editing() && GO_CARDS.test(d.id)) infoGo = { name: cardName(info), lat: d.lat, lng: d.lng };
          if (/^(bike|park|pl):/.test(d.id)) pickMove("place:" + d.id, "place", [d.id], d.lat, d.lng, (info && /<b>([^<]*)<\/b>/.exec(info)?.[1]) || "");
          else moving = null;
          drawBanner(); draw();
          return;
        }
        info = null;
        picked = stops.find((s) => s.id === d.id) || picked;
        // 정류장을 누르면 바로 정류장 화면 (사용자 요청 2026-11-30: 카드의 "도착 정보" 단추를 한 번 더 누르지 않게).
        // 지도 고치기 중에는 예전처럼 카드(옮기기·묶기)
        if (picked && !Edits.editing()) { const s0 = picked; go("stop", s0.id, { lat: s0.lat, lng: s0.lng }); return; }
        // 지도 고치기 중 정류장은 하나로 합친 고치기 화면으로 (옮기기·묶기·노선 모양이 한 곳에, 2026-11-30)
        if (picked) { const s0 = picked; go("fixstops", s0.id, { lat: s0.lat, lng: s0.lng }); return; }
        if (picked) pickMove("stop:" + picked.id, "stop", [picked.id], picked.lat, picked.lng, picked.name);
        busPoll?.now();
        drawBanner(); draw();
      },
    );
    // 옮긴 점을 다시 고르면 되돌리기
    const undo = moving && moves.has(moving.key) ? `<button class="link" ${act(() => { moves.delete(moving.key); moving = null; drawBanner(); draw(); })}>옮긴 것 되돌리기</button>` : "";
    if (info) {
      card.style.display = "flex";
      const goHtml = infoGo ? `<div class="cardgo">${[["from", "출발"], ["via", "경유"], ["to", "도착"]].map(([k, t]) =>
        `<button class="btn" aria-label="${esc(infoGo.name)} ${t}${t === "경유" ? "지로" : "으로"}" ${act(() => { const g = infoGo; card.style.display = "none"; if (g) pickPlace(k, { ...g, address: null }); })}>${t}</button>`).join("")}</div>` : "";
      card.innerHTML = (goHtml && /<\/div>\s*$/.test(info) ? info.replace(/<\/div>\s*$/, goHtml + "</div>") : info + goHtml) + infoFix + undo;
    } else {
      // 고른 정류장 카드(이름 + "버스 새로고침")는 넓은 화면에서 옆 정류장 화면과 겹쳐 지움 (사용자 요청 2026-11-30). 새로고침은 정류장 화면에
      card.style.display = "none";
    }
  };
  const load = () => {
    clearTimeout(timer);
    // 가지고 있던 버스는 기다리지 않고 바로 (지도를 줄였을 때 새로 들어온 곳이 답이 올 때까지 비어 있었음)
    if (alive && only && MapView.zoom() >= 13) { busDots = known(); draw(); }
    timer = setTimeout(async () => {
      const b = MapView.bounds();
      if (!b || !alive) return;
      const z = MapView.zoom();
      [busStops, stations] = await Promise.all([
        z < VIEW_BUS_ZOOM ? [] : stopsIn(b.s, b.w, b.n, b.e, z < 15 ? 2000 : undefined).catch(() => busStops),
        !Edits.editing() || z < STATION_ZOOM ? [] : stationGroups().then((gs) => stationsIn(gs, b.s, b.w, b.n, b.e)),
      ]);
      // 줌 14는 버스를 찾는 데만 쓰고 정류장 점은 15부터
      stops = z < 15 ? [] : busStops;
      if (focus && !picked?.name) picked = stops.find((s) => s.id === focus.id) || picked;
      if (alive) draw();
      // 지도를 옮기면 지도 범위 버스도 바로 (정류장 노선 버스는 15초마다 그대로).
      // 앞 화면 것을 받는 중이어도 기다리지 않고 새로 시작 (앞 것은 busSeq 로 버려짐: 전엔 앞 화면 노선 40개 답을 다 기다려 4초 넘게 늦었음)
      if (alive && !picked?.name) busTick();
    }, 300);
  };
  let busPoll = null;
  traffic = trafficLayer(() => { if (alive) draw(); });
  // 목록에서 고른 곳: 목록은 지금 화면 안 곳이라 지도는 그대로 두고 그 점의 카드만 (지도를 옮기면 목록 순서가 바뀜)
  const offPins = SearchPins.on(() => { if (alive) draw(); });
  ChipResults.open = (x) => { if (alive && dotHandler) dotHandler({ id: x.id, lat: x.lat, lng: x.lng }); };
  const off = MapView.onIdle(load);
  // 누가 정류장 위치를 고치면 바로 다시 (지도는 그대로)
  const offEdit = Edits.onChange(() => { drawBanner(); load(); });
  MapView.onTap((ll) => {
    // 지도 고치기 중 점을 골랐으면 누른 자리로 옮김 (저장은 "저장하기"로 한 번에)
    if (Edits.editing() && moving && ll && !saving) {
      moves.set(moving.key, { kind: moving.kind, ids: moving.ids, orig: moving.orig, to: ll, name: moving.name });
      editMsg = `「${moving.name || "고른 점"}」을(를) 옮겼어요`;
      moving = null; picked = null; info = null;
      drawBanner(); draw();
      return;
    }
    // 정류장을 골라 두었을 때만 화면 버스를 새로 받음 (그 정류장 노선 버스는 그대로 두고 나머지가 더해짐).
    // 예전엔 빈 곳을 누를 때마다 버스를 모두 지웠다가 다시 받아서, 클릭할 때마다 버스가 사라졌다 나타났음 (2026-12-20)
    const hadStop = !!picked?.name;
    picked = null; info = null; moving = null;
    if (hadStop) { only = true; busDots = known(); busPoll?.now(); }
    drawBanner(); draw();
  });
  MapView.ready.then(() => { load(); if (alive) busPoll = livePoll(busTick, MAP_BUS_MS); });
  // 초정밀 버스가 보이면 1초마다 다시 그림 (움직이는 자리)
  const liveTimer = setInterval(() => { if (alive && !document.hidden && busDots.some((d) => d.live)) draw(); }, 1000);
  return () => { alive = false; clearTimeout(moreT); clearTimeout(showT); offPins(); clearInterval(liveTimer); busPoll?.stop(); off(); offEdit(); card.remove(); banner.remove(); traffic.destroy(); MapView.lines([]); };
}

/** 주소 카드에 처음 보이는 지번 수 */
const LOTS_SHOWN = 15;
// ── 지도 오른쪽 클릭(PC)·꾹 누르기(폰·태블릿): 그 자리를 출발·경유·도착으로 (모든 지도 화면) ──
const pickCard = document.createElement("div");
pickCard.className = "side-card pick-card";
pickCard.style.zIndex = "650";
for (const ev of ["pointerdown", "mousedown", "touchstart", "dblclick", "contextmenu", "click"]) pickCard.addEventListener(ev, (e) => e.stopPropagation());
let pickSeq = 0;
/** 고른 자리의 주소: 주소만(빠름)과 건물 이름까지(조금 늦음)를 함께 물음. 누르기 시작할 때 미리 물은 것이 있으면 그것을 씀 */
let asked = null;
function askWhere(lat, lng) {
  if (asked && Date.now() - asked.at < 5000 && Math.hypot((asked.lat - lat) * 110540, (asked.lng - lng) * 88000) < 4) return asked;
  const ask = (quick) => getText("w/pub/where", { lat: lat.toFixed(6), lng: lng.toFixed(6), quick: quick ? 1 : null });
  asked = { lat, lng, at: Date.now(), quick: ask(true), full: ask(false) };
  asked.quick.catch(() => {}); asked.full.catch(() => {});
  return asked;
}
/** [known]: 검색 결과에서 고른 곳 {name, address} — 이름은 그대로 두고 주소·입주 시설·가까운 역만 채움 */
export function placeCard(ll, known = null) {
  const my = ++pickSeq;
  const place = { name: known?.name || "지도에서 고른 곳", lat: +ll[0].toFixed(6), lng: +ll[1].toFixed(6), address: known?.address || null };
  // 이름·주소 (브이월드, 서버 /w/pub/where): 받는 대로 카드에 채움. 고르기 전에 못 받으면 "지도에서 고른 곳"
  let named = !!known;   // 브이월드가 장소 이름을 줬는지 (아니면 이름 자리에 주소). 검색에서 고른 곳은 처음부터 이름이 있음
  let lot = null, zip = null;   // 지번 주소·우편번호: 카카오·네이버 지도처럼 도로명 아래 "(지번) … · (우) …" (2026-12-20 사용자)
  // 주소(quick)를 먼저 받아 카드에 띄우고, 건물·장소 이름까지 찾은 답이 오면 바꿈 (2026-12-20 "주소가 늦게 뜬다", 2026-12-23 둘을 함께 물음)
  const ask = askWhere(place.lat, place.lng);
  let full = false, lots = null, moreLots = false;
  const take = (t, last) => {
    const w = JSON.parse(t) || {};
    if (full) return;
    if (last) full = true;
    lot = w.parcel || null; zip = w.zip || null; lots = Array.isArray(w.lots) && w.lots.length > 1 ? w.lots : null;
    if (known) { place.address = place.address || w.road || w.parcel || null; named = true; return; }
    // 이름이 "둔산로 100 (둔산동)"처럼 주소뿐이면 이름으로 치지 않음
    if (w.name) { place.name = w.name; named = !(w.road && w.name.startsWith(w.road)); } else if (w.road || w.parcel) place.name = w.road || w.parcel;
    place.address = w.road || w.parcel || null;
  };
  const quickly = ask.quick.then((t) => take(t, false)).catch(() => {});
  const naming = ask.full.then((t) => take(t, true)).catch(() => {});
  // 누른 자리가 건물이면 그 안에 입주한 곳(가게·학원·병원 등)을 층별로 (상가정보, 2026-12-16). 펼침 상자라 카드는 그대로 작게
  // 학원·유치원도 들어 있어 "가게" 대신 "입주"로 씀 (2026-12-17 사용자)
  let here = null;
  const shops = hereStores(place.lat, place.lng).then((r) => { here = r; });
  // 둘레 전동휠체어 충전기·자동차 정비소 (레이어 대신 카드에, amenity.js CARD_KINDS, 2026-12-20 사용자)
  let near = [];
  const slack = tapSlack(MapView.metersPerPx());
  const nearby = cardPlacesNear(place.lat, place.lng).then((v) => { near = v; }).catch(() => {});
  // 이동지원센터면 장애인콜택시 대기 건수도 (좌표는 안 보내고 전국 것을 받아 여기서 고름, 2026-12-27)
  nearby.then(async () => {
    const c = near.filter((x) => x.kind === "mobility");
    if (!c.length) return;
    const list = (await liveInfo("calltaxi"))?.list;
    c.forEach((x) => { x.wait = waitOf(list, x, x.lines.join(" ")); });
    if (c.some((x) => x.wait)) fill();
  });
  // 휴게소면 주유 가격·편의시설·대표 메뉴 (휴게소 층의 카드와 같은 내용, 2026-12-22 사용자)
  let rest = null, restHtml = "";
  const resting = naming.then(restAll).then((all) => {
    rest = restNear(all, place.lat, place.lng, place.name);
    if (rest) restHtml = restCard(rest, (h) => { restHtml = h; fill(); });
  }).catch(() => {});
  // 고른 곳이 역이면 기차 시간표·지하철 노선으로 가는 단추 (2026-12-23 사용자)
  let trainsAt = [], subsAt = [];
  const stationing = Promise.all([trainStations().catch(() => []), stationGroups()]).then(([tr, su]) => {
    const find = () => {
      trainsAt = stationsAt(tr, place.lat, place.lng, place.name, { near: 250, far: 700, max: 1, slack });
      subsAt = stationsAt(su, place.lat, place.lng, place.name, { slack });
    };
    find(); fill();
    return naming.then(find);
  }).catch(() => {});
  const fill = () => {
    if (my !== pickSeq) return;
    // 상가정보 가게 + 상가정보에 없는 그 주소의 기관·시설 (교육청·어린이집·은행 지점, 2026-12-17)
    const list = here && !here.none ? [...(here.at || []).map((x) => ({ ...x, at: true })), ...(here.places || [])] : [];
    // 건물 안을 눌렀으면 건물 도로명주소로: 한 건물이 지번 여러 개에 걸쳐 있어도(대형 건물·단지) 어디를 누르든 같은 주소·같은 목록 (2026-12-17 사용자)
    if (!known && here && !here.none && here.address) {
      place.address = here.address;
      if (here.building) place.name = here.building; else if (!named) place.name = here.address;
    }
    // 주소뿐인 자리가 졸음쉼터면 쉼터 이름을 제목으로 (2026-12-24 사용자 "졸음쉼터인데 주소만 나와")
    // 브이월드는 건물이 없는 자리면 지번 주소를 이름으로도 줌
    const stopBy = !lots && !rest ? near.find((x) => x.kind === "drowsy" && x.m <= 150) : null;
    const nap = stopBy && (!named || [place.address, lot, stopBy.name].includes(place.name)) ? stopBy : null;
    if (nap) place.name = nap.name;
    // 휴게소도 (브이월드는 휴게소 넷 중 셋을 주소로만 줌, 2026-12-25)
    if (rest && addressOnly(place.name) && roadsideStop([rest], place)) place.name = rest.name;
    const title = list.length ? `${here.building ? here.building + " " : "이 건물 "}입주 ${list.length}곳` : "";
    // 도로명 · (지번) · (우) 를 한 줄로 (예전엔 도로명 줄과 지번 줄이 따로, 2026-12-20 사용자)
    const line = lots ? "" : addrLine(place.name, place.address, lot, zip);
    // 지번이 여러 개인 주소: 도로명주소를 제목으로, 지번을 한 줄씩 (2026-12-23 사용자 사진처럼)
    const road = lots && roadOnly(place.address), bname = lots && place.name !== place.address && roadOnly(place.name) !== road ? place.name : "";
    const tag = (t, v) => `<span class="lotrow"><i>${t}</i>${esc(v)}</span>`;
    const lotHtml = !lots ? "" : `${bname ? `<small>${esc(bname)}</small>` : ""}<div class="lots">${(moreLots ? lots : lots.slice(0, LOTS_SHOWN)).map((v) => tag("지번", v)).join("")}` +
      `${!moreLots && lots.length > LOTS_SHOWN ? `<button class="link" data-k="lots">지번 ${lots.length - LOTS_SHOWN}개 더 보기</button>` : ""}${zip ? tag("우", zip) : ""}</div>`;
    const away = (m) => (m >= 15 ? ` <i>${m}m</i>` : "");
    const stHtml = (trainsAt.length || subsAt.length ? `<div class="pickst">` : "") +
      trainsAt.map(({ x, m }) => `<div><small class="lot near">기차역 · ${esc(x.name)}${away(m)}</small><button class="pillbtn" data-train="${esc(x.name)}">기차 시간표</button></div>`).join("") +
      subsAt.map(({ x, m }, i) => `<div><small class="lot near">지하철역 · ${esc(x.name)}${away(m)}</small>${x.lines.map((l, k) => `<button class="pillbtn" style="border-color:${subwayColor(l)};color:${subwayColor(l)}" data-sub="${i}:${k}">${esc(l)}</button>`).join("")}</div>`).join("") +
      (trainsAt.length || subsAt.length ? `</div>` : "");
    // 설명(자리·시간·요금·전화, 전화는 누르면 걸림). 15m 넘으면 거리
    const nearHtml = near.map((x) => x === nap && !cardDesc(x) ? "" : `<small class="lot near">${esc(CARD_NAMES[x.kind] || x.kind)} · ${esc(x.name)}${x.m >= 15 ? ` <i>${x.m}m</i>` : ""}${cardDesc(x) ? " · " + telLinks(esc(cardDesc(x))) : ""}${x.wait ? ` · <b class="wk">${esc(waitText(x.wait))}</b>` : ""}</small>`).join("");
    pickCard.innerHTML = `<div class="pickbody"><b>${esc(road || place.name)}</b>${line ? `<small>${esc(line)}</small>` : ""}${lotHtml}${stHtml}` +
      (rest ? `<div class="restin">${restHtml}</div>` : "") + nearHtml + (near.length ? `<small class="lot near">${refNote("")}</small>` : "") + `${shopsHtml(list, title)}</div>` +
      `<button class="btn" data-k="from">출발</button><button class="btn" data-k="via">경유</button><button class="btn" data-k="to">도착</button><button class="link" data-k="x">닫기</button>`;
    pickCard.querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => {
      const k = b.dataset.k;
      if (k === "lots") { moreLots = true; fill(); return; }
      if (!k && !b.dataset.train && !b.dataset.sub) return;
      pickCard.style.display = "none";
      if (b.dataset.train) { trainFrom(b.dataset.train); return; }
      if (b.dataset.sub) { const [i, n] = b.dataset.sub.split(":"), g = subsAt[+i]?.x; if (g) openStation(g, g.lines[+n]); return; }
      if (k === "x") return;
      await Promise.race([naming, new Promise((r) => setTimeout(r, 1500))]);
      pickPlace(k, { ...place });
    }));
  };
  MapView.el.appendChild(pickCard);
  pickCard.style.display = "flex";
  fill();
  quickly.then(fill);
  naming.then(fill);
  shops.then(fill);
  nearby.then(fill);
  resting.then(fill);
  stationing.then(fill);
}
MapView.onContext((ll) => placeCard(ll), (ll) => askWhere(+ll[0].toFixed(6), +ll[1].toFixed(6)));
// 다른 화면으로 가면 고르기 카드는 닫음
window.addEventListener("hashchange", () => { pickSeq++; pickCard.style.display = "none"; });

window.addEventListener("hashchange", unfold);
window.addEventListener("hashchange", show);
wideQ.addEventListener("change", show);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
applyTheme();
Sync.start();
show();
document.getElementById("splash")?.remove();
// 나중에 받는 파일은 첫 화면이 다 뜬 뒤 한가할 때 하나씩 미리 (배포로 옛 파일이 없어지기 전에 받아 두는 뜻도 있음)
setTimeout(async () => { for (const load of [routeEngine, TRAINS, LOGIN, FIX, COACH, MYTRIPS, TRIPEDIT, PHRASES]) await load().catch(() => {}); }, 5000);
watchFresh();
// 처음 연 사람에게 사용법 (홈으로 열었을 때만: 공유받은 정류장·노선 주소로 바로 들어온 사람은 그 화면부터)
if (!onboardSeen() && /^#?\/?(home)?$/.test(location.hash)) showOnboarding();
// 열자마자 내 위치로 (정류장·노선 같은 화면 주소로 열었으면 위치 점만 켜고 지도는 그대로)
MapView.autoLocate(/^#?\/?(map)?\/?$/.test(location.hash) || location.hash === "#/home");
