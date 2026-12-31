// 공공데이터포털(apis.data.go.kr) 중계 규칙. Worker(index.js)와 시험(test/proxy.test.js)이 함께 쓴다.
// 앱은 키 없이 /dg/<기관번호>/<서비스>/<기능>?... 로 묻고, 서버가 키를 붙여 공공데이터포털에 묻는다.

export const UPSTREAM = "https://apis.data.go.kr/";

// 중계를 허락하는 기관(경로 첫 칸). 아무 공공데이터나 대신 불러 주는 열린 중계가 되지 않게
export const ALLOWED = [
  "1613000", // 국토교통부 TAGO (버스·지하철·기차·고속버스 등)
  "4641000", // 전주시 버스
  "6410000", // 경기도 버스
  "6260000", // 부산 버스
  "6290000", // 여수 버스
  "4810000", // 울산 버스
];

/** 앱이 보낸 경로("/dg/1613000/ArvlInfoInqireService/...")에서 공공데이터포털 경로("1613000/...")를 꺼냄. 허락하지 않은 경로면 null */
export function upstreamPath(pathname) {
  if (!pathname.startsWith("/dg/")) return null;
  const rest = pathname.slice(4);
  if (rest.includes("..") || rest.includes("//")) return null;
  const agency = rest.split("/")[0];
  return ALLOWED.includes(agency) && rest.length > agency.length + 1 ? rest : null;
}

/**
 * 울산 BIS 도착 저장 시간(초). 다른 도착과 같은 5초: 하루 한도를 아끼기보다 새로운 정보가 먼저 (사용자 요청, 2026-11-16).
 * 한도(개발계정 하루 1,000건)를 넘으면 앱·웹이 TAGO 도착으로 넘어감 (아래 ttlFor·busWebRequest)
 */
export const ULSAN_TTL = 5;

/**
 * 다시 쓸 시간(초). 버스 도착·위치는 5초(여러 사람이 같은 걸 보면 한 번만 부르되 늦어지지 않게),
 * 노선·정류장 목록처럼 잘 안 바뀌는 것은 하루, 주변 정류장은 1시간, 그 밖은 1분.
 */
export function ttlFor(path) {
  const p = path.toLowerCase();
  // 울산 BIS 도착 (웹 /w/bus/ulsan 과 같은 저장을 씀)
  if (p.includes("6310000/bis/getbusarrivalinfo")) return ULSAN_TTL;
  // 고속버스 지금 있는 곳: 기관 자료가 약 15분마다 바뀌어 5초마다 물을 까닭이 없음 (한도 하루 10,000건). 60 미만이라 지난 자료로 대신하지 않음
  if (p.includes("expbusarrinfo/getexpbusarrprdtinfo")) return 55;
  // 서울 버스(ws.bus.go.kr): buspos = 버스 위치, getStationByUid = 정류장 도착
  // 부산 stopArrByBstopid·광주 arriveInfo·여수 getArrInfoByStopID 는 이름에 arrival 이 없어 60초 저장되고 있었음 (도착이 최대 1분 늦게 보임)
  if (/arvl|buslc|location|arrival|arrive|arrinfo|arrby|realtime|position|buspos|stationbyuid|businfobyrouteid/.test(p)) return 5;
  if (/wthrwrn/.test(p)) return 300;           // 기상특보
  if (/imsopendata|getroadaccjson|disasterinfo/.test(p)) return 300;   // UTIC 돌발·도로위험, ITS 재난
  if (/plancrossroadinfo/.test(p)) return 86400;   // 신호 계획
  // 연안여객선 그날 운항 (해양교통안전공단): 1분 저장이면 하루 한도가 찼음 (2026-12-18 22:52). 통제 소식이 최대 5분 늦을 수 있음
  if (/oprt-schd/.test(p)) return 300;
  if (/prxmt|crdnt/.test(p)) return 3600;
  if (/schdul|kwrdfnd/.test(p)) return 86400;   // 지하철 역 시간표·역 찾기
  if (/strtpnt/.test(p)) return 1800;           // 기차 출발→도착 열차 (종류·요금)
  if (/ctycode|thrghsttn|sttnthrgh|routeinfo|routeno|sttnno|trminl|grad|sttnlist|nosun|drawing/.test(p)) return 86400;
  return 60;
}

/** 공공데이터포털 키: Encoding 키(%2F 포함)는 그대로, Decoding 키(+, / 포함)는 인코딩 (앱 Network.kt 와 같은 규칙) */
export function encodeKey(raw) {
  const k = raw.trim();
  return k.includes("%") ? k : encodeURIComponent(k);
}

/** 앱이 보낸 검색 조건에 키를 붙인 실제 요청 주소. 앱이 serviceKey 를 보내도 버리고 서버 키를 씀 */
export function upstreamUrl(path, search, rawKey) {
  const params = new URLSearchParams(search);
  params.delete("serviceKey");
  params.delete("ServiceKey");
  const q = params.toString();
  return `${UPSTREAM}${path}?serviceKey=${encodeKey(rawKey)}${q ? "&" + q : ""}`;
}

/** 저장해 둘 때 쓰는 이름 (키를 빼고 검색 조건을 정렬해 같은 요청이면 같은 이름) */
export function cacheKey(path, search) {
  const params = [...new URLSearchParams(search)].filter(([k]) => k.toLowerCase() !== "servicekey");
  params.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1));
  return `https://cache.tagohub/${path}?${new URLSearchParams(params).toString()}`;
}

/**
 * 마지막으로 받은 정상 응답을 따로 둘 시간(초): 기관이 안 될 때(국내 중계가 꺼져 Cloudflare 에서 바로 묻다 막힘, 한도 초과 등)
 * "받지 못했어요" 대신 지난 자료를 보여 주려고. 실시간(1분 미만 저장: 버스 도착·위치)은 지난 자료가 틀린 안내가 되므로 두지 않음.
 * 저장 시간의 12배까지, 하루를 넘지 않게 (1분 → 12분, 여객선·기상특보 5분 → 1시간, 기차 30분 → 6시간)
 */
