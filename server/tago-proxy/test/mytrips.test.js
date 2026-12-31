// 나의 이동 지도: 남기고 지우기, 선 줄이기, 시행일 (2026-12-31)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const box = new Map();
let limit = Infinity;
globalThis.localStorage = {
  getItem: (k) => (box.has(k) ? box.get(k) : null),
  setItem: (k, v) => { if (String(v).length > limit) throw new Error("quota"); box.set(k, String(v)); },
  removeItem: (k) => box.delete(k),
};
globalThis.location ??= { hash: "", href: "http://localhost/", origin: "http://localhost", search: "", pathname: "/" };
const { MyTrips, tripOf, thin, encodeLine, decodeLine, findSame, summary, monthOf, dayOf, addMonth, yearEnd, uniqueLines, MAX_TRIPS } = await import("../site/js/mytrips.js");
const { TRIPS_FROM, tripsOpen } = await import("../site/js/newpolicy.js");
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf-8");
const T = Date.parse("2027-01-10T08:00:00+09:00");

const route = (over = {}) => ({
  totalTime: 1800, totalDistance: 5200, steps: [
    { type: "WALKING", distance: 200, time: 180, points: [[35.8, 127.1], [35.801, 127.101]], stops: [], vehicles: [] },
    { type: "BUS", distance: 4800, time: 1200, points: [[35.801, 127.101], [35.82, 127.12], [35.84, 127.13]], stops: ["가", "나", "다"], vehicles: ["61"] },
    { type: "VIA", name: "들름", points: [], stops: [], time: 0, distance: 0 },
    { type: "WALKING", distance: 200, time: 180, points: [[35.84, 127.13]], stops: [], vehicles: [] },
  ], ...over,
});
beforeEach(() => { box.clear(); limit = Infinity; });

test("선을 짧은 글로 바꿨다 되돌리면 1m 안에서 같음", () => {
  const pts = [[35.80123, 127.10456], [35.7, 126.9], [-1.5, 0.00001]];
  decodeLine(encodeLine(pts)).forEach((p, i) => { assert.ok(Math.abs(p[0] - pts[i][0]) < 1e-5); assert.ok(Math.abs(p[1] - pts[i][1]) < 1e-5); });
  assert.deepEqual(decodeLine(""), []);
});

test("곧은 곳의 점은 덜고 꺾인 곳과 양 끝은 남김", () => {
  const line = Array.from({ length: 101 }, (_, i) => [35.8 + i * 1e-4, 127.1]);
  assert.equal(thin(line).length, 2);
  const bent = [...line, ...Array.from({ length: 50 }, (_, i) => [35.81, 127.1 + (i + 1) * 1e-4])];
  assert.deepEqual(thin(bent), [bent[0], bent[100], bent[150]]);
  assert.equal(thin([[1, 1], [1, 1], [1, 1]]).length, 2);   // 제자리 (길이 0) 에서도 멈추지 않음
});

test("경로 하나를 기록으로: 탄 것·선·거리, 내 위치는 처음 탄 곳을 덧붙임", () => {
  const t = tripOf(route(), "내 위치", "집", T);
  assert.equal(t.from, "내 위치 (가 근처)");
  assert.deepEqual(t.rides, [{ k: "BUS", no: "61", a: "가", b: "다", m: 4800, s: ["가", "나", "다"] }]);
  assert.deepEqual(t.lines.map((l) => l.k), ["WALKING", "BUS"]);   // 점 하나뿐인 걷기와 경유지는 뺌
  assert.equal(t.m, 5200); assert.equal(t.sec, 1800);
});

test("같은 경로를 두 번 눌러도 하나, 한참 뒤나 다른 길이면 새 기록", () => {
  assert.equal(MyTrips.add(tripOf(route(), "회사", "집", T)), T);
  assert.equal(MyTrips.add(tripOf(route(), "회사", "집", T + 60_000)), T);
  assert.equal(MyTrips.all().length, 1);
  MyTrips.add(tripOf(route(), "회사", "집", T + 31 * 60_000));
  MyTrips.add(tripOf(route(), "집", "회사", T));   // 같은 때 다른 이동: 번호가 겹치지 않게
  assert.equal(MyTrips.all().length, 3);
  assert.equal(new Set(MyTrips.all().map((t) => t.id)).size, 3);
  assert.ok(findSame(MyTrips.all(), tripOf(route(), "회사", "집", T + 60_000)));
});

test("다른 버스·열차나 고른 시각이 다른 경로는 남긴 것으로 보지 않음", () => {
  const id = MyTrips.add(tripOf(route(), "서울", "부산", T)), other = route();
  other.steps[1].vehicles = ["62"];
  assert.equal(MyTrips.find(tripOf(other, "서울", "부산", T)), null);
  assert.ok(MyTrips.find(tripOf(route(), "서울", "부산", T + 25 * 60_000)));
  assert.equal(MyTrips.find(tripOf(route(), "서울", "부산", T + 25 * 60_000), true), null);
  // 누른 화면을 오래 열어 두거나 다음 열차로 바뀌어도 그 기록
  assert.equal(MyTrips.find(tripOf(other, "서울", "부산", T + 9e6), false, id).id, id);
  assert.equal(tripOf(route(), "집", "내 위치", T).to, "내 위치 (다 근처)");
});

