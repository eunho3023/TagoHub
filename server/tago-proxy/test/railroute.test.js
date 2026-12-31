import { test } from "node:test";
import assert from "node:assert/strict";
import { railData, dayTrains, stationsFor, railReach, railRoutes, mergeRail, takeTrain, dropSameTrains, trainKey, cloneStep, BOARD_S } from "../site/js/railroute.js";
import { retime, pickRoutes, packTransit, unpackTransit } from "../site/js/transitroute.js";
import { waitText, firstRide, timeNote } from "../site/js/transitlive.js";
import { setTrainFixes, withDelays, setLates } from "../site/js/railtrains.js";
import { inStation } from "../site/js/transitwalk.js";
import { fareOf } from "../site/js/transitfare.js";
import { fareTable, fareIn, applyFares, fareText, terminalPairs, stationAt } from "../site/js/trainfare.js";

// 가 ─ 나 ─ 다 ─ 라 (남쪽으로 약 50km 씩), 나 에서 갈라지는 마
const ST = [["가", 37.5, 127], ["나(시청)", 37.05, 127], ["다", 36.6, 127], ["라", 36.15, 127], ["마", 37.05, 127.6]]
  .map(([n, a, o], i) => [i, n, "", a, o, 1].join("\t")).join("\n");
const line = (no, kind, days, ...s) => [no, kind, days, s.map(([n, d]) => `${n}@${d}`).join(";"), s.map(([, d, a]) => a ?? d).join(";")].join("\t");
const TT = [
  line("101", "KTX", "월화수목금토일", ["가", 600], ["다", 640, 638], ["라", 660]),
  line("1201", "무궁화호", "월화수목금토일", ["가", 595], ["나", 630, 628], ["다", 665, 663], ["라", 700]),
  line("103", "KTX", "월화수목금토일", ["가", 640], ["라", 700]),
  line("1301", "무궁화호", "월화수목금토일", ["나", 645], ["마", 680]),
  line("9999", "임시열차", "월화수목금토일", ["가", 590], ["라", 600]),
  line("105", "KTX", "월화수목금토일", ["가", 1420], ["라", 1480]),
].join("\n");
const data = railData(TT, ST), trains = dayTrains(data, 3);
const walkSec = (m) => (m * 1.25) / 1.1;
const A = [37.5, 127], Z = [36.15, 127];
const go = (now, opt = {}) => railRoutes(data, trains, opt.from || A, opt.to || Z, now, { reach: opt.reach || (() => null), walkSec, retime: (r) => retime(r, now, new Map()) });

test("기차 길찾기: 임시열차는 적힌 날짜에만", () => {
  const d = railData(TT + "\n4008\tKTX\t날짜20261231\t가@600;나@630\t600;630", ST), has = (day) => dayTrains(d, day).some((t) => t.no === "4008");
  assert.equal(has({ iso: 4, ymd: "20261231" }), true);
  assert.equal(has({ iso: 4, ymd: "20270107" }), false);
  assert.equal(has(4), false);
});

test("기차 길찾기: 그날 열차 (임시열차 빼고, 어제 떠나 자정 넘긴 열차는 하루 뺀 시각)", () => {
  assert.ok(!trains.some((t) => t.no === "9999"));
  assert.deepEqual(trains.filter((t) => t.no === "105").map((t) => t.dep[0]), [1420 * 60, 1420 * 60 - 86400]);
});

