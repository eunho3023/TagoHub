// 도착 예측 점검(tools/arrival_check.mjs)의 계산: 버스 짝짓기, 실제 도착 시각, 오차, 판정
import test from "node:test";
import assert from "node:assert/strict";
import { matchBuses, passTime, settle, stats, judge, placeGap, bandOf, results, breakdown, MiniDom } from "../tools/arrival_check.mjs";

test("도착 줄과 버스 짝짓기: 남은 정류장 수가 가장 비슷한 버스, 한 버스는 한 번만", () => {
  const buses = [{ v: "가", idx: 7 }, { v: "나", idx: 4 }, { v: "기점", idx: 0 }, { v: "지난", idx: 12 }];
  const m = matchBuses([{ arrSeconds: 600, prevStops: 6 }, { arrSeconds: 200, prevStops: 2 }], buses, 10);
  assert.deepEqual(m.map((x) => x.bus?.v), ["가", "나"]);
  // 위치에 없는 버스는 짝이 없음: 버스가 절반 넘게 더 와 있거나(15정류장 전) 2정류장 이상 뒤에 있음(1정류장 전)
  assert.equal(matchBuses([{ arrSeconds: 700, prevStops: 15 }], buses, 10)[0].bus, null);
  assert.equal(matchBuses([{ arrSeconds: 70, prevStops: 1 }], buses, 10)[0].bus, null);
  // 도착 정보가 위치보다 늦는 곳(천안): 13정류장 전이라는데 위치로는 7정류장 전
  assert.equal(matchBuses([{ arrSeconds: 900, prevStops: 13 }], [{ v: "다", idx: 23 }], 30)[0].bus.v, "다");
  // 남은 정류장 수를 모르면 가까운 순서대로
  assert.deepEqual(matchBuses([{ arrSeconds: 100, prevStops: null }, { arrSeconds: 500, prevStops: null }], buses, 10).map((x) => x.bus.v), ["가", "나"]);
});

test("실제 도착 시각: 두 확인 사이 가운데, 건너뛰면 정류장 수로 나눔", () => {
  assert.equal(passTime([[0, 8], [40000, 9], [80000, 10]], 10, 0).at, 60000);
  assert.equal(passTime([[0, 8], [40000, 10]], 10, 0).at, 30000);
  // 오래 못 본 사이에 지나감, 뒤로 돌아감(다음 운행), 아직 앞에 있음
  assert.equal(passTime([[0, 9], [200000, 10]], 10, 0).lost, true);
  assert.equal(passTime([[0, 8], [40000, 2]], 10, 0).lost, true);
  assert.equal(passTime([[0, 8], [40000, 9]], 10, 0).still, 40000);
  // 예측보다 앞선 자취는 안 봄
  assert.equal(passTime([[0, 9], [40000, 10], [80000, 11]], 10, 50000).still, 80000);
});

test("예측 오차: 늦게 오면 +, 끝나기 직전 예측은 세지 않음, 끝까지 안 온 버스는 적어도 그만큼 늦음", () => {
  const track = [[0, 8], [40000, 9], [80000, 10]];
  assert.deepEqual(settle({ at: 0, sec: 90, target: 10 }, track, 600000), { state: "ok", errSec: -30, took: 60 });
  assert.equal(settle({ at: 0, sec: 400, target: 10 }, track, 600000).state, "early");
  const stuck = Array.from({ length: 16 }, (_, i) => [i * 40000, 8]);
  assert.deepEqual(settle({ at: 0, sec: 120, target: 10 }, stuck, 600000), { state: "ok", errSec: 480, took: null, atLeast: true });
  // 중간에 자료에서 사라진 버스는 모름
  assert.equal(settle({ at: 0, sec: 120, target: 10 }, stuck.slice(0, 4), 600000).state, "lost");
});

test("집계", () => {
  const s = stats([10, -50, 100, 200, -130]);
  assert.deepEqual([s.n, s.med, s.bias, s.in1, s.in2, s.in3, s.late, s.early], [5, 100, 10, 40, 60, 80, 20, 20]);
  assert.equal(stats([]).med, null);
  assert.deepEqual([bandOf(60), bandOf(180), bandOf(900), bandOf(30)], [0, 1, 2, -1]);
});

