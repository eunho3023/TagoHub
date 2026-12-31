import { test } from "node:test";
import assert from "node:assert/strict";

// busdata.js → core.js 가 브라우저 전역을 씀: 최소한으로 흉내
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
// edits.js 가 불러올 때 거는 주기 확인(setInterval)이 테스트를 끝나지 못하게 붙잡지 않게
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { crowdSeoul, crowdGyeonggi, arrivalParts, atOrigin, markWaiting, passed, jeonjuType, jeonjuNo, inService, mayRun, kstMinute, markDeparting, nextDeparture, departText, carryArrivals } = await import("../site/js/busdata.js");

test("혼잡·빈자리: 서울 congestion·isFullFlag, 경기 crowded·remainSeatCnt (앱 Crowd 와 같게)", () => {
  assert.equal(crowdSeoul(3, 0), "여유");
  assert.equal(crowdSeoul("6", null), "매우혼잡");
  assert.equal(crowdSeoul(5, "1"), "만차");
  assert.equal(crowdSeoul(0, 0), null);
  assert.equal(crowdGyeonggi(1, 22), "빈자리 22");
  assert.equal(crowdGyeonggi(1, 0), "여유"); // 좌석 없는 시내버스는 0
  assert.equal(crowdGyeonggi(null, -1), null);
  assert.deepEqual(arrivalParts({ arrSeconds: 420, prevStops: 3, vehicleType: "저상버스", crowd: "혼잡" }), ["7분", "3정류장 전", "저상", "혼잡"]);
  assert.deepEqual(arrivalParts({ arrSeconds: 10, prevStops: 0, crowd: "빈자리 5" }), ["정류장 도착", "빈자리 5"]);
});

test("기점에 서 있는 버스는 '정류장 도착'이 아니라 '출발 대기' (앱 OriginWait 와 같게)", () => {
  assert.equal(atOrigin("전주역", "전주역(종점)", "송천동"), true);
  assert.equal(atOrigin("전주역", "전주역", "전주역"), false); // 회차 노선은 닿는 버스일 수도 있어 그대로
  assert.equal(atOrigin("한성여객", "전주역", "송천동"), false);
  const [w, far] = markWaiting("전주역", "전주역", "송천동", [{ prevStops: 0, arrSeconds: 0 }, { prevStops: 4, arrSeconds: 500 }]);
  assert.deepEqual(arrivalParts(w), ["출발 대기"]);
  assert.equal(passed(w, 600), false);
  assert.equal(far.waiting, undefined);
});

test("전주 노선 종류: 기점과 종점이 같으면 순환 (2번 평화동종점→평화동종점, 앱 JeonjuMappers 와 같게)", () => {
  assert.equal(jeonjuType("0", "2", "평화동종점", "평화동종점"), "순환");
  assert.equal(jeonjuType("0", "104", "평화동종점", "송천동종점"), "일반");
  assert.equal(jeonjuNo("3", "1"), "3-1");   // 가지 번호 붙임
  assert.equal(jeonjuNo(3, 2), "3-2");
  assert.equal(jeonjuNo("2", "0"), "2");
  assert.equal(jeonjuNo("104", undefined), "104");
  assert.equal(jeonjuType("1", "7"), "일반");   // brtClass 1 은 가지 번호(7-1)
  assert.equal(jeonjuType("0", "6001", "비전대학교", "비전대학교"), "간선");   // 간선이 먼저
  assert.equal(jeonjuType("0", "4000"), "간선");
});

test("위치로 지나감: 3정류장 지난 버스의 낡은 '도착'은 뺌", async () => {
  const { verdict } = await import("../site/js/busdata.js");
  assert.equal(verdict(18, [21], 0), "passed");
  assert.equal(verdict(18, [21, 16], 2), "keep");
  assert.equal(verdict(18, [30], 0), "keep");
});

test("도착 없음 → 운행 종료·첫차까지·다음 출발 (앱 NoLiveText 와 같음)", async () => {
  const { noLive, waitText } = await import("../site/js/busdata.js");
  assert.deepEqual(noLive("06:10", "19:30", 290, 101), { main: "운행 종료", sub: "첫차 06:10 · 4시간 29분 후", ended: true });
  assert.equal(noLive("06:10", "19:30", null, 21 * 60 + 30).sub, "내일 첫차 06:10 · 8시간 40분 후");
  const { stopRest } = await import("../site/js/busdata.js");
  const two = [["06:10", "19:30"], ["05:40", "22:00"]];
  assert.equal(stopRest(two, 60), "운행 종료 · 첫차 05:40");
  assert.equal(stopRest(two, 4 * 60), "첫차 전 · 첫차 05:40");
  assert.equal(stopRest(two, 23 * 60 + 40), "운행 종료 · 내일 첫차 05:40");
  assert.equal(stopRest(two, 21 * 60 + 30), null);               // 아직 다니는 노선이 있음
  assert.equal(stopRest([...two, [null, null]], 60), null);       // 모르는 노선이 있으면 단정하지 않음
  assert.equal(stopRest([["05:30", "00:30"]], 50), null);         // 자정 넘은 막차가 아직 다님
  assert.equal(stopRest([], 60), null);
  assert.equal(noLive("06:00", "22:00", 20, 14 * 60 + 25).main, "다음 출발 약 14:40");
  assert.equal(noLive("05:30", "00:30", null, 23 * 60 + 50).main, "막차 00:30");
  assert.equal(noLive(null, "22:00", 10, 600), null);
  assert.equal(noLive("06:10", "19:30", null, 20 * 60).main, "운행 종료");   // 막차 떠난 뒤 오는 차 없음 (예전 "막차 출발함")
  assert.equal(waitText(60), "1시간");
});

test("오는 버스가 첫차·막차인지 (앱 NoLiveText.tripTag 와 같음)", async () => {
  const { tripTag } = await import("../site/js/busdata.js");
  const at = (h, m) => h * 60 + m;
  assert.equal(tripTag("06:00", "22:00", 15, at(5, 50), 0, 2), "첫차");
  assert.equal(tripTag("06:00", "22:00", 15, at(6, 10), 0, 1), "첫차");
  assert.equal(tripTag("06:00", "22:00", 15, at(6, 10), 1, 2), null);
  assert.equal(tripTag("06:00", "22:00", 15, at(6, 20), 0, 1), null);
  assert.equal(tripTag("06:00", "22:00", 15, at(22, 20), 0, 1), "막차");
  assert.equal(tripTag("06:00", "22:00", 15, at(22, 20), 0, 2), null);
  assert.equal(tripTag("06:00", "22:00", 15, at(21, 50), 0, 1), null);
  assert.equal(tripTag("05:30", "00:30", 20, at(0, 50), 0, 1), "막차");
  assert.equal(tripTag("05:30", "00:30", 20, at(5, 20), 0, 1), "첫차");
  assert.equal(tripTag("06:00", "06:00", null, at(6, 5), 0, 1), null);
  assert.equal(tripTag(null, "22:00", 15, at(22, 20), 0, 1), null);
});

test("시간표상 운행 시간 안인지 (실시간 위치가 안 오는 노선 문구, 앱 TagoTime.inService 와 같음)", () => {
  assert.equal(inService("07:40", "18:00", 17 * 60 + 58), true);    // 여수 365-5 오후 5시 58분
  assert.equal(inService("07:40", "18:00", 18 * 60 + 30), false);
  assert.equal(inService("07:40", "18:00", 7 * 60), false);
  assert.equal(inService("05:30", "00:30", 23 * 60 + 50), true);    // 막차가 자정 넘어
  assert.equal(inService("05:30", "00:30", 10), true);
  assert.equal(inService("05:30", "00:30", 4 * 60), false);
  assert.equal(inService(null, "18:00", 600), false);
  assert.equal(kstMinute(Date.UTC(2026, 10, 20, 8, 58)), 17 * 60 + 58);
});

