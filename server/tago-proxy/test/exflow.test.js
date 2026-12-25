import { test } from "node:test";
import assert from "node:assert/strict";
import { exFlowCompact, exFlowGrade } from "../src/proxy.js";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { linkSpeed, splitHalf, neighbourChains, flowSegments, roadGrade, roadTileKey, roadTilesIn, linkSegments, ROAD_BRIDGE, highwayGrade, decodeLinks, townParent, TOWN_T, TOWN_TILES_MAX } = await import("../site/js/exflow.js");

test("고속도로 소통 응답 줄이기: 검지기마다 나쁜 등급(같으면 느린 것), 등급 0 은 뺌, 구간 이름", () => {
  const o = exFlowCompact(JSON.stringify({ code: "SUCCESS", list: [
    { vdsId: "0010VDE00100", grade: "1", speed: "90", conzoneId: "Z1", routeName: "경부선", conzoneName: "구서IC-영락IC", stdDate: "20261208", stdHour: "2035" },
    { vdsId: "0010VDE00100", grade: "2", speed: "50", conzoneId: "Z1", stdDate: "20261208", stdHour: "2035" },
    { vdsId: "0010VDE00200", grade: "0", speed: "0", conzoneId: "Z1", stdDate: "20261208", stdHour: "2035" },
  ] }), Date.UTC(2026, 11, 8, 11, 40));
  assert.deepEqual(o.v, { "0010VDE00100": [2, 50, "Z1"] });
  assert.deepEqual(o.z.Z1, ["경부선", "구서IC-영락IC"]);
  assert.equal(o.t, "202612082035");
  assert.throws(() => exFlowCompact(JSON.stringify({ code: "ERROR", message: "키 오류" })));
});

test("고속도로 소통 선: 반 나눠 앞뒤 등급 색, 같은 등급은 한 선, 기점 방향은 뒤집음, 먼 직선은 안 그림", () => {
  const [a, b] = splitHalf([[37, 127], [37, 127.01], [37, 127.03]]);
  assert.ok(Math.abs(a[a.length - 1][1] - 127.015) < 1e-9);
  assert.deepEqual(a[a.length - 1], b[0]);

  // 0.01° ≈ 890m(직선 허용), 0.02° ≈ 1.8km(모양 없으면 안 그림), 00300→00400 은 15km(이웃 아님)
  const vds = { "0010VDE00100": [37, 127], "0010VDE00200": [37, 127.01], "0010VDE00300": [37, 127.03], "0010VDE00400": [37, 127.2],
    "0010VDS00100": [37.001, 127], "0010VDS00200": [37.001, 127.01] };
  const chains = neighbourChains(vds);
  assert.equal(chains.length, 2);
  const flow = { "0010VDE00100": [1], "0010VDE00200": [1], "0010VDE00300": [3], "0010VDS00100": [2], "0010VDS00200": [2] };
  const box = { s: 36, n: 38, w: 126, e: 128 };
  const shape = { "0010VDE00100>0010VDE00200": [[37, 127], [37.002, 127.005], [37, 127.01]] };
  const segs = flowSegments(vds, chains, flow, box, (x, y) => shape[x + ">" + y] || null);
  const e = segs.filter((x) => !x.back), sb = segs.filter((x) => x.back);
  assert.equal(e.length, 1);            // 00200>00300 은 모양 없고 1.5km 넘어 안 그림
  assert.equal(e[0].grade, 1);
  assert.ok(e[0].pts.some((p) => p[0] === 37.002));   // 반 + 반이 한 선 (도로 모양 점 포함)
  assert.equal(sb.length, 1);           // 기점 방향은 가까워 직선
  assert.equal(sb[0].grade, 2);
  assert.ok(sb[0].pts[0][1] > sb[0].pts[sb[0].pts.length - 1][1]);   // 뒤집혀 동→서
  // 화면 밖이면 없음
  assert.equal(flowSegments(vds, chains, flow, { s: 30, n: 31, w: 120, e: 121 }, () => null).length, 0);
});

