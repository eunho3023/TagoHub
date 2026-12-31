import { test } from "node:test";
import assert from "node:assert/strict";
const box = new Map();
globalThis.location ??= { hash: "", href: "http://localhost/", origin: "http://localhost", search: "", pathname: "/" };
globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
const { encodeLine } = await import("../site/js/mytrips.js");
const { timeline, usage, sameWay, heat, HEAT, replayPath, replayMs } = await import("../site/js/tripstats.js");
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

test("재생: 처음·가운데·끝", () => {
  const f = replayPath(trip());
  assert.ok(Math.abs(f(0)[0] - 35.8) < 1e-6 && Math.abs(f(0.5)[0] - 35.825) < 1e-4 && Math.abs(f(1)[0] - 35.85) < 1e-6);
  assert.equal(replayPath(trip({ lines: [] })), null);
  assert.equal(replayMs(1), 6000); assert.equal(replayMs(20), 2000);
});
