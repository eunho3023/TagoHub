import test from "node:test";
import assert from "node:assert/strict";
import { itsEventRequest, itsEvents, uticRequest, uticEvents, mergeEvents, plannedClosures, uticRisks, damRequests, dms, damMerge, hrfcoRequests, riverStage, riverMerge } from "../src/proxy.js";

test("국가교통정보센터 돌발상황: 전국 한 번에, 9443 포트, 키가 없으면 묻지 않음", () => {
  assert.equal(itsEventRequest(""), null);
  assert.equal(itsEventRequest(undefined), null);
  const r = itsEventRequest(" K ");
  assert.match(r.url, /^https:\/\/openapi\.its\.go\.kr:9443\/eventInfo\?apiKey=K&type=all&eventType=all&minX=124&maxX=132&minY=33&maxY=39&getType=json$/);
  assert.equal(r.ttl, 300);
});

test("돌발상황 줄이기: 공사·사고·재난만, 빗길 주의·행사는 뺌, 같은 곳 같은 글은 하나", () => {
  const item = (o) => ({ type: "고속도로", eventType: "공사", eventDetailType: "작업", startDate: "20261209181437", coordX: "127.116009", coordY: "35.756814",
    roadName: "중부선", roadNo: "35", lanesBlockType: "", lanesBlocked: "", message: "(차로교대) 예비살포 작업중", endDate: "", ...o });
  const text = JSON.stringify({ header: { resultCode: 0 }, body: { totalCount: 6, items: [
    item({}),
    item({}),                                                                  // 같은 것 두 번
    item({ eventType: "기상", eventDetailType: "강우", message: "\"빗길\"주의" }),   // 뺌
    item({ eventType: "기타", eventDetailType: "이벤트/홍보" }),                  // 뺌
    item({ type: "시군도", eventType: "재난", eventDetailType: "땅꺼짐", roadName: "", message: "", lanesBlocked: "1차로", endDate: "20261210060000", coordX: "126.98", coordY: "37.56" }),
    item({ coordX: "0", coordY: "0" }),                                        // 좌표 없음
  ] } });
  const out = itsEvents(text);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { road: "고속도로 중부선", kind: "공사", detail: "작업", lat: 35.756814, lng: 127.116009, msg: "(차로교대) 예비살포 작업중",
    from: "2026-12-09 18:14", to: null, lanes: null });
  assert.equal(out[1].road, "시군도");
  assert.equal(out[1].kind, "재난");
  assert.equal(out[1].msg, null);
  assert.equal(out[1].to, "2026-12-10 06:00");
  assert.equal(out[1].lanes, "1차로");
  const city = itsEvents(JSON.stringify({ body: { items: [item({ type: "시군도", roadName: "한밭대로", message: "<공사>::한밭대로::중리어린이집::중리네거리::도로공사" })] } }));
  assert.equal(city[0].msg, "한밭대로 · 중리어린이집 · 중리네거리 · 도로공사");
  assert.equal(itsEvents("not json"), null);
  assert.equal(itsEvents(JSON.stringify({ header: { resultCode: 1 } })), null);
});

