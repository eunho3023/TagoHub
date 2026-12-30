import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACE_KINDS, placeTilesIn, placeList, placeDots, nearOf, CARD_KINDS, cardDesc, telLinks } from "../site/js/amenity.js";
import { KINDS, placeRow, placeTile, span } from "../../../pipeline/build_amenities.mjs";

test("편의시설 칸: 0.2도, 가운데 칸부터", () => {
  assert.equal(placeTile(37.5336, 126.9727), "187_634");
  assert.deepEqual(placeTilesIn({ s: 37.39, n: 37.41, w: 126.99, e: 127.01 }).sort(), ["186_634", "186_635", "187_634", "187_635"]);
  assert.equal(placeTilesIn({ s: 37.0, n: 37.79, w: 126.6, e: 127.39 })[0], "186_634");
});

test("편의시설 점·카드: 종류마다 글자·색, 화면 안 것만", () => {
  const list = placeList("toilet", "187_634", [["삼각지역", 37.5345, 126.9731, "공중화장실 · 24시간", ""], ["밖", 37.7, 126.97, "", ""]]);
  assert.deepEqual(list[0].lines, ["공중화장실 · 24시간"]);
  const dots = placeDots(list, { s: 37.5, n: 37.55, w: 126.95, e: 127.0 });
  assert.deepEqual(dots.map((d) => [d.id, d.label, d.color]), [["pl:toilet:187_634:0", "화", PLACE_KINDS.toilet.color]]);
  for (const k of Object.keys(KINDS)) assert.ok(PLACE_KINDS[k], k);
});

test("졸음쉼터: 표준데이터에 없는 국도 쉼터를 더하고, 전미졸음쉼터가 카드에 나옴 (2026-12-24)", async () => {
  const { addMissing } = await import("../../../pipeline/build_amenities.mjs");
  const base = [["완주 졸음쉼터", 35.92803, 127.101174, "", ""]];
  assert.deepEqual(addMissing(base, [["완주 졸음쉼터", 35.9281, 127.1012, "", ""], ["전미 졸음쉼터", 35.89905, 127.117547, "", ""]]).map((x) => x[0]), ["완주 졸음쉼터", "전미 졸음쉼터"]);
  const { readFileSync } = await import("node:fs");
  const all = placeList("drowsy", "all", JSON.parse(readFileSync(new URL("../site/amenity/drowsy/all.json", import.meta.url), "utf8")));
  assert.ok(all.length > 290, String(all.length));
  assert.equal(nearOf(all, 35.8990, 127.1165)[0].name, "전미 졸음쉼터");
});

test("이동지원센터: 자리가 틀린 줄은 빼고, 서울은 보태고, 앞의 000- 은 지움", async () => {
  const { readFileSync } = await import("node:fs");
  assert.equal(placeRow("mobility", { TFCWKER_MVMN_CNTER_NM: "의왕시 센터", LATITUDE: "38.302744", LONGITUDE: "127.959074" }), null);
  assert.equal(placeRow("mobility", { TFCWKER_MVMN_CNTER_NM: "완도군", LATITUDE: "34.3", LONGITUDE: "126.7", RCEPT_PHONE_NUMBER: "000-1899-1110" })[3], "예약 1899-1110");
  const all = JSON.parse(readFileSync(new URL("../site/amenity/mobility/all.json", import.meta.url), "utf8"));
  assert.ok(all.some((x) => x[3].includes("1588-4388")) && !all.some((x) => x[3].includes("예약 000-")));
});

