import { test } from "node:test";
import assert from "node:assert/strict";
const box = new Map();
globalThis.location ??= { hash: "", href: "http://localhost/", origin: "http://localhost", search: "", pathname: "/" };
globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
const { encodeLine } = await import("../site/js/mytrips.js");
const { timeline, usage, sameWay, heat, HEAT, replayPath, replayMs } = await import("../site/js/tripstats.js");
const { progress, percent, untried, locate, sameId } = await import("../site/js/tripstats.js");
const T = Date.parse("2027-01-10T08:00:00+09:00"), D = 86400e3;
const line = (east = 0, a = 0, b = 50) => encodeLine(Array.from({ length: b - a + 1 }, (_, i) => [35.8 + (a + i) * 0.001, 127.1 + east]));
const ride = (no, a, b, o = {}) => ({ k: "BUS", no, a, b, m: 5000, id: "JUB1", ...o });
const trip = (o = {}) => ({ id: T, at: T, from: "집", to: "회사", m: 5200, sec: 1800, rides: [ride("61", "가", "나")], lines: [{ k: "BUS", r: 0, p: line() }], ...o });

test("타임라인: 예상 시각이 있으면 함께, 고쳤거나 앞뒤가 안 맞으면 시각 없이", () => {
  const t = trip({ rides: [ride("61", "가", "나", { t: [T + 300e3, T + 900e3] }), ride("79", "나", "다", { t: [T + 1000e3, T + 1700e3] })] });
  assert.deepEqual(timeline(t).map((x) => [x.what, x.name, x.at && (x.at - T) / 1000]), [["go", "집", 0], ["on", "가", 300], ["off", "나", 900], ["on", "나", 1000], ["off", "다", 1700], ["end", "회사", 1800]]);
  assert.equal(timeline({ ...t, edited: 1 })[1].at, null);
  assert.equal(timeline({ ...t, sec: 600 })[1].at, null);
  assert.equal(timeline(trip({ sec: 0 })).at(-1).at, null);
  assert.equal(timeline(trip({ real: 1 })).at(-1).sure, true);
});

test("도감: 노선·정류장을 많이 탄 차례로, 다른 도시 같은 번호는 따로, 예정은 뺌", () => {
  const l = [trip(), trip({ id: 2, at: T + 3600e3, rides: [ride("61", "나", "가"), ride("79", "가", "다")] }), trip({ id: 3, at: T + D, rides: [ride("61", "가", "나", { id: "GGB2" })] }), trip({ id: 4, at: T + 9 * D }),
    trip({ id: 5, at: T + D, rides: [ride("KTX 101", "서울", "부산", { k: "TRAIN" })] }), trip({ id: 6, at: T + D, rides: [ride("KTX 103", "서울", "부산", { k: "TRAIN" })] })];
  const u = usage(l, T + 2 * D);
  assert.equal(u.n, 5); assert.equal(u.days, 2); assert.equal(u.transfers, 1);
  assert.deepEqual(u.routes.map((r) => [r.no, r.n]).sort(), [["61", 1], ["61", 2], ["79", 1], ["KTX", 2]]);
  assert.equal(u.stops.find((s) => s.name === "가").n, 3);   // 갈아탄 곳은 한 번
  assert.equal(u.month.name, "2027-01");
  assert.deepEqual(usage([], T).routes, []);
});

test("같은 구간 견주기: 탄 것마다 평균, 한 번뿐이면 없음", () => {
  const a = trip(), b = trip({ id: 2, at: T + D, sec: 2400 }), c = trip({ id: 3, at: T + 2 * D, sec: 1500, rides: [ride("79", "가", "나")], real: 1 });
  assert.equal(sameWay([a], a, T + 9 * D), null);
  assert.equal(sameWay([a, trip({ id: 9, to: "학교" }), trip({ id: 8, sec: 0 })], a, T + 9 * D), null);
  const s = sameWay([a, b, c], a, T + 9 * D);
  assert.deepEqual(s.ways.map((w) => [w.nos[0].no, w.n, w.avg, w.best, w.mine]), [["79", 1, 1500, 1500, false], ["61", 2, 2100, 1800, true]]);
  assert.equal(s.real, 1);
});