export function lastTtl(ttl) { return ttl >= 60 ? Math.min(86400, ttl * 12) : 0; }
/** 지난 자료 저장 이름 */
export function lastKey(cacheUrl) { return "https://cache.tagohub/last/" + String(cacheUrl).replace(/^https:\/\/cache\.tagohub\//, ""); }
/** 국내 중계가 꺼져서 바로 물었는지 (krrelay.js upstreamFetch 가 붙인 X-Relay-Why) */
export function relayOff(res) { return /^(nourl|down)/.test((res && res.headers.get("X-Relay-Why")) || ""); }

/** 저장해도 되는 응답인지: 정상(200)이고 키·한도 오류가 아닌 것만 (오류를 저장하면 그동안 모두 오류를 받음) */
export function cacheable(status, body) {
  if (status !== 200) return false;
  // resultCode 99: 공공데이터포털이 잠시 바쁨("가용한 세션이 존재하지 않습니다") → 저장하면 그동안 모두 빈 답을 받음.
  // 이 오류는 XML 을 요청해도 JSON({"response":{"header":{"resultCode":99,…}}})으로 오기도 함 (2026-11-16 실측)
  return !/SERVICE_KEY_IS_NOT|LIMITED_NUMBER_OF_SERVICE|SERVICE_ACCESS_DENIED|returnAuthMsg|SERVICE ERROR|APPLICATION_ERROR|<resultCode>99<\/resultCode>|"resultCode"\s*:\s*"?99\b/.test(body);
}

// ── 여러 기관 중계 (/h/<http|https>/<호스트>/<경로>) ──────────────────────────────
// 앱은 키 자리에 자리표시("TAGOHUB_<키 이름>")를 넣어 보내고, 서버가 같은 이름의 비밀 값으로 바꿔 넣는다.
// 키가 주소의 검색 조건·경로·Authorization 헤더 어디에 있든 같은 방식이라 기관마다 따로 짜지 않아도 됨.

// 중계를 허락하는 호스트 (기본 포트만)
export const HOSTS = [
  "apis.data.go.kr",       // 공공데이터포털: TAGO·지자체 버스·공항·코레일 등
  "openapi.kric.go.kr",    // 철도공사 지하철
  "swopenapi.seoul.go.kr", // 서울 실시간 지하철 (키가 경로에)
  "t-data.seoul.go.kr",    // 서울 신호등
  "data.ex.co.kr",         // 한국도로공사
  "ws.bus.go.kr",          // 서울 버스 (공공데이터포털 키. 빠져 있어 앱이 자리표시 키를 그대로 보내 HTTP 401 이 났음)
  "apihub.kma.go.kr",      // 기상청 API허브 (해양 관측: 여객선 출항지 근처 파고·바람, 키 authKey)
  "bigdata.kepco.co.kr",   // 한국전력 전력데이터 개방포털 (전기차 충전소, 키 apiKey)
  "openapi.its.go.kr",     // 국가교통정보센터 (9443 포트, 국내 중계로만)
  "www.utic.go.kr",        // 도시교통정보센터 (등록한 IP 에서만 답해서 국내 중계로만)
  "tsihub.utic.go.kr",     // 도시교통정보센터 신호 계획 (국내 중계로만)
];

/**
 * 국내 중계(집 PC)로만 답을 받는 호스트 → 실제로 물을 주소 앞부분 (2026-12-24 앱에서 ITS·UTIC 키를 빼려고).
 * 중계를 못 거친 답은 "허용된 IP가 아닙니다" 같은 안내라 저장하지도 내보내지도 않음
 */
export const RELAY_ONLY = {
  "openapi.its.go.kr": "https://openapi.its.go.kr:9443",
  "www.utic.go.kr": "https://www.utic.go.kr",
  "tsihub.utic.go.kr": "http://tsihub.utic.go.kr",
};

/**
 * 호스트마다 앱이 실제로 쓰는 길 앞부분만 (2026-12-22). 앱 공통 토큰은 APK 를 뜯으면 나오므로, 토큰이 새어 나가도
 * 우리 키로 아무 공공데이터나 부르지는 못하게. 앱에 새 자료를 넣으면 여기에도 더함
 */
export const HOST_PATHS = {
  "apis.data.go.kr": ["1613000", "1360000", "4641000", "4810000", "6260000", "6290000", "6300000", "6310000", "6410000",
    "B551177", "B551178", "B551457", "B551982", "B552584", "B553881", "B554035"],
  "openapi.kric.go.kr": ["openapi/trainUseInfo"],
  "swopenapi.seoul.go.kr": ["api/subway"],
  "t-data.seoul.go.kr": ["apig/apiman-gateway/tapi"],
  "data.ex.co.kr": ["openapi", "exopenapi"],
  "ws.bus.go.kr": ["api/rest"],
  "apihub.kma.go.kr": ["api/typ01/url/sea_obs.php"],
  "bigdata.kepco.co.kr": ["openapi/v1/EVchargeManage.do"],
  "openapi.its.go.kr": ["cctvInfo", "eventInfo", "disasterInfo", "vslInfo", "vmsInfo", "posIncidentInfo", "trafficInfo", "bypassFCastInfo"],
  "www.utic.go.kr": ["guide/imsOpenData.do", "guide/getRoadAccJson.do"],
  "tsihub.utic.go.kr": ["tsi/api/PlanCrossRoadInfoService"],
};

// 서버 비밀 값으로 둘 수 있는 키 이름 (자리표시 TAGOHUB_<이름>)
export const KEY_NAMES = [
  "TAGO_SERVICE_KEY", "KLID_BUS_KEY", "KAC_API_KEY", "KRIC_SUBWAY_KEY",
  "SEOUL_SIGNAL_KEY", "EX_API_KEY", "SEOUL_SUBWAY_KEY",
  "KMA_HUB_KEY", "KEPCO_API_KEY", "ITS_API_KEY", "UTIC_API_KEY",
];
export const PLACEHOLDER = /TAGOHUB_([A-Z_]+?_KEY)/g;
/**
 * 기관마다 채워 줄 키 (2026-12-25). 예전엔 어느 기관에 물어도 어느 키든 채워서, 앱 토큰을 뽑은 사람이
 * 다른 기관의 키를 엉뚱한 곳에 보내게 할 수 있었음. 앱에 새 자료를 넣으면 여기에도 더함
 */
const DATA_KEYS = ["TAGO_SERVICE_KEY", "KLID_BUS_KEY", "KAC_API_KEY"];
export const HOST_KEYS = {
  "apis.data.go.kr": DATA_KEYS, "ws.bus.go.kr": DATA_KEYS,
  "openapi.kric.go.kr": ["KRIC_SUBWAY_KEY"], "swopenapi.seoul.go.kr": ["SEOUL_SUBWAY_KEY"], "t-data.seoul.go.kr": ["SEOUL_SIGNAL_KEY"],
  "data.ex.co.kr": ["EX_API_KEY"], "apihub.kma.go.kr": ["KMA_HUB_KEY"], "bigdata.kepco.co.kr": ["KEPCO_API_KEY"],
  "openapi.its.go.kr": ["ITS_API_KEY"], "www.utic.go.kr": ["UTIC_API_KEY"], "tsihub.utic.go.kr": ["UTIC_API_KEY"],
};
/** https 를 안 주는 곳 (2026-12-25 확인). 나머지는 앱이 http 로 보내도 https 로 물음: 키가 암호화 없이 나가지 않게 */
export const PLAIN_HOSTS = new Set(["ws.bus.go.kr", "swopenapi.seoul.go.kr", "tsihub.utic.go.kr"]);
/** 밖으로 내보낼 오류 글: 키가 들어 있을 수 있는 주소를 지우고 자름 */
export const safeError = (e, max = 80) => String((e && e.message) || e).replace(/https?:\/\/\S*/gi, "").trim().slice(0, max);
/** 기관이 보낸 글에 우리 키가 섞여 있으면(오류 화면이 요청 주소를 되돌려 적는 곳) 지움 */
export function hideKeys(text, env, names = KEY_NAMES) {
  let t = String(text);
  for (const n of names) {
    const v = (env[n] || "").trim();
    if (v) for (const x of new Set([v, encodeKey(v), encodeURIComponent(v), decodeKey(v)])) if (x) t = t.split(x).join("***");
  }
  return t;
}
const decodeKey = (v) => { try { return decodeURIComponent(v); } catch { return v; } };

/** "/h/https/apis.data.go.kr/1613000/..." → { scheme, host, path }. 허락하지 않은 것이면 null */
export function hostTarget(pathname) {
  const m = /^\/h\/(https?)\/([a-z0-9.-]+)(\/.*)?$/.exec(pathname);
  if (!m || !HOSTS.includes(m[2])) return null;
  const path = m[3] || "/";
  if (path.includes("..") || path.includes("//") || /%2e|%2f|%5c/i.test(path)) return null;
  if (!HOST_PATHS[m[2]].some((p) => path === "/" + p || path.startsWith("/" + p + "/"))) return null;
  return { scheme: PLAIN_HOSTS.has(m[2]) ? m[1] : "https", host: m[2], path };
}

/** 글자 안의 자리표시를 비밀 값으로 바꿈. [encode] 면 주소에 넣을 수 있게 인코딩. 없는 키나 [allowed] 에 없는 키를 쓰면 그 이름을 던짐 */
export function fillKeys(text, env, encode, allowed = KEY_NAMES) {
  return text.replace(PLACEHOLDER, (_, name) => {
    const v = allowed.includes(name) ? env[name] : undefined;
    if (!v) throw new Error("missing " + name);
    return encode ? encodeKey(v) : v.trim();
  });
}

// ── 웹 버전 (/w/dg/<기관>/<서비스>/<기능>) ─────────────────────────────────────
// 웹 페이지에는 앱 토큰을 넣을 수 없으므로(누구나 볼 수 있음) 토큰 없이 받되, 실시간 버스 도착·위치만,
// 정해진 질의 이름·값 모양만 허락한다. 결과는 앱과 같은 저장(5초)을 같이 쓰고, 주소(IP)마다 분당 요청 수를 제한한다.
export const WEB_OPS = {
  "1613000/ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList": ["cityCode", "nodeId"],
  "1613000/BusLcInfoInqireService/getRouteAcctoBusLcList": ["cityCode", "routeId"],
  // 부산 노선 버스 위치 (부산 BIMS): TAGO 보다 한 정류장쯤(30~60초) 먼저 바뀌고 GPS·자료 시각·저상 여부를 줌 (2026-11-26 1001번 비교)
  "6260000/BusanBIMS/busInfoByRouteId": ["lineid"],
  // 광주 노선 버스 위치 (광주 BIS, LINE_ID = TAGO 노선 id KJB 뒤 숫자): TAGO 보다 12~25초 먼저 바뀜 (2026-11-26 518번 비교). JSON 으로 답함
  "6290000/gj_bis/busLocationInfo": ["LINE_ID"],
  // 부산·광주·여수 정류장 도착 (지역 BIS, 앱 RegionalBus 와 같은 자료): 지역 API 가 있으면 TAGO 보다 먼저 씀 (2026-12-07 사용자)
  "6260000/BusanBIMS/stopArrByBstopid": ["bstopid"],
  "6290000/gj_bis/arriveInfo": ["BUSSTOP_ID"],
  "4810000/arrive/getArrInfoByStopID": ["busStopID"],
  // 노선 정류장·기본 정보 (서버 자료 조각에 없는 노선: 전주·제주·교통안전공단 등, 하루 저장)
  "1613000/BusRouteInfoInqireService/getRouteAcctoThrghSttnList": ["cityCode", "routeId"],
  "1613000/BusRouteInfoInqireService/getRouteInfoIem": ["cityCode", "routeId"],
  // 정류장을 지나는 노선 (운행 안 할 때도 정류장 화면에 노선을 다 보이게, 하루 저장)
  "1613000/BusSttnInfoInqireService/getSttnThrghRouteList": ["cityCode", "nodeid"],
  // 정류장 자리 주변의 TAGO 정류장 (정류장 파일에 없는 같은 자리 정류장 찾기: 익산 ISB… 등). 좌표는 정류장 좌표만 씀
  "1613000/BusSttnInfoInqireService/getCrdntPrxmtSttnList": ["gpsLati", "gpsLong"],
  // 지하철: 역 찾기, 역 시간표 (하루 저장)
  "1613000/SubwayInfo/GetKwrdFndSubwaySttnList": ["subwayStationName"],
  "1613000/SubwayInfo/GetSubwaySttnAcctoSchdulList": ["subwayStationId", "dailyTypeCode", "upDownTypeCode"],
  // 기차: 출발역 → 도착역 그날 열차 (종류·요금)
  "1613000/TrainInfo/GetStrtpntAlocFndTrainInfo": ["depPlaceId", "arrPlaceId", "depPlandTime"],
  // 고속·시외버스: 출발 → 도착 그날 버스 (등급·요금), 시외버스 터미널 찾기
  "1613000/ExpBusInfo/GetStrtpntAlocFndExpbusInfo": ["depTerminalId", "arrTerminalId", "depPlandTime"],
  // 고속버스 지금 있는 곳(이름)·도착 예정 (지도 #/coachmap). 터미널 번호는 위 터미널 ID(NAEK021)의 뒤 세 자리
  "1613000/ExpBusArrInfo/GetExpBusArrPrdtInfo": ["depTmnCd", "arrTmnCd"],
  "1613000/SuburbsBusInfo/GetStrtpntAlocFndSuberbsBusInfo": ["depTerminalId", "arrTerminalId", "depPlandTime"],
  "1613000/SuburbsBusInfo/GetSuberbsBusTrminlList": ["terminalNm"],
  // 연안여객선 그날 운항 스케줄 (한국해양교통안전공단, 하루 700편 남짓을 한 번에, 1분 저장). 앱 data/Ferry.kt 와 같은 자료
  "B554035/oprt-schd-info-v2/get-oprt-schd-info-v2": ["rlvtYmd"],
  // 기상특보 지금 발효·예비특보 (기상청, 글로 옴: 웹 warn.js 가 구역별로 나눔). 질의 없음, 5분 저장
  "1360000/WthrWrnInfoService/getPwnStatus": [],
};
const WEB_VALUE = {
  bstopid: /^\d{9,10}$/, BUSSTOP_ID: /^\d{1,6}$/, busStopID: /^\d{9}$/,
  cityCode: /^\d{1,6}$/, nodeId: /^[A-Za-z0-9_]{1,24}$/, nodeid: /^[A-Za-z0-9_]{1,24}$/, gpsLati: /^3[3-8]\.\d{1,6}$/, gpsLong: /^12[4-9]\.\d{1,6}$|^13[01]\.\d{1,6}$/, routeId: /^[A-Za-z0-9_-]{1,24}$/, lineid: /^\d{10}$/, LINE_ID: /^\d{1,6}$/,
  subwayStationName: /^[가-힣A-Za-z0-9 ()·.-]{1,20}$/, subwayStationId: /^[A-Za-z0-9]{1,16}$/,
  dailyTypeCode: /^0[123]$/, upDownTypeCode: /^[UD]$/,
  depPlaceId: /^NAT\d{6}$/, arrPlaceId: /^NAT\d{6}$/, depPlandTime: /^20\d{6}$/,
  depTerminalId: /^NA[A-Z0-9]{3,10}$/, arrTerminalId: /^NA[A-Z0-9]{3,10}$/, terminalNm: /^[가-힣A-Za-z0-9 ()·.-]{1,20}$/,
  depTmnCd: /^\d{3}$/, arrTmnCd: /^\d{3}$/,
  rlvtYmd: /^20\d{6}$/,
};
/** 한 번에 받는 개수 (지하철 역 시간표는 하루치가 수백 개라 한 쪽에) */
const WEB_ROWS = {
  "1613000/SubwayInfo/GetSubwaySttnAcctoSchdulList": "1000", "1613000/BusRouteInfoInqireService/getRouteAcctoThrghSttnList": "1000", "1613000/BusSttnInfoInqireService/getSttnThrghRouteList": "300", "1613000/TrainInfo/GetStrtpntAlocFndTrainInfo": "300",
  "1613000/ExpBusInfo/GetStrtpntAlocFndExpbusInfo": "300", "1613000/SuburbsBusInfo/GetStrtpntAlocFndSuberbsBusInfo": "300",
  "B554035/oprt-schd-info-v2/get-oprt-schd-info-v2": "1000",
};

/** "/w/dg/1613000/..." + 검색 조건 → {path, search} (질의는 허락한 것만, 쪽 번호·개수는 정해 둠). 허락하지 않으면 null */
export function webRequest(pathname, search) {
  if (!pathname.startsWith("/w/dg/")) return null;
  const path = pathname.slice(6);
  const names = WEB_OPS[path];
  if (!names) return null;
  const given = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const n of names) {
    const v = given.get(n);
    if (v == null || !WEB_VALUE[n].test(v)) return null;
    out.set(n, v);
  }
  out.set("pageNo", "1");
  out.set("numOfRows", WEB_ROWS[path] || "100");
  // 여객선 스케줄은 _type 을 모르는 이름이라며 거절함(NOT_MANAGE_PARAM) → dataType=JSON
  if (path.startsWith("B554035/") || path.startsWith("1360000/")) out.set("dataType", "JSON");
  else out.set("_type", "xml");
  return { path, search: "?" + out.toString() };
}

// ── 웹 버전 한국도로공사 (/w/ex/<기능>?pageNo=N) ─────────────────────────────────
// 고속도로 돌발 문자정보·정체 구간·주유 가격만. 키(EX_API_KEY)는 서버가 붙이고, 쪽 번호만 받음. 값은 저장 시간(초)
export const WEB_EX = {
  "burstInfo/realTimeSms": 120,
  "odtraffic/trafficAmountByCongest": 120,
  "business/curStateStation": 21600,
  // 휴게소 상세 (웹 지도 휴게소 점을 눌렀을 때): 편의시설·입점 브랜드·대표 메뉴. 휴게소 번호(stdRestCd) 하나씩, 하루 저장
  "restinfo/restConvList": 86400,
  "restinfo/restBrandList": 86400,
  "restinfo/restBestfoodList": 86400,
};

/** "/w/ex/burstInfo/realTimeSms" + "?pageNo=2" → { path, page, ttl }. 허락하지 않으면 null */
export function exWebRequest(pathname, search) {
  if (!pathname.startsWith("/w/ex/")) return null;
  const path = pathname.slice(6);
  const ttl = WEB_EX[path];
  if (!ttl) return null;
  const q = new URLSearchParams(search);
  const p = q.get("pageNo") || "1";
  if (!/^([1-9]|1\d|20)$/.test(p)) return null;
  // 휴게소 상세는 휴게소 번호(6자리)가 꼭 있어야 함
  let extra = "";
  if (path.startsWith("restinfo/")) {
    const cd = q.get("stdRestCd") || "";
    if (!/^\d{6}$/.test(cd)) return null;
    extra = "&stdRestCd=" + cd;
  }
  return { path, page: p, ttl, extra };
}

/** 속도(km/h)로 매기는 등급: 이 이상 원활, 이 이상 서행, 그 밑 정체 */
export const EX_FREE_KMH = 70, EX_SLOW_KMH = 40;
/** 5분 동안 지나간 차가 이보다 적고 점유율(%)도 이보다 낮으면 정체로 보지 않음 (한두 대가 느린 것) */
export const EX_FEW_CARS = 5, EX_FEW_SHARE = 5;
/**
 * 검지기 한 줄의 등급 (0 자료 없음). 도로공사 grade 를 그대로 쓰면 밤에 차가 몇 대 없을 때 엉뚱했음 (사용자 보고 2026-12-08:
 * 호남선 서전주IC→전주IC 가 안 밀리는데 빨강 — 5분에 3대, 그 몇 대가 느려 정체. 시속 77~95km 인데 '서행'인 줄도 전국 수백 개) →
 * 속도로 매기고, 차가 너무 적으면 원활. 속도가 없으면 도로공사 등급
 */
export function exFlowGrade(r) {
  const g = parseInt(r.grade, 10);
  if (!(g >= 1 && g <= 3)) return 0;
  const sp = parseInt(r.speed, 10);
  if (!(sp > 0)) return g;
  const mine = sp >= EX_FREE_KMH ? 1 : sp >= EX_SLOW_KMH ? 2 : 3;
  const cars = parseInt(r.trafficAmout, 10), share = parseInt(r.shareRatio, 10);
  if (mine > 1 && Number.isFinite(cars) && cars < EX_FEW_CARS && !(share >= EX_FEW_SHARE)) return 1;
  return mine;
}

// ── 측정 시각 "202612222035"(한국 시각) ──
/** → ms. 모양이 다르거나 [now] 보다 10분 넘게 미래면 null (잘못된 값 하나가 전체를 새것으로 만들지 않게) */
export function kstMs(t, now = Infinity) {
  const m = /^(20\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(t || ""));
  if (!m) return null;
  const v = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 9, +m[5]);
  return v > now + 10 * 60000 ? null : v;
}
/** 읽을 수 있는 것 중 가장 새 시각의 글자 (없으면 null) */
export function newestTime(list, now = Date.now()) {
  let best = null, ms = -Infinity;
  const seen = new Set();
  for (const t of list) {
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const v = kstMs(t, now);
    if (v != null && v > ms) { ms = v; best = t; }
  }
  return best;
}
const BEHIND_MS = 20 * 60000;
/** 가장 새 줄보다 20분 넘게 뒤처졌거나, 다른 줄은 시각이 있는데 이 줄만 못 읽는지 */
export const behind = (t, newest) => t !== newest && newest != null && !(Math.abs(kstMs(newest) - (kstMs(t) ?? -Infinity)) <= BEHIND_MS);

