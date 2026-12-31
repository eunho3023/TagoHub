import { test } from "node:test";
import assert from "node:assert/strict";
import { liveSources, shapeLive, metroNotices, plannedMetro, icnGates, icnLots, icnBuses, callTaxis, ferryStops, kstMs } from "../src/liveinfo.js";
globalThis.location ??= { href: "https://x/", search: "", pathname: "/", hostname: "x", origin: "https://x" };
globalThis.window ??= globalThis; globalThis.document ??= { addEventListener() {}, visibilityState: "visible", documentElement: { dataset: {}, style: { setProperty() {} } } };
globalThis.addEventListener ??= () => {}; globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { noticesOf, waitOf, waitText, withForecast, gateWait, nextBuses } = await import("../site/js/liveinfo.js");
const now = kstMs("20261227083300");

test("이름: 아는 것만, 날짜는 한국 날짜", () => {
  assert.equal(liveSources("etc"), null);
  assert.match(liveSources("ferry", now).list.url, /ilja=20261228$/);
  assert.match(liveSources("metro", kstMs("20270101003000")).list.url, /srchStartNoftOcrnYmd=20261231&srchEndNoftOcrnYmd=20270101$/);
  for (const n of ["metro", "icn", "icnbus", "calltaxi", "ferry"]) for (const x of Object.values(liveSources(n, now))) assert.match(x.url, /^https:\/\/apis\.data\.go\.kr\/B\w+\/.*serviceKey=KEY&/);
});
test("지하철 알림: 끝났다는 알림이 앞 알림을 대신하고, 끝난 것은 1시간·나머지는 6시간", () => {
  const row = (t, title, stn = "2548", line = "5호선") => ({ noftTtl: title, noftCn: "(알림) 내용", noftOcrnDt: t, lineNmLst: line, stnSctnCdLst: stn });
  const a = row("2026-12-27T08:00:00", "5호선 굽은다리역 무정차 통과"), b = row("2026-12-27T08:20:00", "5호선 굽은다리역 무정차 통과 종료");
  assert.deepEqual(metroNotices([a], now).map((x) => [x.title, x.done, x.text]), [["5호선 굽은다리역 무정차 통과", false, "내용"]]);
  assert.deepEqual(metroNotices([a, b], now).map((x) => x.done), [true]);
  assert.equal(metroNotices([a, b], now + 2 * 3600e3).length, 0);
  assert.equal(metroNotices([a], now + 7 * 3600e3).length, 0);
  assert.equal(metroNotices([a, row("2026-12-27T08:20:00", "5호선 방화역 혼잡", "2511")], now).length, 2);
  // 역 코드 없는 다른 알림이 무정차 안내를 지우지 않음. 코드가 없어도 역 이름이 같으면 같은 일
  assert.deepEqual(metroNotices([a, row("2026-12-27T08:20:00", "5호선 열차 지연 종료", "")], now).map((x) => x.done), [true, false]);
  assert.deepEqual(metroNotices([a, row("2026-12-27T08:20:00", "5호선 굽은다리역 정상 운행", "")], now).map((x) => x.done), [true]);
  assert.equal(metroNotices([row("2026-12-27T08:00:00", "5호선 열차 지연", ""), row("2026-12-27T08:20:00", "5호선 열차 지연 종료", "")], now).length, 1);
});
test("미리 발표된 하루짜리 변경은 그날만, 받은 알림 뒤에", () => {
  const at = (t) => plannedMetro(kstMs(t)).map((x) => [x.title, !!x.late]);
  assert.deepEqual(at("20261230200000"), []);
  assert.deepEqual(at("20270101013000"), [["1호선 종각역 무정차 통과", false], ["오늘 밤 막차 연장", true]]);
  assert.deepEqual(at("20270101020000"), []);
  assert.equal(noticesOf(plannedMetro(kstMs("20261231230000")), "9호선").length, 1);
  assert.equal(shapeLive("metro", { list: '{"response":{"body":{"items":{"item":[]}}}}' }, kstMs("20261231230000")).list.length, 2);
  assert.equal(shapeLive("metro", { list: null }, kstMs("20261231230000")).list.length, 2);
  assert.equal(shapeLive("metro", { list: null }, kstMs("20270101030000")), null);
});
test("출국장: 운영 안 하는 곳·오래된 값은 빼고 출국장마다 묶음", () => {
  const g = (id, w, op = "06:00~19:00", t = "20261227083000") => ({ gateId: id, waitTime: String(w), waitLength: "100", operatingTime: op, occurtime: t });
  assert.deepEqual(icnGates([g("DG2_E", 33), g("DG2_W", 47), g("DG1_E", 0, ""), g("DG3_E", 5, "00:00~24:00", "20261227070000")], "T1", now), [{ t: "T1", gate: 2, min: 33, max: 47, people: 200, hours: "06:00~19:00" }]);
  assert.equal(gateWait({ min: 9, max: 14 }), "9~14분"); assert.equal(gateWait({ min: 8, max: 8 }), "8분");
});
test("주차: 면수보다 많이 세워졌으면 만차, 미운영(0면)은 뺌", () => {
  const r = (floor, parking, parkingarea) => ({ floor, parking, parkingarea, datetm: "20261227083000.123" });
  assert.deepEqual(icnLots([r("T1 단기주차장지하1층", "600", "520"), r("T1 장기 P1 주차장", "10", "0"), r("T2 장기 주차장", "4400", "4404")], now),
    [{ name: "T1 단기주차장 지하1층", free: 0, total: 520 }, { name: "T2 장기 주차장", free: 4, total: 4404 }]);
});
test("공항버스: 번호가 없으면 종점으로 부르고, 아무 내용도 없는 줄은 뺌", () => {
  const b = icnBuses([{ area: "1", busnumber: null, routeinfo: "인천공항, 수락산역, 망우역", adultfare: "18000", t1wdayt: "0625, 1705", t1wt: "0625" }, { area: "1", busnumber: null, routeinfo: null }]);
  assert.equal(b.length, 1); assert.equal(b[0].name, "망우역행"); assert.deepEqual(b[0].t1, [["0625", "1705"], ["0625"]]);
  assert.deepEqual(nextBuses(b[0].t1[0], 600), ["17:05"]);
  assert.deepEqual(nextBuses(["0010", "0040", "2300"], 1430), ["00:10", "00:40"]);
  assert.deepEqual(nextBuses(["0010", "0540"], 5), ["00:10", "05:40"]);
});
test("콜택시: 센터 번호가 지역끼리 겹쳐도 시군구 코드와 이름으로 자리를 맞춤, 멈춘 센터는 뺌", () => {
  const u = (stdgCd, cntrNm, wtngNocs, totDt) => ({ cntrId: "0", stdgCd, cntrNm, wtngNocs, totDt });
  const c = (stdgCd, cntrNm, lat, lot, cntrTelno) => ({ cntrId: "0", stdgCd, cntrNm, lat, lot, cntrTelno });
  const list = callTaxis([u("27", "대구", "9", "20261227083200"), u("43", "충북", "0", "20261227083200"), u("30", "대전", "6", "20260519230000"), u("36", "세종", "", "20261227083200")],
    [c("27", "대구", "35.8", "128.5", "1577-6776"), c("43", "충북", "36.6", "127.4", "1533"), c("30", "대전", "36.3", "127.4", "")], now);
  assert.deepEqual(list.map((x) => [x.name, x.lat, x.wait]), [["대구", 35.8, 9], ["충북", 36.6, 0]]);
  assert.equal(waitText(waitOf(list, { lat: 35.8001, lng: 128.5 }, "예약 1577-6776")), "지금 대기 9건 (08:32 기준)");
  assert.equal(waitOf(list, { lat: 35.9, lng: 128.5 }), null);
  assert.equal(waitOf(null, { lat: 35.9, lng: 128.5 }), null);
});
test("여객선 예보: 그날의 정상 편에만 얹음", () => {
  const fc = { day: "20261228", list: ferryStops([{ uhgbnm: "통제", chjcnm: "포항", chtm: "830", ygnm: "독도드림", tjsunm: "풍랑주의보" }, { uhgbnm: "정상", chjcnm: "포항", chtm: "0900", ygnm: "가" }]) };
  const s = (time, kind) => ({ fromName: "포항", time, ship: "독도드림", kind });
  assert.deepEqual(withForecast([s("0830", "정상"), s("0830", "비운"), s("1000", "정상")], "20261228", fc).map((x) => x.forecast), ["통제 예보(풍랑주의보)", undefined, undefined]);
  assert.equal(withForecast([s("0830", "정상")], "20261229", fc)[0].forecast, undefined);
});
test("하나도 못 받으면 null, 일부만 받으면 받은 것만", () => {
  assert.equal(shapeLive("icn", { t1: null, t2: null, lots: null }, now), null);
  assert.deepEqual(shapeLive("icn", { t1: '{"response":{"body":{"items":[]}}}', t2: null, lots: null }, now), { gates: [], lots: [] });
  assert.equal(shapeLive("calltaxi", { use: "{}", centers: null }, now), null);
  assert.equal(noticesOf([{ lines: ["5호선"] }], "5 호선").length, 1); assert.equal(noticesOf([{ lines: ["5호선"] }], "신분당선").length, 0);
});
test("공항 실시간: 못 받은 것과 정보가 없는 공항을 가림", async () => {
  const { live, status } = await import("../site/js/airlive.js"), old = globalThis.fetch;
  const send = (body, code = 200) => { globalThis.fetch = async () => new Response(body, { status: code }); };
  try {
    globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
    for (const a of ["CJU", "WJU"]) assert.equal((await live(a)).failed, true, a);
    for (const a of ["ICN", "GMP", "KPO"]) await assert.rejects(status(a, "20261228"), undefined, a);
    send("서버 오류", 502);
    assert.equal((await live("GMP")).failed, true);
    await assert.rejects(status("GMP", "20261228"));
    send("<html>점검 중</html>");
    assert.equal((await live("PUS")).failed, true);
    await assert.rejects(status("PUS", "20261228"));
    send(JSON.stringify({ response: { header: { resultCode: "00" }, body: { items: [], totalCount: 0 } } }));
    assert.equal((await live("CJU")).failed, false);
    assert.deepEqual(await status("ICN", "20261228"), []);
    // 셋 가운데 하나만 못 받으면 받은 것은 보여 줌
    globalThis.fetch = async (u) => { if (String(u).includes("process-time")) throw new TypeError("x"); return new Response(JSON.stringify({ response: { body: { items: [{ IATA_APCD: "CJU", CGDR_ALL_LVL: "2" }] } } })); };
    const some = await live("CJU");
    assert.deepEqual([some.failed, some.all, some.processSec], [false, 2, null]);
  } finally { globalThis.fetch = old; }
});
test("인천공항 답에 잰 때(at): 가장 새 것, 없으면 칸도 없음", () => {
  const body = (items) => JSON.stringify({ response: { body: { items } } });
  const g = (t) => ({ gateId: "DG2_E", waitTime: "5", waitLength: "10", operatingTime: "06:00~19:00", occurtime: t });
  const a = shapeLive("icn", { t1: body([g("20261227082500"), g("20261227083000")]), t2: body([g("20261227070000")]), lots: body([{ floor: "T1 단기주차장지상층", parking: "1", parkingarea: "9", datetm: "20261227083100.000" }]) }, now);
  assert.deepEqual(a.at, { T1: "08:30", lots: "08:31" });
  assert.equal("at" in shapeLive("icn", { t1: body([]), t2: body([]), lots: body([]) }, now), false);
});