test("고속도로 소통 선: 자료 없는 검지기는 4km 안 가장 가까운 검지기 색으로 이어 그림 (남원 언저리 끊김)", async () => {
  const { chainGrades } = await import("../site/js/exflow.js");
  // 0.01° ≈ 890m 간격 검지기 5개: 00200·00300 은 자료 없음, 00500 은 7km 넘게 떨어져 이웃 아님
  const vds = { "0010VDE00100": [37, 127], "0010VDE00200": [37, 127.01], "0010VDE00300": [37, 127.02], "0010VDE00400": [37, 127.03],
    "0010VDE00500": [37, 127.11], "0010VDE00600": [37, 127.12] };
  const chains = neighbourChains(vds);
  const flow = { "0010VDE00100": [1], "0010VDE00400": [2], "0010VDE00600": [3] };
  const g = chainGrades(vds, chains[0], flow);
  assert.equal(g["0010VDE00200"], 1);   // 앞 00100(1)·뒤 00400(2) 중 나은 것
  assert.equal(g["0010VDE00300"], 1);   // 한쪽 서행이 모르는 칸으로 번지지 않음
  assert.equal(g["0010VDE00500"], 3);   // 끊긴 뒤 줄: 00600 (00400 은 7km 넘어 안 씀)
  const segs = flowSegments(vds, chains, flow, { s: 36, n: 38, w: 126, e: 128 }, () => null);
  // 00100~00400 이 비지 않고 1 → 2 두 선으로 이어짐
  const first = segs.filter((x) => x.pts[0][1] < 127.05);
  assert.deepEqual(first.map((x) => x.grade), [1, 2]);
  assert.deepEqual(first[0].pts[first[0].pts.length - 1], first[1].pts[0]);
  // 소통 자료를 아예 못 받았으면 그리지 않음 (전국 회색 X)
  assert.equal(flowSegments(vds, chains, {}, { s: 36, n: 38, w: 126, e: 128 }, () => null).length, 0);
  // 4km 안에 자료가 없는 줄은 회색(등급 0)으로 그림 (익산장수선처럼 검지기가 줄줄이 자료를 안 보내는 곳)
  const gray = flowSegments(vds, chains, { "0010VDE00600": [3] }, { s: 36, n: 38, w: 126, e: 128 }, () => null);
  assert.ok(gray.some((x) => x.grade === 0 && x.pts[0][1] < 127.05));
});

test("고속도로 소통 등급: 속도로 매기고, 차가 몇 대 없으면 정체로 보지 않음 (호남선 서전주IC 밤 3대)", () => {
  const row = (grade, speed, cars, share) => ({ grade: String(grade), speed: String(speed), trafficAmout: String(cars), shareRatio: String(share) });
  assert.equal(exFlowGrade(row(2, 93, 1, 0)), 1);    // 도로공사는 '서행'인데 시속 93km
  assert.equal(exFlowGrade(row(3, 28, 3, 2)), 1);    // 5분에 3대: 한두 대가 느린 것
  assert.equal(exFlowGrade(row(3, 25, 5, 5)), 3);    // 경부선 회덕JC→대전IC: 정체
  assert.equal(exFlowGrade(row(2, 52, 20, 45)), 2);  // 차 많고 점유율 높음: 서행
  assert.equal(exFlowGrade(row(1, 35, 2, 30)), 3);   // 차는 적어도 점유율이 높으면 (서 있는 차) 정체
  assert.equal(exFlowGrade({ grade: "2" }), 2);       // 속도 없으면 도로공사 등급
  assert.equal(exFlowGrade(row(0, 0, 0, 0)), 0);
});

// 국가교통정보센터 링크 속도 (2026-12-18)
const enc = (pts) => {
  let out = "", pla = 0, pln = 0;
  for (const [la, ln] of pts) {
    const a = Math.round(la * 1e5), b = Math.round(ln * 1e5);
    for (let d of [a - pla, b - pln]) {
      let v = d < 0 ? ~(d << 1) : d << 1;
      while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
      out += String.fromCharCode(v + 63);
    }
    pla = a; pln = b;
  }
  return out;
};

