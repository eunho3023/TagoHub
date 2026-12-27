import { test } from "node:test";
import assert from "node:assert/strict";
import { placeKey, parsePlaces, measure, pointAt, nearestOn, readLive, placeOf, otherWay, wayStops, coachBuses, joinLive, kstMin, roadVia, trimSpur } from "../site/js/coachpos.js";
import { ttlFor, webRequest } from "../src/proxy.js";

// 남북으로 곧은 길 (위도 1도 ≈ 110km): 37도 → 36도. 앱 CoachPosTest 와 같은 값
const A = [37, 127], B = [36, 127];
const line = measure([A, [36.5, 127], B]);
const places = parsePlaces("가운데IC\t36.5000,127.0010;33.0000,126.5000\n옆길JC\t36.5000,127.2000\n먼곳IC\t33.0000,126.5000\n");
const KST = (d, h, m) => Date.UTC(2026, 11, d, h, m) - 9 * 3600e3;
const row = (deptm, arr, left, at, grade = "우등") => ({ deptm, arrprdttm: arr, rmntm: left, curlocnm: at, busgrdnm: grade, corpnm: "가나고속" });
const near = (a, b, e = 0.002) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test("이름 다듬기: 방향 꼬리표·JCT·분기점·나들목·괄호", () => {
  assert.deepEqual(["신갈JC남측", "낙동Jct", "전주분기점", "정안 나들목", "왜관낙동강교(부산)", "둔내IC1교", "남측", null].map(placeKey),
    ["신갈JC", "낙동JC", "전주JC", "정안IC", "왜관낙동강교", "둔내IC1교", "남측", ""]);
});

test("선 위 자리: 거리 → 점, 점 → 거리", () => {
  near(pointAt(line, line.len / 4)[0], 36.75);
  assert.deepEqual(pointAt(line, -5), A);
  assert.deepEqual(pointAt(line, line.len * 2), B);
  const n = nearestOn(line, [36.25, 127.01]);
  near(n.at / line.len, 0.75); assert.ok(n.d > 800 && n.d < 1000);
});

test("받은 줄: 자료 시각 = 도착 예정 - 남은 시간, 도착한 버스는 빠짐, 자정 넘어 도착", () => {
  const r = readLive([row("17:20", "2026-12-26 20:02", "도착완료", "도착"), row("18:40", "2026-12-26 20:58", "00시간 44분", "정안IC"), row("23:30", "2026-12-27 02:10", "05시간 56분", "서울"), row("", "", "", "")]);
  assert.equal(r.buses.length, 2);
  assert.equal(r.snap, kstMin(KST(26, 20, 14)));
  assert.equal(r.buses[0].dep, kstMin(KST(26, 18, 40)));
  assert.equal(r.buses[1].dep, kstMin(KST(26, 23, 30)));
  assert.equal(readLive([row("17:20", "2026-12-26 20:02", "도착완료", "도착")]).snap, kstMin(KST(26, 20, 2)));
  assert.deepEqual(readLive([]), { snap: null, buses: [] });
});

test("이름의 자리: 같은 이름이 여러 곳이면 길에 가까운 곳, 터무니없이 먼 곳뿐이면 모름", () => {
  assert.deepEqual(placeOf("가운데IC북측", places, line), [36.5, 127.001]);
  assert.equal(placeOf("먼곳IC", places, line), null);
  assert.equal(placeOf("충청남도 부여군", places, line), null);
  assert.deepEqual(otherWay([{ place: "가운데IC" }, { place: "옆길JC" }], places, line), [36.5, 127.2]);
  assert.equal(otherWay([{ place: "가운데IC" }], places, line), null);
});

test("다른 길도 버스가 서는 정류장은 차례대로 거침 (휴게소는 뺌)", () => {
  const s = (lat, rest = false) => ({ lat, lng: 127, rest });
  assert.deepEqual(wayStops([s(36.9), s(36.7, true), s(36.2)], [36.5, 127.2], line), [s(36.9), { lat: 36.5, lng: 127.2, rest: true }, s(36.2)]);
});

