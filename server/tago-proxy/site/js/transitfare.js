// 대중교통 길찾기 요금 어림 (2026-12-18 사용자 "요금 표시 해줘"). 교통카드 성인 기준, 원.
// 노선분류는 국가교통DB GTFS 부속 자료(route_cate: 지역코드_분류)로, 요금은 지자체·운영기관 공지로 확인한 것만 넣음.
// 모르는 노선(경기 마을버스처럼 시군마다 다르거나 확인하지 못한 것, 시외·고속·공항, GTX-A)이 하나라도 있으면 요금을 보이지 않음.
// 광주는 2026-06 인상(1,250→1,500) 계획 보도만 있고 광주 버스정보시스템 요금 안내는 아직 1,250원이라 넣지 않음 (2026-12-18 확인).
// 앱 data/TransitFare.kt 와 같은 표·규칙.
//
// 확인한 요금 (교통카드 성인):
//  서울 버스 간선·지선 1,500 · 순환 1,400 · 광역 3,000 · 심야 2,500 · 마을 1,200 (2023-08-12 조정, 서울시 교통 누리집)
//  수도권 전철 기본 1,550 (2025-06-28 첫차부터, 서울시), 거리 추가: 10km 넘으면 50km까지 5km마다 100원, 그 뒤 8km마다 100원
//  경기 일반 1,650 · 좌석 2,650 · 직행좌석 3,200 (2025-10-25 첫차부터, 경기도)
//  인천 간선 1,500 · 지선 1,200 (2023-10-07, 인천시)
//  대구 버스·도시철도 1,500 · 급행버스 1,950 (2024-01-13, 대구시)
//  부산 일반버스 1,550 (부산시), 도시철도 10km 이하 1,600 · 넘으면 1,800 (부산교통공사)
//  대전 일반버스 1,500, 도시철도 10km 이하 1,550 · 넘으면 1,650 (대전시 주요공공요금)
//  울산 일반 1,500 · 직행좌석 2,300(시계외 1144·1154·1214·1224 는 2,900) · 리무진(급행 5001~5005) 3,900 · 지선·마을 1,000 (울산교통관리센터 요금 안내 its.ulsan.kr)
//  신분당선: 수도권 전철 기본 1,550 + 거리 추가 + 구간 별도운임 신사~강남 700 · 강남~정자 1,000 · 정자~광교 1,000,
//    강남~광교 1,500 · 신사~정자 1,700 · 신사~광교 2,200 (신분당선 운임 안내 2025-06-28 기준, shinbundang.co.kr)

export const FARE_ASOF = "2026-12";
export const BUS = {
  "1100_1": 1500, "1100_2": 1500, "1100_3": 1400, "1100_4": 3000, "1100_5": 2500, "1100_6": 1200,
  "3100_01": 1650, "3100_02": 2650, "3100_03": 3200,
  "2300_01": 1500, "2300_02": 1200,
  "2200_1": 1950, "2200_3": 1500, "2200_4": 1500, "2200_5": 1500,
  "2100_1": 1550,
  "2500_02": 1500,
  "2600_01": 3900, "2600_02": 2300, "2600_03": 1500, "2600_04": 1000, "2600_05": 1000,
};
/** 같은 분류 안에서 요금이 다른 노선 (울산 직행좌석 시계외) */
const BUS_BY_NAME = { "2600_02": { 1144: 2900, 1154: 2900, 1214: 2900, 1224: 2900 } };
/** 광역 (수도권 거리 추가가 30km 부터) */
const WIDE = new Set(["1100_4", "3100_03"]);
const CAPITAL = new Set(["1100", "3100", "2300"]);
/** 지하철 노선 이름 → [권역, 10km 이하, 10km 넘을 때] */
const CAPITAL_LINES = ["서울1호선", "서울2호선", "서울3호선", "서울4호선", "서울5호선", "서울6호선", "서울7호선", "서울8호선", "서울9호선",
  "경의중앙선", "경춘선", "경강선", "수인분당선", "공항철도", "서해선", "신림선", "우이신설경전철", "김포도시철도", "인천1호선", "인천2호선"];
export const SUBWAY = {
  ...Object.fromEntries(CAPITAL_LINES.map((n) => [n, ["capital", 1550, 1550]])),
  부산1호선: ["2100", 1600, 1800], 부산2호선: ["2100", 1600, 1800], 부산3호선: ["2100", 1600, 1800], 부산4호선: ["2100", 1600, 1800],
  대구1호선: ["2200", 1500, 1500], 대구2호선: ["2200", 1500, 1500], 대구3호선: ["2200", 1500, 1500],
  대전1호선: ["2500", 1550, 1650],
  신분당선: ["capital", 1550, 1550],
};

