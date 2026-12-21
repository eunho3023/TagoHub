import { test } from "node:test";
import assert from "node:assert/strict";
import { despike, roundCorners, tidyRoad, straighten, trimToStops, routeEnds, removeKnots } from "../site/js/roadline.js";

// 큰길: 서쪽에서 동쪽으로 (a → b → c)
const a = [35.80, 127.10], b = [35.80, 127.1010], c = [35.80, 127.1020], e = [35.80, 127.1035];
const l1 = [35.8003, 127.1010], l2 = [35.8003, 127.1013], l3 = [35.8000, 127.1013];

test("골목 들르기: 같은 자리로 나와 가던 방향으로 계속 가면 뺌 (앱 Shapes.despike 와 같음)", () => {
  const tip = [35.8004, 127.1010]; // 큰길에서 북쪽으로 44m
  assert.deepEqual(despike([a, b, tip, b, c]), [a, b, c]);
  assert.deepEqual(despike([a, b, l1, l2, l3, b, c]), [a, b, c]);
  // 교차로에서 꺾여 나가도(들어온 방향과 90도) 회차가 아님 → 뺌
  const south = [35.7990, 127.1010];
  assert.deepEqual(despike([a, b, l1, l2, l3, b, south]), [a, b, south]);
});

test("회차: 고리를 돌거나 막다른 길 끝까지 갔다가 왔던 쪽으로 되돌아가면 남김", () => {
  const back = [35.79995, 127.1000];
  const loop = [a, b, l1, l2, l3, b, back];
  assert.deepEqual(despike(loop), loop);
  const stub = [a, b, [35.8004, 127.1010], b, back];
  assert.deepEqual(despike(stub), stub);
});

test("회전교차로를 도는 길은 남김", () => {
  // b 동쪽 15m 를 중심으로 반지름 15m: 동쪽으로 오다가 b(서쪽 끝)에서 들어가 시계 반대 방향으로 270도 돌고 북쪽으로 나감 (좌회전)
  const k = 111320 * Math.cos((35.8 * Math.PI) / 180), cLng = 127.1010 + 15 / k;
  const ring = [];
  for (let d = 180; d <= 450; d += 15) {
    const t = (d * Math.PI) / 180;
    ring.push([35.80 + (15 * Math.sin(t)) / 110540, cLng + (15 * Math.cos(t)) / k]);
  }
  const exit = ring[ring.length - 1], north = [exit[0] + 0.0004, exit[1]];
  const path = [a, ...ring, north];
  assert.deepEqual(despike(path), path);
});

test("큰길 옆에 찍힌 정류장 때문에 옆길로 빠졌다 들어온 우회는 곧게, 정류장 없는 굽은 길·터미널 들르기는 그대로", () => {
  const s1 = [35.8005, 127.1012], s2 = [35.8005, 127.1020], back = [35.80, 127.1022];
  const path = [a, b, s1, s2, back, e];
  const stray = [35.8004, 127.1015, "풍남문"];
  assert.deepEqual(despike(path, [stray]), [a, b, back, e]);
  assert.deepEqual(despike(path), path);
  assert.deepEqual(despike(path, [[35.8004, 127.1015, "강진터미널"]]), path);
  // 같은 자리로 돌아오는 고리도 터미널을 들르면 그대로
  const loop = [a, b, l1, l2, l3, b, c];
  assert.deepEqual(despike(loop, [[35.8003, 127.1011, "임실터미널"]]), loop);
});

test("꺾이는 곳은 모서리 15m 안에서 둥글게, 곧은 길은 그대로", () => {
  const corner = [35.8010, 127.1010];
  const r = roundCorners([a, b, corner]);
  assert.ok(r.length > 3);
  assert.deepEqual(r[0], a);
  assert.deepEqual(r[r.length - 1], corner);
  const m = (p, q) => Math.hypot((q[0] - p[0]) * 110540, (q[1] - p[1]) * 111320 * Math.cos((p[0] * Math.PI) / 180));
  for (const p of r.slice(1, -1)) assert.ok(m(p, b) <= 15.01);
  assert.deepEqual(roundCorners([a, b, c]), [a, b, c]);
  assert.deepEqual(tidyRoad([a, c]), [a, c]);
});