test("노선마다·시간대마다: 잰 수가 적은 노선은 빼고 안 맞는 노선 먼저, 시각은 한국 시각", () => {
  const at = Date.parse("2026-12-31T07:50:00+09:00"), x = (no, err, o = {}) => ({ place: "전주", no, at, err, ...o });
  const b = breakdown([x("101", 30), x("101", 60), x("101", 90), x("200", 300), x("200", 10), x("200", 400), x("9", 999), x("101", 500, { at: at + 1200000 })]);
  assert.deepEqual(b.routes.map(([n, s]) => [n, s.n, s.in2]), [["전주 200", 3, 33], ["전주 101", 4, 75]]);
  assert.deepEqual(b.hours.map(([n, s]) => [n, s.n]), [["07시", 7], ["08시", 1]]);
});

const place = (o = {}) => ({ name: "곳", n: 5, in2: 80, lost: 0, noBus: 0, asked: 50, posFail: 0, posAsk: 50, ...o });
const seventeen = (k, o) => Array.from({ length: 17 }, (_, i) => place(i < k ? o : {}));

test("지역마다 잰 것으로 칠지: 잰 수, 위치 못 받음, 버스 없음, 놓침, 고르지 못함", () => {
  assert.equal(placeGap(place()), null);
  assert.match(placeGap(place({ n: 2 })), /잰 수 2개/);
  assert.match(placeGap(place({ posFail: 30 })), /위치를 못 받음 60%/);
  assert.match(placeGap(place({ noBus: 30 })), /버스 없음 60%/);
  assert.match(placeGap(place({ lost: 6 })), /놓침 55%/);
  assert.equal(placeGap({ name: "곳", why: "정류장 없음" }), "정류장 없음");
});

test("전체 판정: 몇 지역만 재고는 통과하지 못함 (판단 불가)", () => {
  const all = { n: 85, in2: 80 };
  assert.deepEqual(judge(seventeen(0), all), { state: "ok", why: [], done: 17, need: 12, avg: 80 });
  assert.equal(judge(seventeen(5, { n: 1 }), all).state, "ok");
  // 서울 한 곳에서만 많이 재도, 정류장을 못 고른 지역이 많아도 판단 불가
  assert.equal(judge(seventeen(6, { n: 1 }), all).state, "unknown");
  assert.equal(judge([place({ n: 200 }), ...Array.from({ length: 16 }, () => ({ name: "곳", why: "오는 버스 없음" }))], { n: 200, in2: 95 }).state, "unknown");
  assert.equal(judge(seventeen(0), { n: 40, in2: 90 }).state, "unknown");
  assert.equal(judge([], { n: 0, in2: null }).state, "unknown");
  // 지역마다는 괜찮아도 전국으로 많이 놓치면 판단 불가
  for (const o of [{ posFail: 20 }, { noBus: 20 }, { lost: 3 }]) assert.equal(judge(seventeen(17, o), all).state, "unknown", JSON.stringify(o));
  // 자료가 모자라면 많이 틀려도 "안 맞음" 이라고 하지 않음
  assert.equal(judge(seventeen(6, { n: 1 }), { n: 85, in2: 20 }).state, "unknown");
});

test("전체 판정: 충분히 쟀는데 안 맞으면 실패, 버스 많은 지역이 가리지 못함", () => {
  assert.equal(judge(seventeen(0), { n: 85, in2: 69 }).state, "bad");
  const v = judge(seventeen(9, { in2: 40 }), { n: 300, in2: 85 });
  assert.deepEqual([v.state, v.avg, v.why.length], ["bad", 59, 1]);
});

test("같은 버스는 남은 시간 구간마다 한 번만 셈", () => {
  const track = [[0, 8], [40000, 9], [80000, 10]], s = { sec: 100, own: 80, target: 10, no: "1", id: "R", v: "가", prev: 2 };
  const { out } = results({ name: "곳", routes: [{ id: "R", tracks: new Map([["가", track]]) }], samples: [{ ...s, at: 0 }, { ...s, at: 5000, sec: 95 }] }, 900000);
  assert.equal(out.length, 1);
  assert.equal(out[0].err, -40);
  assert.equal(out[0].ownErr, -20);
});

test("브라우저 밖 XML 읽기", () => {
  const d = new MiniDom().parseFromString('<?xml version="1.0"?><r><resultCode>00</resultCode><item><a>1 &amp; 2</a><b/><c><![CDATA[<x>]]></c></item></r>', "text/xml");
  assert.equal(d.querySelector("resultCode").textContent, "00");
  assert.deepEqual(d.getElementsByTagName("item")[0].children.map((c) => [c.tagName, c.textContent]), [["a", "1 & 2"], ["b", ""], ["c", "<x>"]]);
  assert.equal(new MiniDom().parseFromString("<a><b></a>").getElementsByTagName("parsererror").length, 1);
});
