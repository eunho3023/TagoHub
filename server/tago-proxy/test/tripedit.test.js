// 나의 이동 지도에 직접 넣기·고치기 (2026-12-31)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const box = new Map();
globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)), removeItem: (k) => box.delete(k) };
globalThis.location ??= { hash: "", href: "http://localhost/", origin: "http://localhost", search: "", pathname: "/" };
const T = await import("../site/js/mytrips.js");
const { buildLines, lineByName, ways, wayPath, lengthOf } = await import("../site/js/ridelines.js");
const asset = (f) => readFileSync(new URL("../../../app/src/main/assets/" + f, import.meta.url), "utf-8");
const st = (name, i, upDown = null) => ({ id: "X" + name, name, lat: 35.8 + i * 0.01, lng: 127.1, upDown });
beforeEach(() => box.clear());

test("승차 뒤 정류장만 하차로, 순환 노선은 종점을 지나 이어 탐", () => {
  const line = ["가", "나", "다", "라", "마"].map((n, i) => st(n, i));
  assert.deepEqual(T.cutStops(line, 1, 3).map((s) => s.name), ["나", "다", "라"]);
  assert.equal(T.cutStops(line, 3, 1), null);
  assert.equal(T.cutStops(line, 2, 2), null);
  const loop = [...line.slice(0, 4), st("가", 0)];
  assert.equal(T.isLoop(loop), true); assert.equal(T.isLoop(line), false);
  assert.deepEqual(T.cutStops(loop, 3, 1).map((s) => s.name), ["라", "가", "나"]);
});

test("방면: 회차 앞은 회차하는 곳, 뒤는 종점", () => {
  const l = [st("가", 0, "0"), st("나", 1, "0"), st("다", 2, "0"), st("나", 1.1, "1"), st("가", 0.1, "1")];
  assert.deepEqual(T.headings(l), ["다", "다", "다", "가", "가"]);
  assert.deepEqual(T.headings([st("가", 0), st("나", 1)]), ["나", "나"]);
});

const ride = (a, b, m = 1000, k = "BUS") => ({ k, no: "61", a, b, m, s: [a, b], p: T.encodeLine([[35.8, 127.1], [35.81, 127.1]]) });
test("탄 것을 바꾸면 걷는 선은 빠지고 거리는 다시 더함, 그대로인 끝은 이름도 그대로", () => {
  const was = { id: 1, at: 1, from: "집", to: "회사", m: 5000, sec: 1800, rides: [ride("가", "나"), ride("다", "라")].map(({ p, ...r }) => r), lines: [{ k: "WALKING", p: "??" }, { k: "BUS", r: 0, p: "a" }, { k: "BUS", r: 1, p: "b" }] };
  assert.deepEqual(T.rideLines(was), ["a", "b"]);
  const t = T.withRides(was, [ride("가", "나"), ride("다", "마", 2000)]);
  assert.equal(t.from, "집"); assert.equal(t.to, "마"); assert.equal(t.m, 3000);
  assert.deepEqual(t.lines.map((l) => [l.k, l.r]), [["BUS", 0], ["BUS", 1]]);
  assert.ok(t.rides.every((r) => !("p" in r)));
  // 번호 없는 예전 선은 차례로, 수가 안 맞으면 모름
  assert.deepEqual(T.rideLines({ ...was, lines: [{ k: "BUS", p: "a" }, { k: "BUS", p: "b" }] }), ["a", "b"]);
  assert.deepEqual(T.rideLines({ ...was, lines: [{ k: "BUS", p: "a" }] }), [null, null]);
});

test("날짜·시각은 한국 시각, 자정을 넘긴 도착, 모르면 0", () => {
  const at = T.whenOf("2026-12-30", "23:40");
  assert.equal(at, Date.parse("2026-12-30T14:40:00Z"));
  assert.equal(T.spentSec(at, "2026-12-30", "00:25"), 2700);
  assert.equal(T.spentSec(at, "2026-12-30", ""), 0);
  assert.equal(T.whenOf("", "10:00"), null); assert.equal(T.whenOf("2026-12-30", ""), null);
});