test("기차 길찾기: 평소 지연은 도착에만, 직접 고친 지연은 떠나는 때에도 더하고 역에는 계획 시각까지", () => {
  const late = (avg, mine) => { const d = railData(TT, ST); withDelays(d.net, { trains: avg }); setLates(d.net, mine); return dayTrains(d, 3); };
  const from = (list, now) => railRoutes(data, list, A, Z, now, { reach: () => null, walkSec, retime: (r) => retime(r, now, new Map()) });
  // 101 이 평소 다 역 4분, 라 역 7분 늦음
  const a = from(late({ 101: { 가: 2, 다: 4, 라: 7 } }, null), 580 * 60)[0], s = a.steps[0];
  assert.equal(s.sched, 600 * 60);
  assert.equal(a.totalTime, 87 * 60);
  assert.deepEqual(s.late, { dep: 0, arr: 7, user: false });
  assert.equal(waitText(s), "10:00 출발 → 11:00 도착 (열차 시간표) · 평소 7분 늦어 11:07쯤 도착");
  assert.match(timeNote(a), /최근 2주 평균 지연/);
  // 오늘 20분 늦음: 떠나는 때도 늦지만, 계획 출발보다 늦게 닿으면 태우지 않음
  const b = late({ 101: { 라: 7 } }, { 101: { 가: 20 } }), x = from(b, 580 * 60).find((r) => r.steps[0].vehicles[0] === "KTX 101");
  assert.equal(waitText(x.steps[0]), "10:00 출발 → 11:00 도착 (열차 시간표) · 오늘 20분 늦게 10:20쯤 출발, 11:20쯤 도착");
  assert.equal(x.totalTime, 100 * 60);
  assert.ok(!from(b, 605 * 60).some((r) => r.steps[0].vehicles[0] === "KTX 101"));
  // 오늘 정시로 고치면 평소 지연도 없음. 일꾼을 거쳐도 그대로
  const c = from(late({ 101: { 라: 7 } }, { 101: { 가: 0 } }), 580 * 60);
  assert.equal(waitText(c[0].steps[0]), "10:00 출발 → 11:00 도착 (열차 시간표) · 오늘 정시");
  const p = unpackTransit(structuredClone(packTransit({ status: "OK", routes: [a] }))).routes[0];
  assert.deepEqual(p.steps[0].late, s.late);
  assert.equal(takeTrain(p.steps[0], 590 * 60), 600 * 60);
  // 지연이 없는 다음 열차로 바꿔 타면 지연 글도 없어짐
  assert.equal(takeTrain(p.steps[0], 630 * 60), 640 * 60);
  assert.equal(p.steps[0].late, null);
});

test("기차 길찾기: 앞 기차가 평소 늦으면 갈아탈 여유가 모자란 열차는 잡지 않음", () => {
  // 1201 이 나 역 10:28 → 5분 늦으면 10:33, 여유 11분이면 10:45 열차를 아직 타고, 10분 늦으면 못 탐
  const at = (m) => { const d = railData(TT, ST); withDelays(d.net, { trains: { 1201: { 나: m } } }); return railReach(dayTrains(d, 3), new Map([["가", 580 * 60]])).has("마"); };
  assert.equal(at(5), true);
  assert.equal(at(10), false);
});

test("기차 길찾기: 가까운 역만", () => {
  assert.deepEqual(stationsFor(data, trains, A), ["가"]);
  assert.deepEqual(stationsFor(data, trains, [40, 127]), []);
});

test("기차 길찾기: 가장 빠른 열차, 다음 열차, KTX 아닌 열차", () => {
  const r = go(580 * 60);
  assert.deepEqual(r.map((x) => x.steps[0].vehicles[0]), ["KTX 101", "KTX 103", "무궁화호 1201"]);
  assert.equal(r[0].totalTime, 80 * 60);
  assert.equal(r[0].steps[0].sched, 600 * 60);
  assert.equal(r[0].steps[0].wait, 20 * 60);
  assert.deepEqual(r[2].steps[0].stops, ["가", "나", "다", "라"]);
  assert.equal(r[0].fare, null);
});