test("많이 다닌 길: 겹친 곳만 진하게, 건너편 차로는 같은 길", () => {
  const twice = heat([trip(), trip({ lines: [{ k: "BUS", r: 0, p: line(0.0002, 0, 25) }] })]);
  assert.deepEqual([...new Set(twice.map((x) => x.color))].sort(), [HEAT[0][1], HEAT[1][1]].sort());
  assert.ok(twice.filter((x) => x.n === 1).every((x) => x.pts.at(-1)[0] > 35.824));
  assert.deepEqual([...new Set(heat([trip(), trip({ lines: [{ k: "BUS", r: 0, p: line(0.01) }] })]).map((x) => x.n))], [1]);
  assert.equal(heat(Array.from({ length: 12 }, () => trip())).at(-1).color, HEAT[4][1]);
  // 15km 앞뒤로 갈리는 오가는 길도 함께 셈, 한 번 간 이동의 갈아탄 곳은 한 번
  assert.deepEqual([...new Set(heat([trip({ lines: [{ k: "BUS", r: 0, p: line(0, 0, 140) }] }), trip({ lines: [{ k: "BUS", r: 0, p: line(0, 0, 134) }] })]).map((x) => x.n))].sort(), [1, 2]);
  assert.deepEqual([...new Set(heat([trip({ lines: [{ k: "BUS", r: 0, p: line(0, 0, 25) }, { k: "BUS", r: 1, p: line(0, 25, 50) }] })]).map((x) => x.n))], [1]);
  assert.deepEqual(heat([trip({ lines: [{ k: "WALKING", p: line() }] })]), []);
});

const stopsOf = (names) => names.map((n, i) => ({ id: "JUB" + i, name: n, lat: 35.8 + i * 0.01, lng: 127.1 }));
test("완주율: 탄 구간을 합치고, 모르는 노선은 따로, 다 지나야 100", () => {
  const R = { start: "가", end: "마", stops: stopsOf(["가", "나", "다", "라", "마"]) }, routes = new Map([["JUB1", R]]);
  const line = { name: "1호선", stations: [["서울"], ["시청"], ["종각"]] }, lineOf = (n) => (n === "서울1호선" ? line : null);
  const l = [trip({ rides: [ride("61", "가", "다", { s: ["가", "나", "다"] })] }), trip({ id: 2, at: T + D, rides: [ride("61", "나", "라", { s: ["나", "다", "라"] })] }), trip({ id: 3, at: T + 9 * D, rides: [ride("61", "라", "마")] }),
    trip({ id: 4, rides: [ride("99", "가", "나", { id: "GGB9" }), ride("시외·고속 전주-오산", "전주", "오산", { id: undefined }), ride("서울1호선", "서울역", "시청(2)", { k: "SUBWAY" })] })];
  const p = progress(l, routes, lineOf, T + 2 * D);
  assert.deepEqual(p.rows.map((x) => [x.no, x.got, x.all, x.n, percent(x)]), [["61", 4, 5, 2, 80], ["1호선", 2, 3, 1, 66]]);
  assert.deepEqual(p.unknown, ["99"]);
  assert.deepEqual(p.stops.map((s) => [s.name, s.n]), [["가", 1], ["다", 1], ["나", 1], ["라", 1]]);
  assert.equal(percent(progress(l, routes, lineOf, T + 10 * D).rows[0]), 100);
  // 순환 노선은 기점과 종점이 같은 곳
  const loop = { stops: stopsOf(["가", "나", "다", "라", "가"]).map((s, i) => (i === 4 ? { ...s, id: "JUB0", lat: 35.8 } : s)) };
  assert.equal(progress([trip({ rides: [ride("61", "가", "라", { s: ["가", "나", "다", "라"] })] })], new Map([["JUB1", loop]]), lineOf, T + D).rows[0].got, 5);
});