/**
 * 웹 고속도로 소통 (/w/ex/flow): 한국도로공사 실시간 구간 소통(odtraffic/trafficAmountByRealtime)은 쪽 수와 상관없이
 * 전국 약 8천 건(2.2MB)을 한 번에 줌 → 검지기마다 [등급, 속도, 구간 번호] 와 구간 이름만 남김 (약 수백 KB).
 * 등급 1 원활·2 서행·3 정체, 0(자료 없음)은 뺌. 같은 검지기가 여럿이면 나쁜 등급(같으면 느린 것). 등급은 [exFlowGrade]
 */
export function exFlowCompact(body, now = Date.now()) {
  const root = JSON.parse(body);
  if (String(root.code || "").toUpperCase() !== "SUCCESS") throw new Error(root.message || root.code || "응답 오류");
  const rows = Array.isArray(root.list) ? root.list : [];
  const v = {}, z = {};
  // 가장 새 측정 시각 (첫 줄 검지기만 멈춰 있어도 전체를 옛 자료로 보지 않게). 그보다 20분 넘게 뒤처진 줄은 뺌:
  // 검지기 하나가 아침 정체에서 멈추면 밤에도 그 구간이 빨강이었음 (2026-12-25). 자료 전체가 평소에도 15~20분 늦게 와서 지금 시각과는 비교하지 않음
  const atOf = (r) => (r.stdDate && r.stdHour ? String(r.stdDate) + String(r.stdHour) : null);
  const t = newestTime(rows.map(atOf), now);
  for (const r of rows) {
    if (behind(atOf(r), t)) continue;
    const g = exFlowGrade(r), id = String(r.vdsId || "").trim();
    if (!g || id.length < 6) continue;
    const sp = parseInt(r.speed, 10);
    const old = v[id];
    if (old && (old[0] > g || (old[0] === g && (old[1] ?? 1e9) <= (sp ?? 1e9)))) continue;
    const zone = String(r.conzoneId || "").trim();
    v[id] = [g, Number.isFinite(sp) ? sp : null, zone];
    if (zone && !z[zone]) z[zone] = [String(r.routeName || "").trim(), String(r.conzoneName || "").trim()];
  }
  return { t, v, z };
}