test("하루 한 번만 다니는 노선(첫차 = 막차): 하루 1번 시각으로", async () => {
  const { noLive, planText } = await import("../site/js/busdata.js");
  assert.deepEqual(noLive("22:40", "22:40", null, 20 * 60 + 43), { main: "하루 1번 22:40", sub: "1시간 57분 후 · 기점", ended: false });
  assert.deepEqual(noLive("06:00", "06:00", null, 7 * 60), { main: "운행 종료", sub: "내일 06:00 · 하루 1번 · 23시간 후", ended: false });
  assert.equal(noLive("06:00", "06:00", null, 20 * 60 + 43).main, "운행 종료");
  assert.equal(planText({ first: "06:00", last: "06:00", interval: 15 }, 1), "하루 1번 06:00");
  assert.equal(planText({ first: "06:00", last: "22:20", interval: 15 }, 1), "첫차 06:00 · 막차 22:20 · 배차 15분");
});

test("차 종류: 서울 busType·경기 lowPlate (모르는 값은 null)", async () => {
  const { seoulKind, ggKind } = await import("../site/js/busdata.js");
  assert.equal(seoulKind("1"), "저상");
  assert.equal(seoulKind("0"), "일반");
  assert.equal(seoulKind("2"), "굴절");
  assert.equal(seoulKind(undefined), null);
  assert.equal(ggKind(1), "저상");
  assert.equal(ggKind(0), "일반");
  assert.equal(ggKind(2), "2층");
  assert.equal(ggKind(9), null);
});

test("실시간 버스 없는 줄의 다음 시간표 시각: 공식 시간표·배차 간격만, 첫차·막차뿐이면 없음 (전주 풍남중 74번)", async () => {
  const { nextPlanned, clockText } = await import("../site/js/busdata.js");
  // 공식 배차시간표: 기점 07:30·08:10·22:00 + 이 정류장까지 10분 → 07:01 이면 다음 07:40 (39분)
  const deps = { sum: { first: "07:30", last: "22:00", deps: { weekday: [450, 490, 1320] } }, offset: 10, downOffset: null };
  assert.deepEqual(nextPlanned(deps, 3, 421), { at: 460, wait: 39 });
  assert.equal(clockText(460), "07:40");
  assert.equal(nextPlanned(deps, 3, 1331), null);   // 오늘 남은 것 없음
  // 첫차·막차만 (배차 모름): 아침에 "막차"를 다음 차처럼 보이지 않게 null
  assert.equal(nextPlanned({ sum: { first: "06:00", last: "22:25" }, offset: 0 }, 3, 421), null);
  // 배차 간격을 알면 계산한 시각
  assert.deepEqual(nextPlanned({ sum: { first: "06:00", last: "22:00", interval: 20 }, offset: 5 }, 3, 421), { at: 425, wait: 4 });
});

test("속초 배차시간표는 서버에 묻지 않고 배포 때 만든 자료 조각(data/times/<지역>.json)에서", async () => {
  const { routeDeps } = await import("../site/js/busdata.js");
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const body = /data\/times\/sokcho\.json/.test(url) ? { "43101003": { weekday: [380, 440], sat: [380], holi: [380], source: "속초시 버스정보시스템 배차시간표" } }
      : /data\/manifest\.json/.test(url) ? { built: 1 } : {};
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  try {
    const d = await routeDeps("SKB43101003", "7");
    assert.deepEqual(d && d.weekday, [380, 440]);
    assert.equal(asked.some((u) => u.includes("w/bus/time/")), false);
  } finally { globalThis.fetch = realFetch; }
});

test("TAGO 버스 위치 줄: 동시에 max 개까지, 급한 것(노선 화면)이 지도 배경 노선들보다 먼저", async () => {
  const { pacer } = await import("../site/js/busdata.js");
  let t = 0;
  const go = pacer(2, 250, () => t, async (ms) => { t += ms; });
  const order = [];
  let inFlight = 0, most = 0;
  const job = (name) => async () => {
    inFlight++; most = Math.max(most, inFlight); order.push([name, t]);
    await new Promise((ok) => setTimeout(ok, 5));
    inFlight--;
    return name;
  };
  const all = [];
  for (let i = 0; i < 6; i++) all.push(go(job("bg" + i)));
  all.push(go(job("route"), true));
  assert.deepEqual(await Promise.all(all), ["bg0", "bg1", "bg2", "bg3", "bg4", "bg5", "route"]);
  assert.equal(most <= 2, true);
  // 첫 것은 바로 보냄, 그다음은 기다리던 배경 노선 다섯보다 노선 화면이 먼저
  assert.equal(order.findIndex((o) => o[0] === "route"), 1);
  // 시작 사이는 250ms 넘게
  for (let i = 1; i < order.length; i++) assert.equal(order[i][1] - order[i - 1][1] >= 250, true);
});

test("제천처럼 exact 시간표는 빈 요일 칸이 운행 없음 (평일 시각으로 채우지 않음), 아니면 예전처럼 채움", async () => {
  const { plannedTimes, todayDeps } = await import("../site/js/busdata.js");
  const loose = { weekday: [445, 790], sat: [], holi: [] };
  const exact = { ...loose, exact: true };
  assert.deepEqual(plannedTimes({ deps: loose }, 5, 7), [450, 795]);   // 일요일: 평일 시각으로 채움 (예전과 같음)
  assert.deepEqual(plannedTimes({ deps: exact }, 5, 7), []);          // 일요일 운행 없음
  assert.deepEqual(plannedTimes({ deps: exact }, 5, 3), [450, 795]);
  assert.deepEqual(todayDeps(loose, 0), [445, 790]);
  assert.deepEqual(todayDeps(exact, 0), []);
  assert.deepEqual(todayDeps(exact, 6), []);
});

test("전주 버스 위치는 전주시 버스정보 응답에서 버스가 있는 정류장 줄만 (busNo 뒤 빈칸·저상 busLow, 165번 2026-11-26)", async () => {
  const { jeonjuBusRows } = await import("../site/js/busdata.js");
  const row = (seq, std, name, bus, low) => `<list class="object"><BNo type="string"/><bnodeId type="string">${std}</bnodeId><brsSeqno type="string">${seq}</brsSeqno>` +
    `<busLow type="string">${low}</busLow><busNo type="string">${bus}</busNo><reMark type="string"/><stopKname type="string">${name}</stopKname><stopStandardid type="string">${std}</stopStandardid></list>`;
  const xml = `<?xml version="1.0"?><RFC30><code type="string">000</code><msg type="string">OK</msg><routeList class="array">` +
    row(19, "305032360", "한국국토정보공사", "", "") + row(20, "306032156", "국민연금공단", "1594        ", "0") + row(4, "312032125", "혁신금호어울림아파트", "1737", "1") + `</routeList></RFC30>`;
  assert.deepEqual(jeonjuBusRows(xml), [
    { nodeId: "JUB306032156", ord: 20, vehicleNo: "1594", kind: "일반", name: "국민연금공단" },
    { nodeId: "JUB312032125", ord: 4, vehicleNo: "1737", kind: "저상", name: "혁신금호어울림아파트" },
  ]);
  assert.equal(jeonjuBusRows(`<RFC30><code type="string">999</code></RFC30>`), null);   // 오류 → TAGO 로
  assert.deepEqual(jeonjuBusRows(`<RFC30><code type="string">000</code><routeList class="array"></routeList></RFC30>`), []);   // 다니는 버스 없음
});

test("부산 버스 위치는 부산 BIMS 응답에서 차가 있는 줄만 (GPS·자료 시각·저상, 1001번 2026-11-26)", async () => {
  const { busanBusRows } = await import("../site/js/busdata.js");
  const item = (idx, node, car, extra) => `<item><bstopidx>${idx}</bstopidx><bstopnm>x</bstopnm><nodeid>${node}</nodeid><lineno>1001</lineno>${car ? `<carno>${car}</carno>` : ""}${extra || ""}</item>`;
  const xml = `<?xml version="1.0" encoding="utf-8" ?><response><header><resultCode>00</resultCode></header><body><items>` +
    item(1, "517010000", "") + item(10, "186190401", "71자2617", "<gpsym>224158</gpsym><lat>35.1780672</lat><lin>129.1748480</lin><lowplate>0</lowplate>") +
    item(12, "186220301", "71자2700", "<gpsym>224150</gpsym><lat>35.17</lat><lin>129.18</lin><lowplate>1</lowplate>") + `</items></body></response>`;
  const now = Date.UTC(2026, 10, 26, 13, 42, 10);   // 한국 22:42:10
  assert.deepEqual(busanBusRows(xml, now), [
    { nodeId: "BSB186190401", ord: 10, vehicleNo: "71자2617", lat: 35.1780672, lng: 129.174848, dataAt: Date.UTC(2026, 10, 26, 13, 41, 58), kind: "일반" },
    { nodeId: "BSB186220301", ord: 12, vehicleNo: "71자2700", lat: 35.17, lng: 129.18, dataAt: Date.UTC(2026, 10, 26, 13, 41, 50), kind: "저상" },
  ]);
  // 자정 막 지나 받은 어제 23:59 자료
  const mid = busanBusRows(xml.replace("224158", "235950"), Date.UTC(2026, 10, 26, 15, 0, 10));
  assert.equal(mid[0].dataAt, Date.UTC(2026, 10, 26, 14, 59, 50));
  assert.equal(busanBusRows(`<response><header><resultCode>99</resultCode></header></response>`), null);   // 오류 → TAGO 로
});