test("완주율: 이름이 조금 다른 정류장, 인천 옛 번호, 바뀐 역 이름, 받지 못한 자료, 이름만 같은 먼 정류장", () => {
  const s = stopsOf(["합정역1번출구", "홍대입구", "신촌", "동대문종합시장.종로6가", "라", "마"]);
  assert.deepEqual(locate(s, ["합정역", "홍대입구", "신촌", "동대문종합시장종로6가"]), [0, 3]);
  assert.equal(locate(s, ["홍대입구", "강남"]), null);
  assert.equal(locate(s, ["없는곳", "합정역1번출구", "홍대입구"]), null);   // 노선 밖으로 늘어나면 못 찾은 것
  assert.equal(sameId("ICB365000059"), "ICB165000059");
  const R = { stops: stopsOf(["가", "나", "다", "라"]) };
  const l = [trip({ rides: [ride("202", "가", "나", { id: "ICB165000059" })] }), trip({ id: 2, rides: [ride("202", "다", "라", { id: "ICB365000059" })] }), trip({ id: 3, rides: [ride("서울4호선", "당고개", "상계", { k: "SUBWAY" }), ride("8", "가", "나", { id: "SEB8" })] })];
  const p = progress(l, new Map([["ICB165000059", R], ["SEB8", false]]), () => ({ name: "4호선", stations: [["불암산"], ["상계"]] }), T + D);
  assert.deepEqual(p.rows.map((x) => [x.no, x.got]), [["202", 4], ["4호선", 2]]);
  assert.deepEqual(p.unknown, []);
  const far = { stops: stopsOf(["가", "나"]).map((x) => ({ ...x, id: "Z" + x.id, lat: x.lat + 1 })) };
  assert.equal(progress([trip(), trip({ id: 2, rides: [ride("5", "가", "나", { id: "SEB5" })] })], new Map([["JUB1", R], ["SEB5", far]]), () => null, T + D).stops.filter((x) => x.name === "가").length, 2);
});

test("안 타 본 노선: 같은 번호 갈래는 하나로, 다른 도시 같은 번호는 안 타 본 것", () => {
  const l = [trip(), trip({ id: 2, at: T + 9 * D, rides: [ride("79", "가", "나")] })];
  const at = [{ id: "JUB1", no: "61" }, { id: "JUB2", no: "61" }, { id: "JUB3", no: "79" }, { id: "JUB4", no: "110" }, { id: "GGB1", no: null }];
  assert.deepEqual(untried(l, at, T + D), { all: 3, left: ["79", "110"] });
  assert.deepEqual(untried(l, [{ id: "SEB1", no: "61" }], T + D), { all: 1, left: ["61"] });
  // 경기·교통안전공단은 앞 글자가 같아도 시군이 다르면 다른 노선
  assert.deepEqual(untried([trip({ rides: [ride("1", "가", "나", { id: "GGB208000007" })] })], [{ id: "GGB200000166", no: "1" }, { id: "GGB208000009", no: "1-1" }, { id: "GGB208000008", no: "1" }].slice(0, 2), T + D).left, ["1", "1-1"]);
  assert.deepEqual(untried([trip({ rides: [ride("1", "가", "나", { id: "GGB208000007" })] })], [{ id: "GGB208000008", no: "1" }], T + D).left, []);
});

test("재생: 처음·가운데·끝", () => {
  const f = replayPath(trip());
  assert.ok(Math.abs(f(0)[0] - 35.8) < 1e-6 && Math.abs(f(0.5)[0] - 35.825) < 1e-4 && Math.abs(f(1)[0] - 35.85) < 1e-6);
  assert.equal(replayPath(trip({ lines: [] })), null);
  assert.equal(replayMs(1), 6000); assert.equal(replayMs(20), 2000);
});