/** 한국도로공사 요청 주소 (한 쪽 99건이 최대) */
export function exUrl(path, page, key, extra = "") {
  return `https://data.ex.co.kr/openapi/${path}?key=${encodeURIComponent(key.trim())}&type=json&numOfRows=99&pageNo=${page}${extra}`;
}

// ── 웹 버전 서울 실시간 지하철 (/w/seoul/arrival/<역 이름>) ──────────────────────
/** "/w/seoul/arrival/서울" → { name, ttl }. 역 이름 모양이 아니면 null */
export function seoulWebRequest(pathname) {
  const m = /^\/w\/seoul\/arrival\/([^/]+)$/.exec(pathname);
  if (!m) return null;
  let name;
  try { name = decodeURIComponent(m[1]); } catch { return null; }
  // 서울시 이름에 빈칸·쉼표가 든 역이 있음: "4.19 민주묘지", "남한산성입구(성남법원,검찰청)" (2026-12-24)
  if (!/^[가-힣A-Za-z0-9()·.][가-힣A-Za-z0-9()·., ]{0,19}$/.test(name)) return null;
  return { name, ttl: 10 };
}

/** 서울 실시간 열차 위치를 물을 수 있는 노선 이름 (서울 열린데이터광장 realtimePosition, 앱 SeoulLines.apiName) */
export const SEOUL_POSITION_LINES = ["1호선", "2호선", "3호선", "4호선", "5호선", "6호선", "7호선", "8호선", "9호선", "경의중앙선", "공항철도", "경춘선",
  "수인분당선", "신분당선", "경강선", "우이신설선", "서해선", "신림선", "GTX-A"];
/** "/w/seoul/position/2호선" → { line, ttl }. 노선 열차 위치 (웹 지하철 노선 화면, 10초 저장). 모르는 노선이면 null */
export function seoulPositionRequest(pathname) {
  const m = /^\/w\/seoul\/position\/([^/]+)$/.exec(pathname);
  if (!m) return null;
  let line;
  try { line = decodeURIComponent(m[1]); } catch { return null; }
  return SEOUL_POSITION_LINES.includes(line) ? { line, ttl: 10 } : null;
}
/** 서울 열린데이터광장 노선 열차 위치 (JSON, 앞 300건) */
export function seoulPositionUrl(line, key) {
  return `http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(key.trim())}/json/realtimePosition/0/300/${encodeURIComponent(line)}`;
}

/** 서울 열린데이터광장 역 도착 (JSON, 앞 60건). 키는 주소 안에 들어감 */
export function seoulArrivalUrl(name, key) {
  return `http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(key.trim())}/json/realtimeStationArrival/0/60/${encodeURIComponent(name)}`;
}

// ── 웹 버전 한국공항공사 (/w/kac/<기능>) ─────────────────────────────────────────
// 공항 혼잡도·소요시간·주차장(전국 한 번에, 2분 저장)과 공항별 하루 실시간 운항(1분 저장)만
const KAC_FIXED = {
  "airport-congestion/v1": "20", "airport-congestion/v2": "20", "airport-process-time/v1": "20", "parking-congestion/info": "100",
};

/** "/w/kac/flight-aircraft-status/info?air=GMP&date=20261105&pageNo=2" → { path, search, ttl }. 허락하지 않으면 null */
export function kacWebRequest(pathname, search) {
  if (!pathname.startsWith("/w/kac/")) return null;
  const path = pathname.slice(7);
  if (KAC_FIXED[path]) return { path, search: `&type=json&pageNo=1&numOfRows=${KAC_FIXED[path]}`, ttl: 120 };
  if (path !== "flight-aircraft-status/info") return null;
  const p = new URLSearchParams(search);
  const air = p.get("air") || "", date = p.get("date") || "", page = p.get("pageNo") || "1";
  if (!/^[A-Z]{3}$/.test(air) || !/^20\d{6}$/.test(date) || !/^([1-9]|10)$/.test(page)) return null;
  return { path, search: `&type=json&pageNo=${page}&numOfRows=100&schAirCode=${air}&schStTime=${date}0000&schEdTime=${date}2359`, ttl: 60 };
}

// ── 웹 버전 실시간 신호등 (/w/signal/seoul/<교차로 ID>, /w/signal/ulsan/map|now) ────────
/** → { kind, id?, ttl }. 서울은 교차로 하나(3초 저장), 울산은 교차로 목록(하루)·지금 신호 전체(3초) */
/**
 * 웹 지도 범위 버스 (초정밀 버스, 공공데이터포털 B551982/rte): 노선 기준정보(routes, 하루 저장)·실시간 위치(pos, 4초 저장).
 * 자료를 주는 곳은 15개 시·군 (site/js/busdata.js KLID_REGIONS). 한 쪽 1000줄, 30쪽까지:
 * 지난 위치가 섞여 쌓여 충주 19쪽·구미 17쪽이고 새 위치가 모든 쪽에 흩어져 있음 (2026-11-25, 9쪽까지만 받아 버스가 빠졌음)
 */
export function klidWebRequest(pathname) {
  const m = /^\/w\/klid\/(routes|pos)\/(\d{10})\/([1-9]|[12]\d|30)$/.exec(pathname);
  if (!m) return null;
  return { op: m[1] === "routes" ? "mst_info" : "rtm_loc_info", code: m[2], page: +m[3], ttl: m[1] === "routes" ? 86400 : 4 };
}