test("댐 방류: 키는 주소 안, 도-분-초 위치, 정보와 10분 자료 합치기", () => {
  assert.equal(damRequests(""), null);
  const r = damRequests(" A/B ");
  assert.equal(r.info, "https://api.hrfco.go.kr/A%2FB/dam/info.json");
  assert.equal(r.list, "https://api.hrfco.go.kr/A%2FB/dam/list/10M.json");
  assert.equal(dms("128-56-48"), 128.94667);
  assert.equal(dms("37-20-40 "), 37.34444);
  assert.equal(dms(""), null);
  const info = JSON.stringify({ content: [
    { dmobscd: "1003110", obsnm: "충주댐", agcnm: "한국수자원공사", lon: "127-59-44", lat: "37-00-13 " },
    { dmobscd: "9", obsnm: "무주양수발전소(상부댐)", agcnm: " ", lon: "", lat: "" },          // 위치 없음 → 뺌
    { dmobscd: "2", obsnm: "덕동댐", agcnm: "", lon: "129-18-37", lat: "35-49-57" },          // 10분 자료 없음
  ] });
  const list = JSON.stringify({ content: [{ dmobscd: "1003110", ymdhm: "202612092130", swl: "129.140", inf: "331.152", tototf: "0.430" }] });
  const out = damMerge(info, list);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { id: "1003110", name: "충주댐", agency: "한국수자원공사", lat: 37.00361, lng: 127.99556, at: "2026-12-09 21:30", level: 129.14, inflow: 331.152, outflow: 0.43 });
  assert.equal(out[1].agency, null);
  assert.equal(out[1].outflow, null);
  assert.equal(out[1].at, null);
  assert.equal(damMerge("x", list), null);
  // 빈 항목이 섞여 와도 나머지는 그대로
  assert.equal(damMerge(JSON.stringify({ content: [null, ...JSON.parse(info).content] }), JSON.stringify({ content: [null, ...JSON.parse(list).content] })).length, 2);
});
test("하천 수위: 관심·주의·경보·심각 단계, 정보와 10분 자료 합치기", () => {
  assert.equal(hrfcoRequests("K", "waterlevel").list, "https://api.hrfco.go.kr/K/waterlevel/list/10M.json");
  assert.equal(hrfcoRequests("K", "rain"), null);
  assert.equal(riverStage(1.0, 3.1, 4.1, 5, 6), 0);
  assert.equal(riverStage(3.1, 3.1, 4.1, 5, 6), 1);
  assert.equal(riverStage(5.2, 3.1, 4.1, 5, 6), 3);
  assert.equal(riverStage(7, 3.1, 4.1, 5, 6), 4);
  assert.equal(riverStage(4.5, null, 4.1, null, null), 2);
  assert.equal(riverStage(1, 0, 0, 0, 0), 0);   // 기준 0 은 모름
  assert.equal(riverStage(null, 1, 2, 3, 4), null);
  const info = JSON.stringify({ content: [
    { wlobscd: "1001602", obsnm: "평창군(송정교)", lon: "128-33-04", lat: "37-37-27 ", attwl: "3.1", wrnwl: "4.1", almwl: "5", srswl: "6" },
    { wlobscd: "2", obsnm: "자료 없음", lon: "128-33-04", lat: "37-37-27", attwl: " ", wrnwl: "", almwl: "", srswl: "" },
    { wlobscd: "3", obsnm: "수위 빈 값", lon: "128-33-04", lat: "37-37-27", attwl: "", wrnwl: "", almwl: "", srswl: "" },
  ] });
  const list = JSON.stringify({ content: [{ wlobscd: "1001602", ymdhm: "202612092140", wl: "4.30", fw: "-" }, { wlobscd: "3", ymdhm: "202612092140", wl: "-" }] });
  const out = riverMerge(info, list);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: "1001602", name: "평창군(송정교)", lat: 37.62417, lng: 128.55111, at: "21:40", wl: 4.3, stage: 2, att: 3.1, wrn: 4.1, alm: 5, srs: 6 });
});