test("광주 버스 위치는 광주 BIS 응답에서 (정류장 id KJB+CURR_STOP_ID, 저상 LOW_BUS, 518번 2026-11-26)", async () => {
  const { gwangjuBusRows } = await import("../site/js/busdata.js");
  const ok = (items) => JSON.stringify({ RESPONSE: { RESULT: { RESULT_CODE: "SUCCESS" }, BUSLOCATION_LIST: { ITEM: items }, ROW_COUNT: 2 } });
  assert.deepEqual(gwangjuBusRows(ok([{ LINE_ID: 238, CURR_STOP_ID: 155, CARNO: "광주77바2300", LOW_BUS: "0", SEQ: 52 }, { LINE_ID: 238, CURR_STOP_ID: 1193, CARNO: "광주77바2393", LOW_BUS: "1", SEQ: 104 }])), [
    { nodeId: "KJB155", vehicleNo: "광주77바2300", kind: "일반" },
    { nodeId: "KJB1193", vehicleNo: "광주77바2393", kind: "저상" },
  ]);
  assert.deepEqual(gwangjuBusRows(ok({ CURR_STOP_ID: 7, CARNO: "광주1", LOW_BUS: "1" })), [{ nodeId: "KJB7", vehicleNo: "광주1", kind: "저상" }]);   // 한 대면 배열이 아닐 수 있음
  assert.deepEqual(gwangjuBusRows(ok([])), []);
  assert.equal(gwangjuBusRows(`<OpenAPI_ServiceResponse><returnReasonCode>04</returnReasonCode></OpenAPI_ServiceResponse>`), null);   // 오류 → TAGO 로
});

test("완주 고산북부권은 시간표를 옮기지 않고 원본(완주군시설관리공단) 링크만 (공공누리 제4유형, 2026-11-27)", async () => {
  const { outsideTimes, routeDeps } = await import("../site/js/busdata.js");
  const at = outsideTimes(36.09, 127.28, "TS312");   // 운주터미널
  assert.equal(at.length, 1);
  assert.ok(at[0].url.startsWith("https://www.wjss.or.kr/") && at[0].label.includes("완주"));
  assert.deepEqual(outsideTimes(35.82, 127.15), []);   // 전주 시내
  assert.deepEqual(outsideTimes(null, null), []);
  // 같은 사각형 안이어도 완주군 정류장만: 금산 용진·논산·대전·익산·진안은 아님 (2026-12-08)
  assert.deepEqual(outsideTimes(36.073, 127.391, "34310"), []);
  assert.deepEqual(outsideTimes(36.08, 127.10, "34060"), []);
  assert.deepEqual(outsideTimes(36.196, 127.271, "25"), []);
  assert.deepEqual(outsideTimes(35.99, 127.105, "35030"), []);
  assert.deepEqual(outsideTimes(35.974, 127.37, "35320"), []);
  // 전주 자료로 들어온 완주 정류장: 고산터미널은 붙고 봉동은 안 붙음
  assert.equal(outsideTimes(35.975, 127.206, "35010").length, 1);
  assert.deepEqual(outsideTimes(35.995, 127.13, "35010"), []);
  // 영덕은 정류장 도시 코드로만 (CC 저작자표시-비영리-변경금지, 2026-11-30). 이웃 청송(37330)·포항 정류장엔 안 붙음
  const yd = outsideTimes(36.41, 129.36, "37350");
  assert.equal(yd.length, 1);
  assert.ok(yd[0].url.startsWith("https://www.yd.go.kr/") && yd[0].label.includes("영덕"));
  assert.deepEqual(outsideTimes(36.39, 129.16, "37330"), []);
  // 곡성(36320)·무안(36420)도 도시 코드로 군청 시간표 링크 (방면별 표라 노선과 1:1 이 안 돼 옮기지 않음)
  assert.ok(outsideTimes(35.28, 127.29, "36320")[0].url.includes("gokseong.go.kr"));
  assert.ok(outsideTimes(34.99, 126.48, "36420")[0].url.includes("muan.go.kr"));
  // 군산·함평은 공공누리 제4유형이라 링크만 (2026-12-23)
  assert.ok(outsideTimes(35.97, 126.72, "35020")[0].url.includes("gunsan.go.kr"));
  assert.ok(outsideTimes(35.06, 126.52, "36430")[0].url.includes("hampyeong.go.kr"));
  // WNB 노선 시간표 조각(data/times/wanju.json)은 더 묻지 않음
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { asked.push(String(url)); return { ok: true, status: 200, text: async () => "{}" }; };
  try { await routeDeps("WNB001", "고산-운주").catch(() => null); } finally { globalThis.fetch = realFetch; }
  assert.equal(asked.some((u) => u.includes("data/times/wanju")), false);
});

test("교통안전공단 노선(TSB)도 TAGO 도시 코드가 있으면 버스 위치를 물음 (구례 6-1번, 2026-11-27)", async () => {
  const { positions } = await import("../site/js/busdata.js");
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const body = `<response><header><resultCode>00</resultCode></header><body><items><item><gpslati>35.26076</gpslati><gpslong>127.46027</gpslong>` +
      `<nodeid>TSB331000211</nodeid><nodenm>방광</nodenm><nodeord>13</nodeord><routenm>6-1</routenm><vehicleno>전남72아7010</vehicleno></item></items></body></response>`;
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => body };
  };
  let p;
  try { p = await positions({ id: "TSB331000021", city: "36330" }); } finally { globalThis.fetch = realFetch; }
  assert.ok(asked.some((u) => u.includes("getRouteAcctoBusLcList") && u.includes("TSB331000021")));
  assert.equal(p.state === "unsupported", false);
  // 도시 코드가 숫자가 아닌 교통안전공단 노선(TAGO 에 없는 곳)은 예전처럼 묻지 않음
  assert.equal((await positions({ id: "TSB312000001", city: "TS312" })).state, "unsupported");
});

test("광주 BIS 를 못 받고(하루 한도) TAGO 도 비면 '버스 없음'이 아니라 받지 못함 (화순218, 2026-12-08)", async () => {
  const { positions } = await import("../site/js/busdata.js");
  const realFetch = globalThis.fetch;
  const empty = `<response><header><resultCode>00</resultCode></header><body><items/></body></response>`;
  const quota = `<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</errMsg><returnReasonCode>22</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`;
  const answer = (gj) => async (url) => {
    const u = String(url);
    if (u.includes("gj_bis")) return { ok: gj.ok, status: gj.ok ? 200 : 429, headers: { get: () => null }, text: async () => gj.body };
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => empty };
  };
  let p;
  try {
    globalThis.fetch = answer({ ok: false, body: quota });
    p = await positions({ id: "KJB924", city: "24", stops: [] });
    assert.equal(p.state, "failed");
    // 광주 BIS 가 정상으로 "지금 버스 없음"이라 답하면 그대로 없음
    globalThis.fetch = answer({ ok: true, body: JSON.stringify({ RESPONSE: { RESULT: { RESULT_CODE: "SUCCESS" }, BUSLOCATION_LIST: { ITEM: [] } } }) });
    p = await positions({ id: "KJB925", city: "24", stops: [] });
    assert.deepEqual(p, { state: "ok", buses: [] });
  } finally { globalThis.fetch = realFetch; }
});