/**
 * 교통안전공단 버스정보시스템(tsbis.kr) 노선 버스 위치: /w/tsbis/vehicles/<노선 9자리> (우리 TSB 노선 id 에서 TSB 뺀 것).
 * TAGO 에 안 오는 시골 노선 버스가 여기에는 있음 (홍천·봉화·합천, 2026-12-08). 4초 저장
 * 정류장 도착: /w/tsbis/arrivals/<정류장 9자리> (TAGO 는 구례에서 4~9초, 여기는 0.1초, 2026-12-30). 5초 저장
 */
export function tsbisWebRequest(pathname) {
  const m = /^\/w\/tsbis\/(vehicles|arrivals)\/(\d{9})$/.exec(pathname);
  if (!m) return null;
  return m[1] === "vehicles" ? { id: m[2], kind: m[1], url: `https://www.tsbis.kr/api/routes/${m[2]}/vehicles`, ttl: 4 }
    : { id: m[2], kind: m[1], url: `https://www.tsbis.kr/api/stations/${m[2]}/arrivals`, ttl: 5 };
}

export function signalWebRequest(pathname) {
  let m = /^\/w\/signal\/seoul\/(\d{1,10})$/.exec(pathname);
  if (m) return { kind: "seoul", id: m[1], ttl: 3 };
  m = /^\/w\/signal\/ulsan\/(map|now)$/.exec(pathname);
  if (m) return { kind: "ulsan", op: m[1] === "map" ? "crsrd_map_info" : "tl_drct_info", ttl: m[1] === "map" ? 86400 : 3 };
  return null;
}

// ── 웹 버전 서울·경기 버스 (/w/bus/seoul|gg/arrival|pos/<id>) ─────────────────────
/**
 * TAGO 가 다루지 않는 서울(ws.bus.go.kr)·경기(GBIS v2) 버스 도착·위치. 키는 공공데이터포털 키(서버가 붙임).
 * 서울 도착은 정류장 번호(arsId 5자리), 경기 도착은 정류소 ID(9자리), 위치는 노선 ID. → { url(키 자리 KEY), cacheKey, ttl }
 */
export function busWebRequest(pathname) {
  // "all" 은 제주 노선 전체 목록(/w/bus/jeju/routes/all)만
  const m = /^\/w\/bus\/(seoul|gg|jeonju|jeju|ulsan|daejeon)\/(arrival|pos|stops|routes|line|info)\/(\d{1,12}|all)$/.exec(pathname);
  if (!m) return null;
  const [, area, op, id] = m;
  if (op === "info" && area !== "gg") return null;   // 노선 정보(첫차·막차·배차)는 경기만
  if (id === "all" && !(area === "jeju" && op === "routes")) return null;
  if (op === "line" && area !== "jeju") return null;   // 노선 정보는 제주만
  // 대전 정류장 도착(정류장 ID 7자리)·노선 버스 위치(노선 ID 8자리) (대전 BIS, 공공데이터포털 6300000, 5초 저장).
  // 같은 순간 TAGO 보다 같은 버스가 40~130초 새롭고 버스가 더 많음, 방면(DESTINATION)도 줌 (2026-11-17 실측).
  // 저장 이름은 앱이 /h/ 중계로 같은 것을 물을 때와 똑같이 (앱 RegionalBus: serviceKey 자리표시 → 나머지 순서) → 앱·웹이 한 번만 물음
  if (area === "daejeon") {
    if (op === "arrival" && /^\d{7}$/.test(id)) {
      return { area, url: `https://apis.data.go.kr/6300000/arrive/getArrInfoByStopID?BusStopID=${id}&serviceKey=KEY`,
        cacheKey: `https/apis.data.go.kr/6300000/arrive/getArrInfoByStopID?serviceKey=TAGOHUB_TAGO_SERVICE_KEY&BusStopID=${id}`, ttl: 5 };
    }
    if (op === "pos" && /^\d{8}$/.test(id)) {
      return { area, url: `https://apis.data.go.kr/6300000/busposinfo/getBusPosByRtid?busRouteId=${id}&serviceKey=KEY`,
        cacheKey: `https/apis.data.go.kr/6300000/busposinfo/getBusPosByRtid?serviceKey=TAGOHUB_TAGO_SERVICE_KEY&busRouteId=${id}`, ttl: 5 };
    }
    return null;
  }
  // 제주 노선 정류장 차례 (제주 버스정보 bus.jeju.go.kr, 키 없음, 앱과 같은 자료, 하루 저장).
  // TAGO 노선정보 하루 한도가 찼을 때 웹이 제주 노선을 여는 데 씀
  if (area === "jeju") {
    // 제주 노선 전체 목록 (하루 저장): 데이터 갱신(pipeline/build_data.py fetch_jeju)이 제주 서버에 바로 못 붙을 때 씀
    if (op === "routes" && id === "all") return { area, url: "https://bus.jeju.go.kr/api/searchBusRouteList.do", cacheKey: "bus/jeju/routes/all", ttl: 86400 };
    if (!/^\d{9}$/.test(id)) return null;
    // 정류장 도착 예정 (제주 버스정보, 앱과 같은 자료, 5초 저장): TAGO 보다 새롭고 버스가 더 많이 나옴
    if (op === "arrival") return { area, url: `https://bus.jeju.go.kr/api/searchArrivalInfoList.do?station_id=${id}`, cacheKey: `bus/jeju/arrival/${id}`, ttl: 5 };
    // 노선 정보 (종류 busTypeStr: 급행·간선·지선·읍면지선…, 하루 저장): 제주 API 노선 목록에는 종류가 없어서 데이터 갱신이 노선 번호마다 한 번 물음.
    // 누리집 요청이라 POST (GET 은 빈 답)
    if (op === "line") return { area, url: "https://bus.jeju.go.kr/data/search/getLineInfoByLineId", post: `lineId=${id}`, cacheKey: `bus/jeju/line/${id}`, ttl: 86400 };
    if (op !== "stops") return null;
    return { area, url: `https://bus.jeju.go.kr/api/searchBusRouteStationList.do?route_id=${id}`, cacheKey: `bus/jeju/stops/${id}`, ttl: 86400 };
  }
  // 울산 정류장 도착 (울산 BIS, 공공데이터포털 "울산광역시_BIS 정보_GW", 5초 저장): TAGO 보다 0~1분 새롭고 버스가 같거나 더 많음.
  // _type 을 붙여야 한글이 UTF-8 로 옴 (안 붙이면 '?' 로 바뀌어 옴). 예전 주소 openapi.its.ulsan.kr 는 지금 응답 없음
  if (area === "ulsan") {
    if (op !== "arrival" || !/^\d{9}$/.test(id)) return null;
    // 저장 이름은 앱이 /h/ 중계로 같은 것을 물을 때와 똑같이 (앱 RegionalBus: serviceKey 자리표시 → stopid → pageNo → numOfRows → _type 순서).
    // 그래야 같은 정류장을 앱·웹이 함께 봐도 공공데이터포털에는 한 번만 물음 (울산 개발계정은 하루 1,000건)
    return { area, url: `https://apis.data.go.kr/6310000/bis/getBusArrivalInfo?stopid=${id}&pageNo=1&numOfRows=100&_type=xml&serviceKey=KEY`,
      cacheKey: `https/apis.data.go.kr/6310000/bis/getBusArrivalInfo?serviceKey=TAGOHUB_TAGO_SERVICE_KEY&stopid=${id}&pageNo=1&numOfRows=100&_type=xml`, ttl: ULSAN_TTL };
  }
  // 전주 정류장을 지나는 노선 (전주시 버스정보, 하루 저장). TAGO 는 전주 정류장 경유 노선을 주지 않음
  if (area === "jeonju") {
    if (!/^\d{9}$/.test(id)) return null;
    // 정류장 도착 예정 (전주시 버스정보, 앱과 같은 자료, 5초 저장)
    if (op === "arrival") return { area, url: `https://apis.data.go.kr/4641000/realtime/bus_location_busstop_infomation_common?stopStdid=${id}&serviceKey=KEY`, cacheKey: `bus/jeonju/arrival/${id}`, ttl: 5 };
    // 노선 정류장 차례 (전주시 버스정보 노선별 버스 위치 응답 = 노선 전체 정류장, 앱과 같은 자료, 하루 저장).
    // TAGO 노선정보 하루 한도가 찼을 때 웹이 전주 노선을 여는 데 씀
    if (op === "stops") return { area, url: `https://apis.data.go.kr/4641000/realtime/bus_location_bus_position_common?brtStdid=${id}&serviceKey=KEY`, cacheKey: `bus/jeonju/stops/${id}`, ttl: 86400 };
    // 노선 버스 위치 (같은 자료, 5초 저장): TAGO 버스 위치보다 10~20초 먼저 바뀜 (2026-11-26 165번 비교, 웹 busdata.js jeonjuPositions)
    if (op === "pos") return { area, url: `https://apis.data.go.kr/4641000/realtime/bus_location_bus_position_common?brtStdid=${id}&serviceKey=KEY`, cacheKey: `bus/jeonju/pos/${id}`, ttl: 5 };
    if (op !== "routes") return null;
    return { area, url: `https://apis.data.go.kr/4641000/busstop/general_busstop_common?stopStandardid=${id}&stopStdid=${id}&serviceKey=KEY`, cacheKey: `bus/jeonju/routes/${id}`, ttl: 86400 };
  }
  if (area === "seoul") {
    if (op === "stops" || op === "routes" || (op === "arrival" && !/^\d{5}$/.test(id))) return null;
    const q = op === "arrival" ? `stationinfo/getStationByUid?arsId=${id}` : `buspos/getBusPosByRtid?busRouteId=${id}`;
    return { area, url: `http://ws.bus.go.kr/api/rest/${q}&resultType=json&serviceKey=KEY`, cacheKey: `bus/seoul/${op}/${id}`, ttl: 10 };
  }
  if (!/^\d{9}$/.test(id)) return null;
  // 경기 노선 정류장 목록 (좌표·순번·회차점, 하루 저장): 웹 노선 화면. 정류장을 지나는 노선 (하루 저장): 웹 정류장 화면.
  // 노선 정보 (평일·토·일 첫차·막차·배차, 하루 저장): 웹 정류장 시간표 — 없어서 경기 정류장 시간표가 통째로 비었음 (2026-11-25)
  const q = op === "arrival" ? `busarrivalservice/v2/getBusArrivalListv2?stationId=${id}` : op === "pos" ? `buslocationservice/v2/getBusLocationListv2?routeId=${id}`
    : op === "routes" ? `busstationservice/v2/getBusStationViaRouteListv2?stationId=${id}` : op === "info" ? `busrouteservice/v2/getBusRouteInfoItemv2?routeId=${id}`
    : `busrouteservice/v2/getBusRouteStationListv2?routeId=${id}`;
  return { area, url: `https://apis.data.go.kr/6410000/${q}&format=json&serviceKey=KEY`, cacheKey: `bus/gg/${op}/${id}`, ttl: op === "stops" || op === "routes" || op === "info" ? 86400 : 10 };
}