test("UTIC 돌발정보: 시내 도로 공사·사고·통제를 국가교통정보센터와 같은 꼴로, 고속도로(H000)는 뺌", () => {
  assert.equal(uticRequest("", "incidents"), null);
  assert.equal(uticRequest("k", "x"), null);
  assert.equal(uticRequest(" k ", "incidents").url, "https://www.utic.go.kr/guide/imsOpenData.do?key=k");
  assert.equal(uticRequest("k", "risk").ttl, 1800);
  const rec = (o) => "<record>" + Object.entries(o).map(([k, v]) => `<${k}>${v}</${k}>`).join("") + "</record>";
  const xml = `<?xml version="1.0" encoding="utf-8" ?><result>` +
    rec({ incidenteTypeCd: 2, incidenteSubTypeCd: 255, locationDataX: "126.7701", locationDataY: "37.6702", incidentTitle: "[공사] 제2자유로 킨텍스3교지하차도 산염교", startDate: "2024년 12월 28일  00시 00분", endDate: "2027년 08월 31일  00시 00분", lane: "", roadName: "제2자유로", sourceCode: "W001" }) +
    rec({ incidenteTypeCd: 5, incidenteSubTypeCd: 10, locationDataX: "127.4", locationDataY: "36.6", incidentTitle: "[통제] 공항로 4차로 공사, [공사] 변속차로 개선공사", startDate: "2026년 06월 23일  09시 46분", endDate: "", lane: "4차로", roadName: "공항로", sourceCode: "W008" }) +
    rec({ incidenteTypeCd: 1, incidenteSubTypeCd: 8, locationDataX: "126.9", locationDataY: "37.3", incidentTitle: "[사고] 영동고속도로 고장", roadName: "영동고속도로", sourceCode: "H000" }) +
    rec({ incidenteTypeCd: 1, incidenteSubTypeCd: 1, locationDataX: "127.0", locationDataY: "37.5", incidentTitle: "[사고] 강남대로 추돌", roadName: "강남대로", sourceCode: "P000" }) +
    rec({ incidenteTypeCd: 3, locationDataX: "127.0", locationDataY: "37.5", incidentTitle: "[행사] 마라톤", sourceCode: "W001" }) +
    rec({ incidenteTypeCd: 3, incidenteSubTypeCd: 6, locationDataX: "126.979455", locationDataY: "37.570117", incidentTitle: "[행사] 종로 문화 행사 [행사/전면통제]제야의종 타종행사/ 양방향 전면통제", startDate: "2026년 12월 31일 18시 00분", endDate: "2027년 01월 01일 07시 00분", lane: "양방향 전체차로", roadName: "종로", sourceCode: "W001" }) + "</result>";
  const out = uticEvents(xml);
  assert.deepEqual(out.map((x) => [x.kind, x.road, x.msg, x.lanes]), [
    ["공사", "제2자유로", "제2자유로 킨텍스3교지하차도 산염교", null],
    ["통제", "공항로", "공항로 4차로 공사 · 변속차로 개선공사", "4차로"],
    ["교통사고", "강남대로", "강남대로 추돌", null],
    ["통제", "종로", "종로 문화 행사 [행사/전면통제]제야의종 타종행사/ 양방향 전면통제", "양방향 전체차로"],
  ]);
  assert.deepEqual([out[3].detail, out[3].from, out[3].to], ["행사", "2026-12-31 18:00", "2027-01-01 07:00"]);
  // 국가교통정보센터 행사: 막는 것만 통제로, 알리기만 하는 것은 뺌. UTIC 에도 있으면 때가 정확한 UTIC 것만
  const ev = (o) => ({ type: "국도", eventType: "기타", eventDetailType: "", startDate: "20261231000000", endDate: "20270101000000", coordX: "126.979455", coordY: "37.570117", roadName: "종로", lanesBlocked: "", ...o });
  const its = itsEvents(JSON.stringify({ body: { items: [ev({ message: "<행사>::종로::양방향 전체차로::[행사/전면통제]제야의종 타종행사" }), ev({ coordX: "127.102", coordY: "37.511", message: "<행사>::잠실로::[행사/통제]송파 카운트다운 행사" }),
    ev({ coordX: "127.2", message: "<행사>::불꽃축제가 열려요" }), ev({ coordX: "127.3", message: "<행사>::교통통제 해제" }), ev({ coordX: "127.4", eventDetailType: "이벤트/홍보", message: "안전벨트를 매요" })] } }));
  assert.deepEqual(its.map((x) => [x.kind, x.detail, x.lng]), [["통제", "행사", 126.979455], ["통제", "행사", 127.102]]);
  const old = Date.parse("2026-12-01T00:00:00+09:00");
  assert.deepEqual(mergeEvents(its, out, old).filter((x) => x.detail === "행사").map((x) => [x.lng, x.src]), [[127.102, undefined], [126.979455, "UTIC"]]);
  assert.equal(mergeEvents(its, [], old).length, 2);
  // 손으로 넣은 통제는 그 시간에만
  const at = (t) => plannedClosures(Date.parse(t + "+09:00")).map((x) => x.src);
  assert.deepEqual([at("2026-12-31T12:59:00"), at("2026-12-31T19:30:00"), at("2027-01-01T01:00:00")], [[], ["전주시 발표"], []]);
  assert.equal(out[0].from, "2024-12-28 00:00");
  assert.equal(out[0].to, "2027-08-31 00:00");
  assert.equal(out[1].to, null);
  assert.equal(out[0].src, "UTIC");
  assert.equal(uticEvents("허용된 IP가 아닙니다"), null);
});