test("노선 정류장 차례가 되돌아가는 곳(길 건너 같은 정류장에 이어 섬)은 꺾어 나가도 회차로 남김 (기린대로 병무청)", () => {
  const south = [35.7990, 127.1010];
  const path = [a, b, l1, l2, l3, b, south];
  assert.deepEqual(despike(path), [a, b, south]);   // 정류장을 모르면 꺾어 나가는 고리는 뺌
  const pair = [[35.8003, 127.10105, "기린대로 병무청"], [35.8003, 127.10125, "기린대로 병무청"]];   // 약 18m 마주 봄
  assert.deepEqual(despike(path, [[35.79, 127.09, "앞"], ...pair, [35.79, 127.11, "뒤"]]), path);
});

test("정류장 사이 길 고치기: 이어지는 두 정류장(id) 사이를 고친 길로 바꿔 끼움", async () => {
  const { applySegFixes } = await import("../site/js/roadline.js");
  const line = [[35.80, 127.10], [35.80, 127.101], [35.80, 127.102], [35.80, 127.103], [35.80, 127.104]];
  const fix = { from: "A", to: "B", path: [[35.8001, 127.101], [35.801, 127.1015], [35.8001, 127.1022]] };
  const stops = [[35.80, 127.10, "처음", "S"], [35.8001, 127.101, "가", "A"], [35.8001, 127.102, "나", "B"], [35.80, 127.104, "끝", "E"]];
  const out = applySegFixes(line, stops, [fix]);
  assert.deepEqual(out, [[35.80, 127.10], [35.80, 127.101], ...fix.path, [35.80, 127.102], [35.80, 127.103], [35.80, 127.104]]);
  // 차례가 다르거나(B → A) 선에서 멀면 그대로
  assert.deepEqual(applySegFixes(line, [stops[2], stops[1]], [fix]), line);
  assert.deepEqual(applySegFixes(line, [[36.0, 127.0, "", "A"], [36.0, 127.001, "", "B"]], [fix]), line);
  // cut: 정류장에 가장 가까운 점(골목으로 빠지는 첫 점)까지 버리고 이음
  assert.deepEqual(applySegFixes(line, stops, [{ ...fix, cut: true }]), [[35.80, 127.10], ...fix.path, [35.80, 127.103], [35.80, 127.104]]);
});

test("대전 211: 이마트 뒤·대전산업정보고 앞 블록 돌기를 큰길로", async () => {
  const { SEG_FIXES } = await import("../site/js/roadline.js");
  assert.ok(SEG_FIXES.some((f) => f.from === "DJB8002468" && f.to === "DJB8001078" && f.cut));
  assert.ok(SEG_FIXES.some((f) => f.from === "DJB8001951" && f.to === "DJB8001240" && f.cut));
});

// 곧은 길 펴기: 동쪽으로 가는 큰길 (x m 동쪽, y m 북쪽)
const KX = 111320 * Math.cos((35.8 * Math.PI) / 180), KY = 110540;
const at = (x, y) => [35.8 + y / KY, 127.1 + x / KX];
const yOf = (p) => (p[0] - 35.8) * KY;

test("곧은 길 펴기: 큰길에서 차로 쪽으로 들쭉날쭉 틀어졌다 돌아오는 혹(전주 104 거마평로)·3m 떨림을 곧게", () => {
  const line = [];
  for (let x = 0; x <= 600; x += 15) {
    // 250~340m: 4번 꺾이며 동쪽으로 12m 불룩 (카카오 길이 차로를 바꿨다 돌아옴), 나머지는 ±2m 떨림
    const y = x >= 250 && x <= 340 ? [0, 6, 12, 5, 11, 4, 12][Math.round((x - 250) / 15)] ?? 0 : (x / 15) % 2 ? 2 : -1;
    line.push(at(x, y));
  }
  const s = straighten(line);
  assert.ok(s.length < line.length / 3, `점 ${s.length}개`);
  // 처음·끝 30m 를 뺀 가운데는 모두 큰길 3m 안
  for (const p of s.slice(1, -1)) assert.ok(Math.abs(yOf(p)) <= 3, `y ${yOf(p).toFixed(1)}`);
});