// ── 웹 버전 인천공항 실시간 운항 (/w/icn/dep|arr?date=yyyyMMdd&pageNo=N) ─────────────────
/** 인천국제공항공사 운항 현황 (여객, 하루 전체, 1000건씩 5쪽까지). 키는 공공데이터포털 키 → { url(키 자리 KEY), cacheKey, ttl } */
export function icnWebRequest(pathname, search) {
  const m = /^\/w\/icn\/(dep|arr)$/.exec(pathname);
  if (!m) return null;
  const p = new URLSearchParams(search);
  const date = p.get("date") || "";
  const page = p.get("pageNo") || "1";
  if (!/^20\d{6}$/.test(date) || !/^[1-5]$/.test(page)) return null;
  const op = m[1] === "dep" ? "getFltDeparturesDeOdp" : "getFltArrivalsDeOdp";
  const qs = `type=json&numOfRows=1000&pageNo=${page}&searchdtCode=S&searchDate=${date}&searchFrom=0000&searchTo=2400&passengerOrCargo=P`;
  return { url: `https://apis.data.go.kr/B551177/statusOfAllFltDeOdp/${op}?serviceKey=KEY&${qs}`, cacheKey: `icn/${m[1]}?${qs}`, ttl: 60 };
}

// ── 웹 버전 CCTV 목록 (/w/ov/cctv/<ex|its>) ───────────────────────────────────────
// 국가교통정보센터 CCTV 는 9443 포트라 Cloudflare 가 직접 못 부름 → 집 PC 러너가 10분마다 받아 Release(data-latest)에 올린
// 전국 목록(앱 OverlaySnapshot 과 같은 파일)을 서버가 받아 줄인 JSON 으로 나눠 줌. ex = 고속도로, its = 국도
export function ovWebRequest(pathname) {
  // 기차 최근 2주 평균 지연 (집 노트북이 매일 pipeline/build_train_delays.py 로 만들어 올림): 받은 JSON 그대로, 1시간 저장
  if (pathname === "/w/ov/train/delays") return { file: "train_delays.json.gz", json: true, ttl: 3600 };
  const m = /^\/w\/ov\/cctv\/(ex|its)$/.exec(pathname);
  if (!m) return null;
  return { file: `ov_its_cctv_${m[1]}.xml.gz`, type: m[1], ttl: 600 };
}

/**
 * 웹 CCTV 재생 직전 새 영상 주소 (/w/ov/cctv/fresh?type=ex|its&lat=&lng=&name=). 영상 주소에 시각이 들어 있어 목록을 받은 지 오래되면
 * 401 로 열리지 않음 (2026-12-07: 집 PC 러너가 꺼져 이틀 지난 목록). 앱 ItsCctvRepository.freshStreamUrl 처럼 그 CCTV 둘레만 새로 물음.
 * 국가교통정보센터는 9443 포트라 국내 중계(krrelay)로만 감. 키는 [key] (서버 비밀 값 ITS_API_KEY)
 */
export function cctvFreshRequest(search, key) {
  const q = new URLSearchParams(search);
  const type = q.get("type"), lat = parseFloat(q.get("lat")), lng = parseFloat(q.get("lng"));
  if (!key || !/^(ex|its)$/.test(type || "") || !(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) return null;
  const d = 0.0008, f = (v) => v.toFixed(5);
  const p = new URLSearchParams({ apiKey: key.trim(), type, cctvType: "1", minX: f(lng - d), maxX: f(lng + d), minY: f(lat - d), maxY: f(lat + d), getType: "xml" });
  return { url: "https://openapi.its.go.kr:9443/cctvInfo?" + p, name: q.get("name") || "", lat, lng, cacheKey: `cctvfresh/${type}/${f(lat)},${f(lng)}`, ttl: 300 };
}
/**
 * 웹 지도 공사·사고·통제 (/w/its/event): 국가교통정보센터 돌발상황(eventInfo)을 전국 한 번에 (2026-12-09 잰 것 325건,
 * 그중 절반은 고속도로 "빗길 주의"). 9443 포트라 국내 중계로만. 키는 [key] (서버 비밀 값 ITS_API_KEY). 5분 저장
 */
/**
 * 고속도로 소통 (2026-12-18): 국가교통정보센터 소통 전국 (39만 줄·76MB) → 국내 중계 /itsflow 가 받아 고속도로 링크 속도만
 * {t, s: {링크: 시속}} 로 줄여 줌 (relay.mjs compactItsFlow). 키는 [key] (서버 비밀 값 ITS_API_KEY)
 */
export function itsFlowUrl(key) {
  if (!key || !key.trim()) return null;
  const p = new URLSearchParams({ apiKey: key.trim(), type: "all", drcType: "all", minX: "124", maxX: "132", minY: "33", maxY: "39", getType: "json" });
  return "https://openapi.its.go.kr:9443/trafficInfo?" + p;
}
export function itsEventRequest(key) {
  if (!key || !key.trim()) return null;
  const p = new URLSearchParams({ apiKey: key.trim(), type: "all", eventType: "all", minX: "124", maxX: "132", minY: "33", maxY: "39", getType: "json" });
  return { url: "https://openapi.its.go.kr:9443/eventInfo?" + p, cacheKey: "its/event/all2", ttl: 300 };
}
/** 지도에 보일 돌발 종류: 공사·사고·통제·재난(땅꺼짐·적설 등)·고장 차량. 기상(빗길 주의)·행사 홍보는 뺌 */
const ITS_EVENT_KINDS = new Set(["공사", "교통사고", "통제", "재난", "기타돌발"]);
/**
 * 행사 가운데 차를 막는 것인지 (2026-12-31 "이건 왜 안 떠": 제야 타종·카운트다운 전면통제가 행사로 와서 모두 빠져 있었음).
 * 행사를 알리기만 하는 것(홍보)은 그대로 뺌
 */
const closesRoad = (msg, lane) => /통제|차단|통행\s*금지|전체차로/.test(`${msg} ${lane || ""}`) && !/통제\s*(없음|해제|종료)/.test(msg);
/**
 * 전주시처럼 두 기관 자료에 없는 큰 행사 통제: 지자체 발표를 보고 손으로 넣음. [show] 부터 [to] 까지만 보임 (한국 시각, 지난 것은 지워도 됨).
 * 전주제야축제: 전주시 발표 2026-12-24 https://www.crs-news.com/sub_read.html?uid=66519 (끝나는 때는 "행사 종료 시까지", 주차장 개방은 오전 1시까지)
 */
const PLANNED_CLOSURES = [
  { road: "전주시청 앞 노송광장 일대", kind: "통제", detail: "행사", lat: 35.82418, lng: 127.14805, msg: "2026 전주제야축제로 노송광장 일대 도로를 차례로 통제해요. 끝나는 시각은 행사에 따라 달라질 수 있어요.",
    from: "2026-12-31 13:00", to: "2027-01-01 01:00", lanes: null, src: "전주시 발표" },
];
const kstMin = (s) => Date.parse(s.replace(" ", "T") + ":00+09:00");
/** 지금 막고 있는 손으로 넣은 통제 */
export const plannedClosures = (now) => PLANNED_CLOSURES.filter((x) => now >= kstMin(x.from) && now < kstMin(x.to));
/**
 * 두 기관 목록 합치기. 같은 행사 통제는 UTIC 것만: 국가교통정보센터 것은 날짜만 있어(0시부터 0시까지)
 * 저녁에 시작하는 통제가 아침부터로 보이고 자정에 사라짐
 */
export function mergeEvents(its, utic, now) {
  const day = (x) => String(x.from || "").slice(0, 10), shows = utic.filter((x) => x.kind === "통제" && x.detail === "행사");
  return [...its.filter((x) => !(x.detail === "행사" && shows.some((y) => day(y) === day(x) && Math.hypot((x.lat - y.lat) * 111000, (x.lng - y.lng) * 88000) < 80))), ...utic, ...plannedClosures(now)];
}
/** "20261209181437" → "2026-12-09 18:14" (못 읽으면 null) */
const itsTime = (s) => { const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(s || "").trim()); return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : null; };
/**
 * 국가교통정보센터 돌발상황 응답 → [{road, kind, detail, lat, lng, msg, from, to, lanes}] (같은 곳·같은 글은 하나만).
 * road: "고속도로 중부선"처럼 도로 종류 + 이름, lanes: 차로 막힘 ("1차로", 모르면 null). 못 읽으면 null
 */