test("표준데이터 한 줄 → 카드 두 줄", () => {
  assert.equal(span("0000", "2359"), "24시간");
  assert.equal(span("00:00", "00:00"), "");
  assert.equal(span("9:00", "18:00"), "09:00~18:00");
  assert.deepEqual(placeRow("toilet", { TOILET_NM: "서문로119안전센터", LATITUDE: "35.87157637", LONGITUDE: "128.58998480", TOILET_TYPE: "개방화장실", OPEN_TIME: "00:00~24:00", UNISEX_TOILET_YN: "Y", MEN_HANDICAP_TOILET_BOWL_NUMBER: "1" }),
    ["서문로119안전센터", 35.871576, 128.589985, "개방화장실 · 24시간 · 남녀공용", "장애인용 있음"]);
  assert.deepEqual(placeRow("drowsy", { SHLTR_NM: "태인", LATITUDE: "35.66350643", LONGITUDE: "126.9322504", ROAD_ROUTE_NM: "호남선", ROAD_ROUTE_DRC: "순천기점 + 천안종점", PRKPLCE_CO: "14", TOILET_YN: "Y", PHONE_NUMBER: "063-714-6000" }),
    ["태인 졸음쉼터", 35.663506, 126.93225, "호남선 순천기점 + 천안종점 · 14면 · 화장실", "063-714-6000"]);
  const m = placeRow("mobility", { TFCWKER_MVMN_CNTER_NM: "군산시 센터", LATITUDE: "35.97", LONGITUDE: "126.68", RCEPT_PHONE_NUMBER: "063-227-0002", WEEKDAY_RCEPT_OPEN_HHMM: "00:00", WEEKDAY_RCEPT_COLSE_HHMM: "23:59", USE_CHARGE: "기본 700원", CAR_HOLD_CO: "33" });
  assert.deepEqual(m.slice(3), ["예약 063-227-0002 · 접수 24시간", "기본 700원 · 차량 33대"]);
  assert.equal(placeRow("transfer", { TRNSITLC_CNTER_NM: "x", LATITUDE: "36.8", LONGITUDE: "126.9", OPER_YN: "N" }), null);
  assert.equal(placeRow("wheel", { FCLTY_NM: "x", LATITUDE: "0", LONGITUDE: "0" }), null);
});

test("정비소(영업 중만)·버스전용차로(시작점·운영시간)", async () => {
  const { laneHours } = await import("../../../pipeline/build_amenities.mjs");
  assert.equal(laneHours("출근시각 07:00 + 퇴근시각 17:00", "출근시각 09:00 + 퇴근시각 19:00"), "07:00~09:00, 17:00~19:00");
  assert.equal(laneHours("00:00", "00:00"), "종일");
  assert.deepEqual(placeRow("repair", { INSPOFC_NM: "연암카클리닉", BSN_STTUS: "1", RDNMADR: "충청남도 아산시 음봉면 연암율금로 399", LATITUDE: "36.87435033", LONGITUDE: "127.06587709", PHONE_NUMBER: "041-000-0000" }),
    ["연암카클리닉", 36.87435, 127.065877, "충청남도 아산시 음봉면 연암율금로 399", "041-000-0000"]);
  assert.equal(placeRow("repair", { INSPOFC_NM: "x", BSN_STTUS: "3", LATITUDE: "36.8", LONGITUDE: "127" }), null);
  assert.equal(placeRow("repair", { INSPOFC_NM: "x", BSN_STTUS: "01", CLSBIZ_DATE: "2024-01-01", LATITUDE: "36.8", LONGITUDE: "127" }), null);
  assert.deepEqual(placeRow("buslane", { ROAD_ROUTE_NM: "금곡대로", ROAD_BEGIN_NM: "덕천역", ROAD_END_NM: "율리역", ROAD_BEGIN_LATITUDE: "35.210546", ROAD_BEGIN_LONGITUDE: "129.005204", TOT_ET: "4.35", APPN_RELIS_YN: "Y",
    WEEKDAY_OPER_OPEN_HHMM: "출근시각 07:00 + 퇴근시각 17:00", WEEKDAY_OPER_COLSE_HHMM: "출근시각 09:00 + 퇴근시각 19:00", PHONE_NUMBER: "051-888-4031" }),
    ["금곡대로 버스전용차로", 35.210546, 129.005204, "덕천역 → 율리역 · 4.35km", "평일 07:00~09:00, 17:00~19:00 · 051-888-4031"]);
});

