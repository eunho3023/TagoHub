import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clockKST, dayBefore, meters, railNet, applyTrainFixes, withDelays, setTrainLate, setLates, matesAt, coupledGroups, joinText, dayRuns, lateRows, railPositions, slidePath, coupleTrains, coupledText, hopPath, metroData, metroTrack, metroPositions, metroClock, metroLine, metroLineOf, metroLinesIn, runsOn } from "../site/js/railtrains.js";

const asset = (n) => readFileSync(new URL(`../../../app/src/main/assets/${n}`, import.meta.url), "utf8");
const b36 = (n) => n.toString(36);

// 가 —(10km)— 나 —(10km)— 다 (동쪽으로 일직선)
const STATIONS = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.111", "N3\t다\t\t36.0\t127.222"].join("\n");
const TIMETABLE = ["1201\t\t실적평일\t가@600;나@612;다@624", "101\t\t실적평일\t가@620;다@640", "301\t\t실적토\tS가@700;다@720"].join("\n");

test("한국 시각: 브라우저 시간대와 상관없이 (UTC 2026-12-07 01:30 = 한국 월요일 10:30)", () => {
  assert.deepEqual(clockKST(Date.UTC(2026, 11, 7, 1, 30, 15)), { iso: 1, ymd: "20261207", sec: 10 * 3600 + 30 * 60 + 15, ms: Date.UTC(2026, 11, 7, 1, 30, 15) });
  assert.deepEqual(clockKST(Date.UTC(2026, 11, 6, 15, 0)), { iso: 1, ymd: "20261207", sec: 0, ms: Date.UTC(2026, 11, 6, 15, 0) });   // 일요일 UTC 15시 = 월요일 0시
});

test("한국 시각은 초 아래까지: 같은 초 안에서도 열차 자리가 고르게 나아감 (지도 점 떨림, 2026-12-20)", () => {
  assert.equal(clockKST(Date.UTC(2026, 11, 7, 1, 30, 15, 250)).sec, 10 * 3600 + 30 * 60 + 15.25);
  const net = railNet(TIMETABLE, STATIONS), base = Date.UTC(2026, 11, 7, 1, 30, 0);   // 월 10:30, 101 이 가→다 달리는 중
  const lng = (ms) => railPositions(net, clockKST(base + ms)).find((p) => p.no === "101").lng;
  const step = (lng(500) - lng(0)) * 2;   // 1초에 가는 만큼
  assert.ok(step > 0);
  for (const ms of [250, 750, 1100, 1900]) assert.ok(Math.abs(lng(ms) - lng(0) - step * ms / 1000) < 1e-9, `${ms}ms`);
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
  assert.deepEqual(p.stops.map(([n]) => n), ["가", "다"]);
  assert.equal(p.nextIdx, 1);
  assert.ok(Math.abs(p.lng - 127.111) < 0.001, `가운데쯤 ${p.lng}`);
  assert.ok(Math.abs(p.dir - 90) < 1, `동쪽 ${p.dir}`);
});

test("간선 열차: 수서발 역 이름(S가), 운행 요일, 자정 넘긴 전날 열차", () => {
  const net = railNet(TIMETABLE + "\n1999\t\t실적평일\t가@1430;다@1450", STATIONS);
  assert.equal(net.runs.find((r) => r.no === "301").kind, "KTX");   // SR 통합 (2026-09)
  assert.deepEqual(railPositions(net, { iso: 1, sec: 710 * 60 }).map((p) => p.no), []);
  assert.deepEqual(railPositions(net, { iso: 6, sec: 710 * 60 }).map((p) => p.no), ["301"]);
  assert.deepEqual(railPositions(net, { iso: 2, sec: 0 }).map((p) => p.no), ["1999"]);   // 월요일 출발, 화요일 0시
  assert.deepEqual(railPositions(net, { iso: 1, sec: 0 }).map((p) => p.no), []);         // 일요일 출발편은 없음
  assert.equal(runsOn("금토일", 5), true);
  assert.equal(runsOn("금토일", 1), false);
});

test("임시열차도 같은 날 같은 시각에 달리면 중련으로 한 점", () => {
  const net = railNet("366\tKTX-산천\t실적월화수목금토일\t가@600;나@620\n380\tKTX-산천\t날짜20261231\t가@600;나@620", STATIONS);
  const at = (s) => { const c = clockKST(Date.parse(s + "+09:00")); return coupleTrains(net, railPositions(net, c)).map((p) => [p.no, (p.coupled || []).length]); };
  assert.deepEqual(at("2026-12-31T10:10:00"), [["366", 1]]);
  assert.deepEqual(at("2027-01-07T10:10:00"), [["366", 0]]);
  assert.deepEqual([...matesAt(net, "380")].map(String), ["366"]);
});

