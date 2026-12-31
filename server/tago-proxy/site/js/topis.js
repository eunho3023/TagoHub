// 서울 실시간 교통 (서울시 교통정보 TOPIS): 지도 위 도로 소통 색, 돌발(사고·공사), 공영자전거 대여소(빌릴 수 있는 대수, 서울 밖도: 대전 타슈·세종 어울링·창원 누비자 등),
// 더 확대하면 주차장(전국주차장정보표준데이터, parking.js), 화장실·전동휠체어 충전기·졸음쉼터·교통약자 이동지원센터·환승센터(amenity.js).
// 도로 링크 모양은 seoul/links.json (pipeline/build_seoul_links.py), 실시간 값은 서버 /w/topis/… (src/seoultraffic.js)
import { getJson, getText, esc, onReturn, cachedText, meters, scheduleDay, addDays, seoulNow } from "./core.js";
import { adjacency, placeTrains, advanceTrain, followTrack, routeAhead, sideOf, trainDir } from "./trainpos.js";
import { clockKST, dayBefore, railPositions, slidePath, coupleTrains, coupledText, coupledGroups, joinText, isExtra, railColor, metroData, metroPositions, metroLinesIn } from "./railtrains.js";
import { rail, railNow, loadRail, onRail, putLate, clearLate, lateFrom, canReset, lateForAll, lateError, avgName } from "./trainlate.js";
import { placeFix } from "./edits.js";
import { pickTrain, trainCardHtml } from "./trainpick.js";
import { MapView } from "./map.js";
import { act } from "./ui.js";
import { coachNet, coachesNow, coachDir, coachInfo, coachMark, coachOff, coachCarOf, thin } from "./coachall.js";
import { go, leftCover, unfold } from "./nav.js";
import { metroCar, railCar } from "./vehicle3d.js";
import { decodePolyline } from "./busdata.js";
import { EXFLOW_ZOOM, EXFLOW_COLORS, exflowStatic, exflowNow, flowSegments, exLinks, flowFresh, freshHighway, linkSegments, linkSpeed, highwayGrade, ROADFLOW_ZOOM, roadGrade, ROAD_BRIDGE, roadTilesIn, roadTileIndex, roadTileLinks, roadTileNow, TOWNFLOW_ZOOM, TOWN_T, TOWN_TILES_MAX, townParent, townTileIndex, townTileLinks, townTileNow } from "./exflow.js";
import { BIKE_ZOOM, bikeDots } from "./bikes.js";
import { dataBadge, liveKind, layerNote, dropMs, refNote } from "./databadge.js";
import { copyOf, dropCopies, eventMs, eventOn, eventWhen } from "./eventtime.js";
import { PARKING_ZOOM, parkingDots, parkingIn, parkingLines, parkingRef } from "./parking.js";
import { PLACE_KINDS, PLACE_NAMES, CARD_ONLY, placeDots, placesIn, placeRef } from "./amenity.js";
import { CHIP_KEYS, chipsHtml, chipZoom, chipName, ChipResults, CHIP_LIST_MAX, CHIP_LABEL_MAX } from "./chips.js";
import { STORE_KINDS, STORE_ZOOM, storesAt, storeDots, storeCard } from "./stores.js";
import { parseWarn, warnColor, warnLines } from "./warn.js";
import { intersections as sigAll, loadPlan, planLines, SIGNAL_REGIONS } from "./sigplan.js";
import { EXROAD_ZOOM, incidents, jams, spots, burstLines, jamLines, signalCard } from "./road.js";
import { CCTV_ZOOM, cctvAll, cctvDots, cctvCard, REST_ZOOM, restAll, restDots, restCard, GAS_ZOOM, gasIn, gasDots, gasCard } from "./roadlayers.js";

const SEOUL = { s: 37.41, n: 37.72, w: 126.76, e: 127.19 };
const SAVE = "tagohub.traffic";   // 예전: 모두 한꺼번에 켜고 끄기 ("1")
const LAYERS = "tagohub.layers";   // 지금: 레이어마다 {traffic, bike, park, pl:종류…}
/** 레이어 고르기 목록 [열쇠, 이름, 설명] */
export const LAYER_LIST = [["traffic", "실시간 교통", "서울 도로 소통·돌발"],
  ["event", "공사·사고·통제", "전국 도로 (국가교통정보센터) + 시내 도로 (경찰청·지자체 UTIC) · 주황 공사 · 빨강 사고·통제·재난"],
  ["burst", "고속도로 돌발", "한국도로공사 문자 정보 (사고·작업·통제, 2분마다) · 빨강 점을 누르면 내용"],
  ["jam", "고속도로 정체 구간", "지금 막히는 구간과 속도 (한국도로공사, 2분마다) · 주황 점"],
  ["risk", "도로 위험 예보", "비·눈이 올 때 급커브·급경사·결빙·침수 등 조심할 구간 (도시교통정보센터 UTIC, 매시) · 노랑 경미 · 주황 주의 · 빨강 위험"],
  ["signal", "신호등", "서울·울산은 지금 신호와 남은 시간 · 인천·대구는 오늘 신호 계획 (경찰청 UTIC, 실시간 아님)"],
  ["dam", "댐 방류", "전국 댐 (한강홍수통제소, 10분마다) · 진한 파랑 많이 · 파랑 방류 중 · 회색 멈춤"],
  ["warn", "기상특보", "시·도·바다 구역마다 (기상청, 5분마다) · 빨강 경보 · 주황 주의보 · 회색 예비특보"],
  ["ferry", "여객선 통제", "오늘 출항편이 있는 항구 (한국해양교통안전공단) · 빨강 통제(기상 등) · 주황 운항 안 함(검사·정비 등)만 · 초록 정상"],
  ["river", "하천 수위", "홍수 기준 수위 대비 (한강홍수통제소, 10분마다) · 노랑 관심 · 주황 주의 · 빨강 경보 · 보라 심각"],
  // 국도·지방도도 같은 레이어로 (2026-12-21 사용자 "국도나 지방도 교통상황은 못해?"). 열쇠는 저장된 켜짐을 살리려고 그대로 exflow
  ["exflow", "도로 소통", "고속도로·국도·지방도·광역시 큰길 구간 속도 (국가교통정보센터) · 초록 원활 · 주황 서행 · 빨강 정체 · 국도·지방도는 더 확대하면"],
  ["train", "열차", "KTX·일반열차와 부산·양산·대구·대전·광주·김해 지하철은 시간표, 수도권 지하철은 실시간 (인천 1·2호선·김포골드라인·용인·의정부경전철은 열차 위치가 없어요)"],
  ["coach", "고속·시외버스", "지금 달릴 것으로 보이는 버스 · 예상 위치 (실시간 아님, 2025년 3월 평일 시간표) · 속이 빈 점도 예상"],
  ["cctv", "CCTV", "고속도로·국도 실시간 영상"],
  ["rest", "휴게소", "주유 가격·편의시설·메뉴"], ["gas", "주유소", ""],
  ["bike", "공영자전거", "빌릴 수 있는 대수"], ["park", "주차장", ""],
  // 편의점·카페·음식점·약국·병원 레이어(상가정보)와 「건물 가게」 레이어는 뺌 (2026-12-17 사용자):
  // 위치를 누르면 그 건물 안 장소가 다 나오고, 분류 찾기는 검색으로 됨
  // 전동휠체어 충전기·정비소·졸음쉼터·이동지원센터·환승센터는 레이어에서 빼고 지도에서 고른 곳 카드에 (amenity.js CARD_ONLY, 2026-12-20 사용자)
  ...Object.keys(PLACE_KINDS).filter((k) => !CARD_ONLY.includes(k)).map((k) => ["pl:" + k, PLACE_NAMES[k] || k, ""])];
const CARD_LAYERS = new Set(CARD_ONLY.map((k) => "pl:" + k));
/** 고르기 창의 묶음 (2026-12-30, 앱 MapScreen LAYER_GROUPS 와 같음). 어디에도 없는 것은 맨 끝 "그 밖" */
export const LAYER_GROUPS = [["도로", ["traffic", "exflow", "event", "burst", "jam", "risk", "cctv", "signal", "pl:buslane", "pl:oneway", "pl:crosswalk"]],
  ["대중교통", ["train", "coach", "bike", "ferry"]], ["날씨·물", ["warn", "river", "dam"]], ["시설", ["rest", "gas", "park"]]];