test("일방통행(시작점·방향)·횡단보도(신호등 등)", async () => {
  const { heading } = await import("../../../pipeline/build_amenities.mjs");
  assert.equal(heading(37.534116, 126.995378, 37.534002, 126.994221), "서쪽");
  assert.equal(heading(37, 127, 37, 127), "");
  assert.deepEqual(placeRow("oneway", { ROAD_NM: "보광로60길", START_LATITUDE: "37.534116", START_LONGITUDE: "126.995378", END_LATITUDE: "37.534002", END_LONGITUDE: "126.994221", ROAD_ET: "128", ROAD_BT: "6", CARTRK_CO: "1", PHONE_NUMBER: "02-2199-7755" }),
    ["보광로60길 일방통행", 37.534116, 126.995378, "서쪽으로 한 방향 · 길이 128m · 폭 6m · 1차로", "02-2199-7755"]);
  assert.deepEqual(placeRow("crosswalk", { ROAD_NM: "발안로", LATITUDE: "37.146235", LONGITUDE: "127.052512", TFCLGHT_YN: "Y", SOND_SGNGNR_YN: "Y", CARTRK_CO: "2", ET: "7", GREEN_SGNGNR_TIME: "30" }),
    ["발안로 횡단보도", 37.146235, 127.052512, "보행자 신호등 · 음향신호기", "2차로 · 길이 7m · 녹색 30초"]);
});

test("카드 종류(전동휠체어 충전기·정비소): 60m 안, 종류마다 가까운 3곳, (2026-12-20)", () => {
  const at = (kind, name, dm) => ({ kind, name, lat: 37.5 + dm / 110540, lng: 127, lines: ["1층 현관", "02-000-0000"] });
  const list = [at("wheel", "먼 곳", 80), at("wheel", "가", 10), at("repair", "정비", 30), at("wheel", "나", 20), at("wheel", "다", 40), at("wheel", "라", 50)];
  assert.deepEqual(nearOf(list, 37.5, 127).map((x) => [x.kind, x.name, x.m]), [["wheel", "가", 10], ["wheel", "나", 20], ["repair", "정비", 30], ["wheel", "다", 40]]);
  assert.deepEqual(placeRow("sight", { FCLTY_NM: "당림미술관", LATITUDE: "36.742747", LONGITUDE: "127.018673", WEEKDAY_OPER_OPEN_HHMM: "10:00", WEEKDAY_OPER_COLSE_HHMM: "18:00", RSTDE_INFO: "월+1월1일", ADULT_CHRGE: "4000", OPER_PHONE_NUMBER: "041" }),
    ["당림미술관", 36.742747, 127.018673, "미술관 · 평일 10:00~18:00 · 쉬는 날 월요일, 1월1일", "어른 4,000원 · 041"]);
  assert.equal(placeRow("sight", { FCLTY_NM: "문학관", LATITUDE: "36.7", LONGITUDE: "127", ADULT_CHRGE: "0", ETC_CHRGE_INFO: "예약제" })[4], "");
  assert.deepEqual(placeRow("sight", { TRRSRT_NM: "산방산", TRRSRT_SE: "관광지", LATITUDE: "33.24", LONGITUDE: "126.31", PRKPLCE_CO: "30", TRRSRT_INTRCN: "종 모양 산" }), ["산방산", 33.24, 126.31, "관광지 · 주차 30면", "종 모양 산"]);
  assert.deepEqual(CARD_KINDS, ["drowsy", "toilet", "wheel", "repair", "mobility", "transfer", "ibk", "sight"]);
  assert.equal(cardDesc({ kind: "sight", name: "문학관", lines: ["박물관 · 평일 10:30~17:00", "02-379-3182"] }), "박물관 · 평일 10:30~17:00 · 02-379-3182");
  assert.equal(cardDesc({ kind: "repair", name: "정비", lines: ["서울 어딘가 1", "02-111-1111"] }), "02-111-1111");
  assert.equal(cardDesc({ kind: "wheel", name: "대전광역시청", lines: ["대전광역시청 · 동시 2대"] }), "동시 2대");
  assert.equal(telLinks("평일 · 02-379-3182"), '평일 · <a href="tel:02-379-3182">02-379-3182</a>');
  assert.equal(telLinks("2020-06-08 기준"), "2020-06-08 기준");
  // 터가 넓은 졸음쉼터·환승센터는 더 멀리까지
  assert.deepEqual(nearOf([at("drowsy", "쉼터", 200), at("transfer", "환승", 190), at("mobility", "센터", 150)], 37.5, 127).map((x) => x.name), ["환승", "쉼터"]);
});
