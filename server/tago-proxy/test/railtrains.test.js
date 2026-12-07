import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clockKST, railNet, railPositions, hopPath, metroData, metroPositions, metroClock, metroLine, metroLineOf, metroLinesIn, runsOn } from "../site/js/railtrains.js";

const asset = (n) => readFileSync(new URL(`../../../app/src/main/assets/${n}`, import.meta.url), "utf8");
const b36 = (n) => n.toString(36);

// 가 —(10km)— 나 —(10km)— 다 (동쪽으로 일직선)
const STATIONS = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.111", "N3\t다\t\t36.0\t127.222"].join("\n");
const TIMETABLE = ["1201\t\t실적평일\t가@600;나@612;다@624", "101\t\t실적평일\t가@620;다@640", "301\t\t실적토\tS가@700;다@720"].join("\n");

test("한국 시각: 브라우저 시간대와 상관없이 (UTC 2026-12-07 01:30 = 한국 월요일 10:30)", () => {
  assert.deepEqual(clockKST(Date.UTC(2026, 11, 7, 1, 30, 15)), { iso: 1, sec: 10 * 3600 + 30 * 60 + 15 });
  assert.deepEqual(clockKST(Date.UTC(2026, 11, 6, 15, 0)), { iso: 1, sec: 0 });   // 일요일 UTC 15시 = 월요일 0시
});

test("간선 열차: 직통 구간은 사이 역을 거쳐 가고, 시각 비율만큼 간 자리", () => {
  const net = railNet(TIMETABLE, STATIONS);
  assert.equal(hopPath(net, "가", "다").length, 3);
  const ps = railPositions(net, { iso: 1, sec: 630 * 60 });
  assert.deepEqual(ps.map((p) => p.no), ["101"]);
  const p = ps[0];
  assert.equal(p.kind, "열차");
  assert.equal(p.dest, "다");
  assert.equal(p.next, "다");
  assert.equal(p.sec, 600);
  assert.ok(Math.abs(p.lng - 127.111) < 0.001, `가운데쯤 ${p.lng}`);
  assert.ok(Math.abs(p.dir - 90) < 1, `동쪽 ${p.dir}`);
});

test("간선 열차: SRT 역 이름(S가), 운행 요일, 자정 넘긴 전날 열차", () => {
  const net = railNet(TIMETABLE + "\n1999\t\t실적평일\t가@1430;다@1450", STATIONS);
  assert.equal(net.runs.find((r) => r.no === "301").kind, "SRT");
  assert.deepEqual(railPositions(net, { iso: 1, sec: 710 * 60 }).map((p) => p.no), []);
  assert.deepEqual(railPositions(net, { iso: 6, sec: 710 * 60 }).map((p) => p.no), ["301"]);
  assert.deepEqual(railPositions(net, { iso: 2, sec: 0 }).map((p) => p.no), ["1999"]);   // 월요일 출발, 화요일 0시
  assert.deepEqual(railPositions(net, { iso: 1, sec: 0 }).map((p) => p.no), []);         // 일요일 출발편은 없음
  assert.equal(runsOn("금토일", 5), true);
  assert.equal(runsOn("금토일", 1), false);
});

test("간선 열차: 앱 시간표 파일로 평일 낮에 KTX·SRT 를 포함해 100편 넘게", () => {
  const net = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"));
  const ps = railPositions(net, { iso: 1, sec: 12 * 3600 });
  assert.ok(ps.length >= 100, `${ps.length}`);
  assert.ok(ps.filter((p) => p.kind === "KTX").length >= 20);
  assert.ok(ps.filter((p) => p.kind === "SRT").length >= 5);
  for (const p of ps) assert.ok(p.lat > 33 && p.lat < 39 && p.lng > 125 && p.lng < 130, `${p.no} ${p.lat},${p.lng}`);
  assert.ok(hopPath(net, "서울", "대전").length >= 3);
});

const noon = 12 * 3600;
const METRO = [
  "P\tDG\t1\t1호선\t01\t가역\t35.0\t128.0",
  "P\tDG\t1\t1호선\t02\t나역\t35.0\t128.01",
  "P\tDG\t1\t1호선\t03\t다역\t35.0\t128.02",
  `T\tDG\t1\t8\t1001\t01@${b36(noon)}@${b36(noon)};02@${b36(noon + 120)}@${b36(noon + 150)};03@${b36(noon + 300)}@${b36(noon + 300)}`,
].join("\n");

test("도시철도: 역 사이·역 정차·운행 전후, 새벽은 전날 운행", () => {
  const d = metroData(METRO);
  const [p] = metroPositions(d, { iso: 1, sec: noon + 60 });
  assert.equal(p.stopped, false);
  assert.equal(p.from.name, "가역");
  assert.equal(p.to.name, "나역");
  assert.ok(Math.abs(p.lng - 128.005) < 1e-9);
  assert.equal(p.sec, 60);
  assert.equal(p.dest, "다역");
  assert.equal(metroPositions(d, { iso: 1, sec: noon + 130 })[0].stopped, true);
  assert.equal(metroPositions(d, { iso: 1, sec: noon - 1 }).length, 0);
  assert.equal(metroPositions(d, { iso: 6, sec: noon + 60 }).length, 0);                 // 토요일 시각표엔 없음
  assert.equal(metroPositions(d, { iso: 1, sec: noon + 60 }, new Set(["DJ:1"])).length, 0);
  assert.deepEqual(metroClock({ iso: 7, sec: 30 * 60 }), { day: "7", sec: 86400 + 30 * 60 });   // 일요일 0:30 = 토요일 운행
  assert.equal(d.lines.get("DG:1").name, "대구 1호선");
  assert.deepEqual([...metroLinesIn(d, { s: 34.9, w: 127.9, n: 35.1, e: 128.1 })], ["DG:1"]);
});

test("도시철도: 앱 파일로 노선마다 평일 낮 열차, 역 화면의 역에서 노선 찾기, 노선 화면 모양", () => {
  const d = metroData(asset("metro_trains.tsv"));
  assert.deepEqual([...d.lines.keys()].sort(), ["BG:B1", "DG:1", "DG:2", "DG:3", "DJ:1", "GJ:1"]);
  const ps = metroPositions(d, { iso: 1, sec: noon });
  for (const k of d.lines.keys()) assert.ok(ps.filter((p) => p.key === k).length >= 3, k);
  assert.equal(metroLineOf(d, { id: "MTRDG2xxx", line: "2호선" }), "DG:2");
  assert.equal(metroLineOf(d, { id: "MTRBGB10101", line: "부산김해경전철" }), "BG:B1");
  assert.equal(metroLineOf(d, { id: "MTRBS1xxx", line: "1호선" }), null);   // 부산교통공사는 시각표 없음
  const L = metroLine(d, "DG:1");
  assert.ok(L.stations.length >= 30);
  assert.equal(L.edges.length, L.stations.filter((_, i) => i < L.edges.length + 1).length - 1);
  // 이웃 역 사이가 너무 멀지 않음 (차례가 맞고, 좌표가 엉뚱한 역이 없음: 현충로·율하가 40km 떨어져 있었음. 하양 연장 대구한의대병원–부호는 실제로 약 6km)
  for (const [i, j] of L.edges) {
    const a = L.stations[i], b = L.stations[j];
    assert.ok(Math.hypot((a[1] - b[1]) * 111, (a[2] - b[2]) * 90) < 8, `${a[0]}–${b[0]}`);
  }
});