/** 신분당선 역 순서와 별도운임 구간 (신사~강남 0..3, 강남~정자 3..8, 정자~광교 8..15) */
const SBD = ["신사", "논현", "신논현", "강남", "양재", "양재시민의숲", "청계산입구", "판교", "정자", "미금", "동천", "수지구청", "성복", "상현", "광교중앙", "광교"];
const SBD_EXTRA = { A: 700, B: 1000, C: 1000, BC: 1500, AB: 1700, ABC: 2200 };
const stationKey = (n) => String(n || "").replace(/\(.*?\)/g, "").replace(/역$/, "").trim();
/** 신분당선 탄 구간의 별도운임 (첫 역·마지막 역 이름으로). 역을 모르면 null */
export function sinbundangExtra(from, to) {
  let i = SBD.indexOf(stationKey(from)), j = SBD.indexOf(stationKey(to));
  if (i < 0 || j < 0 || i === j) return null;
  if (i > j) [i, j] = [j, i];
  const seg = (i < 3 ? "A" : "") + (i < 8 && j > 3 ? "B" : "") + (j > 8 ? "C" : "");
  return SBD_EXTRA[seg] ?? null;
}

/** 공항철도에서 수도권 통합요금이 아닌 역 (청라국제도시 지나 공항 쪽): 이 구간을 타면 따로 정한 운임이라 모른다고 봄 */
const AREX_FAR = /^(영종|운서|공항화물청사|인천공항[12]?(여객)?(터미널)?|인천국제공항)/;

/** 수도권 거리 추가 (free km 까지 기본, 50km 까지 5km마다 100원, 그 뒤 8km마다 100원) */
export function capitalExtra(km, free = 10) {
  if (km <= free) return 0;
  const mid = Math.max(0, Math.min(km, 50) - free), far = Math.max(0, km - Math.max(50, free));
  return Math.ceil(mid / 5) * 100 + Math.ceil(far / 8) * 100;
}

/**
 * 경로 하나의 요금 어림 (원). 모르는 노선이 있거나 권역이 섞이면 null.
 * 수도권: 탄 것 중 가장 비싼 기본요금 + 탄 거리 합의 거리 추가 (버스 하나만 타면 거리 추가 없음).
 * 신분당선은 탄 구간의 별도운임을 더함.
 * 부산·대구·대전·울산: 시내 무료 환승으로 보고 탄 것 중 가장 비싼 요금 (도시철도는 탄 거리로 구간)
 */
export function fareOf(r) {
  const rides = r.steps.filter((s) => s.type === "BUS" || s.type === "SUBWAY");
  if (!rides.length || r.steps.some((s) => s.type === "TRAIN")) return null;   // 기차가 있으면 trainfare.js 가 앞뒤를 나눠 셈
  let area = null, base = 0, wide = false, km = 0, extra = 0;
  for (const s of rides) {
    let a, f;
    if (s.type === "SUBWAY") {
      const t = SUBWAY[s.vehicles[0]];
      if (!t) return null;
      a = t[0];
      if (s.vehicles[0] === "공항철도" && [(s.stops || [])[0], (s.stops || []).at(-1)].some((n) => AREX_FAR.test(stationKey(n)))) return null;
      f = (s.distance || 0) > 10000 ? t[2] : t[1];
      if (s.vehicles[0] === "신분당선") {
        const e = sinbundangExtra((s.stops || [])[0], (s.stops || []).at(-1));
        if (e == null) return null;
        extra += e;
      }
    } else {
      const c = s.cate || "";
      f = (BUS_BY_NAME[c] || {})[s.vehicles[0]] ?? BUS[c];
      if (f == null || s.kind !== 0) return null;
      const region = c.split("_")[0];
      a = CAPITAL.has(region) ? "capital" : region;
      if (WIDE.has(c)) wide = true;
    }
    if (area && area !== a) return null;
    area = a;
    base = Math.max(base, f);
    km += (s.distance || 0) / 1000;
  }
  if (area !== "capital") return base;
  if (rides.length === 1 && rides[0].type === "BUS") return base;
  return base + capitalExtra(km, wide ? 30 : 10) + extra;
}
