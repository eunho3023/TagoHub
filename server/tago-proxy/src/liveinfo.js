// 웹·앱이 같이 쓰는 작은 실시간 자료 (/w/live/<이름>): 기관 응답을 여기서 한 번만 정리해, 웹(site/js/liveinfo.js)과 앱(data/LiveInfo.kt)은 그대로 보여 주기만 함.
//   metro     서울 지하철 알림 (서울교통공사 15144070): 지금 이어지는 무정차·지연 등
//   icn       인천공항 출국장 대기(15148225·15161098)와 주차 빈자리(15095047)
//   icnbus    인천공항 버스 노선·시간표·요금 (15095045)
//   calltaxi  장애인콜택시 센터마다 대기 건수 (15140825)
//   ferry     내일 통제 예보가 난 여객선 (15144520)
const A = "https://apis.data.go.kr/";
const ok00 = (b) => /"resultCode"\s*:\s*"00"/.test(b);
const okK0 = (b) => /"resultCode"\s*:\s*"K0"/.test(b);
const DAY = 86400e3;
const kst = (now, days = 0) => new Date(now + 9 * 3600e3 + days * DAY).toISOString().slice(0, 10).replace(/-/g, "");

/** 인천공항은 하루 1,000번까지라 3분씩 둠 (하루 480번). 이름 → 물을 곳들 {이름: {url(KEY 자리), ttl, ok}}. 모르는 이름이면 null */
export function liveSources(name, now = Date.now()) {
  const src = (path, q, ttl, ok, tag = "") => ({ url: `${A}${path}?serviceKey=KEY&${q}`, cacheKey: `live/${path}${tag}`, ttl, ok });
  switch (name) {
    case "metro": {
      const from = kst(now, -1), to = kst(now);
      return { list: src("B553766/ntce/getNtceList", `dataType=JSON&pageNo=1&numOfRows=100&srchStartNoftOcrnYmd=${from}&srchEndNoftOcrnYmd=${to}`, 180, ok00, "/" + to) };
    }
    case "icn": return {
      t1: src("B551177/statusOfDepartureCongestion/getDepartureCongestion", "type=json&pageNo=1&numOfRows=50", 180, ok00),
      t2: src("B551177/statusOfDepartureCongestionT2/getDepartureCongestionT2", "type=json&pageNo=1&numOfRows=50", 180, ok00),
      lots: src("B551177/StatusOfParking/getTrackingParking", "type=json&pageNo=1&numOfRows=100", 180, ok00),
    };
    case "icnbus": return { list: src("B551177/BusInformation/getBusInfo", "type=json&pageNo=1&numOfRows=500", 86400, ok00) };
    case "calltaxi": return {
      use: src("B551982/tsdo_v3/info_vehicle_use_v3", "type=json&pageNo=1&numOfRows=500", 180, okK0),
      centers: src("B551982/tsdo_v3/center_info_v3", "type=json&pageNo=1&numOfRows=500", 86400, okK0),
    };
    case "ferry": {
      const day = kst(now, 1);
      return { list: src("B554035/tmr-forecastnew/get_tmr_forecastnew", `dataType=JSON&pageNo=1&numOfRows=1000&ilja=${day}`, 900, (b) => /"resultCode"\s*:\s*"SC00[01]"/.test(b), "/" + day) };
    }
    default: return null;
  }
}

/** 응답 글 → 줄 목록 (기관마다 items·items.item·item·dataList) */
export function rowsOf(text) {
  let d;
  try { d = JSON.parse(text); } catch { return []; }
  const b = (d?.response || d)?.body, x = b?.dataList ?? b?.item ?? b?.items?.item ?? b?.items;
  return Array.isArray(x) ? x : x && typeof x === "object" ? [x] : [];
}
const s = (v) => (v == null || v === "null" ? "" : String(v).replace(/\s+/g, " ").trim());
const n = (v) => (s(v) !== "" && Number.isFinite(+s(v)) ? +s(v) : null);
/** "20261227083110" (한국 시각) → ms (모양이 다르면 NaN) */
export const kstMs = (t) => { const m = /^(\d{4})\D?(\d\d)\D?(\d\d)\D?(\d\d)\D?(\d\d)\D?(\d\d)?/.exec(s(t)); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], m[4] - 9, +m[5], +(m[6] || 0)) : NaN; };
const fresh = (t, now, min) => { const at = kstMs(t); return at <= now + 10 * 60e3 && now - at <= min * 60e3; };

/**
 * 미리 발표된 하루짜리 운행 변경 (서울시 발표): 알림 자료에 없어 여기에 적고 그날만 함께 보냄. late: 그때까지 시간표에 없는 연장 열차가 다님.
 * 2026-12-31 막차 연장·종각역 무정차: https://www.fnnews.com/news/202612310857450808 , https://www.etoday.co.kr/news/view/2665419
 */