test("종점 내리는 곳: 이 정류장 id 가 노선 맨 끝에만 있으면 기점 출발 대신 '종점 · 내리는 곳' (구례공영버스터미널 3310054, 2026-11-27)", async () => {
  const { alightOnlyAt } = await import("../site/js/busdata.js");
  const stops = [{ id: "TSB331000262", name: "구례공영버스터미널" }, { id: "TSB331000100", name: "하나로마트" }, { id: "TSB331000054", name: "구례공영버스터미널" }];
  assert.equal(alightOnlyAt(stops, "TSB331000054"), true);    // 내리는 곳
  assert.equal(alightOnlyAt(stops, "TSB331000262"), false);   // 타는 곳(기점)
  assert.equal(alightOnlyAt(stops, "TSB331000100"), false);   // 가운데
  // 같은 정류장이 처음과 끝에 다 있는 순환 노선은 타는 곳이기도 함
  assert.equal(alightOnlyAt([{ id: "A" }, { id: "B" }, { id: "A" }], "A"), false);
  assert.equal(alightOnlyAt([{ id: "A" }], "A"), false);
  assert.equal(alightOnlyAt(stops, "ZZZ"), false);
});

test("정류장 번호 '0'(경기 미정차 정류장)은 같은 번호로 보지 않음: 500m 안 삼례IC·익산JC 가 한 정류장으로 묶였음 (2026-11-30)", async () => {
  const { sameStop } = await import("../site/js/busdata.js");
  const a = { name: "삼례IC(미정차)", no: "0", city: "31", lat: 35.93, lng: 127.06 }, b = { name: "익산JC(미정차)", no: "0", city: "31", lat: 35.932, lng: 127.062 };
  assert.equal(sameStop(a, b), false);
  assert.equal(sameStop({ ...a, no: "31672", name: "가" }, { ...b, no: "31672", name: "나" }), true);   // 진짜 번호는 예전처럼
});

test("한 점으로 묶인 다른 이름 정류장은 이름을 함께 (삼례터미널 · 삼례시외버스터미널)", async () => {
  const { joinNames } = await import("../site/js/busdata.js");
  const me = { name: "삼례터미널" };
  assert.equal(joinNames(me, [{ name: "삼례시외버스터미널" }, { name: "삼례 터미널" }]), "삼례터미널 · 삼례시외버스터미널");
  assert.equal(joinNames(me, []), "삼례터미널");
  // 다른 이름 안에 든 이름은 빼고, 셋까지
  assert.equal(joinNames({ name: "길안" }, [{ name: "길안정류장" }]), "길안");
  assert.equal(joinNames({ name: "가" }, [{ name: "나" }, { name: "다" }, { name: "라" }]), "가 · 나 · 다");
});

test("노선 화면 머리줄은 정류장 화면과 같은 도착 예정 시간으로 (2026-11-30)", async () => {
  const { officialHeadline, OFFICIAL_MAX_AGE_SEC } = await import("../site/js/busdata.js");
  const a = (prevStops, arrSeconds, extra = {}) => ({ routeId: "R", routeNo: "6211", prevStops, arrSeconds, ...extra });
  const name = "신당동떡볶이타운.중구여성플라자";
  assert.equal(officialHeadline(name, [a(5, 660), a(2, 164)], 0), `${name}까지 · 2정류장 전 · 2분 44초 / 다음 5정류장 전 · 11분`);
  assert.equal(officialHeadline(name, [a(0, 0), a(5, 660)], 0), `${name} 도착 / 다음 5정류장 전 · 11분`);
  assert.equal(officialHeadline(name, [a(3, 240, { estimated: true })], 0), null);
  assert.equal(officialHeadline(name, [a(2, 164)], OFFICIAL_MAX_AGE_SEC + 1), null);
  assert.equal(officialHeadline(name, [], 0), null);
});

test("정류장 수에 비해 말이 안 되는 도착 시간은 버리고, 버스 위치와 안 맞으면 머리줄에 안 씀 (금산 940, 2026-12-08)", async () => {
  const { officialHeadline, arrivalParts, implausibleTime, useApiAtFocus } = await import("../site/js/busdata.js");
  const a = (prevStops, arrSeconds) => ({ routeId: "R", routeNo: "940", prevStops, arrSeconds });
  assert.ok(implausibleTime(a(31, 43)) && implausibleTime(a(20, 10)));
  assert.ok(!implausibleTime(a(15, 816)) && !implausibleTime(a(2, 20)));
  assert.deepEqual(arrivalParts(a(31, 43)), ["31정류장 전"]);
  assert.equal(officialHeadline("용진", [a(20, 10)], 0), null);
  // 위치: 가장 가까운 버스가 2정류장 전인데 도착정보는 7정류장 전 → 위치를 따름 (앱 useApiAtFocus 와 같음)
  assert.equal(officialHeadline("용진", [a(7, 600)], 0, [2]), null);
  assert.equal(officialHeadline("용진", [a(3, 240)], 0, [3]), "용진까지 · 3정류장 전 · 4분");
  assert.ok(useApiAtFocus(5, []));
});

test("전주 도착: 같은 자리 버스는 남은 시간을 이어 세고, 기점에 선 버스는 출발 시각표로, 멀면 '잠시 후' (앱과 같음, 2026-12-01)", () => {
  // 같은 정류장·같은 정류장 수로 다시 와도(95초) 다 줄어든 값을 되돌리지 않음 → 지나간 버스로 빠짐
  const at = 1_000_000;
  const prev = { state: "ok", at, list: [{ routeId: "JUB1", prevStops: 1, arrSeconds: 95, atStop: "평화그린2차아파트" }] };
  const again = carryArrivals(prev, [{ routeId: "JUB1", prevStops: 1, arrSeconds: 95, atStop: "평화그린2차아파트" }], at + 120_000);
  assert.equal(again[0].arrSeconds, -25);
  assert.equal(passed(again[0], 0), true);
  // 다음 정류장으로 움직였으면 새 값
  assert.equal(carryArrivals(prev, [{ routeId: "JUB1", prevStops: 0, arrSeconds: 20, atStop: "평화동도미소드림아파트" }], at + 120_000)[0].arrSeconds, 20);
  // 기점에 선 버스
  const d = markDeparting("평화동종점", [{ routeId: "JUB2", prevStops: 5, arrSeconds: 312, atStop: "평화동종점", vehicleType: "저상버스" }])[0];
  assert.equal(d.departing, true);
  assert.equal(arrivalParts(d, 0).join(" · "), "기점 출발 전 · 5정류장 전 · 저상");
  assert.equal(arrivalParts({ ...d, departInSec: 720 }, 120).join(" · "), "10분 후 출발 · 5정류장 전 · 저상");
  assert.equal(passed({ ...d, arrSeconds: 10 }, 1000), false);
  assert.equal(nextDeparture([21 * 60 + 10, 21 * 60 + 40], 21 * 3600 + 28 * 60), 720);
  assert.equal(nextDeparture([20 * 60], 21 * 3600), null);
  assert.equal(departText(20), "곧 출발");
  // 예상 시간이 다 줄었는데 두 정류장 넘게 남으면
  assert.equal(arrivalParts({ prevStops: 2, arrSeconds: 100 }, 90)[0], "잠시 후");
  assert.equal(arrivalParts({ prevStops: 1, arrSeconds: 100 }, 90)[0], "곧 도착");
});

