// 대중교통 길찾기 요금 어림 (2026-12-18 사용자 "요금 표시 해줘"). 교통카드 성인 기준, 원.
// 노선분류는 국가교통DB GTFS 부속 자료(route_cate: 지역코드_분류)로, 요금은 지자체·운영기관 공지로 확인한 것만 넣음.
// 모르는 노선(경기 마을버스처럼 시군마다 다르거나 확인하지 못한 것, 시외·고속·공항, 신분당선 등 별도 운임)이 하나라도 있으면 요금을 보이지 않음.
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

export const FARE_ASOF = "2026-12";
export const BUS = {
  "1100_1": 1500, "1100_2": 1500, "1100_3": 1400, "1100_4": 3000, "1100_5": 2500, "1100_6": 1200,
  "3100_01": 1650, "3100_02": 2650, "3100_03": 3200,
  "2300_01": 1500, "2300_02": 1200,
  "2200_1": 1950, "2200_3": 1500, "2200_4": 1500, "2200_5": 1500,
  "2100_1": 1550,
  "2500_02": 1500,
};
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
};

/** 수도권 거리 추가 (free km 까지 기본, 50km 까지 5km마다 100원, 그 뒤 8km마다 100원) */
export function capitalExtra(km, free = 10) {
  if (km <= free) return 0;
  const mid = Math.max(0, Math.min(km, 50) - free), far = Math.max(0, km - Math.max(50, free));
  return Math.ceil(mid / 5) * 100 + Math.ceil(far / 8) * 100;
}

/**
 * 경로 하나의 요금 어림 (원). 모르는 노선이 있거나 권역이 섞이면 null.
 * 수도권: 탄 것 중 가장 비싼 기본요금 + 탄 거리 합의 거리 추가 (버스 하나만 타면 거리 추가 없음).
 * 부산·대구·대전: 시내 무료 환승으로 보고 탄 것 중 가장 비싼 요금 (도시철도는 탄 거리로 구간)
 */
export function fareOf(r) {
  const rides = r.steps.filter((s) => s.type === "BUS" || s.type === "SUBWAY");
  if (!rides.length) return null;
  let area = null, base = 0, wide = false, km = 0;
  for (const s of rides) {
    let a, f;
    if (s.type === "SUBWAY") {
      const t = SUBWAY[s.vehicles[0]];
      if (!t) return null;
      a = t[0];
      f = (s.distance || 0) > 10000 ? t[2] : t[1];
    } else {
      const c = s.cate || "";
      f = BUS[c];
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
  return base + capitalExtra(km, wide ? 30 : 10);
}