const at = (rows, now, more = {}) => coachBuses({ live: rows && readLive(rows), trips: [], lines: [line], places, nowMs: now, driveMin: 100, ...more });

test("방금 자료면 그 지점, 오래된 자료면 도착 예정까지 고르게 어림", () => {
  const rows = [row("18:00", "2026-12-26 20:00", "01시간 00분", "가운데IC")];
  const [x] = at(rows, KST(26, 19, 1));
  assert.equal(x.how, "place"); near(x.at[0], 36.5); assert.equal(x.left, 59); near(Math.abs(x.dir), 180, 1);
  const [y] = at(rows, KST(26, 19, 30));
  assert.equal(y.how, "moved"); near(y.at[0], 36.25); assert.equal(y.left, 30);
  assert.equal(at(rows, KST(26, 20, 0)).length, 0);
});

test("모르는 이름은 시각으로, 길에서 먼 지점은 그 자리에", () => {
  const [x] = at([row("18:00", "2026-12-26 20:00", "00시간 30분", "충청남도 부여군")], KST(26, 19, 30));
  assert.equal(x.how, "time"); near(x.at[0], 36.25);
  const [y] = at([row("18:00", "2026-12-26 20:00", "01시간 00분", "옆길JC")], KST(26, 19, 0));
  assert.equal(y.how, "place"); assert.deepEqual(y.at, [36.5, 127.2]); assert.equal(y.dir, null);
  // 그쪽 길도 찾았으면 그 길 위에
  const side = measure([A, [36.5, 127.2], B]);
  const [z] = at([row("18:00", "2026-12-26 20:00", "01시간 00분", "옆길JC")], KST(26, 19, 30), { lines: [line, side] });
  assert.equal(z.how, "moved"); assert.equal(z.way, 1); near(z.at[0], 36.25); near(z.at[1], 127.1);
});

test("시간표: 자료 시각 뒤에 떠난 버스만 채우고, 실시간이 없으면 모두", () => {
  const trips = [{ depMin: 1080, arrMin: 1200, grade: "우등" }, { depMin: 1140, arrMin: 1260, grade: "일반" }, { depMin: 1150, arrMin: null, grade: "일반" }, { depMin: 1200, arrMin: 1300, grade: "일반" }];
  const live = [row("18:00", "2026-12-26 20:00", "01시간 00분", "가운데IC")];   // 19:00 기준: 19:00 버스는 자료가 맞음 (안 떠남)
  assert.deepEqual(at(live, KST(26, 19, 30), { trips }).map((b) => [b.how, b.dep % 1440]), [["moved", 1080], ["plan", 1150]]);
  const plan = at(null, KST(26, 19, 30), { trips });
  assert.deepEqual(plan.map((b) => [b.how, b.dep % 1440, b.left]), [["plan", 1080, 30], ["plan", 1140, 90], ["plan", 1150, 80]]);
  near(plan[0].at[0], 36.25);
  assert.equal(at(null, KST(26, 19, 30), { trips: [trips[2]], driveMin: 0 }).length, 0);
  // 같은 분에 떠나는 등급이 다른 두 대는 둘 다
  assert.equal(at(null, KST(26, 19, 30), { trips: [trips[0], { ...trips[0], grade: "일반" }] }).length, 2);
});

test("시간표: 어젯밤에 떠나 자정을 넘긴 버스도, 평일표면 어제가 쉬는 날일 때 뺌", () => {
  const trips = [{ depMin: 1410, arrMin: 1590, grade: "심야" }];   // 23:30 → 02:30
  const [x] = at(null, KST(27, 1, 0), { trips });
  assert.equal(x.dep, kstMin(KST(26, 23, 30))); assert.equal(x.left, 90); near(x.at[0], 36.5);
  assert.equal(at(null, KST(27, 1, 0), { trips, days: [0] }).length, 0);
  assert.equal(at(null, KST(26, 23, 40), { trips }).length, 1);
});