test("지역 도착: 부산 BIMS(앞차·뒷차, 분)·광주 BIS(JSON)·여수 BIS(출발 예정은 뺌), 웹 허락 목록", async () => {
  const { busanArrivalList, gwangjuArrivalList, yeosuArrivalList, refineArrivals } = await import("../site/js/busdata.js");
  const { webRequest } = await import("../src/proxy.js");
  const bs = busanArrivalList(`<response><header><resultCode>00</resultCode></header><body><items><item><arsno> </arsno><bstopid>216150101</bstopid><lineno>2000</lineno><min1>4</min1><station1>2</station1><lowplate1>0</lowplate1><min2>17</min2><station2>9</station2><lowplate2>1</lowplate2><bustype>일반버스</bustype><lineid>5202000000</lineid></item><item><lineno>11</lineno><lineid>1</lineid><min1>운행대기</min1></item></items></body></response>`);
  assert.deepEqual(bs.map((a) => [a.routeId, a.routeNo, a.arrSeconds, a.prevStops, a.vehicleType]), [["BSB5202000000", "2000", 240, 2, null], ["BSB5202000000", "2000", 1020, 9, "저상버스"]]);
  assert.throws(() => busanArrivalList("<resultCode>30</resultCode>"));
  const gj = gwangjuArrivalList(JSON.stringify({ RESPONSE: { RESULT: { RESULT_CODE: "SUCCESS" }, ARRIVE_LIST: { ITEM: [{ LINE_ID: 518, LINE_NAME: "송정19", REMAIN_MIN: 3, REMAIN_STOP: 2, BUSSTOP_NAME: "광주역", DIR_END: "송정역", LOW_BUS: "1" }] } } }));
  assert.deepEqual(gj.map((a) => [a.routeId, a.routeNo, a.arrSeconds, a.prevStops, a.atStop, a.towards, a.vehicleType]), [["KJB518", "송정19", 180, 2, "광주역", "송정역", "저상버스"]]);
  assert.deepEqual(gwangjuArrivalList(JSON.stringify({ RESPONSE: { RESULT: { RESULT_CODE: "SUCCESS" }, ARRIVE_LIST: { ITEM: [] } } })), []);
  const ye = yeosuArrivalList(`<response><body><items><item><ROUTE_ID>325000001</ROUTE_ID><ROUTE_NAME>2</ROUTE_NAME><RSTOP>3</RSTOP><PROVIDE_TYPE>5분 후 도착</PROVIDE_TYPE><LAST_STOP_NAME>시청</LAST_STOP_NAME></item><item><ROUTE_ID>325000002</ROUTE_ID><ROUTE_NAME>7</ROUTE_NAME><RSTOP>기점</RSTOP><PROVIDE_TYPE>15시 35분 출발 예정</PROVIDE_TYPE></item></items></body></response>`);
  assert.deepEqual(ye.map((a) => [a.routeId, a.routeNo, a.arrSeconds, a.prevStops, a.atStop]), [["YEB325000001", "2", 300, 3, "시청"]]);
  assert.throws(() => yeosuArrivalList("<OpenAPI_ServiceResponse><returnReasonCode>04</returnReasonCode></OpenAPI_ServiceResponse>"));
  // 재지 않은 지역은 버스 위치로 고치지 않음: 받은 목록 그대로
  const list = [{ routeId: "A", prevStops: 2, arrSeconds: 100 }];
  assert.equal(await refineArrivals({ id: "X" }, list), list);
  const { lagging } = await import("../site/js/busdata.js");
  assert.deepEqual(["JUB305001619", "CAB285000006", "SJB293000275", "BSB5202000000", "GGB204000046", "A", null].map(lagging), [true, true, true, false, false, false, false]);
  // 서버 웹 허락: 값 모양이 맞을 때만
  assert.ok(webRequest("/w/dg/6260000/BusanBIMS/stopArrByBstopid", "?bstopid=216150101"));
  assert.ok(webRequest("/w/dg/6290000/gj_bis/arriveInfo", "?BUSSTOP_ID=929"));
  assert.ok(webRequest("/w/dg/4810000/arrive/getArrInfoByStopID", "?busStopID=325099253"));
  assert.equal(webRequest("/w/dg/6260000/BusanBIMS/stopArrByBstopid", "?bstopid=abc"), null);
});

test("인천 옛 노선 id(ICB1…)로 불러도 버스 위치는 지금 id(ICB3…)로 물음 (2026-12-08)", async () => {
  const { positions } = await import("../site/js/busdata.js");
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const body = `<response><header><resultCode>00</resultCode></header><body><items><item><gpslati>37.47</gpslati><gpslong>126.63</gpslong>` +
      `<nodeid>ICB389000123</nodeid><nodeord>5</nodeord><vehicleno>인천70바1234</vehicleno></item></items></body></response>`;
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => body };
  };
  let p;
  try { p = await positions({ id: "ICB165000016", city: "23" }); } finally { globalThis.fetch = realFetch; }
  const q = asked.find((u) => u.includes("getRouteAcctoBusLcList"));
  assert.ok(q && q.includes("ICB365000016") && !q.includes("ICB165000016"), q);
  assert.notEqual(p.state, "unsupported");
});

test("초정밀 버스: TAGO 가 빈 노선은 지역 자료에서 이 노선 최근 위치를 가까운 정류장에 붙임 (춘천, 2026-12-08)", async () => {
  const { klidRouteBuses, klidRegionsFor } = await import("../site/js/busdata.js");
  const now = Date.parse("2026-12-08T18:00:00+09:00");
  const rows = [
    { rteId: "250000900", vhclNo: "강원70자1001", lat: "37.8800", lot: "127.7300", gthrDt: "2026-12-08 17:59:30.1" },
    { rteId: "250000900", vhclNo: "강원70자1001", lat: "37.8800", lot: "127.7300", gthrDt: "2026-12-08 17:59:30.1" }, // 같은 차 두 줄
    { rteId: "250000900", vhclNo: "강원70자1002", lat: "37.9000", lot: "127.7000", gthrDt: "2026-12-07 09:00:00" },     // 어제 마지막 위치
    { rteId: "250001101", vhclNo: "강원70자1003", lat: "37.8800", lot: "127.7300", gthrDt: "2026-12-08 17:59:50" },     // 다른 노선
  ];
  const stops = [{ id: "CCB250001", seq: 1, lat: 37.8801, lng: 127.7302 }, { id: "CCB250002", seq: 2, lat: 37.89, lng: 127.74 }];
  const b = klidRouteBuses(rows, "250000900", stops, now);
  assert.equal(b.length, 1);
  assert.equal(b[0].nodeId, "CCB250001");
  assert.equal(b[0].ord, 1);
  assert.equal(b[0].vehicleNo, "강원70자1001");
  // 정류장 목록이 없으면 좌표만
  assert.equal(klidRouteBuses(rows, "250000900", undefined, now)[0].nodeId, null);
  // 어느 지역에 물을지: 목포·무안은 같은 MPB → 도시가 같은 곳 먼저, 교통안전공단(TSB)은 도시가 같을 때만, 경기는 묻지 않음
  assert.deepEqual(klidRegionsFor({ id: "MPB324000100", city: "36420" }).map((g) => g.name), ["무안", "목포"]);
  assert.deepEqual(klidRegionsFor({ id: "TSB396000038", city: "38380" }).map((g) => g.name), ["함양"]);
  assert.deepEqual(klidRegionsFor({ id: "TSB262000053", city: "32360" }), []);
  assert.deepEqual(klidRegionsFor({ id: "GGB234000001", city: "31100" }), []);
  assert.deepEqual(klidRegionsFor({ id: "CCB250000900", city: "32010" }).map((g) => g.name), ["춘천"]);
});

test("초정밀 버스: 오가는 길이 같은 노선은 진행 방향과 조금 전 자리로 가는 쪽 정류장을 고름 (목포 3번, 2026-12-22)", async () => {
  const { klidRouteBuses, placeOnStops, busAtStops } = await import("../site/js/busdata.js");
  const now = Date.parse("2026-12-22T20:40:00+09:00");
  // 동쪽으로 10정류장 갔다가 길 건너편으로 되돌아옴
  const stops = [];
  for (let i = 0; i < 10; i++) stops.push({ id: "MPB" + i, seq: i + 1, lat: 34.8, lng: 126.4 + i * 0.004 });
  for (let i = 9; i >= 0; i--) stops.push({ id: "MPB" + (20 + i), seq: stops.length + 1, lat: 34.8002, lng: 126.4 + i * 0.004 });
  // 좌표는 오는 길(서쪽) 정류장에 더 가까움
  const bus = (vhclNo, oprDrct) => ({ rteId: "324000223", vhclNo, lat: "34.80018", lot: "126.4161", oprDrct, gthrDt: "2026-12-22 20:39:50" });
  const ords = klidRouteBuses([bus("324031023", "90"), bus("324031271", "270")], "324000223", stops, now).map((b) => b.ord);
  assert.deepEqual(ords, [5, 16]);
  // 서 있어 방향을 모르면(-1): 조금 전에 있던 자리에 이어지는 쪽 (위에서 5번째로 기억함)
  assert.equal(klidRouteBuses([bus("324031023", "-1")], "324000223", stops, now + 60000)[0].ord, 5);
  // 처음 보는 멈춘 버스는 가장 가까운 정류장, 확실하지 않음
  const p = placeOnStops(stops, 34.80018, 126.4161);
  assert.deepEqual([p.stop.seq, p.sure], [16, false]);
  // 오래된 기억은 쓰지 않음
  assert.equal(placeOnStops(stops, 34.80018, 126.4161, null, { ord: 5, at: now - 11 * 60000 }, now).stop.seq, 16);
  assert.equal(placeOnStops(stops, 35.5, 126.4161).stop, null);
  // 같은 정류장을 두 번 지나는 노선: 순번까지 맞는 자리
  const twice = [{ id: "A", seq: 1 }, { id: "B", seq: 2 }, { id: "C", seq: 3 }, { id: "B", seq: 4 }];
  assert.deepEqual([...busAtStops(twice, [{ nodeId: "B", ord: 4 }]).keys()], [3]);
  assert.deepEqual([...busAtStops(twice, [{ nodeId: "B", ord: null }]).keys()], [1]);
});