/** [list] 를 묶음 차례로 → [[이름, 줄들]…] (빈 묶음은 뺌) */
export function groupLayers(list) {
  const known = new Set(LAYER_GROUPS.flatMap((g) => g[1]));
  return [...LAYER_GROUPS.map(([n, keys]) => [n, keys.map((k) => list.find((x) => x[0] === k)).filter(Boolean)]), ["그 밖", list.filter((x) => !known.has(x[0]))]].filter((g) => g[1].length);
}
/** 저장해 둔 레이어 켜짐 (예전 "모두 켜기"였으면 모두 켬) */
export function loadLayers() {
  let o = null;
  try { o = JSON.parse(localStorage.getItem(LAYERS) || "null"); } catch (e) { /* 못 읽음 */ }
  // 고속·시외버스는 나중에 넣은 레이어: 고른 적이 없으면 열차와 같게 (2026-12-27 "기차처럼 모든버스 다 표시해줘")
  if (o && typeof o === "object") return o.coach === undefined ? { ...o, coach: !!o.train } : o;
  let all = false;
  try { all = localStorage.getItem(SAVE) === "1"; } catch (e) { /* 못 읽음 */ }
  return Object.fromEntries(LAYER_LIST.map(([k]) => [k, all]));
}
const GREEN = "#16a34a", AMBER = "#f59e0b", RED = "#dc2626";
/** 공사·사고·통제 점은 이 확대부터 (전국 300건 남짓이라 시·도를 볼 때부터) */
export const EVENT_ZOOM = 9;
/** 공사·사고·통제 점 색: 공사는 주황, 나머지(사고·통제·재난·고장)는 빨강 */
export const eventColor = (kind) => (kind === "공사" ? AMBER : RED);
/** 도로 위험 예보 점은 이 확대부터 (전국 1,000곳 남짓) */
export const RISK_ZOOM = 10;
/** 신호등(서울·울산 실시간, 인천·대구 계획) 교차로를 보이는 확대 (인천·대구 4,873곳이라 많이 확대했을 때만) */
export const SIG_ZOOM = 15;
const SIG_COLOR = "#0f766e", LIVE_SIG_COLOR = "#2563eb";
/** 도로 위험 예보 색: 단계 1 경미 노랑, 2 주의 주황, 3 위험 빨강 (UTIC 2025 등급 기준, 서버 proxy.js RISK_GRADE) */
export const riskColor = (level) => (level >= 3 ? RED : level === 2 ? AMBER : "#eab308");
const RISK_LEVEL = ["", "경미", "주의", "위험"];
/** 도로 위험 예보 카드 줄: [제목, 줄…] (서버 /w/utic/risk 한 건). 제목은 위험 요소("급경사(내리막)") */
export function riskLines(x) {
  const lv = [RISK_LEVEL[x.level] || null, x.wx].filter(Boolean).join(" · ");
  const now = [x.rain, x.mm != null && x.mm > 0 ? `시간당 ${x.mm}mm` : null, x.temp != null ? `${x.temp}℃` : null].filter(Boolean).join(" · ");
  return [x.kind ? `${x.kind} 주의 구간` : "도로 위험 예보", lv && `도로 위험 예보 ${lv}`, x.addr, now && "지금 날씨: " + now, "도시교통정보센터(UTIC) · 기상청 예보와 사고 다발·상습 결빙·침수 구간을 합친 예방 안내"].filter(Boolean);
}
/** 댐 점은 이 확대부터 (전국 68곳) */
export const DAM_ZOOM = 7;
/** 댐 점 색: 총방류량(m³/s) 100 이상 진한 파랑, 1 이상 파랑, 그 밖(멈춤·모름) 회색 */
export const damColor = (q) => (q >= 100 ? "#1d4ed8" : q >= 1 ? "#3b82f6" : "#94a3b8");
const m3 = (v) => (v >= 100 ? Math.round(v).toLocaleString("ko-KR") : String(+v.toFixed(1)));
/** 잰 때 "2026-12-31 14:40" → "14:40 기준". 반나절 넘게 지났으면 날짜도 (어제 값을 오늘 것처럼 보이지 않게, 앱 AlertLayers.damAt 과 같음) */
export const damAt = (at, now = Date.now()) => (at ? (now - eventMs(at) > 43200000 ? at.slice(5) : at.slice(11)) + " 기준" : null);
/** 댐 카드 줄: [제목, 줄…] (서버 /w/dam 한 곳) */
export function damLines(x) {
  const now = x.outflow == null ? "방류량 모름" : x.outflow >= 1 ? `방류 중 · 초당 ${m3(x.outflow)}㎥` : "방류 안 함";
  return [x.name, [now, x.inflow != null && `유입 초당 ${m3(x.inflow)}㎥`].filter(Boolean).join(" · "),
    x.level != null ? `저수위 ${x.level.toFixed(2)}m` : null, [damAt(x.at), x.agency].filter(Boolean).join(" · ")].filter(Boolean);
}
/** 여객선 항구 점은 이 확대부터 (오늘 출항편이 있는 항구 100곳 남짓) */
export const FERRY_ZOOM = 7;
/** 여객선 항구 카드 줄: [제목, 줄…] (ferry.js ferryPorts 한 곳). 통제 편은 5편까지 */
export function ferryLines(x) {
  const parts = [x.ctrl && `통제 ${x.ctrl}편`, x.stopped - x.ctrl && `운항 안 함 ${x.stopped - x.ctrl}편`].filter(Boolean).join(" · ");
  const head = x.stopped ? `오늘 ${x.total}편 중 ${parts}` : `오늘 ${x.total}편 모두 정상 운항`;
  const rows = x.rows.slice(0, 5).map((r) => `${r.time} → ${r.to}${r.why ? " · " + r.why : ""}`);
  if (x.rows.length > 5) rows.push(`외 ${x.rows.length - 5}편 (여객선 화면에서 보기)`);
  return [/항$/.test(x.name) ? x.name : x.name + "항", head, ...rows];
}
/** 하천 수위: 관심 이상은 이 확대부터, 평소 수위 관측소(전국 1000곳 남짓)는 RIVER_ALL_ZOOM 부터 */
export const RIVER_ZOOM = 7, RIVER_ALL_ZOOM = 11;
export const RIVER_STAGES = ["보통", "관심", "주의", "경보", "심각"];
const RIVER_COLORS = ["#60a5fa", "#eab308", "#f97316", "#dc2626", "#7c3aed"];
/** 하천 수위 카드 줄: [제목, 줄…] (서버 /w/river 한 곳) */
export function riverLines(x) {
  const ref = [["관심", x.att], ["주의", x.wrn], ["경보", x.alm], ["심각", x.srs]].filter(([, v]) => v > 0).map(([n, v]) => `${n} ${v}`).join(" · ");
  return [x.name, `수위 ${x.wl.toFixed(2)}m` + (x.stage != null && ref ? ` · ${RIVER_STAGES[x.stage]}` : ""), ref ? `기준 수위(m) ${ref}` : "기준 수위 없음",
    x.at ? x.at + " 기준" : null].filter(Boolean);
}
/** 공사·사고·통제 카드 줄: [제목, 줄…] (서버 /w/its/event 한 건) */
export function eventLines(x) {
  const title = [x.kind === "교통사고" ? "사고" : x.kind, x.detail].filter(Boolean).join(" · ");
  const when = eventWhen(x);
  return [title, [x.road, x.lanes && x.lanes + " 막힘"].filter(Boolean).join(" · "), x.msg, when, x.src === "UTIC" ? "경찰청·지자체 (UTIC)" : x.src || "국가교통정보센터"].filter(Boolean);
}
/** 열차 자리를 다시 계산하는 간격 (ms, 서버 요청 없음) */
const TRAIN_TICK_MS = 2000;
/** 수도권 지하철 실시간 위치를 다시 받는 간격 (ms): 앱 지도와 같이 30초 (하루 호출 한도 보호). 사이엔 선로를 따라 앞으로 그리고, 새로고침은 노선·역 화면에 */
const SEOUL_POLL_MS = 30000;
/** 도시철도 시간표 열차는 이 축척부터 (역 점이 보이는 정도) */
// 12 였을 때는 조금만 축소해도 지하철이 모두 사라졌다가 확대하면 나타났음 (2026-12-23 사용자)
const METRO_ZOOM = 10;
/** 이보다 멀리 보면 화면 안 노선이 많아 수도권 위치를 두 배 간격으로 받음 (하루 호출 한도 보호) */
const METRO_FAR_ZOOM = 12;
/** 간선 열차 이름표("KTX 101")는 이 축척부터 (전국을 볼 때는 점만) */
const TRAIN_LABEL_ZOOM = 10;
/** 고속·시외버스를 버스 그림으로 그리는 축척과 대수. 그보다 멀거나 많으면 작은 점 (manydots.js) */
const COACH_ZOOM = 11, COACH_MAX = 80, COACH_COLOR = "#0F766E";
const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** 링크 수가 많아 확대했을 때만 소통 색을 그림 */
/** 이 확대부터 화면(과 둘레) 소통을 받음. 그보다 조금 멀리 봐도(DRAW_ZOOM) 받아 둔 색은 그대로 그림 */
export const TRAFFIC_ZOOM = 13;
const DRAW_ZOOM = 12;
/** 속도 → 색 (TOPIS 기준: 도시고속도로 70·30, 일반도로 25·15 km/h) */
export function speedColor(div, kmh) {
  if (kmh == null) return null;
  return div === "02" ? (kmh >= 70 ? GREEN : kmh >= 30 ? AMBER : RED) : (kmh >= 25 ? GREEN : kmh >= 15 ? AMBER : RED);
}

/**
 * 한 요청에 묻는 링크 수. Workers 는 한 요청에서 바깥 연결을 동시에 6개만 열어(나머지는 줄 서서 기다림)
 * 30개를 한 요청에 물으면 서울 API 를 5번 차례로 기다렸음 → 6개씩 나눠 여러 요청을 한꺼번에 보내면 한 차례로 끝남
 */
const GROUP = 6;
/** 한꺼번에 보내는 요청 수 (1920px 화면 줌 14: 링크 1436개 = 묶음 240개 남짓) */
const GROUPS_MAX = 500;
/**
 * 그리는 소통 링크 수 (화면 가운데에서 가까운 것부터). 예전 180: 넓은 화면·줌 14~15 에서 가장자리 도로가 칠해지지 않았음
 * (2026-11-21 "확대나 축소했을 때 교통정보가 다 안 떠"). 1920px 화면 줌 14 에 1436개, 줌 15 에 458개. 흰 테두리 없이 한 겹으로
 */
const LINKS_MAX = 6000;
/**
 * 받는 대로 칠하되 이 간격(ms)에 한 번만 다시 그림. 예전엔 다 받을 때까지(최대 6초) 기다려서, 지도를 옮기면
 * 새로 보이는 도로가 한참 비어 있다가 한꺼번에 나타났음 (사용자 요청 2026-12-07 "움직일 때마다 선이 사라졌다 보였다")
 */
const PAINT_EVERY_MS = 300;
/** 화면 둘레도 미리 받는 넓이 (화면 크기의 몇 배씩 사방으로): 조금 옮겨도 이미 칠해져 있게 */
const PREFETCH_PAD = 0.5;
/** 받아 둔 속도를 그리는 동안 (ms): 이보다 오래된 것은 지움 */
const SPEED_KEEP_MS = 15 * 60000;
let linksP = null;
/**
 * 서울 도로 링크 [{id, road, from, to, dist, div, pts, b, g}] (처음 한 번 받음).
 * g 는 묶음 번호: 약 1km 칸마다 링크를 6개씩 묶어, 늘 같은 묶음으로 물어 서버 저장을 여러 사람이 같이 씀
 */
function seoulLinks() {
  if (!linksP) {
    linksP = fetch("seoul/links.json").then((r) => (r.ok ? r.json() : { links: {} })).then((d) => {
      const ls = Object.entries(d.links || {}).map(([id, a]) => {
        const pts = decodePolyline(String(a[5] || ""), 5);
        const b = { s: 90, n: -90, w: 180, e: -180 };
        for (const [la, lo] of pts) { b.s = Math.min(b.s, la); b.n = Math.max(b.n, la); b.w = Math.min(b.w, lo); b.e = Math.max(b.e, lo); }
        return { id, road: a[0], from: a[1], to: a[2], dist: a[3], div: a[4], pts, b, g: -1 };
      }).filter((l) => l.pts.length >= 2);
      const cells = new Map();
      for (const l of ls) {
        const c = Math.floor((l.b.s + l.b.n) / 2 / 0.01) + "," + Math.floor((l.b.w + l.b.e) / 2 / 0.0125);
        if (!cells.has(c)) cells.set(c, []);
        cells.get(c).push(l);
      }
      const groups = [];
      for (const c of [...cells.keys()].sort()) {
        const members = cells.get(c).sort((x, y) => (x.id < y.id ? -1 : 1));
        for (let i = 0; i < members.length; i += GROUP) {
          const part = members.slice(i, i + GROUP);
          for (const l of part) l.g = groups.length;
          groups.push(part.map((l) => l.id));
        }
      }
      return { ls, groups };
    }).catch(() => { linksP = null; return { ls: [], groups: [] }; });
  }
  return linksP;
}

/**
 * 서울 실시간 교통 층. 지도에 켜기 버튼을 달고, 켜져 있으면 확대한 화면 안 링크의 속도를 받아 색을 칠함.
 * [onChange] 는 다시 그려야 할 때 부름 (선·점은 부르는 쪽이 lines()·dots() 로 받아 그림)
 */