test("고친 기록은 같은 번호로 바뀌고, 길찾기 선이 덮어쓰지 않음", () => {
  const a = T.withRides({ id: 5, at: 5, hand: 1, from: "", to: "", m: 0, sec: 0, rides: [], lines: [] }, [ride("가", "나")]);
  assert.equal(a.from, "가"); assert.equal(a.to, "나");
  assert.equal(T.MyTrips.put(a, true), 5);
  assert.equal(T.MyTrips.put({ ...a, sec: 60 }), 5);
  assert.equal(T.MyTrips.all().length, 1); assert.equal(T.MyTrips.all()[0].sec, 60);
  T.MyTrips.refresh({ ...a, lines: [{ k: "BUS", r: 0, p: "x".repeat(500) }] }, false, 5);
  assert.deepEqual(T.MyTrips.all()[0].lines, a.lines);
});

test("지하철 노선: 전국 노선의 역이 모두 이어지고, 순환선은 두 쪽", () => {
  const L = buildLines({ seoul: asset("subway_lines.json"), metro: asset("metro_trains.tsv"), metroPaths: asset("metro_paths.tsv"), stations: asset("subway_stations.tsv"), sub: asset("transit_sub.json") });
  const line = (n) => L.find((x) => x.name === n), at = (l, n) => l.stations.findIndex((s) => s[0] === n);
  for (const n of ["1호선", "9호선", "인천 1호선", "인천 2호선", "부산 1호선", "대구 3호선", "대전 1호선", "광주 1호선", "양산선", "부산김해경전철", "의정부경전철", "에버라인", "김포골드라인", "대경선", "동해선"]) assert.ok(line(n), n);
  for (const l of L) {
    const seen = new Set([0]), todo = [0];
    while (todo.length) { const u = todo.pop(); for (const [i, j] of l.edges) for (const [a, b] of [[i, j], [j, i]]) if (a === u && !seen.has(b)) { seen.add(b); todo.push(b); } }
    if (l.name !== "GTX-A") assert.equal(seen.size, l.stations.length, l.name);   // GTX-A 는 서울역 북쪽과 수서 남쪽이 따로
  }
  const two = line("2호선"), w = ways(two, at(two, "시청"), at(two, "강남"));
  assert.equal(w.length, 2);
  for (const idx of w) { const m = lengthOf(wayPath(two, idx)); assert.ok(m > 18000 && m < 30000, String(m)); }
  const dh = line("동해선"), names = ways(dh, at(dh, "부전"), at(dh, "태화강"))[0].map((i) => dh.stations[i][0]);
  assert.ok(names.indexOf("교대") < names.indexOf("동래") && names.indexOf("동래") < names.indexOf("안락"));
  const ui = line("의정부경전철");
  assert.equal(ways(ui, at(ui, "발곡"), at(ui, "탑석"))[0].length, 15);
  assert.deepEqual(ways(two, 0, 0), []);
  for (const [a, b] of [["우이신설경전철", "우이신설선"], ["김포도시철도", "김포골드라인"], ["서울3호선<하행>", "3호선"], ["인천1호선", "인천 1호선"]]) assert.equal(lineByName(L, a)?.name, b);
  const was = { from: "회사", to: "집", rides: [{ k: "SUBWAY", a: "시청(2호선)", b: "강남" }] };
  assert.equal(T.withRides(was, [{ k: "SUBWAY", a: "시청", b: "역삼", m: 1 }]).from, "회사");
  // 지선 일부를 같이 지나도 두 쪽
  assert.equal(ways(two, at(two, "용답"), at(two, "강남")).length, 2);
  // 6호선 응암순환은 한쪽으로만
  const six = line("6호선"), go = (a, b) => ways(six, at(six, a), at(six, b)).map((w) => w.map((i) => six.stations[i][0]).join(">"));
  assert.deepEqual(go("독바위", "새절"), ["독바위>연신내>구산>응암>새절"]);
  assert.deepEqual(go("새절", "독바위"), ["새절>응암>역촌>불광>독바위"]);
});