test("교통안전공단 버스정보시스템(tsbis): 최근 위치만, 지금 정류장 없으면 가까운 정류장, 저상 여부 (홍천·봉화, 2026-12-08)", async () => {
  const { tsbisBuses, tsbisTime } = await import("../site/js/busdata.js");
  const now = Date.parse("2026-12-08T18:35:00+09:00");
  assert.equal(tsbisTime("20261208183353"), Date.parse("2026-12-08T18:33:53+09:00"));
  assert.equal(tsbisTime("2026"), null);
  const j = { success: true, data: [
    { vehId: "371000001", plateNo: "경북70자9508", lowYn: "N", coordsX: 128.7301, coordsY: 36.8931, eventTime: "20261208183353", curPnodeRouteSeq: null, curStationId: null },
    { vehId: "371000002", plateNo: "경북70자9509", lowYn: "Y", coordsX: 128.75, coordsY: 36.9, eventTime: "20261208183400", curPnodeRouteSeq: 52, curStationId: "371000777" },
    { vehId: "262000026", plateNo: "강원74자7107", lowYn: "N", coordsX: 127.21, coordsY: 38.2, eventTime: "20260421111223" },   // 4월에 멈춘 차
  ] };
  const stops = [{ id: "TSB371000100", seq: 3, lat: 36.8932, lng: 128.7302 }, { id: "TSB371000777", seq: 7, lat: 36.9, lng: 128.75 }];
  const b = tsbisBuses(j, stops, now);
  assert.equal(b.length, 2);
  assert.deepEqual([b[0].nodeId, b[0].ord, b[0].vehicleNo, b[0].kind], ["TSB371000100", 3, "경북70자9508", "일반"]);
  assert.deepEqual([b[1].nodeId, b[1].ord, b[1].kind], ["TSB371000777", 7, "저상"]);
  assert.equal(tsbisBuses({ success: false, data: null }, stops, now), null);
});

test("한 시군만 못 받으면 그 시군 줄은 직전 것을 이어 셈 (전주역 진안 버스가 지워졌다 다시 뜨던 것, 2026-12-24)", async () => {
  const { keepMissing, noneWhy } = await import("../site/js/busdata.js");
  const prev = { state: "ok", at: 1000000, list: [{ routeId: "A", arrSeconds: 100 }, { routeId: "J", arrSeconds: 300 }] };
  const got = { state: "ok", partial: true, at: 1015000, list: [{ routeId: "A", arrSeconds: 80 }] };
  const k = keepMissing(prev, got);
  assert.deepEqual(k.list.map((a) => [a.routeId, a.arrSeconds]), [["A", 80], ["J", 285]]);
  // 계속 못 받으면 2분 뒤에는 뺌
  assert.equal(keepMissing({ ...k, at: 1100000 }, { ...got, at: 1130000 }).list.length, 1);
  // 다 받은 답이면 그대로 (정말 지나간 버스)
  assert.equal(keepMissing(prev, { ...got, partial: false }).list.length, 1);
  assert.equal(noneWhy([0, 9], 5), " (기점에서 기다리는 버스 1대 · 1대는 이미 지나감)");
  assert.equal(noneWhy([], 5), "");
});

test("정류장 시군은 거기 서는 노선으로 (전주 안 진안 버스 정류장, 2026-12-24)", async () => {
  const { tsbCities } = await import("../site/js/busdata.js");
  assert.deepEqual(tsbCities(["TSB313000067", "TSB313000019", "JUB305000001"]), ["35320"]);
  assert.deepEqual(tsbCities(["TSB313000067", "TSB315000001"]), ["35320", "35340"]);
  assert.deepEqual(tsbCities([]), []);
});

test("막차가 떠난 뒤 달려오는 버스는 위치로 (진안67 13:40 하루 1번, 2026-12-24)", async () => {
  const { lateRuns } = await import("../site/js/busdata.js");
  const stops = [0, 1, 2, 3, 4].map((i) => ({ seq: i, id: "TSB31300000" + i, name: "정" + i, lat: 35.8 + i * 0.01, lng: 127.3 }));
  const stop = { id: "TSB313000003", city: "TS306" }, sums = [{ id: "TSB313000067", no: "진안67", first: "13:40", last: "13:40" }];
  const at = (i) => ({ nowMin: 14 * 60, load: async (id, city) => { assert.equal(city, "35320"); return { id, stops }; }, pos: async () => ({ state: "ok", buses: [{ nodeId: stops[i].id, ord: i }] }) });
  const [a] = await lateRuns(stop, sums, [], at(1));
  assert.equal(a.prevStops, 2); assert.equal(a.estimated, true); assert.ok(a.arrSeconds > 0);
  assert.equal((await lateRuns(stop, sums, [], at(0))).length, 0);   // 기점에 서 있음
  assert.equal((await lateRuns(stop, sums, [], at(4))).length, 0);   // 이미 지나감
  assert.equal((await lateRuns(stop, sums, [], { ...at(1), nowMin: 13 * 60 })).length, 0);   // 아직 출발 전
  assert.equal((await lateRuns(stop, sums, [{ routeId: "TSB313000067" }], at(1))).length, 0);   // 도착 정보가 있음
  // 운행 시간 안인데 도착 정보가 늘 비는 지역(홍성·보령): 위치로 채움. 도착을 빠짐없이 주는 지역(경기 등)은 묻지 않음
  const day = [{ id: "TSB313000099", no: "120", first: "06:00", last: "20:00" }], parts = [];
  assert.equal((await lateRuns(stop, day, [], { ...at(1), onPart: (l) => parts.push(l.length) }))[0].prevStops, 2);
  assert.deepEqual(parts, [1]);
  assert.equal((await lateRuns(stop, [{ ...day[0], id: "GGB200000001" }], [], at(1))).length, 0);
  // 버스가 없던 노선은 잠깐 쉬었다가
  let asked = 0; const none = { ...at(1), pos: async () => { asked++; return { state: "ok", buses: [] }; } };
  await lateRuns(stop, [{ ...day[0], id: "TSB313000098" }], [], none); await lateRuns(stop, [{ ...day[0], id: "TSB313000098" }], [], none);
  assert.equal(asked, 1);
});

test("갈래 노선 버스가 지금 길 위에 있을 수 있는지 (전주 3-2 하루 1번 06:07 갈래에 밤 버스가 붙어 왔음, 앱 TagoTime.mayRun 과 같음)", () => {
  assert.equal(mayRun("06:07", "06:07", 36, 21 * 60 + 17), false);  // 밤 9시: 다른 갈래 버스
  assert.equal(mayRun("06:07", "06:07", 36, 6 * 60 + 50), true);    // 출발 43분 뒤: 아직 도는 중 (36정류장 × 3분)
  assert.equal(mayRun("06:07", "06:07", 36, 5 * 60 + 50), true);    // 첫차 20분 전부터
  assert.equal(mayRun("06:07", "06:07", 36, 5 * 60 + 40), false);
  assert.equal(mayRun("06:07", "06:07", 10, 7 * 60 + 7), true);     // 정류장이 적어도 1시간은 봄
  assert.equal(mayRun("06:07", "06:07", 10, 7 * 60 + 8), false);
  assert.equal(mayRun("05:30", "23:30", 40, 60), true);             // 막차가 자정 넘어 도는 중 (23:30 + 120분)
  assert.equal(mayRun("05:30", "23:30", 40, 2 * 60), false);
  assert.equal(mayRun(null, "06:07", 36, 21 * 60), true);           // 모르면 거르지 않음
});