test("곧은 길 펴기: 시골길의 완만한 굽이·회전교차로·터미널 들르기는 그대로", () => {
  // 들어온·나간 방향이 같은 C자 굽이 (꼭짓점 듬성듬성, 15m 벗어남): 그대로
  const bend = [at(-100, 0), at(0, 0), at(70, 8), at(140, 15), at(210, 8), at(280, 0), at(380, 0)];
  assert.deepEqual(straighten(bend), bend);
  // 촘촘한 산길 굽이 (8m 넘게, 구간 거의 전체가 한쪽으로 벗어남, 꼭짓점에서 크게 안 꺾임): 그대로 (전주 공식 그림 산길)
  const hill = [at(-100, 0), at(-50, 0)];
  for (let x = 0; x <= 120; x += 10) hill.push(at(x, -15 * Math.sin((x / 120) * Math.PI)));
  hill.push(at(170, 0), at(250, 0));
  assert.ok(straighten(hill).some((p) => yOf(p) < -10), "산길 굽이를 남김");
  // 작은 회전교차로를 반 바퀴만 돌고 같은 방향으로 나감 (반지름 12m, 도아삼거리): 그대로
  const ring = [at(-100, 0), at(-50, 0), at(-12, 0)];
  for (let d = 180; d >= 0; d -= 20) ring.push(at(12 * Math.cos((d * Math.PI) / 180), -12 * Math.sin((d * Math.PI) / 180)));
  ring.push(at(50, 0), at(100, 0));
  const r = straighten(ring);
  assert.ok(r.some((p) => yOf(p) < -8), "회전교차로를 돎");
  // 터미널 곁으로 들르는 혹: 그대로
  const visit = [];
  for (let x = 0; x <= 400; x += 15) visit.push(at(x, x >= 180 && x <= 240 ? [0, 8, 12, 8, 0][Math.round((x - 180) / 15)] : 0));
  assert.ok(straighten(visit, [[...at(210, 18), "임실터미널"]]).some((p) => yOf(p) > 10));
});

test("노선 선은 첫 정류장 ~ 끝 정류장 사이만 (기종점을 지나 차고지 쪽으로 더 그리지 않음, 앱 Shapes.trimToStops 와 같음)", () => {
  // 서→동 직선 1km 남짓, 정류장은 가운데 두 곳 (127.1010, 127.1030)
  const line = [[35.8, 127.1000], [35.8, 127.1020], [35.8, 127.1040]];
  const out = trimToStops(line, [35.8001, 127.1010], [35.8001, 127.1030]);
  assert.equal(out.length, 3);
  assert.ok(Math.abs(out[0][1] - 127.1010) < 1e-9 && Math.abs(out[2][1] - 127.1030) < 1e-9);
  // 순환(첫·끝 정류장이 같은 자리): 처음과 끝을 각각 앞·뒤에서 찾아 선이 그대로 남음
  const loop = [[35.8, 127.1000], [35.8, 127.1020], [35.802, 127.1020], [35.802, 127.1000], [35.8, 127.1000]];
  assert.equal(trimToStops(loop, [35.8, 127.1000], [35.8, 127.1000]).length, 5);
  // 첫 정류장이 선에서 멀면(1km) 끝만 자름 (예전엔 양쪽 다 그대로 → 회차지까지 그려졌음)
  const one = trimToStops(line, [35.81, 127.1010], [35.8001, 127.1030]);
  assert.equal(one[0][1], 127.1000);
  assert.ok(Math.abs(one[one.length - 1][1] - 127.1030) < 1e-9);
  // 둘 다 멀면 그대로
  assert.deepEqual(trimToStops(line, [35.81, 127.1010], [35.81, 127.1030]), line);
  // 정류장이 길에서 90m 떨어져 있어도 자름 (전주 이서회차지)
  const off = trimToStops(line, [35.8001, 127.1010], [35.8008, 127.1030]);
  assert.ok(Math.abs(off[off.length - 1][1] - 127.1030) < 1e-9);
  // 시작점이 고리 중간인 순환 노선: 첫·끝 정류장 사이만 남기면 정류장 대부분이 빠짐 → 그대로 (전주 49번)
  // (고리 윗변에서 시작해 거의 한 바퀴(닫히지 않음) 도는 길에, 아랫변 가운데 종점으로 잠깐 들어갔다 나옴)
  const ring = [[35.804, 127.104], [35.804, 127.100], [35.8, 127.100], [35.8, 127.102], [35.7995, 127.102], [35.8, 127.1021], [35.8, 127.104], [35.804, 127.104], [35.804, 127.1035]];
  const ringStops = [[35.7995, 127.102], [35.802, 127.104], [35.804, 127.102], [35.802, 127.100], [35.7995, 127.102]];
  assert.deepEqual(trimToStops(ring, ringStops[0], ringStops[4], 100, ringStops), ring);
  // 정류장 목록을 주지 않으면(예전 방식) 종점 둘레만 남음
  assert.ok(trimToStops(ring, ringStops[0], ringStops[4]).length < ring.length);
});