test("임시열차: 적힌 날짜에만, 자정을 넘기면 다음 날까지. 날짜를 모르면 안 그림", () => {
  const net = railNet("4007\tKTX\t날짜20261231,20270102\t가@1430;다@1450\t1430;1450", STATIONS);
  const at = (s) => railPositions(net, clockKST(Date.parse(s + "+09:00"))).map((p) => p.no);
  assert.deepEqual(at("2026-12-31T23:55:00"), ["4007"]);
  assert.deepEqual(at("2027-01-01T00:05:00"), ["4007"]);     // 해가 바뀐 뒤 (어제 떠난 것)
  assert.deepEqual(at("2027-01-01T23:55:00"), []);
  assert.deepEqual(at("2027-01-07T23:55:00"), []);           // 같은 목요일이어도 다른 날
  assert.deepEqual(at("2027-01-02T23:55:00"), ["4007"]);
  assert.equal(runsOn("날짜20261231", 4), false);
  assert.equal(runsOn("날짜20261231", { iso: 4, ymd: "20261231" }), true);
  assert.deepEqual(dayBefore({ iso: 1, ymd: "20270301" }), { iso: 7, ymd: "20270228" });
  assert.equal(dayBefore(1), 7);
});

test("간선 열차: 앱 시간표 파일로 평일 낮에 KTX·무궁화호를 포함해 100편 넘게", () => {
  const net = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"));
  const ps = railPositions(net, { iso: 1, sec: 12 * 3600 });
  assert.ok(ps.length >= 100, `${ps.length}`);
  assert.ok(ps.filter((p) => p.kind.startsWith("KTX")).length >= 20);
  assert.ok(ps.filter((p) => p.kind.includes("무궁화")).length >= 5);
  for (const p of ps) assert.ok(p.lat > 33 && p.lat < 39 && p.lng > 125 && p.lng < 130, `${p.no} ${p.lat},${p.lng}`);
  assert.ok(hopPath(net, "서울", "대전").length >= 3);
  // 종류를 모르는 열차("열차 1521")가 없고, 다음 3주 시간표에 없는 임시열차는 지도에 안 그림
  assert.ok(!net.runs.some((r) => r.kind === "열차"), net.runs.filter((r) => r.kind === "열차").map((r) => r.no).join(" "));
  assert.ok(net.runs.some((r) => r.kind === "임시열차"));
  for (const iso of [1, 6, 7]) for (let h = 5; h < 24; h += 2) assert.ok(!railPositions(net, { iso, sec: h * 3600 }).some((p) => p.kind === "임시열차"));
  // 카드용 정차역 목록: 다음 역 차례가 그 열차 정차역 안
  for (const p of ps) { assert.equal(p.stops[p.nextIdx][0], p.next); assert.ok(p.nextIdx >= 1); }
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

test("도시철도: 역 사이 선로 모양을 따라 (거꾸로 가도), 앱 파일은 거의 모든 구간에 모양", () => {
  // 가역→나역 사이가 북쪽으로 휜 선로: 가운데쯤이면 직선(35.0)보다 북쪽
  const d = metroData(METRO, "DG:1\t01\t02\t35.0,128.0;35.003,128.005;35.0,128.01\n");
  const [p] = metroPositions(d, { iso: 1, sec: noon + 60 });
  assert.ok(p.lat > 35.002, "선로 위: " + p.lat);
  const back = metroTrack(d, "DG:1", d.stations.get("DG:1:02"), d.stations.get("DG:1:01"));
  assert.deepEqual(back[0], [35.0, 128.01]);
  const real = metroData(asset("metro_trains.tsv"), asset("metro_paths.tsv"));
  assert.ok(real.tracks.size >= 140, "선로 모양 " + real.tracks.size);
});

test("도시철도: 앱 파일로 노선마다 평일 낮 열차, 역 화면의 역에서 노선 찾기, 노선 화면 모양", () => {
  const d = metroData(asset("metro_trains.tsv"));
  assert.deepEqual([...d.lines.keys()].sort(), ["BG:B1", "BS:1", "BS:2", "BS:3", "BS:4", "DG:1", "DG:2", "DG:3", "DJ:1", "GJ:1", "YS:Y1"]);
  const ps = metroPositions(d, { iso: 1, sec: noon });
  for (const k of d.lines.keys()) assert.ok(ps.filter((p) => p.key === k).length >= 3, k);
  assert.equal(metroLineOf(d, { id: "MTRDG2xxx", line: "2호선" }), "DG:2");
  assert.equal(metroLineOf(d, { id: "MTRBGB10101", line: "부산김해경전철" }), "BG:B1");
  assert.equal(metroLineOf(d, { id: "MTRYSY1105", line: "양산" }), "YS:Y1");
  assert.equal(metroLineOf(d, { id: "MTRBS1xxx", line: "1호선" }), "BS:1");   // 역별 시간표를 이어 만든 것 (build_busan_trains.py)
  assert.equal(metroLineOf(d, { id: "MTRIC1xxx", line: "1호선" }), null);
  const B = metroLine(d, "BS:1");
  assert.deepEqual([B.name, B.stations.length, B.stations[0][0], B.stations.at(-1)[0]], ["부산 1호선", 40, "다대포해수욕장", "노포"]);
  // 모든 부산 열차: 시각이 거꾸로 가거나 역 사이를 순간이동하지 않음
  // 증산→호포는 4분: 호포에서 시작하는 열차와 섞여 순식간에 닿지 않음
  for (const t of d.trains["8"]) if (t.key === "BS:2") { const i = t.stops.findIndex((s) => s.code === "20240"); if (i >= 0 && t.stops[i + 1]?.code === "20239") assert.ok(t.stops[i + 1].dep - t.stops[i].dep >= 180, t.no); }
  for (const day of ["8", "7", "9"]) for (const t of d.trains[day]) if (t.key.startsWith("BS:")) for (let i = 1; i < t.stops.length; i++) {
    const a = t.stops[i - 1], b = t.stops[i];
    assert.ok(b.arr > a.dep && b.dep >= b.arr, t.key + " " + t.no);
    assert.ok(b.dep - a.dep >= 30 && b.dep - a.dep <= 480, `${t.key} ${t.no} ${a.code}→${b.code} ${b.dep - a.dep}초`);
  }
  const L = metroLine(d, "DG:1");
  assert.ok(L.stations.length >= 30);
  assert.equal(L.edges.length, L.stations.filter((_, i) => i < L.edges.length + 1).length - 1);
  // 이웃 역 사이가 너무 멀지 않음 (차례가 맞고, 좌표가 엉뚱한 역이 없음: 현충로·율하가 40km 떨어져 있었음. 하양 연장 대구한의대병원–부호는 실제로 약 6km)
  for (const [i, j] of L.edges) {
    const a = L.stations[i], b = L.stations[j];
    assert.ok(Math.hypot((a[1] - b[1]) * 111, (a[2] - b[2]) * 90) < 8, `${a[0]}–${b[0]}`);
  }
});

test("간선 열차: 선로 모양(rail_paths)이 있으면 그 길로, 거꾸로 가는 열차는 뒤집어서", () => {
  // 가→다 직통 사이에 북쪽으로 휜 선로
  const paths = "가\t나\t36.0,127.0;36.05,127.055;36.0,127.111";
  const net = railNet(TIMETABLE + "\n102\t\t실적평일\t다@620;가@640", STATIONS, paths);
  const p = hopPath(net, "가", "나");
  assert.equal(p.length, 3);
  assert.deepEqual(p[1], [36.05, 127.055]);
  assert.deepEqual(hopPath(net, "나", "가")[0], [36.0, 127.111]);
  // 가→다 는 나를 거쳐 가고, 가–나 구간은 선로 모양, 나–다 는 직선
  const via = hopPath(net, "가", "다");
  assert.deepEqual(via.map((q) => q[0]), [36.0, 36.05, 36.0, 36.0]);
});

test("간선 열차: 수서발(S 역) 열차는 KTX (SR 통합), 판교 두 역은 따로", () => {
  const net = railNet(TIMETABLE, STATIONS);
  assert.equal(net.runs.find((r) => r.no === "301").kind, "KTX");
  const real = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"));
  const g = real.coords.get("판교(경기)"), c = real.coords.get("판교(충남)");
  assert.ok(g && c && g[0] > 37 && c[0] < 36.5, `${g} ${c}`);
  assert.ok(!real.runs.some((r) => r.kind === "SRT"));
});

test("간선 열차: 앱 선로 모양 파일 — 양 끝이 역 근처 선로 위(역 건물 자리 아님), 지금 달리는 열차 대부분이 선로 모양 위", () => {
  const net = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"), asset("rail_paths.tsv"));
  assert.ok(net.tracks.size >= 300, `${net.tracks.size}`);
  // 역 좌표(국토교통부)는 역 건물이라 선로 모양 끝은 역에 붙인 선로 점 (pipeline/build_rail_paths.mjs, 2026-12-08)
  const ends = new Map();
  for (const [k, pts] of net.tracks) {
    const [a, b] = k.replace(/KTX:/g, "").split("\t");
    assert.ok(net.coords.has(a) && net.coords.has(b), k);
    if (k.startsWith("KTX:")) continue;   // KTX 용 모양은 아래에서 따로
    assert.ok(meters(pts[0], net.coords.get(a)) <= 1500, k);
    assert.ok(meters(pts[pts.length - 1], net.coords.get(b)) <= 1500, k);
    for (const [s, p] of [[a, pts[0]], [b, pts[pts.length - 1]]]) { if (!ends.has(s)) ends.set(s, new Set()); ends.get(s).add(p.join()); }
  }
  // 대부분 역은 들어오는 길 끝 = 나가는 길 처음 (역에 설 때 점이 튀지 않음)
  const one = [...ends.values()].filter((x) => x.size === 1).length;
  assert.ok(one / ends.size > 0.85, `${one}/${ends.size}`);
  // 전주역: 역 건물(경도 127.16184)이 아니라 동쪽 선로 위
  const jj = net.tracks.get("익산	전주") || [...net.tracks.get("전주	익산")].reverse();
  assert.ok(jj[jj.length - 1][1] > 127.1619, String(jj[jj.length - 1]));
  const ps = railPositions(net, { iso: 1, sec: 12 * 3600 });
  const onTrack = ps.filter((p) => { const r = net.runs.find((x) => x.no === p.no); return r && r.stops.some(([s], i) => i + 1 < r.stops.length && (net.tracks.has(s + "\t" + r.stops[i + 1][0]) || net.tracks.has(r.stops[i + 1][0] + "\t" + s))); });
  assert.ok(onTrack.length / ps.length > 0.8, `${onTrack.length}/${ps.length}`);
});

test("간선 열차: KTX 는 \"KTX:역\" 선로 모양을 먼저, 다른 열차는 보통 모양", () => {
  const paths = "가\t나\t36.0,127.0;35.95,127.055;36.0,127.111\nKTX:가\tKTX:나\t36.0,127.0;36.05,127.055;36.0,127.111";
  const net = railNet(TIMETABLE + "\n900\t무궁화호\t실적평일\t가@600;나@620", STATIONS, paths);
  assert.deepEqual(hopPath(net, "가", "나", "KTX-산천")[1], [36.05, 127.055]);
  assert.deepEqual(hopPath(net, "나", "가", "KTX")[1], [36.05, 127.055]);
  assert.deepEqual(hopPath(net, "가", "나", "무궁화호")[1], [35.95, 127.055]);
  assert.deepEqual(hopPath(net, "가", "나")[1], [35.95, 127.055]);
});

test("간선 열차: 앱 선로 모양 파일 — 대전·동탄에서 오송으로 가는 KTX 는 고속선으로 와서 역을 지나쳤다 되돌아오지 않음", () => {
  // 오송역에서 가장 가까운 선로는 충북선이라, 예전엔 고속선으로 역을 지나 북쪽 건넘선에서 되돌아와 섰음 (KTX-산천 391, 2026-12-09)
  const net = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"), asset("rail_paths.tsv"));
  const os = net.coords.get("오송");
  for (const from of ["대전", "동탄"]) {
    const p = hopPath(net, from, "오송", "KTX");
    const end = p[p.length - 1];
    assert.ok(meters(end, os) < 300, `${from} ${end}`);
    // 끝 1.5km 안에서 끝 점보다 역을 지나친 쪽으로 200m 넘게 간 점이 없음
    const last = p.filter((q) => meters(q, end) < 1500);
    const beyond = from === "대전" ? Math.max(...last.map((q) => q[0])) - end[0] : end[0] - Math.min(...last.map((q) => q[0]));
    assert.ok(beyond * 111000 < 200, `${from} ${beyond * 111000}m`);
  }
  // 이어 달리는 KTX 391 (동탄→오송→대전): 오송에서 들어온 길 끝 = 나가는 길 처음 근처
  const a = hopPath(net, "동탄", "오송", "KTX"), b = hopPath(net, "오송", "대전", "KTX");
  assert.ok(meters(a[a.length - 1], b[0]) < 60, `${meters(a[a.length - 1], b[0])}`);
});

test("간선 열차: 앱 선로 모양 파일 — 역에 설 때 들어온 길 끝과 나가는 길 처음이 거의 같음 (천안·나주·서대전에서 튀지 않음)", () => {
  // 가장 가까운 선로 점이 끊긴 짧은 선로라 구간마다 다른 점에 붙어 역에서 200~300m 튀었음 (2026-12-09)
  const net = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"), asset("rail_paths.tsv"));
  const jumps = new Map();
  for (const r of net.runs) {
    const s = r.stops;
    for (let i = 1; i + 1 < s.length; i++) {
      const a = hopPath(net, s[i - 1][0], s[i][0], r.kind), b = hopPath(net, s[i][0], s[i + 1][0], r.kind);
      if (meters(a[a.length - 1], b[0]) > 150) jumps.set(s[i][0], (jumps.get(s[i][0]) || 0) + 1);
    }
  }
  for (const st of ["천안", "나주", "서대전", "평택", "조치원", "공주"]) assert.ok(!jumps.has(st), `${st} ${jumps.get(st)}`);
  const total = [...jumps.values()].reduce((x, y) => x + y, 0);
  assert.ok(total <= 200, `${total} ${JSON.stringify([...jumps])}`);
});

test("간선 열차: 다섯째 칸 도착 시각 — 도착~출발 사이는 역에 서 있고, 다음 정차는 도착 시각", () => {
  const net = railNet("1527\tITX-마음\t실적평일\t가@600;나@612;다@624\t600;610;624", STATIONS);
  const at = (m) => railPositions(net, { iso: 1, sec: m * 60 })[0];
  const run = at(605);
  assert.equal(run.stopped, false);
  assert.equal(run.next, "나");
  assert.equal(run.nextMin, 610);   // 도착 시각
  assert.equal(run.sec, 300);
  const stop = at(611);
  assert.equal(stop.stopped, true);
  assert.ok(Math.abs(stop.lng - 127.111) < 0.001, `나역에 서 있음 ${stop.lng}`);
  assert.equal(stop.nextMin, 612);  // 출발 시각
  assert.equal(at(613).stopped, false);
  assert.deepEqual(net.runs[0].stops.map((s) => s[2]), [600, 610, 624]);
  // 다섯째 칸이 없으면 도착 = 출발 (예전 파일)
  assert.deepEqual(railNet("1\t\t실적평일\t가@600;다@640", STATIONS).runs[0].stops.map((s) => s[2]), [600, 640]);
});

test("간선 열차: 최근 2주 평균 지연을 더한 자리, 카드용 계획 시각은 그대로, 두 번 더해도 같음", () => {
  const net = withDelays(railNet(TIMETABLE, STATIONS), { trains: { 1201: { 나: 3, 다: 5 }, 101: { 다: 0 } } });
  withDelays(net, { trains: { 1201: { 나: 3, 다: 5 } } });
  const at = (sec) => railPositions(net, { iso: 1, sec }).find((p) => p.no === "1201");
  // 10:13 — 계획으로는 나를 지났지만 평균 3분 늦어 아직 나 앞
  const p = at(613 * 60);
  assert.equal(p.next, "나");
  assert.deepEqual(p.late, [0, 3, 5]);
  assert.deepEqual(p.plan[1], ["나", 612, 612]);
  assert.deepEqual(p.stops[1], ["나", 615, 615]);
  // 계획 끝(10:24)이 지나도 평균 5분 늦어 10:29 까지 달림
  assert.ok(at(626 * 60));
  assert.equal(at(629 * 60), undefined);
  // 늦지 않는 열차는 자리를 그대로, 지연 0 은 "정시" 표시용으로 남김
  const q = railPositions(net, { iso: 1, sec: 630 * 60 }).find((x) => x.no === "101");
  assert.deepEqual(q.late, [0, 0]);
  assert.deepEqual(q.stops, q.plan);
  // 지연 자료가 없으면 아무것도 바꾸지 않음
  assert.equal(railPositions(withDelays(railNet(TIMETABLE, STATIONS), null), { iso: 1, sec: 613 * 60 }).find((x) => x.no === "1201").late, null);
});

test("간선 열차: 오늘 지연을 직접 고침 (정시·분), 지우면 평균으로, 평균 자료가 늦게 와도 고친 값 유지", () => {
  const net = railNet(TIMETABLE, STATIONS);
  const at = (sec) => railPositions(net, { iso: 1, sec }).find((p) => p.no === "1201");
  assert.equal(setTrainLate(net, "1201", 10), 1);
  let p = at(613 * 60);
  assert.equal(p.lateSrc, "user");
  assert.deepEqual(p.late, [10, 10, 10]);
  assert.deepEqual(p.stops[1], ["나", 622, 622]);
  // 평균 지연 자료가 뒤에 와도 고친 값 그대로
  withDelays(net, { trains: { 1201: { 나: 3, 다: 5 } } });
  assert.deepEqual(at(613 * 60).late, [10, 10, 10]);
  // 정시로
  setTrainLate(net, "1201", 0);
  p = at(613 * 60);
  assert.deepEqual(p.stops, p.plan);
  assert.equal(p.lateSrc, "user");
  // 지우면 평균대로
  setTrainLate(net, "1201", null);
  p = at(613 * 60);
  assert.equal(p.lateSrc, "avg");
  assert.deepEqual(p.late, [0, 3, 5]);
  assert.deepEqual(p.avgLate, [0, 3, 5]);
  assert.equal(setTrainLate(net, "없는열차", 5), 0);
});

test("중련: 같은 구간을 같은 시각에 달리는 두 번호는 점 하나로, 종점을 방면으로", () => {
  const st = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.111", "N3\t다\t\t36.0\t127.222", "N4\t라\t\t36.2\t127.222"].join("\n");
  const tt = ["23\tKTX-산천\t실적평일\t가@600;나@612;다@624", "209\tKTX-산천\t실적평일\t가@600;나@612;라@630", "8\tKTX-산천\t실적평일\t다@700;나@712;가@724", "292\tKTX-산천\t실적평일\t라@690;나@712;가@724"].join("\n");
  const net = railNet(tt, st);
  const at = (m) => coupleTrains(net, railPositions(net, { iso: 1, sec: m * 60 }));
  // 가~나 함께: 점 하나 (작은 번호 자리)
  let ps = at(605);
  assert.equal(ps.length, 1);
  assert.equal(ps[0].no, "23");
  assert.deepEqual(coupledText(ps[0]).line, "중련 운행 · 23 다 방면 + 209 라 방면");
  assert.equal(coupledText(ps[0]).title, "KTX-산천 23·209 중련 · 다·라 방면");
  // 나 뒤로 갈라지면 따로
  assert.equal(at(618).length, 2);
  // 나부터 합쳐져 가로: 같은 종점이면 "나부터 함께"
  assert.equal(at(705).length, 2);
  ps = at(718);
  assert.equal(ps.length, 1);
  assert.equal(coupledText(ps[0]).line, "중련 운행 · 8·292 가 방면 (나부터 함께)");
  assert.equal(coupledText({ ...ps[0], coupled: [] }), null);
});

test("간선 열차: 고른 역부터 지연 고치기 (앞은 평균 그대로, 뒤로 갈수록 줄어듦)", () => {
  const net = withDelays(railNet(TIMETABLE, STATIONS), { trains: { 1201: { 가: 4, 나: 6, 다: 6 } } });
  const at = (sec) => railPositions(net, { iso: 1, sec }).find((p) => p.no === "1201");
  // 다 역부터 정시: 가·나는 평균 4·6분, 다는 0분
  setTrainLate(net, "1201", { 다: 0 });
  let p = at(605 * 60);
  assert.deepEqual(p.late, [4, 6, 0]);
  assert.deepEqual(p.latePts, { 다: 0 });
  assert.deepEqual(p.stops.map((s) => s[2]), [604, 618, 624]);
  // 나부터 2분, 다부터 정시
  setTrainLate(net, "1201", { 나: 2, 다: 0 });
  assert.deepEqual(at(605 * 60).late, [4, 2, 0]);
  // 늦게 출발해서 줄어도 앞 역 출발보다 뒤 역 도착이 앞서지 않음
  setTrainLate(net, "1201", { 가: 20, 나: 0 });
  p = at(621 * 60);
  assert.ok(p.stops[1][2] >= p.stops[0][1]);
});

test("중련: 평균 지연이 달라도 함께 가는 구간은 같은 지연으로 묶여 점 하나 (438·530)", () => {
  const st = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.5", "N3\t다\t\t36.0\t128.0", "N4\t라\t\t36.3\t127.0"].join("\n");
  const tt = ["438\tKTX-산천\t실적평일\t가@600;나@620;다@640", "530\tKTX-산천\t실적평일\t라@580;가@600;나@620;다@640"].join("\n");
  const net = withDelays(railNet(tt, st), { trains: { 438: { 가: 0, 나: 1, 다: 2 }, 530: { 라: 0, 가: 2, 나: 2, 다: 3 } } });
  const ps = coupleTrains(net, railPositions(net, { iso: 1, sec: 610 * 60 }));
  assert.equal(ps.length, 1);
  const r438 = net.runs.find((r) => r.no === "438"), r530 = net.runs.find((r) => r.no === "530");
  assert.deepEqual(r438.late, [2, 2, 3]);
  assert.deepEqual(r530.late, [0, 2, 2, 3]);
  // 평균 배열은 그대로
  assert.deepEqual(r438.avgLate, [0, 1, 2]);
  // 한쪽을 직접 고치면 짝도 그 값 (함께 가는 구간)
  setTrainLate(net, "438", { 가: 0 });
  assert.deepEqual(r530.late.slice(1), [0, 0, 0]);
});

test("고친 기차 시간표를 지도 계획에 씌움 (지연보다 먼저)", () => {
  const net = railNet(TIMETABLE, STATIONS);
  assert.equal(applyTrainFixes(net, { 1201: [["가", null, 630], ["다", 650, null]], 999: [["가", null, 1], ["다", 2, null]] }), 1);
  const r = net.runs.find((x) => x.no === "1201");
  assert.deepEqual(r.stops, [["가", 630, 630], ["다", 650, 650]]);
  assert.equal(railPositions(net, { iso: 1, sec: 640 * 60 }).some((p) => p.no === "1201"), true);
  assert.equal(railPositions(net, { iso: 1, sec: 605 * 60 }).some((p) => p.no === "1201"), false);
});

test("지연을 고친 열차가 지도에서 따라갈 길: 예전 자리에서 새 자리까지 선로 위를 차례로", () => {
  const net = railNet(TIMETABLE, STATIONS), clock = { iso: 1, sec: 632 * 60 };
  const at = () => railPositions(net, clock).find((p) => p.no === "101");
  setTrainLate(net, "101", 5);
  const old = at();
  setTrainLate(net, "101", 0);
  const now = at(), pts = slidePath(net, "101", old, clock);
  assert.ok(now.lng > old.lng && pts.length > 10);
  const lngs = [old.lng - 1e-3, ...pts.map((p) => p[1]), now.lng];
  for (let i = 1; i < lngs.length; i++) assert.ok(lngs[i] > lngs[i - 1], `${i}`);
  assert.deepEqual(slidePath(net, "101", now, clock), []);                       // 안 바뀌면 없음
  assert.deepEqual(slidePath(net, "101", { lat: 38, lng: 128 }, clock), []);     // 엉뚱한 자리면 없음
});

test("중련 시간표: 붙기 전은 열차마다, 함께 가는 구간은 하나, 갈라지면 다시 따로 (2026-12-23)", () => {
  const st = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.111", "N3\t다\t\t36.0\t127.222", "N4\t라\t\t36.2\t127.222"].join("\n");
  const net = railNet(["23\tKTX-산천\t실적평일\t가@600;나@612;다@624", "209\tKTX-산천\t실적평일\t가@600;나@612;라@630", "8\tKTX-산천\t실적평일\t다@700;나@712;가@724", "292\tKTX-산천\t실적평일\t라@690;나@712;가@724"].join("\n"), st);
  const at = (m) => coupleTrains(net, railPositions(net, { iso: 1, sec: m * 60 }))[0];
  const brief = (p) => coupledGroups(p).map((g) => [g.no, g.title, g.rows.map((r) => r.name + ":" + r.time).join(" ")]);
  assert.deepEqual(brief(at(718)), [["8", "8 · 다 출발 → 나에서 연결", "다:dep 나:arr"], ["292", "292 · 라 출발 → 나에서 연결", "라:dep 나:arr"], ["8", "8·292 · 나부터 함께", "나:both 가:arr"]]);
  assert.deepEqual(brief(at(605)), [["23", "23·209 · 가에서 함께 출발", "가:dep 나:arr"], ["23", "23 · 나에서 갈라져 다행", "나:dep 다:arr"], ["209", "209 · 나에서 갈라져 라행", "나:dep 라:arr"]]);
  assert.equal(coupledGroups({ ...at(718), coupled: [] }), null);
  assert.equal(joinText(net.runs.find((r) => r.no === "8")), "중련 · 나~가 292(라→가)와 함께");
  assert.deepEqual([matesAt(net, "8"), matesAt(net, "8", "다"), matesAt(net, 292, "나")], [["292"], [], ["8"]]);
  assert.equal(dayRuns(net, 6).length, 0);
});

test("중련: 실제 시간표에서 KTX-산천 388·398 이 금·토·일 동대구부터 점 하나 (따로 갔음, 2026-12-27)", () => {
  const net = railNet(asset("train_timetable.tsv"), asset("train_stations.tsv"));
  for (const iso of [5, 6, 7]) for (const min of [1300, 1335, 1360, 1390]) {
    const ps = coupleTrains(net, railPositions(net, { iso, sec: min * 60 })).filter((p) => p.no === "388" || p.no === "398");
    assert.deepEqual(ps.map((p) => [p.no, (p.coupled || []).map((c) => c.no).join()]), [["388", "398"]], `${iso}요일 ${min}분`);
  }
});

test("요일 표기가 달라도 함께 다니는 날이면 중련 (매일 366 + 평일 390, 2026-12-24)", () => {
  const st = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.5", "N3\t다\t\t36.0\t128.0", "N4\t라\t\t36.3\t127.0"].join("\n");
  const net = withDelays(railNet(["366\tKTX-산천\t실적월화수목금토일\t가@600;나@620;다@640", "390\tKTX-산천\t실적평일\t라@580;가@600;나@620;다@640", "392\tKTX-산천\t실적토\t라@570;가@600;나@620;다@640", "394\tKTX-산천\t실적일\t가@600;나@620;다@640"].join("\n"), st), { trains: { 366: { 가: 0, 나: 0, 다: 0 }, 390: { 라: 0, 가: 4, 나: 4, 다: 4 } } });
  const at = (iso) => coupleTrains(net, railPositions(net, { iso, sec: 615 * 60 })).map((p) => [p.no, ...(p.coupled || []).map((c) => c.no)]);
  assert.deepEqual([at(3), at(6), at(7)], [[["366", "390"]], [["366", "392"]], [["366", "394"]]]);
  const run = net.runs.find((r) => r.no === "366");
  assert.match(joinText(run, 3), /390/);
  assert.doesNotMatch(joinText(run, 3), /392|394/);
  assert.deepEqual(matesAt(net, "392"), ["366"]);   // 토요일만 다니는 392 와 평일만 다니는 390 은 짝이 아님
});

test("고친 지연을 되돌리면 짝 열차에 옮겨 간 값도 없어짐", () => {
  const st = ["N1\t가\t\t36.0\t127.0", "N2\t나\t\t36.0\t127.5", "N3\t다\t\t36.0\t128.0", "N4\t라\t\t36.3\t127.0"].join("\n");
  const net = withDelays(railNet(["438\tKTX-산천\t실적평일\t가@600;나@620;다@640", "530\tKTX-산천\t실적평일\t라@580;가@600;나@620;다@640"].join("\n"), st), { trains: { 438: { 가: 0, 나: 1, 다: 2 }, 530: { 라: 0, 가: 2, 나: 2, 다: 3 } } });
  const late = (no) => net.runs.find((r) => r.no === no).late;
  setLates(net, { 438: { 가: 9 } });
  assert.deepEqual([late("438"), late("530")], [[9, 9, 9], [0, 9, 9, 9]]);
  setLates(net, {});
  assert.deepEqual([late("438"), late("530")], [[2, 2, 3], [0, 2, 2, 3]]);
});

test("열차 지연 고치기 목록: 지금 달리는 열차 먼저, 번호·역 이름으로 찾기", () => {
  const net = railNet(TIMETABLE, STATIONS), clock = { iso: 1, sec: 605 * 60 };
  const run = lateRows(net, clock), all = lateRows(net, clock, { all: true });
  assert.ok(run.length && run.every((x) => x.state === "run") && all.length >= run.length);
  assert.ok(lateRows(net, clock, { q: "1201" }).every((x) => x.r.no === "1201"));
  assert.ok(lateRows(net, clock, { q: "나역" }).length);
  assert.equal(lateRows(net, clock, { q: "없는역이름" }).length, 0);
});

test("도시철도: 토요일 시각표가 없는 대전 1호선·김해경전철도 토요일에 열차가 있고, 시간표를 받은 때를 알림", async () => {
  const { madeText } = await import("../site/js/railtrains.js");
  const d = metroData(asset("metro_trains.tsv"));
  const at = (iso) => metroPositions(d, { iso, sec: noon });
  for (const k of d.lines.keys()) for (const iso of [1, 6, 7]) assert.ok(at(iso).filter((p) => p.key === k).length >= 3, `${k} 요일 ${iso}`);
  for (const k of d.lines.keys()) assert.match(madeText(d, k), /^20\d\d년 \d{1,2}월에 받은 시간표예요$/, k);
  assert.equal(madeText(metroData(METRO), "DG:1"), "");
});