export function itsEvents(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const items = j?.body?.items;
  if (!Array.isArray(items)) return null;
  const s = (v) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());
  const out = [], seen = new Set();
  for (const x of items) {
    const show = s(x.eventType) === "기타" && /^"?<행사>/.test(s(x.message)) && closesRoad(s(x.message), x.lanesBlocked);
    const kind = show ? "통제" : s(x.eventType);
    if (!ITS_EVENT_KINDS.has(kind)) continue;
    const lat = parseFloat(x.coordY), lng = parseFloat(x.coordX);
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) continue;
    // 시군도 글은 "<공사>::한밭대로::중리어린이집::…" 처럼 와서 머리표를 떼고 " · " 로 이음
    const msg = s(x.message).replace(/^"|"$/g, "").replace(/^<[^>]{1,10}>\s*/, "").replace(/^:+|:+$/g, "").replace(/\s*::\s*/g, " · ").trim();
    const road = [s(x.type) === "기타" ? "" : s(x.type), s(x.roadName)].filter(Boolean).join(" ");
    const k = `${lat.toFixed(4)},${lng.toFixed(4)}|${road}|${msg}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ road, kind, detail: show ? "행사" : s(x.eventDetailType) || null, lat: +lat.toFixed(6), lng: +lng.toFixed(6), msg: msg || null,
      from: itsTime(x.startDate), to: itsTime(x.endDate), lanes: s(x.lanesBlocked) || null });
  }
  return out;
}
/**
 * 도시교통정보센터 UTIC 개방데이터 (키는 서버 비밀 값 UTIC_API_KEY). 등록한 IP 에서만 답해서 국내 중계(집 노트북)를 거침 (krrelay.js RELAY_HOSTS).
 * incidents: 돌발정보 XML (경찰청·지자체 시내 도로 공사·사고·통제, 2026-12-10 153건), risk: 도로위험상황예보 JSON (1,189곳)
 */
export function uticRequest(key, kind) {
  if (!key || !key.trim()) return null;
  const path = { incidents: "/guide/imsOpenData.do", risk: "/guide/getRoadAccJson.do" }[kind];
  return path ? { url: "https://www.utic.go.kr" + path + "?key=" + encodeURIComponent(key.trim()), ttl: kind === "risk" ? 1800 : 300 } : null;
}
/** "2026년 12월 10일  14시 03분" → "2026-12-10 14:03" (못 읽으면 null) */
const uticTime = (s) => { const m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2})/.exec(String(s || "")); return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[4].padStart(2, "0")}:${m[5].padStart(2, "0")}` : null; };
/** UTIC 돌발 유형 → 국가교통정보센터와 같은 이름 (1 사고, 2 공사, 5 통제. 사고 중 8 고장·9 장애물은 기타돌발) */
const uticKind = (t, sub) => (t === "1" ? (sub === "8" || sub === "9" ? "기타돌발" : "교통사고") : t === "2" ? "공사" : t === "5" ? "통제" : null);
/**
 * UTIC 돌발정보 XML → 국가교통정보센터 itsEvents 와 같은 꼴 [{road, kind, detail, lat, lng, msg, from, to, lanes, src}].
 * 고속도로(정보원 H000, 한국도로공사)는 국가교통정보센터에도 있어 뺌. 못 읽으면 null
 */
export function uticEvents(xml) {
  const text = String(xml || "");
  if (!/<result>/.test(text)) return null;
  const tag = (r, t) => { const m = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(r); return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim() : ""; };
  const out = [], seen = new Set();
  for (const m of text.matchAll(/<record>([\s\S]*?)<\/record>/g)) {
    const r = m[1];
    if (tag(r, "sourceCode") === "H000") continue;
    const show = tag(r, "incidenteTypeCd") === "3" && closesRoad(tag(r, "incidentTitle"), tag(r, "lane"));
    const kind = show ? "통제" : uticKind(tag(r, "incidenteTypeCd"), tag(r, "incidenteSubTypeCd"));
    if (!kind) continue;
    const lat = parseFloat(tag(r, "locationDataY")), lng = parseFloat(tag(r, "locationDataX"));
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) continue;
    // 제목 "[공사] 제2자유로 킨텍스3교지하차도 산염교" 의 머리표는 떼고, 여러 건을 ", [공사] …" 로 이은 것은 " · " 로
    const msg = tag(r, "incidentTitle").replace(/^\[[^\]]{1,6}\]\s*/, "").replace(/,\s*\[[^\]]{1,6}\]\s*/g, " · ").trim();
    const k = `${lat.toFixed(4)},${lng.toFixed(4)}|${msg}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const lane = tag(r, "lane");
    out.push({ road: tag(r, "roadName") || null, kind, detail: show ? "행사" : null, lat: +lat.toFixed(6), lng: +lng.toFixed(6), msg: msg || null,
      from: uticTime(tag(r, "startDate")), to: uticTime(tag(r, "endDate")), lanes: /차로/.test(lane) ? lane : null, src: "UTIC" });
  }
  return out;
}
/** UTIC 신호 개방 데이터를 주는 지역 (인천·대구, 앱 SignalPlans.REGIONS 와 같음) */
export const SIGNAL_REGIONS = new Set(["L02", "L29"]);
/** 교차로 신호 계획 세 가지: 시간대별 주기·현시, 요일 계획, 특수일 계획 */
export const SIGNAL_OPS = { op: "getPlanCROPInfo", wd: "getPlanCRWDInfo", hd: "getPlanCRHDInfo" };
/** UTIC 신호 계획 한 쪽 주소 (http 만 됨, 한 쪽에 100줄까지). 키·지역·이름이 이상하면 null */
export function sigPlanUrl(key, op, region, name, page = 1) {
  const k = String(key || "").trim();
  if (!k || !SIGNAL_OPS[op] || !SIGNAL_REGIONS.has(region) || !name || name.length > 40) return null;
  const q = new URLSearchParams({ type: "json", srchCTId: region, srchCRNm: name, pageNo: String(page), numOfRows: "100" });
  return `http://tsihub.utic.go.kr/tsi/api/PlanCrossRoadInfoService/${SIGNAL_OPS[op]}?serviceKey=${k.includes("%") ? k : encodeURIComponent(k)}&${q}`;
}
const SIG_KEEP = /^(INT_PLAN_NO|OPER_PLAN_HH|OPER_PLAN_MI|INT_OPER_CYCLE_VAL|INT_OPER_OFFSET_VAL|[AB]_RING_[1-8]_PHASE_VAL|PLAN_DY|HOLY_PLAN_MM|HOLY_PLAN_DD)$/;
/** 신호 계획 답(첫 칸은 머리) → {pages, rows: 이 교차로 번호 줄(필요한 칸만)}. 못 읽거나 오류면 null */
export function sigPlanRows(text, intNo) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(j) || !j.length || String(j[0].resultCode ?? "") !== "0") return null;
  const rows = [];
  for (const m of j.slice(1)) {
    if (!m || String(m.INT_NO ?? "").trim() !== intNo) continue;
    const o = {};
    for (const [k, v] of Object.entries(m)) if (SIG_KEEP.test(k)) o[k] = v;
    rows.push(o);
  }
  return { pages: Math.max(1, parseInt(j[0].totPage, 10) || 1), rows };
}