test("UTIC 도로위험 예보: 좌표·등급·날씨, 같은 id 는 하나", () => {
  const j = JSON.stringify({ resultCode: "00", items: [
    { SAFEDATA_ID: "L1", GRADE: "B", PTY: "1", RN1: 0.5, TH1: "3", LOCATION_X: 126.9675, LOCATION_Y: 37.5921, ADDRESS_JIBUN: "서울 종로구 청운동 산 15", ADDRESS_NEW: "서울특별시 종로구 창의문로 119" },
    { SAFEDATA_ID: "L1", GRADE: "B", LOCATION_X: 126.9675, LOCATION_Y: 37.5921 },
    { SAFEDATA_ID: "L2", GRADE: "C", PTY: "0", LOCATION_X: 0, LOCATION_Y: 0 },
    { SAFEDATA_ID: "L3", GRADE: "C", PTY: "3", TH1: "-2", LOCATION_X: 128.6, LOCATION_Y: 35.8, ADDRESS_JIBUN: "대구 수성구" },
  ] });
  assert.deepEqual(uticRisks(j), [
    { id: "L1", kind: null, level: 2, grade: "B", wx: "비", lat: 37.5921, lng: 126.9675, addr: "서울특별시 종로구 창의문로 119", rain: "비", mm: 0.5, temp: 3 },
    { id: "L3", kind: null, level: 2, grade: "C", wx: "비", lat: 35.8, lng: 128.6, addr: "대구 수성구", rain: "눈", mm: null, temp: -2 },
  ]);
  const k = uticRisks(JSON.stringify({ resultCode: "00", items: [{ SAFEDATA_ID: "x", S_CD: "SF20304", GRADE: "L", LOCATION_X: 127, LOCATION_Y: 37 }] }))[0];
  assert.deepEqual([k.kind, k.level, k.wx], ["급경사(내리막)", 3, "눈"]);
  assert.deepEqual(uticRisks(JSON.stringify({ resultCode: "01", resultMsg: "데이터가 존재하지 않습니다" })), []);
  assert.equal(uticRisks("<html>"), null);
});

test("같은 공사를 두 기관이 알려 주면 하나만, 같은 기관의 두 일과 끝난 일은 그대로", async () => {
  const { dropCopies } = await import("../site/js/eventtime.js");
  const now = Date.UTC(2026, 11, 31, 3), a = { kind: "공사", lat: 37.5, lng: 127, from: "2026-11-07 00:00", to: "2027-01-06 00:00" }, u = { ...a, from: "2026-11-07 09:00", src: "UTIC" };
  assert.deepEqual(dropCopies([a, u], now), [a]);
  assert.equal(dropCopies([a, { ...a, msg: "다른 일" }], now).length, 2);
  assert.equal(dropCopies([a, { ...u, kind: "교통사고" }], now).length, 2);
  assert.equal(dropCopies([a, { ...u, from: "2026-11-08 09:00" }], now).length, 2);
  assert.equal(dropCopies([a, { ...u, lat: 37.501 }], now).length, 2);
  assert.equal(dropCopies([{ ...a, to: "2026-12-31 00:00" }, u], now).length, 2);   // 앞의 것이 끝났으면 남은 것을 보임
});