const PLANNED = [
  { from: "20261231230000", show: "20261231120000", to: "20270101020000", lines: ["1호선"], title: "1호선 종각역 무정차 통과", text: "12월 31일 밤 11시부터 종각역에 열차가 서지 않고 출입구도 막아요. 끝나는 시각은 현장 상황에 따라 달라요." },
  { from: "20261231120000", show: "20261231120000", to: "20270101020000", late: true, lines: ["1호선", "2호선", "3호선", "4호선", "5호선", "6호선", "7호선", "8호선", "9호선", "우이신설선", "우이신설경전철", "신림선"],
    title: "오늘 밤 막차 연장", text: "새해맞이로 막차가 종착역에 1월 1일 새벽 2시에 닿도록 늦게까지 다녀요. 시간표에는 연장 열차가 없어요. 역마다 막차 시각이 달라 역 안내를 확인하세요. 코레일이 다니는 구간은 확인되지 않았어요." },
];
/** 지금 보일 미리 발표된 변경 */
export const plannedMetro = (now) => PLANNED.filter((x) => now >= kstMs(x.show) && now < kstMs(x.to))
  .map((x) => ({ lines: x.lines, title: x.title, text: x.text, at: kstMs(x.show), done: false, by: "서울시 발표", ...(x.late ? { late: true } : {}) }));

/** 끝난 알림은 이만큼만, 끝났다는 알림이 없는 것도 이만큼까지만 보임 (분) */
const DONE_MIN = 60, OPEN_MIN = 360;
/** 같은 일의 알림인지: 같은 노선이고, 역 코드가 겹치거나 제목의 역 이름이 같거나, 둘 다 노선 전체 알림 */
const stationIn = (t) => /([가-힣A-Za-z0-9.·]+역)/.exec(t.replace(/\s+(역)/g, "$1"))?.[1] || "";
const sameCase = (a, b) => a.lines.some((l) => b.lines.includes(l)) &&
  (a.stns.some((c) => b.stns.includes(c)) || (stationIn(a.title) ? stationIn(a.title) === stationIn(b.title) : !a.stns.length && !b.stns.length && !stationIn(b.title)));
/** 지하철 알림 → [{lines, title, text, at, done}] 새것 먼저. 같은 일의 앞선 알림은 나중 알림이 대신함 */
export function metroNotices(rows, now) {
  const all = rows.map((r) => ({
    lines: s(r.lineNmLst).split(",").map((x) => x.trim()).filter(Boolean), stns: s(r.stnSctnCdLst).split(",").map((x) => x.trim()).filter(Boolean),
    title: s(r.noftTtl).replace(/^\[[^\]]*\]\s*/, ""), text: s(r.noftCn).replace(/^\(알림\)\s*/, "").replace(/\s*\[서울교통공사\].*$/, ""), at: kstMs(r.noftOcrnDt),
    done: /종료|해제|재개|정상\s?운행/.test(s(r.noftTtl)),
  })).filter((x) => x.lines.length && x.title && x.at <= now + 10 * 60e3).sort((a, b) => b.at - a.at);
  const out = [];
  for (const x of all) {
    if (out.some((y) => sameCase(x, y))) continue;
    out.push(x);
  }
  return out.filter((x) => now - x.at <= (x.done ? DONE_MIN : OPEN_MIN) * 60e3).map(({ stns, ...x }) => x);
}

/** 출국장: 줄(동·서, A~D)을 출국장마다 묶어 [{t, gate, min, max(분), people, hours}]. 운영 안 하는 곳(운영시간 없음)·30분 넘은 값은 뺌 */
export function icnGates(rows, t, now) {
  const by = new Map();
  for (const r of rows) {
    const g = /^DG(\d+)/.exec(s(r.gateId)), w = n(r.waitTime);
    if (!g || w == null || !s(r.operatingTime) || !fresh(r.occurtime, now, 30)) continue;
    const x = by.get(g[1]) || { t, gate: +g[1], min: w, max: w, people: 0, hours: s(r.operatingTime) };
    x.min = Math.min(x.min, w); x.max = Math.max(x.max, w); x.people += n(r.waitLength) || 0;
    by.set(g[1], x);
  }
  return [...by.values()].sort((a, b) => a.gate - b.gate);
}
/** 주차장 [{name, free, total}] (빈자리 0 = 만차). 미운영(면수 0)·30분 넘은 값은 뺌 */
export const icnLots = (rows, now) => rows.filter((r) => n(r.parkingarea) > 0 && n(r.parking) != null && fresh(r.datetm, now, 30))
  .map((r) => ({ name: s(r.floor).replace(/주차장(지|M)/, "주차장 $1"), free: Math.max(0, n(r.parkingarea) - n(r.parking)), total: n(r.parkingarea) }));