test("기차 요금: 그 열차, 없으면 같은 종류의 싼 요금, 역까지 버스 요금과 더함", () => {
  const t = fareTable([{ no: "101", kind: "KTX", fare: 59800 }, { no: "201", kind: "KTX-산천", fare: 53000 }, { no: "1201", kind: "무궁화호", fare: 28600 }, { no: "103", kind: "KTX", fare: null }]);
  assert.equal(fareIn(t, "KTX 101"), 59800);
  assert.equal(fareIn(t, "KTX 103"), 53000);   // KTX 끼리는 가장 싼 것
  assert.equal(fareIn(t, "KTX-산천 999"), 53000);
  assert.equal(fareIn(t, "ITX-마음 1001"), null);
  assert.equal(fareIn(undefined, "KTX 101"), null);
  const r = go(580 * 60), only = (k) => (k === "가>라" ? t : undefined);
  applyFares(r, only);   // 역까지 걸음
  assert.deepEqual(r.map((x) => x.fare), [59800, 53000, 28600]);
  assert.equal(fareText(r[0], true), "요금 약 59,800원 (기차 어른 일반실 59,800원)");
  // 앞뒤로 버스를 타면 따로 냄, 모르는 버스가 있으면 표 값만
  const bus = (cate) => ({ type: "BUS", kind: 0, cate, vehicles: ["1"], stops: ["a", "b"], stopIds: ["1", "2"], distance: 3000 });
  const one = fareOf({ steps: [bus("서울_간선")] });
  const both = { steps: [bus("서울_간선"), ...r[0].steps, bus("서울_간선")] }, unknown = { steps: [bus("없는곳"), ...r[0].steps] };
  if (one != null) { applyFares([both], only); assert.equal(both.fare, 59800 + 2 * one); assert.match(fareText(both, true), /\+ 교통카드\)$/); }
  applyFares([unknown], only);
  assert.deepEqual([unknown.fare, unknown.ticket, fareText(unknown)], [null, 59800, "표만 약 59,800원"]);
  applyFares(r, () => undefined);
  assert.deepEqual([r[1].fare, fareText(r[1])], [null, "요금 모름"]);
});

test("고속·시외버스 요금: 가까운 터미널 짝, 같은 이름의 역은 가까운 곳", () => {
  const coach = { type: "BUS", kind: 1, cate: "", vehicles: ["시외·고속 가-나"], stops: ["가", "나"], stopIds: ["G1", "G2"], points: [[37, 127], [36, 127]] };
  const r = { steps: [coach] };
  applyFares([r], (k) => (k === "G1>G2" ? { coach: 13300 } : undefined));
  assert.deepEqual([r.fare, r.coachFare, fareText(r, true)], [13300, 13300, "요금 약 13,300원 (고속·시외버스 13,300원부터)"]);
  const rows = [["NAEK1", 37, 127], ["NAI11", 37, 127], ["NAG1", 37, 127], ["NAEK9", 37.01, 127], ["NAEK2", 36.002, 127], ["NAI22", 36, 127]].map(([id, ...at]) => ({ id, at }));
  assert.deepEqual(terminalPairs(rows, [37, 127], [36, 127]), [["NAI11", "NAI22"], ["NAEK1", "NAEK2"]]);
  const four = [..."1234"].map((n) => ({ id: "NAEK03" + n, at: [37, 127] })).concat([..."12"].map((n) => ({ id: "NAEK70" + n, at: [36, 127] })), { id: "NAI1", at: [37, 127] }, { id: "NAI2", at: [36, 127] });
  assert.equal(terminalPairs(four, [37, 127], [36, 127]).length, 9);   // 번호가 여러 개인 터미널도 끝까지
  const st = [{ id: "g", name: "판교(경기)", at: [37.39, 127.11] }, { id: "c", name: "판교(충남)", at: [36.16, 126.68] }];
  assert.equal(stationAt(st, "판교", [36.15, 126.68]).id, "c");
  assert.equal(stationAt(st, "판교", [37.4, 127.1]).id, "g");
});