test("닫힌 고리인 순환 노선은 종점에서 시작해 종점에서 끝나게 돌림 (전주 49번)", () => {
  // 사각 고리: 윗변 가운데(종점에서 200m)에서 시작해 한 바퀴 돌아 같은 자리로. 종점은 아랫변 가운데
  const ring = [[35.804, 127.102], [35.804, 127.100], [35.8, 127.100], [35.8, 127.104], [35.804, 127.104], [35.804, 127.102]];
  const t = [35.8, 127.102];
  const out = trimToStops(ring, t, t);
  assert.ok(Math.abs(out[0][0] - 35.8) < 1e-9 && Math.abs(out[0][1] - 127.102) < 1e-9);
  assert.deepEqual(out[0], out[out.length - 1]);
  assert.equal(out.length, ring.length + 1);
});

test("가상 기종점(같은 자리, 옆 정류장에서 10km 넘게)은 빼고 그 옆 정류장을 기종점으로 (인천 901-1)", () => {
  const fake = [37.632, 126.711, "대산-기점"], a = [37.7725, 126.4944, "대산1리마을회관"], b = [37.7695, 126.4939, "대산1리삼거리"], c = [37.7651, 126.4878, "대산2리"];
  const st = [fake, a, b, c, b, a, [37.632, 126.711, "대산-종점"]];
  assert.deepEqual(routeEnds(st), [a, a]);
  // 첫·끝이 다르면(울산역(종점)처럼 먼 길을 달려가는 진짜 종점) 그대로
  const far = [35.55, 129.14, "울산역(종점)"];
  assert.deepEqual(routeEnds([a, b, c, far]), [a, far]);
});

test("작은 매듭(40m 안에서 제 몸을 가로지르는 고리)은 가로지르는 점에서 잘라 내고, 큰 고리(회차)는 남김", () => {
  // 동쪽으로 가다 정류장 앞에서 둘레 약 24m 고리를 돌고 계속 동쪽 (전주 401번 평촌)
  const k = 0.00004;   // 약 4m
  const knot = [[35.5, 127], [35.5, 127 + 10 * k], [35.5, 127 + 12 * k], [35.5 - 2 * k, 127 + 13 * k], [35.5 - 3 * k, 127 + 11 * k], [35.5 + k, 127 + 11 * k], [35.5 + k, 127 + 20 * k], [35.5 + k, 127 + 30 * k]];
  const out = removeKnots(knot);
  assert.equal(out.length, knot.length - 2);   // 고리 점 셋을 빼고 가로지르는 점 하나
  assert.ok(Math.abs(out[2][0] - 35.5) < 1e-9 && Math.abs(out[2][1] - (127 + 11 * k)) < 1e-9);
  assert.deepEqual(out[0], knot[0]);
  assert.deepEqual(out[out.length - 1], knot[knot.length - 1]);
  // 둘레 약 120m 고리는 그대로 (회전교차로·회차)
  const K = 0.0002;
  const loop = [[35.5, 127], [35.5, 127 + 10 * K], [35.5, 127 + 12 * K], [35.5 - 2 * K, 127 + 13 * K], [35.5 - 3 * K, 127 + 11 * K], [35.5 + K, 127 + 11 * K], [35.5 + K, 127 + 20 * K]];
  assert.deepEqual(removeKnots(loop), loop);
});

test("순환 노선 고리가 종점 밖 회차 지점에서 시작·끝나면 돌리지 않고 첫~끝 정류장 사이만 (전주 2번 유턴 길)", () => {
  // 회차 지점(127.1000)에서 출발 → 첫 정류장(127.1030) → 동쪽 한 바퀴 → 끝 정류장(127.1029, 길 건너) → 다시 회차 지점
  const line = [[35.8, 127.1], [35.8, 127.103], [35.8, 127.106], [35.803, 127.106], [35.803, 127.103], [35.8001, 127.1029], [35.8001, 127.1001]];
  const stops = [[35.8, 127.103], [35.8, 127.106], [35.803, 127.106], [35.803, 127.103], [35.8001, 127.1029]];
  const out = trimToStops(line, stops[0], stops[4], 100, stops);
  assert.ok(out.every((p) => p[1] > 127.102), "회차 길(127.100 쪽)은 그리지 않음");
  assert.ok(Math.abs(out[0][1] - 127.103) < 0.0002 && Math.abs(out[out.length - 1][1] - 127.1029) < 0.0002);
});