/** 지금 보이는 값들 가운데 가장 새로 잰 때 "HH:MM" (30분 넘은 것·앞선 시각은 뺌, 없으면 null) */
const newest = (rows, key, now) => { const t = rows.map((r) => s(r[key])).filter((v) => fresh(v, now, 30)).sort((a, b) => kstMs(b) - kstMs(a))[0]; return t ? new Date(kstMs(t) + 9 * 3600e3).toISOString().slice(11, 16) : null; };

const AREA = { 1: "서울", 2: "경기", 3: "인천", 4: "강원", 5: "충청", 6: "경상", 7: "전라" };
const times = (v) => (s(v).match(/\b\d{3,4}\b/g) || []).map((x) => x.padStart(4, "0")).filter((x) => +x.slice(2) < 60 && +x.slice(0, 2) < 25);
/** 공항버스 [{area, name, fare, cls, co, route, t1: [평일, 주말], t2: [평일, 주말], p1, p2(타는 곳)}]. 이름과 가는 곳이 둘 다 없는 줄은 뺌 */
export function icnBuses(rows) {
  const seen = new Set(), out = [];
  for (const r of rows) {
    const route = s(r.routeinfo), name = s(r.busnumber) || (route && route.split(",").pop().trim() + "행");
    const x = { area: AREA[s(r.area)] || "", name, fare: n(r.adultfare), cls: s(r.busclass), co: s(r.cpname), route,
      t1: [times(r.t1wdayt), times(r.t1wt)], t2: [times(r.t2wdayt), times(r.t2wt)], p1: s(r.t1ridelo), p2: s(r.t2ridelo) };
    if (!name || !(route || x.t1[0].length || x.t2[0].length)) continue;
    const k = JSON.stringify(x);
    if (!seen.has(k)) { seen.add(k); out.push(x); }
  }
  return out;
}

/** 센터 번호(cntrId)는 지역끼리 겹쳐서(대구·광주·대전이 모두 0) 시군구 코드와 이름으로 맞춤. 장애인콜택시 [{name, lat, lng, tel, wait, free, at("HH:MM")}]. 한 시간 넘게 멈춘 센터·대기 수를 안 주는 센터는 뺌 */
export function callTaxis(use, centers, now) {
  const id = (r) => s(r.stdgCd) + "|" + s(r.cntrNm), at = new Map(centers.map((c) => [id(c), c]));
  return use.filter((r) => n(r.wtngNocs) != null && fresh(r.totDt, now, 60)).map((r) => {
    const c = at.get(id(r)) || {}, t = s(r.totDt);
    return { name: s(r.cntrNm), lat: n(c.lat), lng: n(c.lot), tel: s(c.cntrTelno).replace(/\D/g, ""), wait: n(r.wtngNocs), free: n(r.avlVhclCntom), at: `${t.slice(8, 10)}:${t.slice(10, 12)}` };
  }).filter((x) => x.lat > 32 && x.lng > 124);
}

/** 내일 통제 예보 [{port, time, ship, why}] */
export const ferryStops = (rows) => rows.filter((r) => s(r.uhgbnm) === "통제")
  .map((r) => ({ port: s(r.chjcnm), time: s(r.chtm).padStart(4, "0"), ship: s(r.ygnm), why: s(r.tjsunm) })).filter((x) => x.port && /^\d{4}$/.test(x.time));

/** 받은 글들 {이름: 글 | null} → 보낼 내용. 하나도 못 받았으면 null */
export function shapeLive(name, got, now = Date.now()) {
  const r = (k) => (got[k] == null ? null : rowsOf(got[k]));
  // 미리 적어 둔 변경은 알림 자료를 못 받아도 보냄
  if (name === "metro" && got.list == null) { const p = plannedMetro(now); return p.length ? { list: p } : null; }
  if (Object.values(got).every((v) => v == null)) return null;
  switch (name) {
    case "metro": return { list: [...metroNotices(r("list"), now), ...plannedMetro(now)] };
    // at: 잰 때 {T1, T2, lots} (없던 칸이라 예전 웹·앱은 모르고 지나감)
    case "icn": { const at = Object.fromEntries([["T1", "t1", "occurtime"], ["T2", "t2", "occurtime"], ["lots", "lots", "datetm"]].map(([k, name, key]) => [k, newest(r(name) || [], key, now)]).filter(([, v]) => v)); return { ...(Object.keys(at).length ? { at } : {}), gates: [...icnGates(r("t1") || [], "T1", now), ...icnGates(r("t2") || [], "T2", now)], lots: icnLots(r("lots") || [], now) }; }
    case "icnbus": return { list: icnBuses(r("list")) };
    case "calltaxi": return r("use") && r("centers") ? { list: callTaxis(r("use"), r("centers"), now) } : null;
    case "ferry": return { day: kst(now, 1), list: ferryStops(r("list")) };
    default: return null;
  }
}