test("기차 길찾기: 일꾼에서 건너온 경로도 늦으면 똑같이 다음 열차로", () => {
  const now = 580 * 60, deps = Object.assign([[now, ["S1", "S2"]]], { weekday: true });
  const got = { status: "OK", routes: go(now), lookup: new Map([["S1", deps], ["S9", deps]]) };
  got.routes.push({ totalTime: 60, access: 0, steps: [{ type: "SUBWAY", stopIds: ["S1", "S2"], stops: ["가", "나"], vehicles: ["1호선"], time: 60, wait: 0 }] });
  const there = unpackTransit(structuredClone(packTransit(got)));
  assert.deepEqual([...there.lookup.keys()], ["S1"]);   // 타는 역만
  assert.equal(there.lookup.get("S1").weekday, true);
  assert.ok(!Object.keys(there.routes[0].steps[0]).includes("trains"));
  const look = (r) => r.steps.map((s) => [s.type, s.vehicles, s.stops, s.wait, s.sched, s.time, s.arrive, s.points, s.weekday]);
  for (const late of [0, 25 * 60, 200 * 60]) got.routes.forEach((r, i) => {
    retime(r, now + late, got.lookup); retime(there.routes[i], now + late, there.lookup);
    assert.deepEqual(look(there.routes[i]), look(r)); assert.equal(there.routes[i].missed, r.missed); assert.equal(there.routes[i].totalTime, r.totalTime);
  });
  assert.deepEqual(packTransit({ status: "FAR", routes: [] }), { status: "FAR", routes: [] });
});

test("기차 길찾기: 타는 여유가 모자라면 다음 열차, 3시간 넘게 기다리면 없음", () => {
  assert.equal(go(600 * 60 - BOARD_S + 1)[0].steps[0].vehicles[0], "KTX 103");
  assert.equal(go(700 * 60).length, 0);
});

test("기차 길찾기: 기차끼리 갈아타기는 여유가 있을 때만", () => {
  const got = railReach(trains, new Map([["가", 580 * 60]]));
  assert.deepEqual(got.get("마").legs.map((l) => l.train.no), ["1201", "1301"]);
  const tight = dayTrains(railData(TT.replace("나@645", "나@635"), ST), 3);
  assert.equal(railReach(tight, new Map([["가", 580 * 60]])).has("마"), false);
});

test("기차 길찾기: 역까지 버스를 타고, 버스가 늦으면 다음 열차로 다시 맞춤", () => {
  const from = [37.6, 127];
  const reach = (a, b) => (a === from ? { totalTime: 900, access: 100, steps: [{ type: "BUS", time: 700, wait: 100, distance: 9000, stops: ["집앞", "가역앞"], vehicles: ["1"], points: [from, [37.501, 127]], stopIds: [] }] } : null);
  const now = 570 * 60, [r] = go(now, { from, reach });
  assert.deepEqual(r.steps.map((s) => s.type), ["BUS", "WALKING", "TRAIN"]);
  assert.equal(r.steps[2].vehicles[0], "KTX 101");
  assert.equal(now + r.totalTime, 660 * 60);
  r.steps[0].wait += 1200; r.totalTime += 1200;
  assert.equal(retime(r, now, new Map()), true);
  assert.equal(r.steps[2].vehicles[0], "KTX 103");
  assert.equal(now + r.totalTime, 700 * 60);
  // 다시 맞춰도 그대로
  assert.equal(retime(r, now, new Map()), false);
  assert.equal(now + r.totalTime, 700 * 60);
});

test("기차 길찾기: 다음 날로 넘어간 구간은 하루 더한 시각표로", () => {
  const s = go(580 * 60)[0].steps[0];
  assert.equal(takeTrain(s, 86400 + 590 * 60), 86400 + 600 * 60);
  assert.equal(takeTrain(s, 800 * 60), null);
});

