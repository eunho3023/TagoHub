import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const A = new URL("../../../app/src/main/assets/", import.meta.url);
const S = await import("../site/js/subride.js");
const sub = JSON.parse(fs.readFileSync(new URL("transit_sub.json", A), "utf8")), lines = JSON.parse(fs.readFileSync(new URL("subway_lines.json", A), "utf8"));
S.setSub(sub);
const W = await import("../site/js/transitwalk.js"), G = await import("../site/js/walkroute.js");
const idOf = (n) => Object.keys(sub.names).find((k) => sub.names[k] === n);
const at = (line, n) => lines[line].stations.find((s) => s[0] === n).slice(1);
const step = (label, line, names) => ({ type: "SUBWAY", vehicles: [label], stops: names, stopIds: names.map(idOf), points: names.map((n) => at(line, n.replace(/\(.*/, ""))), time: 120, wait: 100 });
const NOW = Date.parse("2026-12-30T15:40:30+09:00");
test("역 화면 도착: 자료를 만든 뒤 지난 만큼 빼고 지나간 열차는 뺌", () => {
  const now = Date.parse("2026-12-30T15:42:00+09:00"), at = (s) => now - s * 1000;
  const out = S.agedArrivals([
    { id: 1, recv: at(90), seconds: 300, code: 99, text: "5분 후" }, { id: 2, recv: at(150), seconds: 180, code: 99, text: "3분 후" },
    { id: 3, recv: at(300), seconds: 180, code: 99, text: "3분 후" }, { id: 4, recv: at(700), seconds: 900, code: 99, text: "15분 후" },
    { id: 5, recv: at(50), seconds: null, code: 2, text: "출발" }, { id: 6, recv: at(20), seconds: null, code: 5, text: "전역 도착" }], now);
  assert.deepEqual(out.map((x) => [x.id, x.seconds, x.text]), [[1, 210, "5분 후"], [2, 30, "곧 도착"], [6, null, "전역 도착"]]);
});

const row = (o) => ({ updnLine: "", btrainSttus: "일반", barvlDt: "0", arvlCd: "99", recptnDt: "2026-12-30 15:40:30", ...o });

test("자료: 역 사이 선로와 출구가 거의 모든 역에", () => {
  assert.ok(Object.keys(sub.tracks).length >= 1130, String(Object.keys(sub.tracks).length));
  assert.ok(Object.keys(sub.exits).length >= 1050);
  assert.ok(sub.exits[idOf("충정로(2호선)")].some((e) => e[0] === "9"));
});

test("선로: 지하철 구간을 직선이 아니라 선로 모양으로, 거꾸로 가도 차례가 맞게", () => {
  const r = { steps: [step("서울2호선", "1002", ["신도림(2호선)", "문래", "영등포구청(2호선)", "당산(2호선)", "합정(2호선)"])] }, ends = [...r.steps[0].points];
  assert.equal(S.trackSteps(r), true);
  const p = r.steps[0].points;
  assert.ok(p.length > 12, String(p.length));
  for (let i = 1; i < p.length; i++) assert.ok(G.dist(p[i - 1], p[i]) < 1500);
  assert.ok(G.dist(p[0], ends[0]) < 200 && G.dist(p[p.length - 1], ends[4]) < 200);
  assert.deepEqual(r.steps[0].ends, [ends[0], ends[1], ends[4]]);
  assert.equal(S.trackSteps(r), false);
});

test("방면: 2호선은 내선·외선, 다른 노선은 종착역 행, 버스는 방면", () => {
  assert.deepEqual(S.wayOf(step("서울2호선", "1002", ["충정로(2호선)", "시청(2호선)"])), { dest: "내선순환", toward: "시청 방면" });
  assert.equal(S.wayOf(step("서울2호선", "1002", ["시청(2호선)", "충정로(2호선)"])).dest, "외선순환");
  assert.equal(S.wayOf({ ...step("서울2호선", "1002", ["충정로(2호선)", "시청(2호선)"]), destId: idOf("신도림(2호선)") }).dest, "내선순환");   // 시간표의 순환 열차는 신도림에서 끊겨 있음
  assert.equal(S.wayOf(step("서울2호선", "1002", ["강남(2호선)", "교대(2호선)"])).dest, "내선순환");
  assert.deepEqual(S.wayOf({ ...step("서울5호선", "1005", ["충정로(5호선)", "서대문"]), live: { dest: "마천" } }), { dest: "마천행", toward: "서대문 방면" });
  assert.equal(S.wayOf({ ...step("서울5호선", "1005", ["충정로(5호선)", "서대문"]), destId: idOf("하남검단산") }).dest, "하남검단산행");
  assert.equal(S.wayOf({ type: "BUS", stops: ["가", "나"], last: "종점", live: { towards: "시청방면" } }).toward, "시청 방면");
  assert.equal(S.wayOf({ type: "BUS", stops: ["가", "나"], last: "종점" }).toward, "종점 방면");
});

test("실시간 열차: 가는 방향이고 내릴 역까지 가는 것만", () => {
  const s = step("서울2호선", "1002", ["충정로(2호선)", "시청(2호선)"]);
  const got = S.trainsFor(s, { line: lines["1002"], rows: [
    row({ trainLineNm: "성수행 - 아현방면", bstatnNm: "성수", barvlDt: "180", arvlMsg3: "을지로입구" }),
    row({ trainLineNm: "성수행 - 시청방면", bstatnNm: "성수", barvlDt: "410", arvlMsg3: "합정", recptnDt: "2026-12-30 15:40:20" }),
    row({ trainLineNm: "성수행 - 시청방면", bstatnNm: "성수", barvlDt: "90", arvlMsg3: "아현", arvlCd: "5" }),
    row({ trainLineNm: "성수행 - 시청방면", bstatnNm: "성수", arvlMsg3: "충정로", arvlCd: "2" }),
  ] }, { now: NOW });
  assert.deepEqual(got.map((t) => [t.sec, t.prev, t.dest]), [[90, 1, "성수"], [400, 5, "성수"]]);
  // 성수를 지나 강남까지도 순환 열차는 계속 돎, 성수종착은 아님
  const far = step("서울2호선", "1002", ["충정로(2호선)", "시청(2호선)", "성수", "강남(2호선)"]); far.points = [at("1002", "충정로"), at("1002", "시청"), at("1002", "성수"), at("1002", "강남")];
  far.stops = ["충정로(2호선)", "시청(2호선)", ...lines["1002"].stations.slice(27).map((x) => x[0]).filter((n) => !/용답|신답|용두|신설동/.test(n)).reverse(), "강남(2호선)"];
  const f = (b) => S.trainsFor(far, { line: lines["1002"], rows: [row({ trainLineNm: "성수행 - 시청방면", bstatnNm: b, barvlDt: "90", arvlMsg3: "아현" })] }, { now: NOW }).length;
  assert.equal(f("성수"), 1);
  assert.equal(f("성수종착"), 0);
});

test("실시간 열차: 갈래가 다른 행선지는 빼고, 초가 없으면 있는 역에서 어림, 오래된 것은 뺌", () => {
  const s = step("서울1호선", "1001", ["신도림(1호선)", "구로", "가산디지털단지(1호선)"]), L = { line: lines["1001"] };
  const get = (rows, o = {}) => S.trainsFor(s, { ...L, rows }, { now: NOW, ...o });
  const got = get([
    row({ trainLineNm: "인천행 - 구로방면", bstatnNm: "인천", arvlMsg3: "영등포" }),
    row({ trainLineNm: "서동탄행 - 구로방면", bstatnNm: "서동탄", arvlMsg3: "신길" }),
    row({ trainLineNm: "서동탄행 - 구로방면", bstatnNm: "서동탄", arvlMsg3: "노량진", recptnDt: "2026-12-30 15:20:00" }),
    row({ trainLineNm: "용산행 - 영등포방면", bstatnNm: "용산", arvlMsg3: "개봉" }),
  ]);
  assert.equal(got.length, 1);
  assert.equal(got[0].guess, true);
  assert.equal(got[0].prev, 2);
  assert.ok(got[0].sec > 150 && got[0].sec < 420, String(got[0].sec));
});

test("실시간 급행: 역 시간표에 내릴 역에 서는 같은 행선지 급행이 있을 때만", () => {
  const s = step("서울1호선", "1001", ["신도림(1호선)", "구로", "가산디지털단지(1호선)"]), [a, b, z] = s.stopIds, end = "END";
  const rows = [row({ trainLineNm: "신창행 - 구로방면 (급행)", bstatnNm: "신창", btrainSttus: "급행", arvlMsg3: "영등포" }), row({ trainLineNm: "춘천행 - 구로방면 (ITX)", bstatnNm: "신창", btrainSttus: "ITX", arvlMsg3: "영등포" })];
  const names = { ...sub.names, [end]: "신창(순천향대)" };
  const get = (seq) => S.trainsFor(s, { line: lines["1001"], rows }, { now: NOW, nowSec: 56430, names, deps: [[56500, seq]] }).length;
  assert.equal(get([a, z, end]), 1);
  assert.equal(get([a, end]), 0);
  assert.equal(get([a, b, z, end]), 0);   // 완행
});

test("출구: 역으로 걷는 길은 가까운 출구까지, 나올 때도 몇 번 출구인지", async () => {
  const s = step("서울2호선", "1002", ["충정로(2호선)", "시청(2호선)"]), from = { lat: 37.5625, lng: 126.9668, name: "집" }, to = { lat: 37.5663, lng: 126.9779, name: "서울광장" };
  const r = { totalTime: 2000, totalDistance: 3000, steps: W.addWalks([s], from, to) }, before = r.steps.reduce((x, q) => x + q.time, 0);
  const find = async (a, b) => ({ pts: [a, b], gaps: [], m: Math.round(G.dist(a, b) * 1.2), sec: 1 });
  assert.equal(await W.walkSteps(r, "", find), true);
  const [w, , e] = r.steps;
  assert.match(w.exitIn, /^\d+$/); assert.equal(w.exitOut, null);
  assert.match(e.exitOut, /^\d+$/);
  assert.match(S.exitText(w), /번 출구로 들어가세요$/);
  assert.match(S.exitText(e), /번 출구로 나가세요$/);
  assert.equal(r.totalTime - 2000, r.steps.reduce((x, q) => x + q.time, 0) - before);
  assert.equal(w.time, Math.round(w.distance / G.SPEED.walk));
  // 길을 못 찾으면 예전처럼
  const r2 = { totalTime: 2000, steps: W.addWalks([step("서울2호선", "1002", ["충정로(2호선)", "시청(2호선)"])], from, to) };
  await W.walkSteps(r2, "", async () => null);
  assert.equal(r2.steps[0].straight, true);
});

test("걷는 방향: 처음 방향과 꺾는 곳, 자잘한 꺾임은 묶음", () => {
  const d = 1 / 111000, x = 1 / (111000 * Math.cos((37.5 * Math.PI) / 180)), P = (n, e) => [37.5 + n * d, 127 + e * x];
  const g = S.walkGuide([P(0, 0), P(100, 0), P(103, 4), P(103, 80), P(40, 80)]);
  assert.deepEqual(g.map((s) => [s.turn, s.dir]), [[null, "북쪽"], ["오른쪽", "동쪽"], ["오른쪽", "남쪽"]]);
  assert.equal(S.guideText(g[0], (m) => Math.round(m / 10) * 10 + "m"), "북쪽으로 110m".replace("110", String(Math.round(g[0].m / 10) * 10)));
  assert.match(S.guideText(g[1], (m) => m + "m"), /^오른쪽으로 꺾어 \d+m \(동쪽\)$/);
  assert.deepEqual(S.walkGuide([P(0, 0), P(5, 0)]), []);
  // 촘촘한 점(10m)으로 된 길도 모퉁이에서 꺾음, 바로 되꺾는 어긋남은 넘김 (앱 SubRideTest 와 같음)
  const near = S.walkGuide([P(0, 0), P(100, 0), ...[1, 2, 3, 4, 5, 6].map((i) => P(100, i * 10)), P(100, 80)]);
  assert.deepEqual(near.map((s) => [s.turn, s.m]), [[null, 100], ["오른쪽", 80]]);
  assert.equal(S.walkGuide([P(0, 0), P(100, 0), P(100, 8), P(200, 8)]).length, 1);
});