test("하나 지우기·모두 지우기, 깨진 저장 값은 빈 목록", () => {
  MyTrips.add(tripOf(route(), "가", "나", T)); MyTrips.add(tripOf(route(), "다", "라", T));
  MyTrips.remove(MyTrips.all()[0].id);
  assert.equal(MyTrips.all().length, 1);
  MyTrips.clear();
  assert.equal(MyTrips.all().length, 0);
  for (const bad of ["{", "null", "[1,null,{}]", '{"a":1}']) { box.set("tagohub.myTrips", bad); assert.deepEqual(MyTrips.all(), []); }
});

test("1년 보기: 이번 달까지 열두 달, 예전 달을 보고 있었으면 그 달이 든 열두 달", () => {
  assert.equal(yearEnd("2027-01", "2027-01"), "2027-01");
  assert.equal(yearEnd("2026-02", "2027-01"), "2027-01"); assert.equal(yearEnd("2026-01", "2027-01"), "2026-01");
  const a = tripOf(route(), "가", "나", T), b = tripOf(route(), "가", "나", T + 86400e3);
  assert.equal(uniqueLines([a, b]).length, a.lines.length);
});

test("정한 횟수까지만 남기고 오래된 것부터 지움", () => {
  box.set("tagohub.myTrips", JSON.stringify(Array.from({ length: MAX_TRIPS }, (_, i) => tripOf(route(), "가" + i, "나", T - i * 3600e3))));
  MyTrips.add(tripOf(route(), "새", "곳", T + 3600e3));
  const l = MyTrips.all();
  assert.equal(l.length, MAX_TRIPS); assert.equal(l[0].from, "새"); assert.ok(!l.some((t) => t.from === "가" + (MAX_TRIPS - 1)));
});

test("저장 공간이 없으면 저장했다고 하지 않음", () => {
  limit = 10;
  assert.equal(MyTrips.add(tripOf(route(), "가", "나", T)), null);
  assert.equal(MyTrips.all().length, 0);
});

test("선이 좋아지면 기록도 바뀌고, 남기지 않은 경로는 생기지 않음", () => {
  MyTrips.refresh(tripOf(route(), "가", "나", T));
  assert.equal(MyTrips.all().length, 0);
  MyTrips.add(tripOf(route(), "가", "나", T));
  const r = route(); r.steps[1].points = [[35.801, 127.101], [35.82, 127.12], [35.83, 127.1], [35.84, 127.13]];
  const t = tripOf(r, "가", "나", T + 1000);
  MyTrips.refresh(t);
  assert.deepEqual(MyTrips.all()[0].lines, t.lines);
  assert.equal(MyTrips.all()[0].at, T);
  MyTrips.refresh(tripOf(route(), "가", "나", T));   // 덜 자세한 선으로는 되돌리지 않음
  assert.deepEqual(MyTrips.all()[0].lines, t.lines);
});

test("달·날은 한국 시각, 예정은 횟수에 안 넣음", () => {
  assert.equal(monthOf(Date.parse("2027-01-31T15:30:00Z")), "2027-02");
  assert.equal(dayOf(Date.parse("2027-01-31T14:59:00Z")), "2027-01-31");
  assert.equal(addMonth("2027-01", -1), "2026-12"); assert.equal(addMonth("2026-12", 1), "2027-01");
  const s = summary([tripOf(route(), "가", "나", T), tripOf(route(), "가", "나", T + 9e6)], T + 1);
  assert.deepEqual(s, { count: 1, m: 5200, sec: 1800, kinds: { BUS: 4800 } });
});

test("시행일: 웹·앱·처리방침·공지가 같고, 알린 날부터 7일이 넘음", () => {
  assert.equal(tripsOpen(false, TRIPS_FROM - 1), false);
  assert.equal(tripsOpen(false, TRIPS_FROM), true);
  assert.equal(tripsOpen(true, 0), true);
  const app = /FROM_MS = ([\d_]+)L/.exec(read("../../../app/src/main/java/com/eunho/tagohub/data/MyTrips.kt"));
  assert.equal(Number(app[1].replaceAll("_", "")), TRIPS_FROM);
  assert.match(read("../site/legal/privacy.html"), /1·5항의 이동 기록은 2027년 1월 8일부터/);
  const n = JSON.parse(read("../../../notices.json")).find((x) => x.title.includes("나의 이동 지도"));
  assert.ok(TRIPS_FROM - Date.parse(n.date + "T23:59:59+09:00") >= 7 * 86400e3);
  assert.match(n.title, /1월 8일/);
});

test("계정 연동에 들어가지 않고, 이 브라우저의 기록 지우기에는 들어감", () => {
  assert.doesNotMatch(read("../site/js/sync.js"), /myTrips/i);
  assert.match(read("../site/js/store.js"), /forgetAll\(\)[\s\S]*?MyTrips\.clear\(\)/);
});