/** 강수 형태 (기상청 PTY 와 같은 값): 1 비, 2 비/눈, 3 눈, 4 소나기, 5 빗방울, 6 빗방울·눈날림, 7 눈날림 */
const PTY = { 1: "비", 2: "비·눈", 3: "눈", 4: "소나기", 5: "빗방울", 6: "빗방울·눈날림", 7: "눈날림" };
/** 위험 요소 (UTIC roadAcc_Code.xlsx S_CD) */
const RISK_KIND = { SF20202: "안전거리 미확보", SF20204: "과속", SF20302: "급커브(굽은 도로)", SF20304: "급경사(내리막)", SF20306: "미끄러운 도로",
  SF20309: "침수", SF20310: "비", SF20311: "눈", SF20313: "결빙" };
/**
 * 등급 → [단계(1 경미, 2 주의, 3 위험), 날씨]. UTIC 「도로위험상황예보서비스 개선」 2025 기준 (A~D 비, E~H 비·눈, I~L 눈; 각각 경미·주의·주의·위험).
 * 그 전 기준(A~G)과 글자가 겹쳐도 지금 주는 값은 2025 기준
 */
export const RISK_GRADE = { A: [1, "비"], B: [2, "비"], C: [2, "비"], D: [3, "비"], E: [1, "비·눈"], F: [2, "비·눈"], G: [2, "비·눈"], H: [3, "비·눈"],
  I: [1, "눈"], J: [2, "눈"], K: [2, "눈"], L: [3, "눈"] };
/**
 * UTIC 도로위험상황예보 JSON → [{id, kind, level, grade, wx, lat, lng, addr, rain, mm, temp}]
 * (kind: 위험 요소 "급경사(내리막)", level: 1 경미·2 주의·3 위험, wx: 등급의 날씨, rain: 지금 강수 형태, mm: 시간당 강수량, temp: 기온 ℃). 못 읽으면 null
 */
export function uticRisks(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || !Array.isArray(j.items)) return j && /^0[14]$/.test(String(j.resultCode)) ? [] : null;
  const out = [], seen = new Set();
  for (const x of j.items) {
    const lat = parseFloat(x.LOCATION_Y), lng = parseFloat(x.LOCATION_X);
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) continue;
    const id = String(x.SAFEDATA_ID || `${lat},${lng}`);
    if (seen.has(id)) continue;
    seen.add(id);
    const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
    const grade = String(x.GRADE || "").trim() || null, g = RISK_GRADE[grade] || null;
    out.push({ id, kind: RISK_KIND[String(x.S_CD || "").trim()] || null, level: g ? g[0] : null, grade, wx: g ? g[1] : null,
      lat: +lat.toFixed(6), lng: +lng.toFixed(6), addr: String(x.ADDRESS_NEW || x.ADDRESS_JIBUN || "").trim() || null,
      rain: PTY[String(x.PTY || "").trim()] || null, mm: num(x.RN1), temp: num(x.TH1) });
  }
  return out;
}
/**
 * 웹 지도 댐 방류 (/w/dam): 한강홍수통제소 오픈API. 키가 주소 안에 들어감 (api.hrfco.go.kr/<키>/dam/…).
 * info: 댐 이름·관리 기관·위치 (68곳, 하루 저장), list: 10분 자료 (56곳, 저수위·유입량·총방류량). 키는 서버 비밀 값 HRFCO_API_KEY
 */
export function hrfcoRequests(key, kind = "dam") {
  if (!key || !key.trim() || !/^(dam|waterlevel)$/.test(kind)) return null;
  const base = "https://api.hrfco.go.kr/" + encodeURIComponent(key.trim()) + "/" + kind + "/";
  return { info: base + "info.json", list: base + "list/10M.json", infoTtl: 86400, ttl: 600 };
}
export const damRequests = (key) => hrfcoRequests(key, "dam");
/** 수위 단계: 0 보통, 1 관심, 2 주의, 3 경보, 4 심각 (기준 수위를 모르면 그 단계는 건너뜀) */
export function riverStage(wl, att, wrn, alm, srs) {
  if (wl == null) return null;
  let s = 0;
  [att, wrn, alm, srs].forEach((v, i) => { if (v != null && v > 0 && wl >= v) s = i + 1; });
  return s;
}
/**
 * 하천 수위 관측소 정보 + 10분 자료 → [{id, name, lat, lng, at, wl, stage, att, wrn, alm, srs}] (위치가 없거나 10분 자료가 없는 곳은 뺌).
 * wl: 수위(m), att·wrn·alm·srs: 관심·주의·경보·심각 기준 수위(m, 모르면 null), stage: riverStage. 못 읽으면 null
 */
export function riverMerge(infoText, listText) {
  let info, list;
  try { info = JSON.parse(infoText).content; list = JSON.parse(listText).content; } catch { return null; }
  if (!Array.isArray(info) || !Array.isArray(list)) return null;
  const num = (v) => { const t = String(v == null ? "" : v).trim(); if (!t || t === "-") return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
  const now = new Map(list.filter((x) => x && typeof x === "object").map((x) => [String(x.wlobscd), x]));
  const out = [];
  for (const d of info) {
    if (!d || typeof d !== "object") continue;
    const lat = dms(d.lat), lng = dms(d.lon), v = now.get(String(d.wlobscd));
    if (!v || !(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) continue;
    const wl = num(v.wl);
    if (wl == null) continue;
    const t = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(v.ymdhm || "").trim());
    const [att, wrn, alm, srs] = [d.attwl, d.wrnwl, d.almwl, d.srswl].map(num);
    out.push({ id: String(d.wlobscd), name: String(d.obsnm || "").trim(), lat, lng, at: t ? `${t[4]}:${t[5]}` : null, wl,
      stage: riverStage(wl, att, wrn, alm, srs), att, wrn, alm, srs });
  }
  return out;
}
/** "128-56-48" (도-분-초) → 128.9467. 못 읽으면 null */
export function dms(s) {
  const m = /^\s*(\d{2,3})-(\d{1,2})-(\d{1,2}(?:\.\d+)?)\s*$/.exec(String(s || ""));
  return m ? +(+m[1] + m[2] / 60 + m[3] / 3600).toFixed(5) : null;
}
/**
 * 댐 정보 + 10분 자료 → [{id, name, agency, lat, lng, at, level, inflow, outflow}] (위치가 없는 댐은 뺌, 값을 모르면 null).
 * at: "2026-12-09 21:30", level: 저수위(m), inflow·outflow: 유입량·총방류량(m³/s). 못 읽으면 null
 */
export function damMerge(infoText, listText) {
  let info, list;
  try { info = JSON.parse(infoText).content; list = JSON.parse(listText).content; } catch { return null; }
  if (!Array.isArray(info) || !Array.isArray(list)) return null;
  const num = (v) => { const t = String(v == null ? "" : v).trim(); if (!t || t === "-") return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
  const now = new Map(list.filter((x) => x && typeof x === "object").map((x) => [String(x.dmobscd), x]));
  const out = [];
  for (const d of info) {
    if (!d || typeof d !== "object") continue;   // 빈 항목이 섞여 올 때가 있음 (2026-12-09 Cloudflare 에서)
    const lat = dms(d.lat), lng = dms(d.lon);
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) continue;
    const v = now.get(String(d.dmobscd)) || {};
    const t = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(v.ymdhm || "").trim());
    out.push({ id: String(d.dmobscd), name: String(d.obsnm || "").trim(), agency: String(d.agcnm || "").trim() || null, lat, lng,
      at: t ? `${t[1]}-${t[2]}-${t[3]} ${t[4]}:${t[5]}` : null, level: num(v.swl), inflow: num(v.inf), outflow: num(v.tototf) });
  }
  return out;
}
/** 새로 받은 목록에서 같은 이름, 없으면 가장 가까운 CCTV 의 영상 주소 (https 로). 없으면 null */
export function pickCctvUrl(xml, name, lat, lng) {
  const rows = cctvRows(xml);
  const hit = rows.find((r) => r[0] === name) || rows.sort((a, b) => Math.hypot(a[1] - lat, a[2] - lng) - Math.hypot(b[1] - lat, b[2] - lng))[0];
  return hit ? hit[3].replace(/^http:\/\//, "https://") : null;
}

/** CCTV 목록 XML → [[이름, 위도, 경도, 영상 주소]] (위치·주소가 없는 것은 뺌) */
export function cctvRows(xml) {
  const out = [];
  const tag = (block, name) => { const m = new RegExp("<" + name + ">([^<]*)</" + name + ">").exec(block); return m ? m[1].trim() : ""; };
  for (const m of String(xml).matchAll(/<data>([\s\S]*?)<\/data>/g)) {
    const b = m[1];
    const lat = parseFloat(tag(b, "coordy")), lng = parseFloat(tag(b, "coordx")), url = tag(b, "cctvurl");
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132) || !/^https?:\/\//.test(url)) continue;
    out.push([tag(b, "cctvname").replace(/&amp;/g, "&"), Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5, url.replace(/&amp;/g, "&")]);
  }
  return out;
}