test("고속도로 소통(ITS): 링크 속도로 색, 같은 등급 이은 링크는 한 선, 자료 없는 링크는 이웃 등급", async () => {
  const { decodeLinks, linkSegments, speedGrade } = await import("../site/js/exflow.js");
  assert.deepEqual([speedGrade(95), speedGrade(55), speedGrade(12), speedGrade(0), speedGrade(undefined)], [1, 2, 3, 0, 0]);
  const links = decodeLinks({ l: [
    ["1", "A", "B", enc([[37.0, 127.0], [37.01, 127.0]])],
    ["2", "B", "C", enc([[37.01, 127.0], [37.02, 127.0]])],
    ["3", "C", "D", enc([[37.02, 127.0], [37.03, 127.0]])],
    ["4", "D", "E", enc([[37.03, 127.0], [37.04, 127.0]])],
    ["9", "X", "Y", enc([[38.5, 128.5], [38.51, 128.5]])],
  ] });
  assert.equal(links.length, 5);
  const box = { s: 36.5, n: 37.5, w: 126.5, e: 127.5 };
  // 1·2 원활, 3 자료 없음(앞 링크 2 가 원활 → 원활), 4 정체
  const segs = linkSegments(links, { 1: 90, 2: 88, 4: 20 }, box);
  assert.equal(segs.length, 2);
  const green = segs.find((s) => s.grade === 1), red = segs.find((s) => s.grade === 3);
  assert.equal(green.pts.length, 4);
  assert.deepEqual(green.pts[0], [37.0, 127.0]);
  assert.deepEqual(green.pts[3], [37.03, 127.0]);
  assert.equal(red.pts.length, 2);
  // 자료가 아예 없으면 아무것도 안 그림 (전국 회색 없음), 앞뒤 자료도 없는 링크는 안 그림
  assert.deepEqual(linkSegments(links, {}, box), []);
  assert.equal(linkSegments(links, { 1: 90 }, box).length, 1);
});

test("국도·지방도 소통: 등급 기준(40·20), 0.5도 칸 열쇠, 화면에 걸친 칸은 가운데부터·있는 칸만·최대 개수", () => {
  assert.deepEqual([roadGrade(0), roadGrade(45), roadGrade(40), roadGrade(25), roadGrade(19)], [0, 1, 1, 2, 3]);
  assert.equal(roadTileKey(35.82, 127.15), "254_71");
  const box = { s: 35.7, n: 36.1, w: 126.9, e: 127.3 };
  assert.deepEqual(roadTilesIn(box), ["254_71", "253_71", "254_72", "253_72"]);
  assert.deepEqual(roadTilesIn(box, new Set(["253_72", "999_99"])), ["253_72"]);
  assert.equal(roadTilesIn({ s: 34, n: 38, w: 126, e: 130 }).length, 9);
  // 시내 도로: 모양은 0.1도 칸, 속도는 그 칸이 든 0.5도 칸
  assert.deepEqual(roadTilesIn({ s: 35.81, n: 35.89, w: 127.11, e: 127.22 }, null, TOWN_TILES_MAX, TOWN_T).sort(), ["1271_358", "1272_358"]);
  assert.deepEqual([20, 19, 9].map((v) => roadGrade(v, { c: 2 })), [1, 2, 3]);
  assert.equal(townParent("1271_358"), "254_71");
  assert.equal(townParent("1275_360"), "255_72");
  // 등급 기준을 바꿔 칠함: 시속 30 은 고속도로면 정체, 국도면 서행
  const links = [{ id: "1", fn: 1, tn: 2, pts: [[35.8, 127.1], [35.81, 127.1]], s: 35.8, n: 35.81, w: 127.1, e: 127.1 }];
  const all = { s: -90, n: 90, w: -180, e: 180 };
  assert.equal(linkSegments(links, { 1: 30 }, all)[0].grade, 3);
  assert.equal(linkSegments(links, { 1: 30 }, all, roadGrade)[0].grade, 2);
});

