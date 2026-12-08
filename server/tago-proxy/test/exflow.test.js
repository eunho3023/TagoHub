import { test } from "node:test";
import assert from "node:assert/strict";
import { exFlowCompact, exFlowGrade } from "../src/proxy.js";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { splitHalf, neighbourChains, flowSegments } = await import("../site/js/exflow.js");

test("고속도로 소통 응답 줄이기: 검지기마다 나쁜 등급(같으면 느린 것), 등급 0 은 뺌, 구간 이름", () => {
  const o = exFlowCompact(JSON.stringify({ code: "SUCCESS", list: [
    { vdsId: "0010VDE00100", grade: "1", speed: "90", conzoneId: "Z1", routeName: "경부선", conzoneName: "구서IC-영락IC", stdDate: "20261208", stdHour: "2035" },
    { vdsId: "0010VDE00100", grade: "2", speed: "50", conzoneId: "Z1" },
    { vdsId: "0010VDE00200", grade: "0", speed: "0", conzoneId: "Z1" },
  ] }));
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
