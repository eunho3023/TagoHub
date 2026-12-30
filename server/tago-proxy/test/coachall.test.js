import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { coachNet, coachesNow, legAt, coachInfo, coachOff, stopName, thin, legLine, endsOf, kindOf } from "../site/js/coachall.js";

const WEEK = ["V\t202503", "M\tNAEK010\t0", "M\tNAEK602\t2", "M\tNAI1\t0", "S\t0\t37.0,127.0\t\t서울경부[서울]", "S\t1\t36.5,127.0\tR\t정안휴게소", "S\t2\t36.0,127.0\t\t전주<고속>[전주]",
  "T\t서울경부-전주<고속>\t0@600@600;1@670@660;2@730@730", "T\t밤차\t0@1430@1430;2@1490@1490"].join("\n");
const net = coachNet(WEEK, "");

test("시간표로 지금 자리: 구간 가운데, 휴게소에 서 있는 동안, 끝난 뒤", () => {
  const at = (m) => coachesNow(net, m).map((b) => [b.i, +b.lat.toFixed(3), b.stopped]);
  assert.deepEqual(at(599), []);
  assert.deepEqual(at(630), [[0, 36.75, false]]);
  assert.deepEqual(at(665), [[0, 36.5, true]]);
  assert.deepEqual(at(700), [[0, 36.25, false]]);
  assert.deepEqual(at(730), []);
});
test("자정을 넘겨 달리는 어제 버스", () => {
  assert.deepEqual(coachesNow(net, 20).map((b) => [b.i, +b.lat.toFixed(3)]), [[1, 36.5]]);
  assert.match(coachInfo(net, 1, 20).lines[1], /약 30분 뒤/);
});
test("화면 밖은 뺌", () => assert.equal(coachesNow(net, 630, { s: 36.0, n: 36.7, w: 126, e: 128 }).length, 0));
test("카드: 이름·시각·어림이라는 말, 쉬는 날 안내", () => {
  const c = coachInfo(net, 0, 630);
  assert.equal(c.title, "서울경부 → 전주");
  assert.equal(c.lines[0], "고속버스 · 10:00 출발 → 약 12:10 도착 (평일 시간표)");
  assert.equal(c.lines[1], "다음 정안휴게소 약 30분 뒤");
  assert.match(c.lines[2], /실시간 위치가 아니라/);
  assert.match(c.lines[2], /예상 위치.*2025년 3월 평일/);
  assert.doesNotMatch(c.lines[2], /쉬는 날/);
  assert.match(coachInfo(net, 0, 630, true).lines[2], /쉬는 날/);
  assert.match(coachInfo(net, 0, 665).lines[1], /정안휴게소 정차 중 · 약 5분 뒤 출발/);
  assert.deepEqual(c.ends, ["NAEK010", "NAEK602"]);
  assert.equal(stopName("전주<시외>[전주]"), "전주");
});
test("쉬는 날은 떠난 날로: 어제 떠나 자정을 넘긴 버스는 어제가 쉬는 날인지 봄", () => {
  const day = (back) => (back ? 7 : 1);   // 어제 일요일, 오늘 월요일
  assert.equal(coachOff(net, 0, 630, day), false);
  assert.equal(coachOff(net, 1, 20, day), true);
  assert.equal(coachOff(net, 0, 760, day), false);   // 막 도착한 오늘 버스를 어제 것으로 보지 않음
});
test("고속·시외: 이름의 표시가 먼저, 두 가지 터미널을 겸하면 모른다고 함", () => {
  assert.equal(kindOf(net, net.trips[0]), "고속");
  const two = coachNet(["M\tNAEK1\t0,1", "M\tNAI1\t0,1", "M\tNAI2\t2", "S\t0\t37,127\t\t가", "S\t1\t36,127\t\t나", "S\t2\t35,127\t\t다", "T\tx\t0@1@1;1@9@9", "T\ty\t0@1@1;2@9@9"].join("\n"), "");
  assert.equal(kindOf(two, two.trips[0]), "");
  assert.equal(kindOf(two, two.trips[1]), "시외");
  assert.match(coachInfo(two, 0, 5).lines[0], /^고속·시외버스/);
});
test("시간이 0인 구간도 멈추지 않음", () => assert.equal(legAt({ s: [0, 1, 2], d: [10, 10, 30], a: [10, 10, 30] }, 20).k, 1));
test("멀리 보면 겹치는 점은 하나", () => assert.equal(thin([{ lat: 36, lng: 127 }, { lat: 36.0001, lng: 127.0001 }, { lat: 37, lng: 127 }], 600).length, 2));

test("실제 파일: 길이 있는 구간, 낮에 전국 2천 대 넘게, 모두 우리나라 안", () => {
  const A = new URL("../../../app/src/main/assets/", import.meta.url), f = (n) => readFileSync(new URL(n, A), "utf8");
  const real = coachNet(f("coach_weekday.tsv"), f("coach_paths.tsv"));
  const keys = new Set(real.trips.flatMap((t) => t.s.slice(1).map((s, i) => t.s[i] + "-" + s)));
  const have = [...keys].filter((k) => real.paths.has(k)).length;
  assert.ok(have / keys.size > 0.97, `길이 있는 구간 ${have}/${keys.size}`);
  // 정류장번호가 바뀐 채 길 파일을 다시 안 만들면 길의 끝이 정류장과 멀어짐
  let far = 0;
  for (const k of real.paths.keys()) { const [a, b] = k.split("-").map(Number), l = legLine(real, a, b), p = real.spots.get(a).at, q = l.pts[0]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.02) far++; }
  assert.ok(far < 20, `정류장과 먼 길 ${far}`);
  const now = coachesNow(real, 14 * 60);
  assert.ok(now.length > 2000, String(now.length));
  assert.ok(now.every((b) => b.lat > 33 && b.lat < 38.7 && b.lng > 125.5 && b.lng < 130));
  assert.ok(real.trips.filter((t) => endsOf(real, t)).length > 16500);
  // 버스가 서는 곳(휴게소 빼고)은 모두 고르는 목록에 있어야 함 (2026-12-27: 976곳이 빠져 있었음)
  const rows = f("coach_terminals.tsv").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t")), ids = new Set(rows.map((r) => r[0]));
  assert.equal(ids.size, rows.length);
  assert.ok(rows.every((r) => /^NA(EK|I|G)/.test(r[0]) && r[1] && r[2]));
  const rest = new Set(f("coach_weekday.tsv").split(/\r?\n/).map((l) => l.split("\t")).filter((r) => r[0] === "S" && r[3] === "R").map((r) => +r[1]));
  const lost = [...real.spots.keys()].filter((n) => !rest.has(n) && !(real.term.get(n) || []).some((id) => ids.has(id)));
  assert.deepEqual(lost, []);
});
test("많은 점 중 누른 곳에서 가장 가까운 점 (14px 안)", async () => {
  const { nearestDot } = await import("../site/js/manydots.js");
  const s = [{ x: 0, y: 0, d: "a" }, { x: 10, y: 0, d: "b" }, { x: 60, y: 0, d: "c" }];
  assert.equal(nearestDot(s, 7, 0), "b");
  assert.equal(nearestDot(s, 40, 0), null);
});