test("기차 길찾기: 같은 기차 경로는 하나만, 기차 아닌 경로도 하나는 남김", () => {
  const r = go(580 * 60), bus = (t) => ({ totalTime: t, transfers: 0, steps: [{ type: "BUS", stops: [], vehicles: ["9"] }] });
  const list = [r[0], bus(9000), r[0], bus(9000)];
  assert.equal(dropSameTrains(list).length, 3);
  assert.equal(trainKey(bus(1)), null);
  const m = mergeRail(r, [bus(14000), bus(14100)], pickRoutes);
  assert.equal(m.filter((x) => x.steps[0].type === "BUS").length, 1);
  assert.equal(m[0].steps[0].vehicles[0], "KTX 101");
  // 버스가 훨씬 빠르면 기차는 뺌
  assert.deepEqual(mergeRail(r, [bus(1200)], pickRoutes).map((x) => x.steps[0].type), ["BUS"]);
});

test("기차 길찾기: 글자와 요금", () => {
  const r = go(580 * 60)[0];
  assert.equal(firstRide(r), 0);
  assert.equal(waitText(r.steps[0]), "10:00 출발 → 11:00 도착 (열차 시간표)");
  assert.equal(fareOf(r), null);
});

test("기차 길찾기: 역이 2~3km 면 버스가 없을 때 걸어서, 단계 복사는 열차 목록까지", () => {
  const near = [37.5 + 2500 / 110574, 127], now = 540 * 60;
  const r = go(now, { from: near });
  assert.equal(r[0].steps.at(-1).type, "TRAIN");
  // 터무니없이 도는 버스보다 걷기
  assert.equal(go(now, { from: near, reach: (a) => (a === near ? { totalTime: 9000, access: 0, steps: [{ type: "BUS", time: 9000, wait: 0, distance: 1, stops: ["x", "y"], vehicles: ["1"], points: [near, A], stopIds: [] }] } : null) })[0].steps.some((s) => s.type === "BUS"), false);
  const c = cloneStep(r[0].steps.at(-1)), old = r[0].steps.at(-1).vehicles[0];
  assert.equal(takeTrain(c, 620 * 60), 640 * 60);
  assert.equal(c.vehicles[0], "KTX 103");
  assert.equal(r[0].steps.at(-1).vehicles[0], old);
});

test("기차 길찾기: 떨어진 지하철역까지는 역 안 통로가 아님", () => {
  const w = (m) => [{ type: "TRAIN" }, { type: "WALKING", from: A, to: [A[0] + m / 110574, A[1]] }, { type: "SUBWAY" }];
  assert.equal(inStation(w(200), 1), true);
  assert.equal(inStation(w(800), 1), false);
});

test("기차 길찾기: 관리자가 바로잡은 시간표로 찾고, 고친 것을 없애면 원래대로", () => {
  const d = railData(TT, ST), avg = { trains: { 101: { 라: 7 } } };
  const first = (fixes) => { setTrainFixes(d.net, fixes); withDelays(d.net, avg); setLates(d.net, null); return railRoutes(d, dayTrains(d, 3), A, Z, 580 * 60, { reach: () => null, walkSec, retime: (r) => retime(r, 580 * 60, new Map()) }).find((r) => r.steps[0].vehicles[0] === "KTX 101"); };
  assert.equal(first({}).steps[0].sched, 600 * 60);
  const x = first({ 101: [["가", null, 606], ["라", 670, null]] });
  assert.equal(x.steps[0].sched, 606 * 60);
  assert.deepEqual(x.steps[0].stops, ["가", "나", "다", "라"].filter((n) => x.steps[0].stops.includes(n)));
  assert.equal(x.totalTime, (677 - 580) * 60);   // 바로잡은 도착 11:10 + 평소 지연 7분
  // 같은 고침을 다시 넘기면 그대로, 다른 고침으로 바꾸면 앞의 것은 남지 않음
  assert.equal(setTrainFixes(d.net, { 101: [["가", null, 606], ["라", 670, null]] }), false);
  assert.equal(first({ 103: [["가", null, 650], ["라", 710, null]] }).steps[0].sched, 600 * 60);
  const back = first({});
  assert.equal(back.steps[0].sched, 600 * 60);
  assert.equal(back.totalTime, 87 * 60);
});