test("터미널 번호 짝마다의 자료 시각: 못 받은 짝의 버스는 시간표로 남음", () => {
  const live = joinLive(new Map([["A,B", readLive([row("18:00", "2026-12-26 20:00", "01시간 00분", "가운데IC")])], ["A,C", { snap: null, buses: [] }]]));
  const trips = [{ depMin: 1090, arrMin: 1210, grade: "우등", pair: ["A", "C"] }, { depMin: 1095, arrMin: 1215, grade: "우등", pair: ["A", "B"] }, { depMin: 1100, arrMin: 1220, grade: "우등", pair: ["A", "D"] }];
  const r = coachBuses({ live, trips, lines: [line], places, nowMs: KST(26, 19, 30), driveMin: 100 });
  assert.deepEqual(r.map((b) => [b.how, b.dep % 1440]), [["moved", 1080], ["plan", 1090], ["plan", 1100]]);
});

test("웹 허락 목록: 터미널 번호 세 자리만, 55초 저장", () => {
  const p = "/w/dg/1613000/ExpBusArrInfo/GetExpBusArrPrdtInfo";
  const r = webRequest(p, "?depTmnCd=010&arrTmnCd=700&serviceKey=x");
  assert.equal(r.path, p.slice(6)); assert.doesNotMatch(r.search, /serviceKey/); assert.match(r.search, /depTmnCd=010/);
  assert.equal(webRequest(p, "?depTmnCd=0100&arrTmnCd=700"), null);
  assert.equal(webRequest(p, "?depTmnCd=010"), null);
  assert.equal(ttlFor(p.slice(6)), 55);
});

test("중간 정류장을 차례로 거치는 길: 길이 없는 곳은 건너뛰고 휴게소는 표시", async () => {
  const asked = [], km = (a, b) => Math.abs(a[0] - b[0]) * 111000;
  const drive = async (a, b, rest) => { asked.push([a[0], b[0], ...rest]); return b[0] === 36.7 ? null : { pts: [a, b], m: km(a, b), sec: 60 }; };
  const v = (lat, rest = false) => ({ lat, lng: 127, rest });
  const w = await roadVia(A, B, [v(36.8, true), v(36.7), v(36.001)], drive);
  assert.deepEqual(asked, [[37, 36.8, false, true], [36.8, 36.7, true, false], [36.8, 36, true, false]]);
  assert.equal(w.sec, 120);
  assert.equal(await roadVia(A, [36.7, 127], [], drive), null);
  // 직선보다 터무니없이 도는 정류장은 자리가 틀린 것
  assert.equal((await roadVia(A, B, [v(36.5)], async (a, b) => ({ pts: [a, b], m: b[0] === 36.5 ? 9e5 : 1e5, sec: 1 }))).sec, 1);
});

test("정류장 둘레의 짧은 되돌이는 뺌, 멀리 들어갔다 나오는 것은 둠", () => {
  const p = (y, x = 127) => [y, x], s = p(36.501);   // 0.001도 ≈ 110m
  assert.deepEqual(trimSpur([p(36.49), p(36.5), s], [s, p(36.5), p(36.5, 127.02)], s), [[p(36.49), p(36.5)], [p(36.5), p(36.5, 127.02)]]);
  const far = p(36.504);   // 440m 들어간 터미널: 안에서 돌아 나오는 만큼만
  assert.deepEqual(trimSpur([p(36.49), p(36.5), far], [far, p(36.5), p(36.5, 127.02)], far), [[p(36.49), p(36.5), far], [far, p(36.5), p(36.5, 127.02)]]);
  assert.deepEqual(trimSpur([p(36.49), s], [s, p(36.51)], s), [[p(36.49), s], [s, p(36.51)]]);
});