test("차고지에 몰린 초정밀 버스 빼기 (같은 정류장 3대 넘으면 운행 중 아님)", async () => {
  const { dropDepot } = await import("../site/js/busdata.js");
  const g = (v, nodeId) => ({ vehicleNo: v, nodeId });
  const out = dropDepot([g("a", "S6"), g("b", "S6"), g("c", "S6"), g("d", "S41"), g("e", "S6"), g("f", null), g("h", "S1"), g("i", "S1")]);
  assert.deepEqual(out.map((x) => x.vehicleNo), ["d", "f", "h", "i"]);
});

test("TAGO 버스에 초정밀 버스 좌표·속도를 번호판 끝 4자리로 붙임", async () => {
  const { klidMatch } = await import("../site/js/busdata.js");
  const tago = [{ vehicleNo: "전남70아1265", nodeId: "N1", ord: 3, lat: 1, lng: 1 }, { vehicleNo: "전남70아1999", ord: 5, lat: 2, lng: 2 }, { vehicleNo: "전남70아1300", ord: 7, lat: 3, lng: 3 }];
  const kb = [{ vehicleNo: "324031265", lat: 34.8, lng: 126.4, dataAt: 100, spd: 30, dir: 90 },
    { vehicleNo: "324031300", lat: 9, lng: 9, dataAt: 100 }, { vehicleNo: "324051300", lat: 8, lng: 8, dataAt: 100 }];   // 1300 은 둘이라 안 붙임
  const out = klidMatch(tago, kb);
  assert.deepEqual(out[0], { vehicleNo: "전남70아1265", nodeId: "N1", ord: 3, lat: 34.8, lng: 126.4, dataAt: 100, spd: 30, dir: 90 });
  assert.equal(out[1].lat, 2);
  assert.equal(out[2].lat, 3);
});

test("시간표 걸리는 분: 실제 운행 기록으로 잰 구간은 그 시간, 없는 구간은 거리 어림 (앱과 같은 식)", async () => {
  const { offsetMinutes, segMinutes, segMap, cumMinutes } = await import("../site/js/busdata.js");
  const stops = [
    { id: "N1", lat: 35.8000, lng: 127.1000 },
    { id: "N2", lat: 35.8054, lng: 127.1000 },   // 약 600m → 2분 + 0.3분
    { id: "N3", lat: 35.8108, lng: 127.1000 },
  ];
  const ids = new Set(["N3"]);
  const est = offsetMinutes(stops, ids);
  assert.ok(Math.abs(est - 2 * (600 / 300 + 0.3)) < 0.05, String(est));
  Object.defineProperty(stops, "segs", { value: segMap({ segs: [["N1", "N2", 180, 5]] }), enumerable: false });
  assert.equal(segMinutes(stops, 0), 3);
  assert.ok(Math.abs(offsetMinutes(stops, ids) - (3 + 600 / 300 + 0.3)) < 0.05);
  assert.equal(cumMinutes(stops)[1], 3);
  assert.equal(segMap({ segs: [["a", "b", null], "x"] }).size, 0);
});