test("왕복 노선에서 돌아오는 쪽을 다시 찾고, 다른 노선은 가장 짧은 같은 구간", () => {
  const l = [st("가", 0), st("나", 1), st("다", 2), st("나", 1.001), st("가", 0.001)].map((s, i) => ({ ...s, id: "S" + i }));
  assert.deepEqual(T.findCut(l, ["나", "가"]), [3, 4]);
  assert.deepEqual(T.findCut(l, ["가", "나"]), [0, 1]);
  assert.deepEqual(T.findCut(l, ["나", "다", "나"]), [1, 3]);
  assert.equal(T.findCut(l, ["나", "없음"]), null);
  const loop = [st("가", 0), st("나", 1), st("다", 2), st("라", 3), st("가", 0)];
  assert.deepEqual(T.findCut(loop, ["라", "가", "나"]), [3, 1]);
  const same = (a, b) => a.id === b.id;
  assert.deepEqual(T.sameCut(l, l[3], l[4], same), [3, 4]);
  assert.deepEqual(T.sameCut(l, { ...l[3], id: "Z1" }, { ...l[4], id: "Z2" }, same), [3, 4], "번호를 모르면 60m 안에서 가장 짧은 것");
});

test("같은 시각에 떠난 다른 이동은 따로, 꽉 차서 밀려나면 알려 줌", () => {
  const t = (id, at = id) => ({ id, at, hand: 1, from: "가", to: "나", m: 1, sec: 0, rides: [], lines: [] });
  assert.equal(T.MyTrips.put(t(100), true), 100);
  assert.equal(T.MyTrips.put({ ...t(100), to: "다" }, true), 101);
  assert.equal(T.MyTrips.all().length, 2);
  for (let i = 0; i < T.MAX_TRIPS - 2; i++) T.MyTrips.put(t(1000 + i), true);
  assert.equal(T.MyTrips.all().length, T.MAX_TRIPS);
  assert.equal(T.MyTrips.put(t(5), true), "full");
  assert.equal(T.MyTrips.all().length, T.MAX_TRIPS); assert.ok(T.MyTrips.all().some((x) => x.id === 100));
});

test("갈아탄 곳과 지도 점: 탄 노선이 모두 나옴", () => {
  const p = (...x) => T.encodeLine(x);
  const t = { rides: [{ k: "BUS", no: "8-2", a: "가", b: "나" }, { k: "SUBWAY", no: "2호선", a: "나(2호선)", b: "다" }, { k: "BUS", no: "79", a: "라", b: "마" }],
    lines: [{ k: "WALKING", p: p([35.8, 127.1], [35.801, 127.1]) }, { k: "BUS", r: 0, p: p([35.801, 127.1], [35.81, 127.1]) }, { k: "SUBWAY", r: 1, p: p([35.81, 127.1], [35.82, 127.1]) }, { k: "BUS", r: 2, p: p([35.821, 127.1], [35.83, 127.1]) }] };
  assert.equal(T.transferText(t.rides[0], t.rides[1]), "환승 · 나(2호선)");
  assert.equal(T.transferText(t.rides[1], t.rides[2]), "환승 · 다 → 라");
  assert.deepEqual(T.rideDots(t).map((d) => d.label), ["출발", "1. 8-2 · 가", "2. 2호선 · 나(2호선)", "3. 79 · 라", "하차 · 마"]);
});

test("타고 내린 곳이 그대로면 노선만 바꿔도 걷는 길이 남음", () => {
  const p = (...x) => T.encodeLine(x), r = { k: "BUS", no: "1", a: "가", b: "나", m: 1000 };
  const t = { from: "집", to: "회사", m: 1300, rides: [r], lines: [{ k: "WALKING", p: "w" }, { k: "BUS", r: 0, p: "old" }] };
  const same = T.withRides(t, [{ ...r, no: "2", m: 1100, p: "new" }]);
  assert.deepEqual([same.from, same.to, same.m, same.rides[0].no, same.lines], ["집", "회사", 1400, "2", [{ k: "WALKING", p: "w" }, { k: "BUS", r: 0, p: "new" }]]);
  const moved = T.withRides(t, [{ ...r, b: "다", p: "new" }]);
  assert.deepEqual([moved.to, moved.m, moved.lines], ["다", 1000, [{ k: "BUS", r: 0, p: "new" }]]);
});