test("국도·지방도 빈 링크 잇기: 앞뒤 5링크 안에 자료가 둘 다 있을 때만, 시내 큰길은 30·15 기준", () => {
  const L = (id, fn, tn, x, c = 0) => ({ id, fn, tn, c, pts: [[35, x], [35, x + 0.01]], s: 35, n: 35, w: x, e: x + 0.01 });
  // a(자료) → b·c(없음) → d(자료) → e·f·g·h(없음, 끝)
  const ls = [L("a", 1, 2, 0), L("b", 2, 3, 0.01), L("c", 3, 4, 0.02), L("d", 4, 5, 0.03), L("e", 5, 6, 0.04), L("f", 6, 7, 0.05)];
  const all = { s: -90, n: 90, w: -180, e: 180 };
  const segs = linkSegments(ls, { a: 60, d: 25 }, all, roadGrade, ROAD_BRIDGE);
  // b·c 는 앞(a 원활)·뒤(d 서행)가 다 있어 나은 등급(원활), e·f 는 뒤에 자료가 없어 비움
  assert.deepEqual(segs.map((x) => [x.grade, x.pts.length]), [[1, 4], [2, 2]]);
  assert.equal(roadGrade(35, { c: 1 }), 1);
  assert.equal(roadGrade(35, { c: 0 }), 2);
  assert.equal(roadGrade(12, { c: 1 }), 3);
});

test("고속도로: 국가교통정보센터 속도가 없는 링크는 붙여 둔 도로공사 검지기 등급으로", () => {
  const ls = decodeLinks({ l: [["1", "a", "b", "_p~iF~ps|U_ulLnnqC", "0010VDE00100"], ["2", "c", "d", "_p~iF~ps|U_ulLnnqC", 1]] });
  assert.equal(ls[0].vds, "0010VDE00100");
  assert.equal(ls[0].c, 0);
  assert.equal(ls[1].vds, null);
  assert.equal(ls[1].c, 1);
  const g = highwayGrade({ "0010VDE00100": [3, 25, "Z"] });
  assert.equal(g(90, ls[0]), 1);   // 국가교통정보센터 시속이 먼저
  assert.equal(g(undefined, ls[0]), 3);
  assert.equal(g(undefined, ls[1]), 0);
  assert.equal(highwayGrade(null)(undefined, ls[0]), 0);
  const all = { s: -90, n: 90, w: -180, e: 180 };
  assert.equal(linkSegments([ls[0]], {}, all, g)[0].grade, 3);
});

test("오래된 소통 지우기: 측정 20분 넘으면 뺌, 시각이 없으면 받은 때, 고속도로는 두 자료를 따로", async () => {
  const { flowTime, flowFresh, freshHighway, FLOW_OLD_MS } = await import("../site/js/exflow.js");
  const now = Date.UTC(2026, 11, 22, 0, 30);   // 한국 09:30
  assert.equal(flowTime("202612220930"), now);
  assert.equal(flowTime("20261222093000"), now);
  assert.equal(flowTime(null), null);
  assert.equal(flowFresh("202612220925", now, now), true);
  assert.equal(flowFresh("202612220911", now, now), true);
  assert.equal(flowFresh("202612220910", now, now), false);   // 방금 받았어도 측정이 20분 전이면
  assert.equal(flowFresh(null, now - FLOW_OLD_MS + 1, now), true);
  assert.equal(flowFresh(null, now - FLOW_OLD_MS, now), false);
  assert.equal(flowFresh("925", now, now), false);              // 모양이 바뀌어 못 읽음
  assert.equal(flowFresh("202612222355", now, now), false);     // 미래
  assert.equal(flowFresh("202612220935", now, now), true);      // 시계가 조금 어긋난 것
  const s = { a: 80 }, v = { d: [1, 80, "Z"] };
  assert.deepEqual(freshHighway({ t: "202612220925", s, vt: "202612220925", v }, now, now), { s, v });
  assert.deepEqual(freshHighway({ t: "202612220800", s, vt: "202612220925", v }, now, now), { s: null, v });
  assert.deepEqual(freshHighway({ t: "202612220925", s, vt: "202612220800", v }, now, now), { s, v: null });
  assert.deepEqual(freshHighway({ t: "202612220925", v }, now, now), { s: null, v });   // 도로공사만 온 답
  assert.equal(freshHighway({ t: "202612220800", s, vt: "202612220800", v }, now, now), null);
  assert.equal(freshHighway(null, now, now), null);
});

test("고속도로 소통 줄이기: 측정 시각은 가장 새 줄 것", () => {
  const row = (id, h) => ({ vdsId: id, grade: "1", speed: "90", conzoneId: "Z1", stdDate: "20261222", stdHour: h });
  assert.equal(exFlowCompact(JSON.stringify({ code: "SUCCESS", list: [row("0010VDE00100", "0300"), row("0010VDE00200", "0925"), row("0010VDE00300", "0920")] })).t, "202612220925");
});