export function trafficLayer(onChange) {
  // 레이어마다 켜고 끄기 (지도 오른쪽 위 레이어 단추 → 고르기 창). 하나라도 켜져 있으면 on
  const layers = loadLayers();
  // 지도 탭에서는 주유소·주차장·공중화장실·휴게소를 레이어에서 빼고 지도 위 분류 단추로 (2026-12-17 사용자, chips.js).
  // 단추는 하나만 켜지고(chip), 다시 누르면 끔.
  const moved = CHIP_KEYS;
  const list = LAYER_LIST.filter(([k]) => !moved.has(k));
  let chip = null, chipOpen = false;
  // "bd"(건물 가게)는 뺀 레이어, 단추 분류는 예전에 켜 둔 저장값이 있어도 그리지 않고 단추로만
  // 예전에 켜 둔 전동휠체어 충전기·정비소 저장값은 무시 (레이어에서 뺌)
  const L = (k) => (moved.has(k) ? chip === k : k !== "bd" && !CARD_LAYERS.has(k) && !!layers[k]);
  const anyOn = () => !!chip || list.some(([k]) => L(k));
  let on = anyOn();
  let alive = true, visible = [], acc = [], accAt = 0, bikes = [], bikeAt = 0, bikeGot = 0, parks = [], parkSeq = 0;
  let cctvs = [], rests = [], gases = [], gasSeq = 0, events = [], eventAt = 0, risks = [], riskAt = 0, sigs = [], liveSigs = [], bursts = [], burstAt = 0, jamList = [], jamAt = 0, jamLate = false, dams = [], damAt = 0, rivers = [], riverAt = 0, ferries = [], ferryAt = 0, warns = null, warnAt = 0;
  // 고속도로 소통: 지금 등급(2분마다)과 그린 선 (화면을 0.5도 칸으로 넓힌 범위·등급 시각·비킴이 같으면 지난번 선 그대로)
  let exNow = null, exStatic = null, exAt = 0, exGot = 0, exFail = false, exKey = "", exFlow = null;
  // 국도·지방도 소통: 칸마다 모양(한 번)·속도(2분마다), 그린 선은 칸·시각·비킴이 같으면 그대로
  const roadShapes = new Map(), roadNow = new Map(), roadAt = new Map(), roadGot = new Map(), roadFail = new Set(), roadEmpty = new Set();
  let roadKeys = [];
  // 시내 도로(시군도): 모양은 0.1도 칸, 속도는 0.5도 칸
  const townShapes = new Map(), townNow = new Map(), townAt = new Map(), townGot = new Map(), townFail = new Map();
  let townKeys = [];
  const places = {}, placeSeq = {}, stores = {}, storeSeq = {};
  // 칸마다 그릴 선 묶음을 저장해 두고 다시 씀 (속도가 새로 왔을 때만 계산, flowcanvas.js 가 같은 묶음이면 그림도 그대로 둠)
  const flowSaved = new Map();
  const savedFlow = (id, key, make) => {
    const had = flowSaved.get(id);
    if (had && had.key === key) return had.group;
    const group = make();
    flowSaved.delete(id); flowSaved.set(id, { key, group });
    if (flowSaved.size > 60) flowSaved.delete(flowSaved.keys().next().value);
    return group;
  };
  // 아직 안 보낸 서울 묶음 [화면 안, 둘레]. 지도를 옮기면 비움 (수백 개가 줄을 서서 옮겨 간 곳의 소통이 십몇 초 늦게 떴음, 2026-12-22)
  let seoulWait = [[], []];
  const dropWait = () => { for (const q of seoulWait) for (const g of q.splice(0)) groupAt.delete(g); };
  /** 줄 [q] 을 [n] 개씩 한꺼번에 */
  const drain = (q, n, f) => Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await f(q.shift()); }));
  let speedVer = 0, seoulAll = null;   // 서울 속도가 바뀐 횟수, 서울 링크 모두
  const speeds = new Map(); // 링크 id → [km/h, 초]
  const groupAt = new Map(); // 묶음 번호 → 받은 때 (받는 중이면 -1)
  const btn = document.createElement("button");
  btn.className = "locbtn trafficbtn" + (on ? " on" : "");
  btn.title = "지도 종류와 레이어";
  btn.setAttribute("aria-label", "지도 종류와 레이어");
  // 레이어 그림 (겹친 판)
  btn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3 2 8l10 5 10-5-10-5z"/><path d="m2 13 10 5 10-5"/><path d="m2 17.5 10 5 10-5" opacity=".55"/></svg>';
  // 고르기 창: 지도 종류(일반·위성) + 레이어 하나씩
  const menu = document.createElement("div");
  menu.className = "layermenu";
  menu.style.display = "none";
  // 켜 놓았는데 지도가 너무 멀면 점이 안 그려짐: 고장이 아니라는 안내 (2026-12-20)
  const ZMIN = { event: EVENT_ZOOM, burst: EXROAD_ZOOM, jam: EXROAD_ZOOM, risk: RISK_ZOOM, signal: SIG_ZOOM, dam: DAM_ZOOM, ferry: FERRY_ZOOM, river: RIVER_ZOOM, exflow: EXFLOW_ZOOM, traffic: TRAFFIC_ZOOM, cctv: CCTV_ZOOM, rest: REST_ZOOM };
  const farHint = (k) => (L(k) && ZMIN[k] && MapView.zoom() < ZMIN[k] ? "지금은 너무 멀리 봐서 안 보여요 · 지도를 확대해 보세요" : "");
  // 실시간 레이어마다 받은 때·새로 못 받았는지 (2026-12-22). 창이 열려 있으면 그 줄만 고침
  const got = {};
  /** 새로 못 받은 채 오래되면 지도에서 빼는 레이어 (레이어 창의 말도 그렇게) */
  const DROPS = new Set(["bike", "event", "risk", "dam", "warn", "ferry", "river", "traffic"]);
  const gotNote = (k) => layerNote(got[k], Date.now(), DROPS.has(k) ? dropMs(k) : null);
  /** 카드 끝줄: 제공 기관 · 받은 때 */
  const foot = (src, k) => { const t = [src, gotNote(k)].filter(Boolean).join(" · "); return t ? `<small>${esc(t)}</small>` : ""; };
  /** 칸마다 받는 고정 자료: 못 받았을 때만 레이어 창에 적음 */
  const tileGot = (k, list) => { got[k] = list.failed ? { failed: true } : null; drawGot(); };
  const drawGot = () => {
    if (menu.style.display === "none") return;
    for (const el of menu.querySelectorAll("[data-far]")) { const t = farHint(el.dataset.far); if (el.textContent !== t) el.textContent = t; }
    for (const el of menu.querySelectorAll("[data-got]")) {
      const g = L(el.dataset.got) ? got[el.dataset.got] : null, t = g ? gotNote(el.dataset.got) : "";
      if (el.textContent !== t) el.textContent = t;
      el.classList.toggle("late", !!(g && g.failed));
    }
  };
  /** 레이어 [k] 를 받았는지(ok). 새로 못 받은 채 오래됐으면 clear 로 지움. late: 받았지만 기관 자료가 모두 옛것 */
  const mark = (k, ok, clear = null, late = false) => {
    got[k] = ok ? { at: Date.now() } : { at: got[k] && got[k].at, failed: true, late };
    if (!ok && clear && Date.now() - (got[k].at || 0) > dropMs(k)) { clear(); if (alive) onChange(); }
    drawGot();
  };
  const gotTimer = setInterval(drawGot, 20000);
  const drawMenu = () => {
    const type = MapView.mapType();
    menu.innerHTML = `<b>지도 종류</b><div class="seg">${[["normal", "일반"], ["sky", "위성"]].map(([t, l]) =>
      `<button type="button" data-type="${t}" class="${type === t ? "on" : ""}">${l}</button>`).join("")}</div>` +
      groupLayers(list.map((r) => (r[0] === "coach" && scheduleDay() > 5 ? [r[0], r[1], r[2] + " · 오늘은 쉬는 날인데 평일 시간표라 안 다니는 편도 있어요"] : r))).map(([g, rows]) => `<b>${g}</b>` + rows.map(([k, l, sub]) => `<label class="layerrow"><input type="checkbox" data-layer="${k}" ${L(k) ? "checked" : ""}><span>${esc(l)}${sub ? `<small>${esc(sub)}</small>` : ""}<small class="zhint" data-far="${k}">${farHint(k)}</small><small class="lgot" data-got="${k}"></small></span></label>`).join("")).join("");
  };
  for (const ev of ["pointerdown", "mousedown", "touchstart", "dblclick", "wheel"]) { btn.addEventListener(ev, (e) => e.stopPropagation()); menu.addEventListener(ev, (e) => e.stopPropagation()); }
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = menu.style.display === "none";
    if (open) drawMenu();
    menu.style.display = open ? "block" : "none";
    drawGot();
  });
  menu.addEventListener("click", (e) => {
    e.stopPropagation();
    const t = e.target.closest("[data-type]");
    if (t) { MapView.setMapType(t.dataset.type); drawMenu(); drawGot(); }
  });
  menu.addEventListener("change", (e) => {
    const k = e.target.dataset && e.target.dataset.layer;
    if (!k) return;
    layers[k] = e.target.checked;
    if (k === "coach" && !layers[k]) MapView.many([]);   // 다른 레이어도 다 꺼져 있으면 점을 다시 그리지 않아 남아 있었음
    try { localStorage.setItem(LAYERS, JSON.stringify(layers)); } catch (err) { /* 못 씀 */ }
    on = anyOn();
    btn.classList.toggle("on", on);
    refresh();
    drawGot();
  });
  // 지도 다른 곳을 누르면 닫음
  const closeMenu = () => { menu.style.display = "none"; };
  document.addEventListener("pointerdown", closeMenu);
  // 지도 위 분류 단추 줄 (네이버·카카오 지도처럼, 지도 탭만)
  const chipBar = document.createElement("div");
  chipBar.className = "chipbar";
  const drawChips = () => { chipBar.innerHTML = chipsHtml(chip, chipOpen); };
  for (const ev of ["pointerdown", "mousedown", "touchstart", "dblclick", "wheel", "contextmenu"]) chipBar.addEventListener(ev, (e) => e.stopPropagation());
  chipBar.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-more]")) { chipOpen = !chipOpen; drawChips(); return; }
    const c = e.target.closest("[data-chip]");
    if (!c) return;
    const k = c.dataset.chip;
    chip = chip === k ? null : k;
    chipState = "wait";
    chipOpen = false;
    drawChips();
    on = anyOn();
    btn.classList.toggle("on", on);
    // 그 분류가 보이는 확대보다 멀리 보고 있으면 지도 가운데로 확대
    const z = chip ? chipZoom(chip) : 0, ctr = MapView.center();
    if (chip && ctr && MapView.zoom() < z) MapView.view(ctr[0], ctr[1], z);
    refresh();
    onChange();
    emitChip();
  });
  // 목록의 「닫기」(home.js): 단추를 끔
  ChipResults.close = () => { if (!chip) return; chip = null; drawChips(); on = anyOn(); btn.classList.toggle("on", on); refresh(); onChange(); emitChip(); };
  /** 켠 단추의 지금 화면 안 결과 (지도 가운데에서 가까운 순) */
  function chipItems() {
    const b = MapView.bounds(), c = MapView.center();
    if (!chip || !b || !c) return [];
    let raw = [];
    if (chip.startsWith("st:")) raw = (stores[chip.slice(3)] || []).map((x) => ({ id: "st:" + x.id, name: x.name, sub: [x.category, x.address].filter(Boolean).join(" · "), lat: x.lat, lng: x.lng }));
    else if (chip === "gas") raw = gases.map((x) => ({ id: "gas:" + x.id, name: x.name, sub: [x.brand, x.price ? `휘발유 ${Number(x.price).toLocaleString("ko-KR")}원` : null].filter(Boolean).join(" · "), lat: x.lat, lng: x.lng }));
    else if (chip === "park") raw = parks.map((x) => ({ id: "park:" + x.id, name: x.name, sub: parkingLines(x)[0] || "", lat: x.lat, lng: x.lng }));
    else if (chip.startsWith("pl:")) raw = (places[chip.slice(3)] || []).map((x) => ({ id: "pl:" + x.id, name: x.name, sub: x.lines[0] || "", lat: x.lat, lng: x.lng }));
    else if (chip === "rest") raw = rests.map((x) => ({ id: "rest:" + x.id, name: x.name, sub: x.route || "", lat: x.lat, lng: x.lng }));
    return raw.filter((x) => x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e)
      .map((x) => ({ ...x, dist: Math.round(meters(c[0], c[1], x.lat, x.lng)) })).sort((a, z) => a.dist - z.dist).slice(0, CHIP_LIST_MAX);
  }
  // 켠 단추의 자료를 찾는 중(wait)·다 받음(ok)·받지 못함(fail)
  let chipSig = "", chipState = "wait";
  const chipGot = (k, list) => { if (chip === k) chipState = list && !list.failed ? "ok" : "fail"; };
  const chipWait = (k) => { if (chip === k) chipState = "wait"; };
  ChipResults.retry = () => { if (!chip) return; chipState = "wait"; refresh(); emitChip(); };
  function emitChip() {
    const items = chip ? chipItems() : [], far = !!chip && MapView.zoom() < chipZoom(chip);
    const sig = chip ? chip + "|" + far + "|" + chipState + "|" + items.map((x) => x.id).join(",") : "";
    if (sig === chipSig) return;
    chipSig = sig;
    ChipResults.set(chip ? { key: chip, name: chipName(chip), items, far, state: chipState } : null);
  }
  const closeChips = () => { if (chipOpen) { chipOpen = false; drawChips(); } };
  document.addEventListener("pointerdown", closeChips);
  drawChips();
  MapView.ready.then(() => { if (alive) { MapView.el.appendChild(btn); MapView.el.appendChild(menu); MapView.el.appendChild(lateBar); MapView.el.appendChild(chipBar); } });

  const inSeoul = (b) => b && b.n > SEOUL.s && b.s < SEOUL.n && b.e > SEOUL.w && b.w < SEOUL.e;
  async function refresh() {
    if (!alive) return;
    dropWait();
    drawGot();   // 확대하면 "너무 멀리 봐서" 말도 바로 지움
    loadTrains();
    seoulPoll();   // 지도를 옮기면 새로 보이는 수도권 노선 열차를 바로
    const b = MapView.bounds();
    const now = Date.now();
    // 공영자전거(서울 따릉이 + 대전·세종·창원 등): 서울 밖도 있음. 서버가 1분 저장하므로 1분마다
    if (L("bike") && MapView.zoom() >= BIKE_ZOOM && now - bikeAt > 60000) {
      bikeAt = now;
      getJson("w/topis/bike").then((v) => { bikes = Array.isArray(v) ? v : []; bikeGot = Date.now(); mark("bike", true); if (alive) onChange(); }).catch(() => { bikeAt = now - 30000; mark("bike", false, () => { bikes = []; }); });
    }
    // 주차장: 고정 자료라 칸마다 한 번만 받음. 지도를 옮기는 사이 먼저 물은 것이 늦게 오면 버림 (마지막에 물은 것만)
    if (L("park") && b && MapView.zoom() >= PARKING_ZOOM) {
      const seq = ++parkSeq;
      chipWait("park");
      parkingIn(b).then((v) => { if (seq !== parkSeq) return; parks = v; chipGot("park", v); if (alive) onChange(); }).catch(() => {});
    }
    // CCTV(고속도로·국도 전국 목록, 10분마다)·휴게소(고정 파일): 한 번 받아 화면 안만 그림
    if (L("cctv") && MapView.zoom() >= CCTV_ZOOM) cctvAll().then((v) => { if (!v.length) mark("cctv", false); else if (v !== cctvs || got.cctv?.failed) mark("cctv", true); if (v !== cctvs) { cctvs = v; if (alive) onChange(); } });
    if (L("rest") && MapView.zoom() >= REST_ZOOM) {
      if (rests.length) chipGot("rest", rests);
      else { chipWait("rest"); restAll().then((v) => { rests = v; chipGot("rest", v); if (alive) onChange(); }); }
    }
    // 주유소: 화면 칸마다 오피넷에서 (칸마다 한 번). 늦게 온 옛 화면 것은 버림
    if (L("gas") && b && MapView.zoom() >= GAS_ZOOM) {
      const seq = ++gasSeq;
      chipWait("gas");
      gasIn(b).then((v) => { if (seq !== gasSeq) return; gases = v; chipGot("gas", v); if (alive) onChange(); }).catch(() => {});
    }
    // 상가정보 분류(음식점·카페·편의점·약국·병원, 지도 위 단추): 지도 가운데 칸마다 한 번. 늦게 온 옛 화면 것은 버림
    for (const kind of Object.keys(STORE_KINDS)) {
      if (!L("st:" + kind) || !b || MapView.zoom() < STORE_ZOOM) continue;
      const seq = storeSeq[kind] = (storeSeq[kind] || 0) + 1;
      chipWait("st:" + kind);
      storesAt(kind, b).then((v) => { if (seq !== storeSeq[kind]) return; stores[kind] = v; chipGot("st:" + kind, v); if (alive) onChange(); }).catch(() => {});
    }
    // 편의시설: 주차장과 같은 방식, 종류마다 보이기 시작하는 확대가 다름
    for (const [kind, k] of Object.entries(PLACE_KINDS)) {
      if (!L("pl:" + kind) || !b || MapView.zoom() < k.zoom) continue;
      const seq = placeSeq[kind] = (placeSeq[kind] || 0) + 1;
      chipWait("pl:" + kind);
      placesIn(kind, b).then((v) => { if (seq !== placeSeq[kind]) return; places[kind] = v; chipGot("pl:" + kind, v); tileGot("pl:" + kind, v); if (alive) onChange(); }).catch(() => {});
    }
    // 공사·사고·통제(국가교통정보센터, 서버 5분 저장): 전국을 한 번에 받아 화면 안만 그림. 못 받으면 1분 뒤 다시
    if (L("event") && MapView.zoom() >= EVENT_ZOOM && now - eventAt > 300000) {
      eventAt = now;
      getJson("w/its/event").then((v) => { if (!(v && v.items && v.items.length)) throw new Error("empty"); events = dropCopies(v.items); mark("event", true); if (alive) onChange(); })
        .catch(() => { eventAt = now - 240000; mark("event", false, () => { events = []; }); });
    }
    // 도로 위험 예보(UTIC, 서버 30분 저장): 전국을 한 번에. 못 받으면(집 노트북 중계가 꺼짐 등) 2분 뒤 다시
    if (L("risk") && MapView.zoom() >= RISK_ZOOM && now - riskAt > 1800000) {
      riskAt = now;
      getJson("w/utic/risk").then((v) => { risks = Array.isArray(v && v.items) ? v.items : []; if (!risks.length) riskAt = now - 1680000; mark("risk", true); if (alive) onChange(); })
        .catch(() => { riskAt = now - 1680000; mark("risk", false, () => { risks = []; }); });
    }
    // 고속도로 돌발·정체 구간(한국도로공사): 전국을 한 번에, 2분마다. 못 받으면 1분 뒤 다시 (받아 둔 것은 비움: 지난 돌발을 지금 것처럼 보이지 않게)
    if (L("burst") && MapView.zoom() >= EXROAD_ZOOM && now - burstAt > 120000) {
      burstAt = now;
      incidents().then((v) => { bursts = v.filter((x) => x.lat != null); mark("burst", true); }).catch(() => { bursts = []; burstAt = now - 60000; mark("burst", false); }).finally(() => { if (alive) onChange(); });
    }
    if (L("jam") && MapView.zoom() >= EXROAD_ZOOM && now - jamAt > 120000) {
      jamAt = now;
      jams().then((v) => { jamList = v.filter((x) => x.lat != null); jamLate = false; mark("jam", true); }).catch((e) => { jamList = []; jamAt = now - 60000; jamLate = e?.message === "old"; mark("jam", false, null, jamLate); }).finally(() => { if (alive) onChange(); });
    }
    // 실시간 신호 교차로 (서울·울산): 한 번만
    if (L("signal") && MapView.zoom() >= SIG_ZOOM && (!liveSigs.length || liveSigs.failed)) spots().then((v) => { if (v.length && v !== liveSigs) { liveSigs = v; if (alive) onChange(); } });
    // 신호 계획 교차로 표(자료 파일, 이 브라우저에 저장): 한 번만
    if (L("signal") && MapView.zoom() >= SIG_ZOOM && !sigs.length) sigAll().then((v) => { if (v.length && v !== sigs) { sigs = v; if (alive) onChange(); } });
    // 댐 방류(한강홍수통제소, 서버 10분 저장): 전국을 한 번에. 못 받으면 1분 뒤 다시
    if (L("dam") && MapView.zoom() >= DAM_ZOOM && now - damAt > 600000) {
      damAt = now;
      getJson("w/dam").then((v) => { if (!(v && v.items && v.items.length)) throw new Error("empty"); dams = v.items; mark("dam", true); if (alive) onChange(); })
        .catch(() => { damAt = now - 540000; mark("dam", false, () => { dams = []; }); });
    }
    // 기상특보(기상청, 서버 5분 저장): 전국 글 하나를 받아 구역마다 나눔. 못 받으면 1분 뒤 다시
    if (L("warn") && now - warnAt > 300000) {
      warnAt = now;
      getText("w/dg/1360000/WthrWrnInfoService/getPwnStatus").then((t) => { const w = parseWarn(t); if (!w) throw new Error("bad"); warns = w; mark("warn", true); if (alive) onChange(); })
        .catch(() => { warnAt = now - 240000; mark("warn", false, () => { warns = null; }); });
    }
    // 여객선 통제(그날 운항 스케줄, 서버 1분 저장): 켰을 때만 ferry.js 를 불러 5분마다. 못 받으면 1분 뒤 다시
    if (L("ferry") && MapView.zoom() >= FERRY_ZOOM && now - ferryAt > 300000) {
      ferryAt = now;
      import("./ferry.js").then((m) => m.ferryPorts()).then((v) => { ferries = v; mark("ferry", true); if (alive) onChange(); }).catch(() => { ferryAt = now - 240000; mark("ferry", false, () => { ferries = []; }); });
    }
    // 하천 수위(한강홍수통제소, 서버 10분 저장): 전국을 한 번에. 못 받으면 1분 뒤 다시
    if (L("river") && MapView.zoom() >= RIVER_ZOOM && now - riverAt > 600000) {
      riverAt = now;
      getJson("w/river").then((v) => { if (!(v && v.items && v.items.length)) throw new Error("empty"); rivers = v.items; mark("river", true); if (alive) onChange(); })
        .catch(() => { riverAt = now - 540000; mark("river", false, () => { rivers = []; }); });
    }
    // 고속도로 소통: 2분마다 등급, 선 모양은 한 번
    if (L("exflow") && MapView.zoom() >= EXFLOW_ZOOM && now - exAt > 120000) {
      exAt = now;
      // 국가교통정보센터 링크 속도(s)면 링크 모양, 예전 한국도로공사 검지기(v)면 검지기 선 모양
      exflowNow().then((v) => Promise.all([v, exLinks().then((ls) => (ls.length ? ls : exflowStatic()))]))
        .then(([v, st]) => { exNow = v; exStatic = st; exGot = Date.now(); exFail = false; mark("exflow", true); if (alive) onChange(); })
        .catch(() => { exAt = 0; exFail = true; mark("exflow", false); if (alive) onChange(); });
    }
    // 국도·지방도 소통: 확대했을 때 화면에 걸친 칸만. 모양은 칸마다 한 번, 속도는 칸마다 2분 (못 받으면 30초 뒤 다시)
    if (L("exflow") && b && MapView.zoom() >= ROADFLOW_ZOOM) {
      roadTileIndex().then((have) => {
        if (!alive) return;
        roadKeys = roadTilesIn(b, have);
        for (const k of roadKeys) {
          if (!roadShapes.has(k)) { roadShapes.set(k, null); roadTileLinks(k).then((ls) => { roadShapes.set(k, ls); if (alive) onChange(); }); }
          const at = roadAt.get(k);
          if (at === -1 || (at && Date.now() - at < 120000)) continue;
          roadAt.set(k, -1);
          roadTileNow(k).then((v) => {
            const got = v && v.s && Object.keys(v.s).length;
            // 측정 시각은 새것인데 그 칸에 속도 온 길이 없는 것은 늦는 것이 아님
            const none = !got && v && v.t && flowFresh(v.t);
            if (got || (none && !roadFresh(k))) { roadNow.set(k, v); roadGot.set(k, Date.now()); }
            // 답은 왔는데 속도도 새 시각도 없으면(중계가 준비 중인 첫 번만 빼고) 늦는 것으로: 예전엔 색만 없고 까닭이 안 나왔음 (2026-12-25)
            if (got || none) { roadFail.delete(k); roadEmpty.delete(k); } else if (roadEmpty.has(k)) roadFail.add(k); else roadEmpty.add(k);
            roadAt.set(k, got ? Date.now() : Date.now() - 90000);
            if (alive) onChange();
          }).catch(() => { roadAt.set(k, Date.now() - 90000); roadFail.add(k); if (alive) onChange(); });
        }
        onChange();
      });
    } else roadKeys = [];
    // 시내 도로 소통: 많이 확대했을 때만 (링크가 많아 0.1도 칸으로 따로)
    if (L("exflow") && b && MapView.zoom() >= TOWNFLOW_ZOOM) {
      townTileIndex().then((have) => {
        if (!alive) return;
        townKeys = roadTilesIn(b, have, TOWN_TILES_MAX, TOWN_T);
        for (const k of townKeys) if (!townShapes.has(k)) {
          townShapes.set(k, null);
          townTileLinks(k).then((ls) => { if (ls.length) townShapes.set(k, ls); else townShapes.delete(k); if (alive) onChange(); });
        }
        for (const k of new Set(townKeys.map(townParent))) {
          const at = townAt.get(k);
          if (at === -1 || (at && Date.now() - at < 120000)) continue;
          townAt.set(k, -1);
          townTileNow(k).then((v) => {
            const got = v && v.s && Object.keys(v.s).length;
            const none = !got && v && v.t && flowFresh(v.t);
            if (got || (none && !(townNow.has(k) && flowFresh(townNow.get(k).t, townGot.get(k))))) { townNow.set(k, v); townGot.set(k, Date.now()); }
            if (got || none) townFail.delete(k); else townFail.set(k, (townFail.get(k) || 0) + 1);
            townAt.set(k, got ? Date.now() : Date.now() - 90000);
            if (alive) onChange();
          }).catch(() => { townAt.set(k, Date.now() - 90000); townFail.set(k, 2); if (alive) onChange(); });
        }
        onChange();
      });
    } else townKeys = [];
    if (!L("traffic") || !inSeoul(b)) { visible = []; onChange(); return; }
    if (now - accAt > 120000) {
      accAt = now;
      getJson("w/topis/acc").then((v) => { acc = Array.isArray(v) ? v : []; mark("traffic", true); if (alive) onChange(); }).catch(() => { accAt = now - 60000; mark("traffic", false, () => { acc = []; }); });
    }
    const z = MapView.zoom();
    if (z < DRAW_ZOOM) { visible = []; onChange(); return; }
    const { ls, groups } = await seoulLinks();
    if (!alive) return;
    seoulAll = ls;
    const cla = (b.s + b.n) / 2, clo = (b.w + b.e) / 2;
    const near = (l) => Math.hypot((l.b.s + l.b.n) / 2 - cla, ((l.b.w + l.b.e) / 2 - clo) * 0.8);
    const inBox = (l, q) => l.b.n >= q.s && l.b.s <= q.n && l.b.e >= q.w && l.b.w <= q.e;
    // 화면과 그 둘레 (지도를 조금 옮겨도 이미 받아 둔 색이 그대로 보이게)
    const ph = (b.n - b.s) * PREFETCH_PAD, pw = (b.e - b.w) * PREFETCH_PAD;
    const around = { s: b.s - ph, n: b.n + ph, w: b.w - pw, e: b.e + pw };
    // 그리는 선: 둘레까지 중 속도를 아는 것 모두 (화면 밖 선은 지도가 알아서 안 그림)
    visible = ls.filter((l) => inBox(l, around)).map((l) => [l, near(l)]).sort((x, y) => x[1] - y[1]).slice(0, LINKS_MAX).map((x) => x[0]);
    if (z < TRAFFIC_ZOOM) { onChange(); return; }
    // 4분 넘은 묶음만 물음 (서버는 묶음마다 5분 저장). 화면 안 묶음을 먼저, 그다음 둘레를 가운데에서 가까운 순
    dropWait();
    const need = [];
    const order = [...visible.filter((l) => inBox(l, b)), ...visible.filter((l) => !inBox(l, b))];
    for (const l of order) {
      const at = groupAt.get(l.g);
      if (!need.includes(l.g) && at !== -1 && (at == null || now - at > 240000)) need.push(l.g);
    }
    const ask = need.slice(0, GROUPS_MAX);
    for (const g of ask) groupAt.set(g, -1);
    // 받는 대로 칠함 (PAINT_EVERY_MS 에 한 번). 이미 칠한 선은 새 값이 올 때까지 그대로 둠
    let failed = false, paintT = null;
    const paintLater = () => { if (!paintT) paintT = setTimeout(() => { paintT = null; if (alive) onChange(); }, PAINT_EVERY_MS); };
    const askGroup = (g) => getJson("w/topis/traffic", { links: groups[g].join(",") }).then((v) => {
      const at = Date.now();
      for (const [id, x] of Object.entries(v || {})) speeds.set(id, [x[0], x[1], at]);
      groupAt.set(g, at); speedVer++;
      paintLater();
    }).catch(() => { groupAt.delete(g); failed = true; });
    // 화면 안 묶음을 먼저 다 받고 나서 둘레 묶음 (한꺼번에 수백 묶음을 물어 화면 안 색이 늦게 칠해졌음, 사용자 보고 2026-12-21 "서울 교통정보가 늦게 떠")
    const onScreen = new Set(visible.filter((l) => inBox(l, b)).map((l) => l.g));
    const first = ask.filter((g) => onScreen.has(g)), rest = ask.filter((g) => !onScreen.has(g));
    seoulWait = [first, rest];
    const jobs = ask.length ? [drain(first, 80, askGroup).then(() => (alive ? drain(rest, 30, askGroup) : null))] : [];
    if (jobs.length) {
      Promise.all(jobs).then(() => {
        if (!alive) return;
        clearTimeout(paintT); paintT = null;
        onChange();
        // 못 받았거나 남은 묶음은 몇 초 뒤 다시 (세 번까지)
        if ((failed || need.length > ask.length) && retries < 3) { retries++; setTimeout(refresh, 3000); } else retries = 0;
      });
    }
    onChange();
  }
  /** 칸 하나의 국도·지방도 소통 (오래됐으면 null) */
  const roadFresh = (k) => { const v = roadNow.get(k); return v && flowFresh(v.t, roadGot.get(k)) ? v : null; };
  /** 칸 하나의 시내 도로 소통 (오래됐으면 null) */
  const townFresh = (k) => { const p = townParent(k), v = townNow.get(p); return v && flowFresh(v.t, townGot.get(p)) ? v : null; };
  // 소통이 늦을 때 지도 위 안내: 오래된 색을 지우기만 하면 고장이나 길이 없는 것으로 보임 (2026-12-22)
  const lateBar = document.createElement("div");
  lateBar.className = "flowlate";
  lateBar.setAttribute("role", "status");
  lateBar.textContent = "교통정보가 늦어지고 있어요";
  lateBar.hidden = true;
  /** 지금 보는 곳의 소통이 오래돼 지웠거나 못 받았는지 */
  function flowLate() {
    const z = MapView.zoom();
    if (L("traffic") && visible.length) {
      const got = visible.map((l) => speeds.get(l.id)).filter(Boolean);
      if (got.length && got.every((s) => Date.now() - (s[2] || 0) >= SPEED_KEEP_MS)) return true;
    }
    // 정체 목록이 멈춤. 도로 소통도 켜 두었고 그것은 새것이면 알리지 않음 (앱 ExMapLayers.tellCongestLate 와 같게, 2026-12-26)
    if (L("jam") && jamLate && z >= EXROAD_ZOOM && !(L("exflow") && freshHighway(exNow, exGot))) return true;
    if (!L("exflow") || z < EXFLOW_ZOOM) return false;
    if (z >= ROADFLOW_ZOOM && roadKeys.some((k) => (roadShapes.get(k) || []).length && !roadFresh(k) && (roadNow.has(k) || roadFail.has(k)))) return true;
    if (z >= TOWNFLOW_ZOOM && townKeys.some((k) => (townShapes.get(k) || []).length && !townFresh(k) && (townNow.has(townParent(k)) || townFail.get(townParent(k)) > 1))) return true;
    return (!!exNow || exFail) && !freshHighway(exNow, exGot);
  }
  const toLine = (x) => ({ pts: x.pts, color: EXFLOW_COLORS[x.grade] });
  const ALL = { s: -90, n: 90, w: -180, e: 180 };
  /** 고속도로 소통 선 (켜져 있고 확대했을 때). 상·하행은 진행 방향 오른쪽으로 비켜 나란히 */
  function exflowLines() {
    const b = MapView.bounds();
    const ex = freshHighway(exNow, exGot);
    if (!L("exflow") || !exNow || !exStatic || !b || MapView.zoom() < EXFLOW_ZOOM) return [];
    const T = 0.5, box = { s: Math.floor(b.s / T) * T - T, n: Math.ceil(b.n / T) * T + T, w: Math.floor(b.w / T) * T - T, e: Math.ceil(b.e / T) * T + T };
    // 국가교통정보센터 자료가 없어도(중계 끊김) 같은 링크 선에 도로공사 검지기 등급만: 검지기 사이를 이은 옛 선은 길에서 벗어나 꺾였음 (2026-12-22)
    const its = Array.isArray(exStatic);
    // 화면 둘레 칸의 답에 고속도로 속도(h)도 들어 있어 전국 답보다 먼저 씀 (중계가 칸만 받음, 2026-12-22)
    const near = roadKeys.map(roadFresh).filter((v) => v && v.h);
    if (!ex && !near.length) return [];
    const s = ex && ex.s, v = ex && ex.v;
    const key = [box.s, box.n, box.w, box.e, exNow.t, exNow.vt, !!s, !!v, roadKeys.map((k) => (roadFresh(k) || {}).t || "").join(","), its ? exStatic.length : (exStatic.chains || []).length].join("|");
    if (key !== exKey) {
      exKey = key;
      exFlow = { width: 4, have: 3, lines: (its ? linkSegments(exStatic, Object.assign({}, s, ...near.map((x) => x.h)), box, highwayGrade(v)) : v && exStatic.vds ? flowSegments(exStatic.vds, exStatic.chains, v, box, exStatic.line) : [])
        .map(toLine) };
    }
    return [exFlow];
  }
  /** 국도·지방도 소통 선 (칸마다 따로 이음, 칸 경계에서 선이 끊겨도 색은 같음) */
  function roadflowLines() {
    if (!L("exflow") || !roadKeys.length || MapView.zoom() < ROADFLOW_ZOOM) return [];
    return roadKeys.flatMap((k) => {
      const ls = roadShapes.get(k), v = roadFresh(k);
      if (!ls || !v) return [];
      return [savedFlow("r" + k, (v.t || roadGot.get(k)) + ":" + ls.length, () => ({ width: 3, have: 2, lines: linkSegments(ls, v.s, ALL, roadGrade, ROAD_BRIDGE).map(toLine) }))];
    });
  }
  /** 시내 도로 소통 선 (국도·지방도보다 가늘게) */
  function townflowLines() {
    if (!L("exflow") || !townKeys.length || MapView.zoom() < TOWNFLOW_ZOOM) return [];
    return townKeys.flatMap((k) => {
      const ls = townShapes.get(k), v = townFresh(k);
      if (!ls || !v) return [];
      return [savedFlow("t" + k, (v.t || townGot.get(townParent(k))) + ":" + ls.length, () => ({ width: 2.5, have: 2, lines: linkSegments(ls.filter((l) => linkSpeed(l, v.s) > 0), v.s, ALL, roadGrade).map(toLine) }))];
    });
  }
  let retries = 0;
  const timer = setInterval(refresh, 120000);
  // 시간표 열차: 파일은 켰을 때 한 번 받고(이 브라우저에 저장), 자리는 5초마다 다시 계산 (서버 요청 없음)
  let metro = null, railAsked = false;
  const offRail = onRail((e) => { if (!alive) return; if (e && e.old) followTrain(e.nos, e.old); if (L("train")) onChange(); window.dispatchEvent(new Event("trainpick")); });
  // 고속·시외버스: 켰을 때 파일 두 개를 한 번 받고, 자리는 시간표로 셈함 (coachall.js, 서버 요청 없음)
  let coach = null, coachAsked = false;
  const loadCoach = () => {
    if (coachAsked || !L("coach")) return;
    coachAsked = true;
    Promise.all(["coach_weekday.tsv", "coach_paths.tsv"].map((f) => cachedText("data/files/" + f))).then(([t, p]) => { coach = coachNet(t, p); if (alive) onChange(); }).catch(() => { coachAsked = false; });
  };
  const coachMin = () => clockKST().sec / 60;
  /** 화면 안 버스: 가까이 보면 버스 그림(점으로 돌려줌), 멀거나 많으면 그림 한 장에 */
  function coachDots(b) {
    if (!coach || !L("coach")) { MapView.many([]); return []; }
    const clock = clockKST(), min = clock.sec / 60, z = MapView.zoom(), dLat = (b.n - b.s) * 0.1, dLng = (b.e - b.w) * 0.1;
    const list = coachesNow(coach, min, { s: b.s - dLat, n: b.n + dLat, w: b.w - dLng, e: b.e + dLng });
    if (z < COACH_ZOOM || list.length > COACH_MAX) {
      MapView.many(thin(list, MapView.metersPerPx()).map((x) => ({ id: x.id, lat: x.lat, lng: x.lng, color: COACH_COLOR, hollow: true, r: z < 9 ? 3 : 4.5 })));
      return [];
    }
    MapView.many([]);
    const days = [0, 1].map((back) => scheduleDay(addDays(seoulNow(), -back)));
    return list.map((x) => {
      const mark = coachMark(coach, x.i, z, coachOff(coach, x.i, min, (back) => days[back]));
      return { id: x.id, car: coachCarOf(coach, x.i), at: clock.ms, lat: x.lat, lng: x.lng, color: COACH_COLOR, ring: "#fff", r: 8, bus3d: { ...mark, dir: coachDir(coach, x, min) } };
    });
  }
  function coachCard(id) {
    if (!coach) return null;
    const x = coachInfo(coach, +id.slice(5), coachMin(), coachOff(coach, +id.slice(5), coachMin(), (back) => scheduleDay(addDays(seoulNow(), -back))));
    return `<div><b>${esc(x.title)}</b>${x.lines.map((l) => `<small>${esc(l)}</small>`).join("")}</div>${x.ends ? `<div class="flexrow"><button class="btn" ${act(() => go("coachmap", x.ends.join("~")))}>이 노선 버스 모두 보기</button></div>` : ""}`;
  }
  const loadTrains = () => {
    loadCoach();
    if (railAsked || !L("train")) return;
    railAsked = true;
    loadRail().catch(() => { railAsked = false; });
    Promise.all([cachedText("data/files/metro_trains.tsv"), cachedText("data/files/metro_paths.tsv").catch(() => "")]).then(([t, p]) => { metro = metroData(t, p); if (alive) onChange(); }).catch(() => { /* 파일 없음: 간선 열차만 */ });
    cachedText("data/files/subway_lines.json").then((t) => {
      seoulLines = Object.entries(JSON.parse(t)).map(([id, l]) => ({ id, ...l, adj: adjacency(l) }));
      if (alive) seoulPoll();
    }).catch(() => { /* 파일 없음: 수도권 지하철 빼고 */ });
  };
  // 수도권 지하철 실시간 위치 (서울 열린데이터광장 realtimePosition, 서버 /w/seoul/position/<노선> 10초 저장):
  // 화면 안에 역이 있는 노선만 SEOUL_POLL_MS 마다 (앱 지도와 같게, 하루 호출 한도 보호). 사이엔 달리는 방향으로 선로를 따라 앞으로 그림
  let seoulLines = null;
  const seoulGot = new Map();   // 노선 id → {at: 받은 때(ms), trains: [placeTrain…], busy}
  const seoulShown = new Map(); // "노선:열차번호" → 지난번 그린 자리 (뒤로 튀지 않게)
  // 화면 안을 지나는 노선: 역이 화면 안에 없어도 두 역 사이 선로가 지나가면 (확대해 역 사이만 볼 때 열차가 사라지던 것, 2026-12-08)
  const SEOUL_PAD = 0.01;
  const seoulInView = (b) => (seoulLines || []).filter((l) => l.edges.some(([i, j]) => {
    const p = l.stations[i], q = l.stations[j];
    return Math.min(p[1], q[1]) - SEOUL_PAD <= b.n && Math.max(p[1], q[1]) + SEOUL_PAD >= b.s && Math.min(p[2], q[2]) - SEOUL_PAD <= b.e && Math.max(p[2], q[2]) + SEOUL_PAD >= b.w;
  }));
  /** 화면 안 노선 중 오래된 것만 다시 받음 ([force]: 새로고침 단추) */
  function seoulPoll(force = false) {
    const b = MapView.bounds();
    if (!alive || !seoulLines || !L("train") || !b || MapView.zoom() < METRO_ZOOM || document.hidden) return Promise.resolve();
    return Promise.all(seoulInView(b).map((l) => {
      const g = seoulGot.get(l.id);
      if (g && (g.busy || (!force && Date.now() - g.at < SEOUL_POLL_MS * (MapView.zoom() < METRO_FAR_ZOOM ? 2 : 1)))) return g.busy || null;
      const busy = getText("w/seoul/position/" + encodeURIComponent(l.name)).then((t) => {
        const rows = JSON.parse(t).realtimePositionList || [];
        const trains = placeTrains(l, l.adj, rows);
        seoulGot.set(l.id, { at: Date.now(), trains });
      }).catch(() => { seoulGot.set(l.id, { at: Date.now() - SEOUL_POLL_MS + 5000, trains: g ? g.trains : [] }); })   // 못 받으면 5초 뒤 다시
        .finally(() => { if (alive) onChange(); });
      seoulGot.set(l.id, { ...(g || { at: 0, trains: [] }), busy });
      return busy;
    }));
  }
  const seoulTimer = setInterval(() => seoulPoll(), 5000);
  /** 지금 그린 열차 점 id → 카드 {title, lines} */
  const trainShown = new Map();
  const mins = (s) => Math.max(1, Math.round(s / 60));
  // 지연을 고쳐 자리가 바뀐 열차: 점 id → {key, pts} (map.js trainSlide 가 선로를 따라 옮김, 3초만)
  const slides = new Map(), SLIDE_KEEP_MS = 3000;
  /** 고친 열차가 새 자리로 미끄러져 가게. 보이던 열차가 지도 밖으로 나가면 지도도 따라감 */
  function followTrain(nos, old) {
    const to = railNow(nos[0]), b = MapView.bounds();
    if (!old || !to) return;
    const key = Date.now();
    for (const no of nos) slides.set("tr:r:" + no, { key, pts: slidePath(rail(), no, old, clockKST()) });
    // 넓은 화면은 왼쪽 목록(440px)이 지도를 덮고 있어 그 뒤로 가도 안 보임 (map.js fit 과 같음)
    const w = MapView.el.clientWidth, left = w && MapView.el.closest("#side") ? leftCover() / w : 0;
    const seen = (q, pad) => b.e > b.w && q.lat > b.s + (b.n - b.s) * pad && q.lat < b.n - (b.n - b.s) * pad && q.lng > b.w + (b.e - b.w) * Math.max(pad, left) && q.lng < b.e - (b.e - b.w) * pad;
    if (b && L("train") && seen(old, 0) && !seen(to, 0.06)) MapView.view(to.lat, to.lng, MapView.zoom());
  }
  /** 간선 열차 카드 내용 (지도 점·기차 탭이 같이 씀) */
  /** 열차가 떠난 날의 요일 (자정을 넘겨 달리는 열차는 어제) */
  const runDay = (p) => { const c = clockKST(); return c.sec / 60 < p.plan[0][1] - 60 && p.plan[p.plan.length - 1][2] > 1440 ? dayBefore(c) : c; };
  function railInfo(p) {
    // 카드·정차역 시각은 계획 시각 (p.plan). 평균 지연이 있으면 "계획 17:46 · 최근 2주 평균 3분 늦음" (이름은 trainlate.js avgName)
    const last = p.plan.length - 1, pn = p.plan[p.nextIdx], late = p.late ? p.late[p.nextIdx] : null;
    const user = p.lateSrc === "user", byAll = lateFrom(p.no) === "all", by = byAll ? "운영자가 고침" : "직접 고침";
    const cp = coupledText(p), all = [p, ...(p.coupled || [])], avg = avgName();
    const lateTxt = late == null ? "" : user ? (late > 0 ? ` · 오늘 ${late}분 늦음 (${by})` : ` · 오늘 정시 (${by})`) : late > 0 ? ` · ${avg.name} ${late}분 늦음` : ` · ${avg.name} 정시`;
    // 시각: 첫 역 출발, 끝 역 도착, 중간 역은 도착 (출발이 다르면 "도착–출발"), 지연이 있으면 뒤에 "+3분"
    const stopRow = (t, k, how) => {
      const [name, d, a] = t.plan[k];
      return { no: t.no, i: k, name, past: k < t.nextIdx, next: k === t.nextIdx,
        time: (how === "dep" ? hhmm(d % 1440) : how === "arr" || a === d ? hhmm(a % 1440) : `${hhmm(a % 1440)}–${hhmm(d % 1440)}`) + (t.late && t.late[k] > 0 ? ` +${t.late[k]}분` : "") };
    };
    // 중련이면 열차마다 출발지·도착지와 시각을 따로, 정차역은 붙기 전까지 따로 · 붙은 뒤 하나로 (2026-12-23 사용자)
    const groups = cp ? coupledGroups(p) : null, join = cp ? null : joinText(p.run, runDay(p));
    const ends = (t) => { const x = t.plan[0], y = t.plan[t.plan.length - 1]; return `${cp ? t.no + " · " : ""}${x[0]} ${hhmm(x[1] % 1440)} 출발 → ${y[0]} ${hhmm(y[2] % 1440)} 도착`; };
    return { title: cp ? cp.title : `${p.kind} ${p.no} · ${p.dest}행`, lines: [...(cp ? [cp.line] : []), ...all.map(ends), ...(join ? [join] : []),
      ...all.filter((t) => t.run && isExtra(t.run.remark)).map((t) => `${cp ? t.no + " · " : ""}정해진 날에만 다니는 임시열차예요`),
      (p.stopped ? `${p.next} 정차 중 · 계획 ${hhmm(pn[1] % 1440)} 출발` : `다음 정차 ${p.next} 계획 ${hhmm(pn[2] % 1440)} 도착`) + lateTxt + ` (약 ${mins(p.sec)}분 뒤)`],
      avgLate: !!p.late && !user, avg, userLate: user, lateAll: user && byAll,
      // 오늘 지연 고치기 (열차 카드 단추, trainpick.js): 열차마다 역 이름·지금 더한 분·고쳤는지
      lateCtl: { trains: all.map((t) => ({ no: t.no, names: t.plan.map((x) => x[0]), late: t.late || t.plan.map(() => 0), avg: !!t.avgLate, user: t.lateSrc === "user", reset: canReset(t.no), nextIdx: Math.min(t.nextIdx, t.plan.length - 1) })), set: putLate, reset: clearLate, forAll: lateForAll(), error: lateError(), avgName: avg.name },
      groups: () => (groups ? groups.map((g) => { const t = all.find((x) => x.no === g.no); return { title: g.title, rows: g.rows.map((r) => stopRow(t, r.i, r.time)) }; })
        : [{ title: null, rows: p.plan.map((_, k) => stopRow(p, k, k === 0 ? "dep" : k === last ? "arr" : "both")) }]) };
  }
  /** 화면 안 시간표 열차 점: 간선은 어느 축척에서나, 도시철도는 METRO_ZOOM 부터. at = 자리를 계산한 시각 (map.js trainTrail 이 그 시각의 자리로 이어 그림) */
  function trainDots(b) {
    trainShown.clear();
    const clock = clockKST(), z = MapView.zoom(), out = [];
    const dLat = (b.n - b.s) * 0.05, dLng = (b.e - b.w) * 0.05;
    const inB = (la, lo) => la >= b.s - dLat && la <= b.n + dLat && lo >= b.w - dLng && lo <= b.e + dLng;
    const net = rail();
    if (net) for (const p of coupleTrains(net, railPositions(net, clock))) {
      if (!inB(p.lat, p.lng)) continue;
      const id = "tr:r:" + p.no;
      trainShown.set(id, railInfo(p));
      const sl = slides.get(id);
      if (sl && Date.now() - sl.key > SLIDE_KEEP_MS) slides.delete(id);
      out.push({ id, car: railCar([p.no, ...(p.coupled || []).map((q) => q.no)], p.kind), at: clock.ms, slide: slides.get(id), lat: p.lat, lng: p.lng, color: railColor(p.kind), ring: "#fff", r: 8, bus3d: { rail: true, no: "", dir: p.dir, caption: z >= TRAIN_LABEL_ZOOM ? (p.coupled ? coupledText(p).label : `${p.kind} ${p.no}`) : null } });
    }
    if (metro && z >= METRO_ZOOM) {
      for (const p of metroPositions(metro, clock, metroLinesIn(metro, b))) {
        if (!inB(p.lat, p.lng)) continue;
        const line = metro.lines.get(p.key), id = `tr:m:${p.key}:${p.no}`;
        const nm = (x) => metro.stations.get(p.key + ":" + x.code)?.name || x.code, tm = (sec) => hhmm(Math.floor(sec / 60) % 1440);
        const s0 = p.stops[0], s1 = p.stops[p.stops.length - 1];
        trainShown.set(id, { line: "m:" + p.key, station: p.from.name, title: `${line.name} ${p.dest}행`, lines: [`${nm(s0)} ${tm(s0.dep)} 출발 → ${nm(s1)} ${tm(s1.arr)} 도착`, p.stopped ? `${p.from.name} 정차 중` : `${p.from.name} → ${p.to.name} (약 ${mins(p.sec)}분 뒤 도착)`],
          stops: () => p.stops.map((x, k) => ({ name: nm(x), time: tm(k === p.stops.length - 1 ? x.arr : x.dep), past: k < p.nextIdx, next: k === p.nextIdx })) });
        // 버스처럼 열차 모양 안에 노선 이름, 아래에 "OO행" (예전엔 동그라미에 15 축척부터 행선지만)
        out.push({ id, car: metroCar(p.key, p.no, line.lineName || line.name), at: clock.ms, lat: p.lat, lng: p.lng, color: line.color, ring: "#fff", r: 8, bus3d: { train: true, no: line.lineName || line.name, caption: z >= 14 ? `${p.dest}행 · 시간표` : null, dir: p.dir } });
      }
    }
    if (seoulLines && z >= METRO_ZOOM) {
      for (const l of seoulInView(b)) {
        const g = seoulGot.get(l.id);
        if (!g) continue;
        const sec = (clock.ms - g.at) / 1000;
        for (const t0 of g.trains) {
          const sk = l.id + ":" + t0.no, was = seoulShown.get(sk);
          const t = followTrack(l, l.adj, was, advanceTrain(l, t0, sec), was ? (clock.ms - was.ms) / 1000 : 0);
          t.ms = clock.ms;
          seoulShown.set(sk, t);
          if (!inB(t.lat, t.lng)) continue;
          const id = `tr:s:${l.id}:${t.no}`, at = l.stations[t.at][0];
          const state = t.status === 1 ? `${at} 도착` : t.status === 0 ? `${at} 진입 중` : t.status === 2 ? `${at} 출발` : `${at} 전 역 출발`;
          // 서울 API 는 출발역·정차역을 주지 않아 지금 역부터 행선지까지 노선의 역 (급행은 이 중 일부만 섬)
          const route = routeAhead(l.adj, t.at, t.destIdx), gone = t.status === 2 ? 1 : 0;
          trainShown.set(id, { live: true, line: l.id, station: at, title: `${l.name} ${t.dest ? t.dest + "행" : ""}`.trim(), lines: [[state, t.express && "급행", t.last && "막차"].filter(Boolean).join(" · "), `${Math.max(0, Math.round(sec))}초 전 받은 위치`],
            stopsNote: route.length > 1 ? `행선지까지 남은 역${t.express ? " (급행은 일부 역만 서요)" : ""} · 출발역은 실시간 자료에 없어요` : null,
            stops: route.length > 1 ? () => route.map((i, k) => ({ name: l.stations[i][0], time: "", past: k < gone, next: k === gone })) : null });
          // 상·하행이 같은 역에 서면 겹쳐서 가는 쪽 오른쪽으로 화면 7px 비킴
          const [la, ln] = sideOf(t, Math.min(80, MapView.metersPerPx() * 7));   // 멀리서 270m 까지 비켜서 확대한 뒤 선로 밖에 보였음
          out.push({ id, car: metroCar(l.id, t.no, l.name), at: clock.ms, lat: la, lng: ln, color: l.color, ring: "#fff", r: 8,
            bus3d: { train: true, no: l.name, dir: trainDir(l, t), state: z >= 14 && t.last ? "막차" : null, caption: z >= 14 ? [t.dest && `${t.dest}행`, t.express && "급행"].filter(Boolean).join(" · ") || null : null } });
        }
      }
    }
    return out;
  }
  const trainTimer = setInterval(() => { if (alive && !document.hidden && ((L("train") && (rail() || metro || seoulLines)) || (coach && L("coach")))) onChange(); }, TRAIN_TICK_MS);
  const offIdle = MapView.onIdle(refresh);
  // 다른 앱에 갔다 돌아오면 2분을 기다리지 않고 오래된 묶음만 바로 새로 (그사이 못 받은 묶음도)
  const offReturn = onReturn(() => { retries = 0; refresh(); });
  refresh();

  return {
    get on() { return on; },
    /**
     * 그릴 소통 선 묶음 [{lines: [{pts, color}], width, have}] (MapView.flow). 아래에 깔 것부터: 서울 도로, 시내 도로, 고속도로, 국도·지방도.
     * 한 방향 링크라 그릴 때 진행 방향 오른쪽으로 비켜 상·하행이 나란히. 바뀐 것이 없으면 지난번과 같은 묶음 객체
     */
    flows() {
      lateBar.hidden = !flowLate();
      const ex = [...townflowLines(), ...exflowLines(), ...roadflowLines()];
      if (!L("traffic") || !visible.length || !seoulAll) return ex;
      // 받아 둔 속도가 있는 링크 모두 (지도를 옮겨도 묶음이 그대로). 오래된 속도를 지우려고 1분마다 다시
      const now = Date.now();
      return [savedFlow("seoul", speedVer + ":" + Math.floor(now / 60000), () => ({
        width: 4, have: 6,   // 서울 링크도 상·하행이 12m 벌어져 있음 (길 가운데에서 6m)
        lines: seoulAll.flatMap((l) => {
          const s = speeds.get(l.id), color = s && now - (s[2] || 0) < SPEED_KEEP_MS ? speedColor(l.div, s[0]) : null;
          return color ? [{ pts: l.pts, color }] : [];
        }),
      })), ...ex];
    },
    /** 돌발 점(서울일 때), 확대했으면 공영자전거 대여소·주차장·편의시설·주유소·휴게소·CCTV 점(어디서나) — 켜져 있을 때 */
    dots() {
      const b = MapView.bounds();
      if (!on || !b) return [];
      // 공사·사고·통제 레이어에 이미 있는 돌발은 한 번만 (그 레이어가 보일 때)
      const shown = L("event") && MapView.zoom() >= EVENT_ZOOM ? events : [];
      const out = L("traffic") && inSeoul(b) ? acc.filter((a) => eventOn({ ...a, kind: a.type }) && !copyOf(a, shown)).map((a) => ({ id: "acc:" + a.id, lat: a.lat, lng: a.lng, color: RED, ring: "#fff", r: 7 })) : [];
      for (const [kind, k] of Object.entries(PLACE_KINDS)) if (L("pl:" + kind) && MapView.zoom() >= k.zoom) out.push(...placeDots(places[kind] || [], b));
      if (MapView.zoom() >= STORE_ZOOM) for (const kind of Object.keys(STORE_KINDS)) if (L("st:" + kind)) out.push(...storeDots(stores[kind]));
      if (L("park") && MapView.zoom() >= PARKING_ZOOM) out.push(...parkingDots(parks, b));
      if (L("gas") && MapView.zoom() >= GAS_ZOOM) out.push(...gasDots(gases, b));
      if (L("rest") && MapView.zoom() >= REST_ZOOM) out.push(...restDots(rests, b));
      if (L("cctv") && MapView.zoom() >= CCTV_ZOOM) out.push(...cctvDots(cctvs, b));
      if (L("dam") && MapView.zoom() >= DAM_ZOOM) for (const x of dams) {
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "dam:" + x.id, lat: x.lat, lng: x.lng, color: damColor(x.outflow), ring: "#fff", r: 8 });
      }
      if (L("warn") && warns) for (const z of warns.zones) {
        if (z.lat >= b.s && z.lat <= b.n && z.lng >= b.w && z.lng <= b.e) out.push({ id: "wr:" + z.key, lat: z.lat, lng: z.lng, color: warnColor(z.level), ring: "#fff", r: 11 });
      }
      if (L("ferry") && MapView.zoom() >= FERRY_ZOOM) for (const x of ferries) {
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "fy:" + x.code, lat: x.lat, lng: x.lng, color: x.ctrl ? RED : x.stopped ? AMBER : GREEN, ring: "#fff", r: x.ctrl ? 9 : x.stopped ? 7 : 6 });
      }
      if (L("river") && MapView.zoom() >= RIVER_ZOOM) {
        const all = MapView.zoom() >= RIVER_ALL_ZOOM;
        for (const x of rivers) {
          if ((!all && !(x.stage > 0)) || x.lat < b.s || x.lat > b.n || x.lng < b.w || x.lng > b.e) continue;
          out.push({ id: "rv:" + x.id, lat: x.lat, lng: x.lng, color: RIVER_COLORS[x.stage || 0], ring: "#fff", r: x.stage > 0 ? 8 : 5 });
        }
      }
      if (L("risk") && MapView.zoom() >= RISK_ZOOM) for (const x of risks) {
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "rk:" + x.id, lat: x.lat, lng: x.lng, color: riskColor(x.level), ring: "#fff", r: x.level >= 3 ? 9 : x.level === 2 ? 7 : 6 });
      }
      if (L("jam") && MapView.zoom() >= EXROAD_ZOOM) for (const x of jamList) {
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "jm:" + x.id, lat: x.lat, lng: x.lng, color: "#F08C00", ring: "#fff", r: 6 });
      }
      if (L("burst") && MapView.zoom() >= EXROAD_ZOOM) for (const x of bursts) {
        if (copyOf({ ...x, from: x.time }, shown)) continue;
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "bu:" + x.id, lat: x.lat, lng: x.lng, color: RED, ring: "#fff", r: 7 });
      }
      if (L("signal") && MapView.zoom() >= SIG_ZOOM) for (const x of liveSigs) {
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "sl:" + x.id, lat: x.lat, lng: x.lng, color: LIVE_SIG_COLOR, ring: "#fff", r: 6 });
      }
      if (L("signal") && MapView.zoom() >= SIG_ZOOM) for (const x of sigs) {
        if (x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "sg:" + x.id, lat: x.lat, lng: x.lng, color: SIG_COLOR, ring: "#fff", r: 5 });
      }
      if (L("event") && MapView.zoom() >= EVENT_ZOOM) events.forEach((x, i) => {
        if (eventOn(x) && x.lat >= b.s && x.lat <= b.n && x.lng >= b.w && x.lng <= b.e) out.push({ id: "ev:" + i, lat: x.lat, lng: x.lng, color: eventColor(x.kind), ring: "#fff", r: 7 });
      });
      if (L("bike") && MapView.zoom() >= BIKE_ZOOM) out.push(...bikeDots(bikes, b));
      if (L("train")) out.push(...trainDots(b));
      out.push(...coachDots(b));
      // 분류 단추 결과: 가까운 곳부터 이름표 (카카오·네이버 지도처럼), 왼쪽 목록도 같이 (home.js)
      if (chip) {
        const top = new Map(chipItems().slice(0, CHIP_LABEL_MAX).map((x) => [x.id, x.name]));
        for (let i = 0; i < out.length; i++) if (top.has(out[i].id)) out[i] = { ...out[i], label: top.get(out[i].id), r: 9 };
        queueMicrotask(emitChip);
      }
      // 관리자가 지도 고치기로 옮긴 점은 고친 자리에 (app.js 지도 고치기)
      return out.map((d) => { const f = placeFix(d.id); return f ? { ...d, lat: f[0], lng: f[1] } : d; });
    },
    /**
     * 열차 점을 누르면 기차 탭에서 보여 줌 (사용자 요청 2026-12-08). 간선 열차는 탭에서도 지금 시각으로 다시 계산,
     * 도시철도·서울 실시간은 지도가 그리는 동안 최신 내용, 아니면 누른 때 내용. 모르는 점이면 false
     */
    openTrain(id) {
      const snap = trainShown.get(id);
      if (!snap) return false;
      // 지하철·GTX·도시철도는 기차가 아니라 그 노선 화면으로 (2026-12-23 사용자 "gtx는 기차가 아닌데 기차로 뜨는데")
      if (snap.line) { go("subwayline", snap.line, { station: snap.station }); return true; }
      const net = rail(), no = id.startsWith("tr:r:") ? id.slice(5) : null;
      const get = no && net ? () => { const p = coupleTrains(net, railPositions(net, clockKST())).find((q) => String(q.no) === no || (q.coupled || []).some((c) => String(c.no) === no)); return p ? railInfo(p) : null; }
        : () => trainShown.get(id) || null;
      unfold();
      pickTrain(get, snap);
      return true;
    },
    /** 점을 눌렀을 때 카드 내용 (모르는 점이면 null) */
    card(id, fill) {
      if (id.startsWith("tr:c:")) return coachCard(id);
      if (id.startsWith("tr:")) { const x = trainShown.get(id); return x ? trainCardHtml(x) : null; }
      if (id.startsWith("acc:")) {
        const a = acc.find((x) => "acc:" + x.id === id);
        if (!a) return null;
        const kind = [a.type, a.sub].filter(Boolean).join(" · ");
        const when = eventWhen(a);
        return `<div><b>${esc(kind || "돌발")}</b><small>${esc(a.info.replace(/\n+/g, " "))}</small>${when ? `<small>${esc(when)}</small>` : ""}${foot("서울시 교통정보(TOPIS)", "traffic")}</div>`;
      }
      if (id.startsWith("wr:")) {
        const z = warns && warns.zones.find((v) => "wr:" + v.key === id);
        if (!z) return null;
        const [title, ...rest] = warnLines(z, warns.at);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}${foot("기상청", "warn")}</div>`;
      }
      if (id.startsWith("fy:")) {
        const x = ferries.find((v) => "fy:" + v.code === id);
        if (!x) return null;
        const [title, ...rest] = ferryLines(x);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}</div>`;
      }
      if (id.startsWith("rv:")) {
        const x = rivers.find((v) => "rv:" + v.id === id);
        if (!x) return null;
        const [title, ...rest] = riverLines(x);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}${foot("한강홍수통제소", "river")}</div>`;
      }
      if (id.startsWith("dam:")) {
        const x = dams.find((v) => "dam:" + v.id === id);
        if (!x) return null;
        const [title, ...rest] = damLines(x);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}${foot("한강홍수통제소", "dam")}</div>`;
      }
      if (id.startsWith("rk:")) {
        const x = risks.find((v) => "rk:" + v.id === id);
        if (!x) return null;
        const [title, ...rest] = riskLines(x);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}${foot("", "risk")}</div>`;
      }
      if (id.startsWith("sg:")) {
        const x = sigs.find((v) => "sg:" + v.id === id);
        if (!x) return null;
        const head = `<div><b>${esc(x.name)}</b><small>${esc(SIGNAL_REGIONS[x.r] || "")} 교차로 신호 운영계획</small>`;
        const foot = "<small>경찰청 UTIC 계획(하루 한 번 갱신)이라 감응·점멸 제어 등으로 실제와 다를 수 있고, 현시가 어느 방향인지는 이 자료에 없어요</small></div>";
        loadPlan(x).then((p) => fill(head + planLines(p).map((l) => `<small>${esc(l)}</small>`).join("") + foot));
        return head + "<small>신호 계획을 불러오는 중...</small>" + foot;
      }
      if (id.startsWith("sl:")) { const x = liveSigs.find((v) => "sl:" + v.id === id); return x ? signalCard(x) : null; }
      if (id.startsWith("bu:") || id.startsWith("jm:")) {
        const bu = id.startsWith("bu:"), x = (bu ? bursts : jamList).find((v) => id.slice(3) === v.id);
        if (!x) return null;
        const [title, ...rest] = bu ? burstLines(x) : jamLines(x);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}</div>`;
      }
      if (id.startsWith("ev:")) {
        const x = events[+id.slice(3)];
        if (!x) return null;
        const [title, ...rest] = eventLines(x);
        return `<div><b>${esc(title)}</b>${rest.map((l) => `<small>${esc(l)}</small>`).join("")}${foot("", "event")}</div>`;
      }
      if (id.startsWith("park:")) {
        const x = parks.find((v) => "park:" + v.id === id);
        if (!x) return null;
        return `<div><b>${esc(x.name)}</b>${parkingLines(x).map((l) => `<small>${esc(l)}</small>`).join("")}<small>전국주차장정보표준데이터 · ${esc(refNote(parkingRef()))}</small></div>`;
      }
      if (id.startsWith("pl:")) {
        const x = (places[id.split(":")[1]] || []).find((v) => "pl:" + v.id === id);
        if (!x) return null;
        return `<div><b>${esc(x.name)}</b>${x.lines.map((l) => `<small>${esc(l)}</small>`).join("")}<small>${x.kind === "ibk" ? "중소기업은행" : "공공데이터포털 표준데이터"} · ${esc(refNote(placeRef(x.kind)))}</small></div>`;
      }
      if (id.startsWith("cctv:")) {
        const x = cctvs.find((v) => "cctv:" + v.id === id);
        return x ? cctvCard(x) : null;
      }
      if (id.startsWith("rest:")) {
        const x = rests.find((v) => "rest:" + v.id === id);
        return x ? restCard(x, fill) : null;
      }
      if (id.startsWith("st:")) {
        const x = (stores[id.slice(3).split(":")[0]] || []).find((v) => "st:" + v.id === id);
        return x ? storeCard(x, fill) : null;
      }
      if (id.startsWith("gas:")) {
        const x = gases.find((v) => "gas:" + v.id === id);
        return x ? gasCard(x) : null;
      }
      if (id.startsWith("bike:")) {
        const x = bikes.find((v) => "bike:" + v.id === id);
        if (!x) return null;
        const now = x.bikes == null ? "실시간 대수 없음" : `대여 가능 ${x.bikes}대`;
        // 대수는 실시간: 받은 때를 배지로 (2026-12-21 "몇 분 전 자료" 점검, 서버가 1분 저장)
        const badge = x.bikes != null && bikeGot ? dataBadge(liveKind(bikeGot), bikeGot) + " " : "";
        return `<div><b>${esc(x.name)}</b><small>${badge}${now}${x.racks > 0 ? " · 거치대 " + x.racks : ""}</small>${x.info ? `<small>${esc(x.info)}</small>` : ""}<small>${x.id.startsWith("std:") ? "전국자전거대여소표준데이터" : x.id.includes(":") ? "한국지역정보개발원" : "서울시 따릉이"}</small></div>`;
      }
      return null;
    },
    destroy() { offRail(); MapView.flow([]); MapView.many([]); dropWait(); if (chip) ChipResults.set(null); alive = false; clearInterval(gotTimer); clearInterval(timer); clearInterval(trainTimer); clearInterval(seoulTimer); offIdle(); offReturn(); btn.remove(); menu.remove(); lateBar.remove(); chipBar.remove(); document.removeEventListener("pointerdown", closeChips); document.removeEventListener("pointerdown", closeMenu); },
  };
}