test("세종 예상 시간표만 세종 어림: 기록이 먼저, 뺀 노선·다른 도시·실시간 남은 시간은 그대로 (앱 MapEditsTest 와 같은 숫자)", async () => {
  const { offsetMinutes, segMinutes, planMinutes, cumMinutes, segMap, sejongPlan } = await import("../site/js/busdata.js");
  const stops = [{ id: "S1", lat: 36.5, lng: 127.25 }, { id: "S2", lat: 36.505, lng: 127.25 }, { id: "S3", lat: 36.523, lng: 127.25 }, { id: "S4", lat: null, lng: null }];
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`), ids = new Set(["S4"]);
  // 555m, 1998m, 좌표 없음
  near(planMinutes(stops, 0, "SJB293000024"), 1.4362);
  near(planMinutes(stops, 1, "SJB293000024"), 0.668 * (18 + 160 + 1198 / 12) / 60);
  near(planMinutes(stops, 2, "SJB293000024"), 0.2004);
  near(offsetMinutes(stops, ids, 0, "DJB30300128"), cumMinutes(stops, "DJB30300128")[3]);
  for (const id of ["SJB293000345", "SJB293000315", "SJB293000347", "DJB30300063", "CJB270004900", null]) {
    assert.equal(sejongPlan(id), false);
    assert.equal(offsetMinutes(stops, ids, 0, id), offsetMinutes(stops, ids));
  }
  near(offsetMinutes(stops, ids), (555 + 800) / 300 + 1198 / 720 + 0.9);   // 800m 넘는 만큼은 국도 속도
  near(segMinutes(stops.map((s) => ({ ...s, id: "TSB" + s.id })), 1), 0.65 * (18 + 160 + 1198 / 12) / 60);   // 농어촌
  Object.defineProperty(stops, "segs", { value: segMap({ segs: [["S1", "S2", 90, 5]] }), enumerable: false });
  assert.equal(planMinutes(stops, 0, "SJB293000024"), 1.5);
  assert.equal(segMinutes(stops, 0), 1.5);
});

test("전주 도착: 같은 버스가 같은 값이면 처음 본 때부터 이어 셈, 값이 바뀌면 새로", async () => {
  const { holdClock, holdRepeats } = await import("../site/js/busdata.js");
  // 자료 시각이 없는 곳: 같은 값이 다시 오면 새로고침해도 남은 시간이 늘지 않음 (사용자 신고 2026-12-30)
  const m = new Map(), at = (sec, stops, s) => holdRepeats([{ routeId: "A", prevStops: stops, arrSeconds: sec }], "s", 1e6 + s * 1000, m)[0].arrSeconds;
  assert.deepEqual([at(300, 5, 0), at(300, 5, 20), at(300, 5, 35), at(330, 5, 50)], [300, 280, 265, 330]);
  assert.deepEqual([at(120, 5, 60), at(120, 5, 140), at(300, 5, 200)], [120, 100, 300]);
  // 바로 앞 버스: 시간이 다 줄어도 아직 목록에 있으면 "곧 도착"인 채로 둠. 너무 오래 그대로면 뺌
  const { passed, arrivalParts, arriveStage } = await import("../site/js/busdata.js"), h = (a, s, seen) => holdRepeats([a], "s", 1e6 + s * 1000, seen)[0];
  const near = { routeId: "A", prevStops: 1, arrSeconds: 40 }, mn = new Map();
  h(near, 0, mn);
  assert.equal(h(near, 60, mn).arrSeconds, 0);
  assert.equal(passed(h(near, 75, mn), 15), false);
  h(near, 140, mn);
  assert.equal(passed(h(near, 200, mn), 0), true);
  // 하한에 닿은 버스는 화면에서도 그 아래로 안 내려가고(새로고침 때 안 늘어남), 받은 값이 멀면 "곧 도착" 알림도 안 함
  const far = { routeId: "B", prevStops: 2, arrSeconds: 200 }, mf = new Map();
  h(far, 0, mf); h(far, 80, mf);
  const held = h(far, 165, mf);
  assert.deepEqual([held.arrSeconds, arrivalParts(held, 0)[0], arriveStage(held)], [40, arrivalParts(held, 14)[0], 1]);
  // 서울 "곧 도착"(늘 30초)은 이어 세지 않음
  const soon = { routeId: "SEB1", prevStops: 0, arrSeconds: 30 }, ms = new Map();
  h(soon, 0, ms);
  assert.equal(h(soon, 60, ms).arrSeconds, 30);
  const seen = new Map(), t0 = 1_000_000;
  assert.equal(holdClock(seen, "s|b1", 1, 153, t0), 153);
  assert.equal(holdClock(seen, "s|b1", 1, 153, t0 + 15000), 138);
  assert.equal(holdClock(seen, "s|b1", 1, 153, t0 + 65000), 88);
  assert.equal(holdClock(seen, "s|b1", 1, 153, t0 + 160000), -7);   // 그대로 다 지나면 0 아래 → passed() 가 뺌
  assert.equal(holdClock(seen, "s|b2", 1, 153, t0 + 65000), 153);   // 다른 버스
  assert.equal(holdClock(seen, "s|b1", 0, 20, t0 + 170000), 20);    // 정류장을 옮기면 새 값
  assert.equal(holdClock(seen, "s|b1", 0, 20, t0 + 175000), 15);
  assert.equal(holdClock(seen, null, 1, 153, t0), 153);             // 버스 번호 없으면 그대로
});

test("TAGO 가 같은 버스를 두 줄로 주면 한 줄만 (전주 61, 앱 dropRepeated 와 같음, 2026-12-23)", async () => {
  const { dropRepeated } = await import("../site/js/busdata.js");
  const a = (prevStops, arrSeconds, routeId = "JUB305001119") => ({ routeId, routeNo: "61", prevStops, arrSeconds });
  assert.equal(dropRepeated([a(4, 1203), a(4, 1203)]).length, 1);
  assert.equal(dropRepeated([a(4, 1203), a(5, 1203), a(4, 1203, "JUB2")]).length, 3);
  assert.equal(dropRepeated([a(null, null), a(null, null)]).length, 2);
});

test("전주: TAGO 로 대신하지 않고, 기점에 선 버스는 머리줄에도 출발 전으로 (앱과 같음, 2026-12-23)", async () => {
  const { localOnly, officialHeadline } = await import("../site/js/busdata.js");
  assert.ok(localOnly("JUB305100490") && !localOnly("GGB200000078"));
  const a = { routeId: "JUB385", routeNo: "385", prevStops: 7, arrSeconds: 900, atStop: "전주대학교", departing: true, departInSec: 420 };
  assert.equal(officialHeadline("안행교", [a], 120), "안행교까지 · 7정류장 전 · 13분 (기점에서 5분 후 출발)");
  assert.equal(officialHeadline("안행교", [{ ...a, departInSec: null }], 0), "안행교까지 · 기점 출발 전 · 7정류장 전");
});

test("기점 정류장: '출발 대기' 대신 'N분 후 출발', 모르면 그대로, 둘째 버스는 그다음 출발 (앱과 같음, 2026-12-23)", async () => {
  const { arrivalParts, officialHeadline, nextDeparture, kstSecond } = await import("../site/js/busdata.js");
  const a = { routeId: "JUB385", routeNo: "385", prevStops: 0, arrSeconds: 420, waiting: true, departInSec: 420 };
  assert.deepEqual(arrivalParts(a, 120), ["5분 후 출발"]);
  assert.deepEqual(arrivalParts({ ...a, departInSec: null }, 120), ["출발 대기"]);
  assert.equal(officialHeadline("전주대학교", [a], 120), "전주대학교 5분 후 출발");
  assert.equal(officialHeadline("전주대학교", [{ ...a, departInSec: null }], 0), "전주대학교 출발 대기");
  assert.equal(nextDeparture([605, 705], 600 * 60, 1), 6300);
  assert.equal(nextDeparture([605], 600 * 60, 1), null);
  assert.deepEqual(arrivalParts({ ...a, departMin: 700 }, 120), ["5분 후 출발", "11:40 예정"]);
  assert.equal(kstSecond(Date.UTC(2026, 11, 23, 3, 0, 5)), 12 * 3600 + 5);
});

test("기점에 선 버스: 막 지난 출발 시각의 버스가 떠났으면 다음 시각, 아직이면 늦는 중 (앱과 같음, 2026-12-24)", async () => {
  const { departMinute, nextDeparture, needsLeftCheck } = await import("../site/js/busdata.js");
  const list = [600, 630], at = (m) => (600 + m) * 60;
  assert.equal(departMinute(list, at(4), 0, [1]), 600);          // 4분 지났는데 달리는 버스가 없음: 늦는 중
  assert.equal(nextDeparture(list, at(4), 0, [1]), 0);
  assert.equal(departMinute(list, at(4), 0, [1, 7]), 630);       // 떠난 버스가 7번째 정류장에: 서 있는 것은 다음 차
  assert.equal(departMinute(list, at(4), 0, [1, 25]), 600);      // 25번째는 앞 차
  assert.equal(departMinute(list, at(1), 0, [1, 2]), 630);       // 방금 떠났으면 2분 안이어도 다음 시각
  assert.equal(departMinute(list, at(6), 0, [1]), 630);          // 5분 넘으면 다음 시각
  assert.equal(departMinute(list, at(4)), 630);                  // 위치를 모르면 2분까지
  assert.equal(departMinute(list, at(4), 1, [1, 1]), 630);       // 두 대가 서 있으면 둘째는 다음 시각
  assert.ok(needsLeftCheck(list, at(4)) && !needsLeftCheck(list, at(6)) && !needsLeftCheck(list, at(0)));
});

test("홈 한 줄: 기점에서 기다리는 버스는 출발이 아니라 올 때까지 남은 시간", async () => {
  const { homeEta } = await import("../site/js/busdata.js");
  const d = { departing: true, departInSec: 20, arrSeconds: 3000, prevStops: 40 };
  assert.equal(homeEta(d), "50분");
  assert.equal(homeEta(d, 600), "40분");
  assert.equal(homeEta({ ...d, departInSec: null }), "기점 출발 전");
  assert.equal(homeEta({ waiting: true, departInSec: 420, arrSeconds: 420 }, 120), "5분 후 출발");
  assert.equal(homeEta({ arrSeconds: 420, prevStops: 3 }), "7분");
});

test("방금 지나간 버스의 시간표 시각은 건너뜀", async () => {
  const { nextPlanned } = await import("../site/js/busdata.js");
  const plan = { sum: { deps: { weekday: [500, 534, 580] } }, offset: 21, fit: { 1: 16 } };
  assert.deepEqual(nextPlanned(plan, 3, 520), { at: 550, wait: 30 });
  assert.deepEqual(nextPlanned(plan, 3, 548), { at: 550, wait: 2 });
  assert.deepEqual(nextPlanned(plan, 3, 548, 547), { at: 596, wait: 48 });
  assert.deepEqual(nextPlanned(plan, 3, 548, 530), { at: 550, wait: 2 });
});

test("서울 회차대기·출발대기: 사라지지 않고 상태로 (앱 SeoulBusTest 와 같음)", async () => {
  const { waitState, parseArrMsg, seoulArrivals, arriveStage, sureSec } = await import("../site/js/busdata.js");
  assert.equal(parseArrMsg("회차대기"), null);
  assert.equal(waitState("회차대기"), "회차 대기");
  assert.equal(waitState("출발대기"), "출발 대기");
  assert.equal(waitState("운행종료"), null);
  assert.equal(waitState(null), null);
  const body = (rows) => JSON.stringify({ msgBody: { itemList: rows } });
  const row = (a, b) => ({ busRouteId: "100100026", busRouteAbrv: "147", routeType: "3", arrmsg1: a, arrmsg2: b });
  const one = seoulArrivals(body([row("3분5초후[2번째 전]", "회차대기")]));
  assert.deepEqual(one.map((a) => arrivalParts(a)), [["3분", "2정류장 전"], ["회차 대기"]]);
  assert.equal(one[0].hold, undefined);
  const both = seoulArrivals(body([row("출발대기", "출발대기")]));
  assert.equal(both.length, 1);
  assert.deepEqual(arrivalParts(both[0], 500), ["출발 대기"]);
  assert.equal(passed(both[0], 9999), false);
  assert.equal(arriveStage(both[0]), 0);
  assert.equal(sureSec(both[0]), 1e9);
  assert.equal(seoulArrivals(body([row("운행종료", "운행종료")])).length, 0);
});

test("버스 위치로 어림한 시간은 \"약 N분\" (앱 ArrivalText.line 과 같음)", () => {
  const a = { arrSeconds: 280, prevStops: 3, estimated: true };
  assert.deepEqual(arrivalParts(a), ["약 5분", "3정류장 전"]);
  assert.deepEqual(arrivalParts({ ...a, estimated: false }), ["4분", "3정류장 전"]);
  assert.deepEqual(arrivalParts({ arrSeconds: 40, prevStops: 1, estimated: true }), ["약 1분", "1정류장 전"]);
  assert.deepEqual(arrivalParts({ arrSeconds: 20, prevStops: 1, estimated: true }), ["곧 도착", "1정류장 전"]);
});