test("멈춘 검지기의 옛 속도는 빼고, 자료 전체가 늦은 것은 시각만 남겨 화면이 알아보게 (2026-12-25)", () => {
  const row = (id, h, speed = "15", d = "20261225") => ({ vdsId: id, grade: "3", speed, shareRatio: "40", trafficAmout: "30", conzoneId: "Z1", stdDate: d, stdHour: h });
  const now = Date.UTC(2026, 11, 25, 13, 20);   // 한국 22:20
  const f = (list) => exFlowCompact(JSON.stringify({ code: "SUCCESS", list }), now);
  const a = f([row("0010VDE00100", "1000"), row("0010VDE00200", "2200", "90"), row("0010VDE00300", "2145", "90"), { ...row("0010VDE00400", ""), stdHour: null }]);
  assert.equal(a.t, "202612252200");
  assert.deepEqual(Object.keys(a.v), ["0010VDE00200", "0010VDE00300"]);
  // 모두 같이 늦으면 (평소 15~20분, 멈추면 몇 시간) 줄은 그대로 두고 t 로 화면이 판단
  const b = f([row("0010VDE00100", "1000"), row("0010VDE00200", "1000")]);
  assert.equal(b.t, "202612251000");
  assert.equal(Object.keys(b.v).length, 2);
  // 미래로 잘못 찍힌 줄 하나가 전체 시각이 되지 않음
  assert.equal(f([row("0010VDE00100", "2355"), row("0010VDE00200", "2200")]).t, "202612252200");
  // 자정을 넘긴 직후의 23:55 는 뒤처진 것이 아님
  const c = exFlowCompact(JSON.stringify({ code: "SUCCESS", list: [row("0010VDE00100", "2355"), row("0010VDE00200", "0005", "90", "20261226")] }), Date.UTC(2026, 11, 25, 15, 10));
  assert.equal(Object.keys(c.v).length, 2);
});

test("시내 도로: 앞뒤 링크([앞, 뒤])로 끊긴 곳을 잇고 짧은 구간 색을 맞춤", () => {
  const L = (id, fn, tn, a, b, near) => ({ id, fn, tn, pts: [[35.8, a], [35.8, b]], c: 1, near: near || null, s: 35.8, n: 35.8, w: a, e: b });
  const a = L("a", 1, 2, 127.0, 127.003), b = L("b", 2, 3, 127.003, 127.0031, ["a", "c"]), c = L("c", 3, 4, 127.0031, 127.006), cap = L("d", 4, 5, 127.006, 127.0065, ["c", ""]);
  assert.equal(Math.round(linkSpeed(b, { a: 40, c: 40 })), 40);
  assert.equal(linkSpeed(b, { a: 40 }), 0);                       // 한쪽 자료가 지금 없으면 잇지 않음
  assert.equal(Math.round(linkSpeed(cap, { c: 20 })), 20);
  assert.equal(linkSpeed(cap, {}), 0);
  const v = linkSpeed(b, { a: 40, b: 5, c: 40 });                 // 9m 토막만 5km/h → 앞뒤와 함께
  assert.ok(v > 25 && v < 40, String(v));
  assert.ok(linkSpeed(b, { a: 8, b: 5, c: 8 }) < 9);              // 앞뒤도 막히면 그대로 막힘
  assert.equal(linkSpeed(a, { a: 5 }), 5);
  const all = { s: -90, n: 90, w: -180, e: 180 };
  const segs = linkSegments([a, b, c, cap], { a: 40, c: 40 }, all, roadGrade);
  assert.equal(segs.length, 1);                                   // 끊기지 않고 한 선
  assert.deepEqual(segs[0].pts.at(-1), [35.8, 127.0065]);
  assert.deepEqual(decodeLinks({ l: [["1", 1, 2, "_p~iF~ps|U_ulLnnqC", 1, ["9", ""]], ["2", 1, 2, "_p~iF~ps|U_ulLnnqC", 1]] }).map((x) => x.near), [["9", ""], null]);
});
