import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeTile, buildGraph, route, routeFar, withEnds, dist, tilesFor, offshore, turnText, plainDrive, highwayOnly } from "../site/js/carroute.js";

// pipeline/build_car_tiles.py 와 같은 꼴로 조각을 만듦
function uv(v, out) { while (v >= 0x80) { out.push((v % 128) | 0x80); v = Math.floor(v / 128); } out.push(v); }
function zz(v, out) { uv(v >= 0 ? v * 2 : -v * 2 - 1, out); }
function u32(v, out) { out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
/** nodes {id: [위도, 경도]}, links [[a, b, 속도, 등급(1~7), 이름]], turns [[a, v, b, 종류]] */
function encodeTile(nodes, links, turns = []) {
  const ids = Object.keys(nodes).map(Number).sort((x, y) => x - y), ix = new Map(ids.map((id, i) => [id, i]));
  const names = [...new Set(links.map((l) => l[4]).filter(Boolean))];
  const out = [0x43, 0x52, 0x31];
  u32(names.length, out);
  for (const n of names) { const b = new TextEncoder().encode(n); uv(b.length, out); out.push(...b); }
  u32(ids.length, out);
  let pid = 0, py = 0, px = 0;
  for (const id of ids) {
    const [la, ln] = nodes[id].map((v) => Math.round(v * 1e5));
    uv(id - pid, out); zz(la - py, out); zz(ln - px, out);
    pid = id; py = la; px = ln;
  }
  u32(links.length, out);
  for (const [a, b, spd, rank, name] of links) {
    uv(ix.get(a), out); uv(ix.get(b), out); out.push(spd, rank); uv(name ? names.indexOf(name) + 1 : 0, out); uv(0, out);
  }
  u32(turns.length, out);
  for (const [a, v, b, k] of turns) { uv(ix.get(a), out); uv(ix.get(v), out); uv(ix.get(b), out); out.push(k); }
  return new Uint8Array(out).buffer;
}

// 3×3 바둑판 (가로·세로 약 180m 간격), 노드 번호 = 10 × 행 + 열 + 11
const Y = [36.5, 36.5016, 36.5032], X = [127.3, 127.302, 127.304];
const nodes = {};
for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) nodes[11 + 10 * r + c] = [Y[r], X[c]];
const twoWay = (a, b, name = "") => [[a, b, 50, 7, name], [b, a, 50, 7, name]];
const gridLinks = [];
for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) gridLinks.push(...twoWay(11 + 10 * r + c, 12 + 10 * r + c, "가로" + r));
for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) gridLinks.push(...twoWay(11 + 10 * r + c, 21 + 10 * r + c, "세로" + c));

test("조각 풀기: 노드 번호·좌표·이름·회전 제한", () => {
  const t = decodeTile(encodeTile(nodes, gridLinks, [[11, 12, 22, 0]]));
  assert.equal(t.nodes.size, 9);
  assert.deepEqual(t.nodes.get(23), [Y[1], X[2]]);
  assert.equal(t.links.length, gridLinks.length);
  assert.equal(t.links[0].name, "가로0");
  assert.equal(t.links[0].rank, 7);
  assert.deepEqual(t.turns, [{ a: 11, v: 12, b: 22, kind: 0 }]);
  assert.equal(decodeTile(new TextEncoder().encode("<html>").buffer).links.length, 0);
});

test("출발·도착이 길 끝(교차로)과 똑같은 자리여도 길을 찾음 (2026-12-22 홍천·서천군청에서 멈췄음)", () => {
  const g = buildGraph([decodeTile(encodeTile(nodes, gridLinks))]);
  for (const a of [11, 13, 22]) for (const b of [31, 33, 12]) {
    const r = route(g, nodes[a], nodes[b]);
    assert.ok(r && r.m > 100 && r.pts.every((p) => p && Number.isFinite(p[0])), `${a}→${b}`);
  }
});

test("섬: 도로중심선 길을 시속 30km 자동차 경로로 (출발·도착 안내만, plain 표시)", () => {
  assert.equal(plainDrive(null), null);
  const r = plainDrive({ pts: [[37.48, 130.9], [37.5, 130.91]], m: 3000, gaps: [] });
  assert.equal(r.plain, true); assert.equal(r.toll, false); assert.equal(r.sec, 360);
  assert.deepEqual(r.guides.map((g) => [g.type, g.dist]), [[100, 0], [101, 3000]]);
});

test("바둑판에서 가장 빠른 길, 안내는 출발·회전·도착", () => {
  const g = buildGraph([decodeTile(encodeTile(nodes, gridLinks))]);
  const r = route(g, [Y[0], 127.3005], [Y[2], 127.3035]);
  assert.ok(r);
  // 바둑판 거리로 약 624m (좌회전을 덜 하는 길이 조금 더 길 수 있음)
  assert.ok(r.m >= 600 && r.m < 760, String(r.m));
  assert.equal(r.guides[0].type, 100);
  assert.equal(r.guides[r.guides.length - 1].type, 101);
  assert.ok(r.guides.some((g2) => /좌회전|우회전/.test(g2.guidance)));
  // 안내 사이 거리를 모두 더하면 길 위 거리와 같음
  const sum = r.guides.reduce((s, g2) => s + g2.dist, 0);
  assert.ok(Math.abs(sum - r.m) < 5, `${sum} ${r.m}`);
});

test("최단거리가 추천보다 빠르게 나오지 않음 (갈림길 대기도 시간에 넣음)", () => {
  const g = buildGraph([decodeTile(encodeTile(nodes, gridLinks))]);
  const a = [Y[0], 127.3005], b = [Y[2], 127.3035], fast = route(g, a, b), short = route(g, a, b, "shortest");
  assert.ok(short.sec >= fast.sec, `${short.sec} ${fast.sec}`);
  assert.ok(short.m <= fast.m);
});

test("일방통행은 거꾸로 가지 않음", () => {
  // 아래 가로 길 11→12 한 방향만: 12 에서 11 쪽으로는 돌아가야 함
  const links = gridLinks.filter(([a, b]) => !(a === 12 && b === 11));
  const g = buildGraph([decodeTile(encodeTile(nodes, links))]);
  const r = route(g, [Y[0], 127.3018], [Y[0], 127.3002]);
  assert.ok(r);
  assert.ok(r.m > 500, String(r.m));   // 바로 가면 약 140m
});

test("회전 금지 지점은 돌아감", () => {
  // 13 쪽에서 서쪽으로 와 12 에서 북쪽(22)으로 우회전하는 것이 가장 빠른데, 그 회전을 금지하면 다른 길로
  const a = [Y[0], 127.3035], b = [Y[1], 127.3019];
  const free = route(buildGraph([decodeTile(encodeTile(nodes, gridLinks))]), a, b);
  const banned = route(buildGraph([decodeTile(encodeTile(nodes, gridLinks, [[13, 12, 22, 0]]))]), a, b);
  assert.ok(free && banned);
  assert.ok(free.pts.some((p) => p[0] === Y[0] && p[1] === X[1]));
  assert.ok(banned.sec > free.sec, `${banned.sec} ${free.sec}`);
});

test("받을 칸: 가까우면 모든 길 층만, 멀면 큰 길 층까지", () => {
  const near = tilesFor([37.55, 126.97], [37.50, 127.03]);
  assert.ok(near.every(([l]) => l === 2));
  const mid = tilesFor([37.5, 127.03], [37.0, 127.3]);
  assert.ok(mid.some(([l]) => l === 1) && !mid.some(([l]) => l === 0));
  const far = tilesFor([37.57, 126.98], [35.18, 129.08]);
  assert.deepEqual([[33.5, 126.5], [37.48, 130.9], [37.97, 124.7], [34.3, 126.52], [34.9, 128.6]].map(offshore), [true, true, true, false, false]);
  // 인천→서산: 넓힌 띠에는 서해대교(36.95, 126.84)를 지나 도는 길이 다 들어감 (칸 이름은 층/ty_tx)
  const slim = tilesFor([37.4418, 126.7015], [36.7819, 126.4586]).length, wide = tilesFor([37.4418, 126.7015], [36.7819, 126.4586], true);
  assert.ok(wide.length > slim && wide.length < 200, `${slim} → ${wide.length}`);
  assert.ok(far.some(([l]) => l === 0));
  assert.ok(far.length < 120, String(far.length));
});

test("안내 문구", () => {
  assert.equal(turnText(-90, false, false), "좌회전");
  assert.equal(turnText(90, false, false), "우회전");
  assert.equal(turnText(0, false, true), "고속도로 입구");
  assert.equal(turnText(10, true, false), "고속도로 출구");
  assert.equal(turnText(170, false, false), "유턴");
  assert.equal(turnText(5, false, false), null);
});

// ── 무료도로 (2026-12-22): 정보 바이트 16 = 유료, 32 = 유료 여부를 아는 조각 ──
// 1 → 2 → 3 은 유료 고속도로, 1 → 4 → 3 은 돌아가는 국도, 1 → 5 → 3 은 무료 고속도로(조금 더 멂)
const TN = { 1: [36.5, 127.3], 2: [36.5, 127.35], 3: [36.5, 127.4], 4: [36.56, 127.35], 5: [36.52, 127.35], 6: [36.5, 127.45], 7: [36.5, 127.295], 8: [36.5, 127.405] };
const K = 32, TOLL = 16;
const tollNet = (known, extra = []) => {
  const f = known ? K : 0, t = known ? K | TOLL : 0;
  return buildGraph([decodeTile(encodeTile(TN, [[7, 1, 60, 7 | f, "마을"], [3, 8, 60, 7 | f, "마을"], [1, 2, 100, 1 | t, "유료고속"], [2, 3, 100, 1 | t, "유료고속"], [1, 4, 80, 3 | f, "국도"], [4, 3, 80, 3 | f, "국도"], ...extra]))]);
};
const from = TN[7], to = TN[8];
const names = (r) => r.roads.map((x) => x.name).filter((n) => n !== "마을");

test("무료도로: 유료 구간을 피하고, 걸린 시간은 부풀리지 않음", () => {
  const g = tollNet(true);
  const fast = route(g, from, to), free = route(g, from, to, "notoll");
  assert.deepEqual(names(fast), ["유료고속"]);
  assert.equal(fast.toll, true);
  assert.deepEqual(names(free), ["국도"]);
  assert.equal(free.toll, false);
  assert.ok(free.sec > fast.sec && free.sec < fast.sec * 4, `${free.sec} ${fast.sec}`);
});

test("무료도로: 무료 고속도로는 그대로 타고, 고속도로 제외는 그것도 뺌", () => {
  const g = tollNet(true, [[1, 5, 100, 1 | K, "무료고속"], [5, 3, 100, 1 | K, "무료고속"]]);
  assert.deepEqual(names(route(g, from, to, "notoll")), ["무료고속"]);
  assert.deepEqual(names(route(g, from, to, "nomotorway")), ["국도"]);
});

test("무료도로: 유료 다리뿐이면 길은 나오고 toll 로 알림, 시간은 그대로", () => {
  const g = tollNet(true, [[3, 6, 80, 3 | K | TOLL, "유료다리"]]);
  const far = [36.5, 127.45], free = route(g, from, far, "notoll");
  assert.deepEqual(names(free), ["국도", "유료다리"]);
  assert.equal(free.toll, true);
  assert.ok(free.sec < 1800, String(free.sec));
});

test("유료 여부가 없는 옛 조각이면 모른다고 함", () => {
  assert.equal(route(tollNet(false), from, to).toll, null);
});

test("무료도로: 요금소 링크만 유료로 짧게 표시돼 있어도 피함", () => {
  const N2 = { ...TN, 9: [36.5, 127.3502] };   // 2 → 9 가 약 18m 요금소
  const g = buildGraph([decodeTile(encodeTile(N2, [[7, 1, 60, 7 | K, "마을"], [3, 8, 60, 7 | K, "마을"], [1, 2, 100, 1 | K, "고속"], [2, 9, 100, 1 | K | TOLL, "고속"], [9, 3, 100, 1 | K, "고속"],
    [1, 4, 80, 3 | K, "국도"], [4, 3, 80, 3 | K, "국도"]]))]);
  assert.deepEqual(names(route(g, from, to)), ["고속"]);
  assert.deepEqual(names(route(g, from, to, "notoll")), ["국도"]);
});

test("휴게소 정류장은 고속도로에 바로 붙임 (보통은 마을길)", () => {
  // 고속국도(1) 한 줄과 조금 떨어진 마을길(7)
  const nn = { 1: [36.5, 127.3], 2: [36.53, 127.3], 3: [36.5, 127.3015], 4: [36.53, 127.3015] };
  const g = buildGraph([decodeTile(encodeTile(nn, [[1, 2, 100, 1, "고속도로"], [3, 4, 50, 7, "마을길"], [4, 3, 50, 7, "마을길"]]))]);
  const a = [36.505, 127.301], b = [36.525, 127.301];
  assert.equal(route(g, a, b).roads[0].name, "마을길");
  assert.equal(route(g, a, b, "recommend", [true, true]).roads[0].name, "고속도로");
  // 고속도로가 없는 곳이면 보통 길로
  const v = buildGraph([decodeTile(encodeTile(nn, [[3, 4, 50, 7, "마을길"]]))]);
  assert.equal(route(v, a, b, "recommend", [true, true]).roads[0].name, "마을길");
});

test("길에서 400m 넘게 떨어졌거나 가장 가까운 길이 큰길과 끊겨 있어도 이어진 길로 찾음 (2026-12-25 광주~강진)", () => {
  // 큰길: 301개로 잘게 나눈 남북 길(양방향), 끊긴 조각: 출발지 바로 옆 산업단지 길
  const nn = {}, ll = [];
  for (let i = 0; i <= 301; i++) nn[100 + i] = [36.5 + i * 0.0003, 127.3];
  for (let i = 0; i < 301; i++) ll.push([100 + i, 101 + i, 60, 3, "큰길"], [101 + i, 100 + i, 60, 3, "큰길"]);
  nn[1] = [36.501, 127.3101]; nn[2] = [36.502, 127.3101];
  ll.push([1, 2, 30, 7, "단지길"], [2, 1, 30, 7, "단지길"]);
  const g = buildGraph([decodeTile(encodeTile(nn, ll))]);
  const a = [36.5015, 127.31], b = [36.58, 127.306];   // 단지길 9m 옆, 도착은 큰길에서 540m
  assert.equal(route(g, a, b), null);
  const r = routeFar(g, a, b);
  assert.deepEqual(r.roads.map((x) => x.name), ["큰길"]);
  assert.equal(r.gaps.length, 2);
  // 도착이 끊긴 조각 옆이어도
  assert.deepEqual(routeFar(g, b, a).roads.map((x) => x.name), ["큰길"]);
  // 양 끝을 도로중심선으로 이으면 길이·시간·안내에 들어감
  const s = r.pts[0], e = r.pts[r.pts.length - 1];
  const head = plainDrive({ pts: [a, s], m: 1000, gaps: [] }), tail = plainDrive({ pts: [e, b], m: 600, gaps: [] });
  const w = withEnds(r, head, tail);
  assert.equal(w.sec, r.sec + head.sec + tail.sec);
  const gap = r.gaps.reduce((x, [p, q]) => x + dist(p, q), 0);
  assert.ok(gap > 1300 && Math.abs(w.m - (r.m + 1600 - gap)) <= 2, `${w.m} ${r.m} ${gap}`);
  assert.equal(w.gaps.length, 0);
  assert.deepEqual([w.guides[0].lat, w.guides[0].lng], a);
  assert.deepEqual([w.guides.at(-1).lat, w.guides.at(-1).lng], b);
  assert.deepEqual([w.pts[0], w.pts.at(-1)], [a, b]);
  assert.equal(withEnds(r, null, null).gaps.length, 2);
});

test("고속도로 위나 휴게소를 찍으면 옆 농로가 아니라 고속도로로 (2026-12-25 강진 분기점)", () => {
  // 고속도로 두 방향(1→2, 3→4 반대)과 옆 농로, 양 끝에서 연결로(9 = 등급 1 + 연결로)로 이어짐
  const nn = { 1: [36.5, 127.3], 2: [36.53, 127.3], 3: [36.53, 127.2998], 4: [36.5, 127.2998], 5: [36.495, 127.301], 6: [36.535, 127.301], 7: [36.53, 127.3012], 8: [36.5, 127.3012] };
  const g = buildGraph([decodeTile(encodeTile(nn, [[1, 2, 100, 1, "고속도로"], [3, 4, 100, 1, "고속도로"], [5, 1, 50, 9, "-"], [2, 6, 50, 9, "-"], [6, 3, 50, 9, "-"], [4, 5, 50, 9, "-"],
    [5, 8, 30, 7, "농로"], [8, 5, 30, 7, "농로"], [8, 7, 30, 7, "농로"], [7, 8, 30, 7, "농로"], [7, 6, 30, 7, "농로"], [6, 7, 30, 7, "농로"]]))]);
  const home = [36.4955, 127.30105], on = [36.515, 127.29998], rest = [36.515, 127.3008];
  const last = (r) => r.roads.at(-1).name;
  const r = route(g, home, on);
  assert.equal(last(r), "고속도로");
  assert.deepEqual(r.hw, [null, { kind: "on", ok: true }]);
  assert.ok(r.guides.every((x) => !x.guidance.startsWith("-")), "이름 없는 길에 '-' 가 나오면 안 됨");
  // 반대 방향 차로 위면 끝까지 갔다가 돌아옴
  assert.ok(route(g, home, [36.515, 127.29982]).m > r.m + 2500);
  // 고속도로 제외면 옆 길까지만 가고 그렇다고 알림
  const off = route(g, home, on, "nomotorway");
  assert.equal(last(off), "농로");
  assert.equal(off.hw[1].ok, false);
  // 고속도로 옆 휴게소: 이름을 알면 고속도로로, 보통 곳은 옆 길로
  assert.equal(last(route(g, home, rest)), "농로");
  assert.equal(last(route(g, home, rest, "recommend", [false, "area"])), "고속도로");
  assert.equal(highwayOnly(g, rest), null);
});

test("분기점은 갈아타기, 나들목은 입구·출구 (연결로 갈림길마다 '고속도로 출구'라고 하지 않음)", () => {
  // 시골길 → 연결로 → 가고속도로 → 연결로 둘(분기점, 가운데 갈림길) → 나고속도로 → 연결로 → 읍내길. 모두 곧장
  const nn = {}; for (let i = 1; i <= 10; i++) nn[i] = [36.5 + i * 0.01, 127.3];
  nn[20] = [36.561, 127.32];
  const g = buildGraph([decodeTile(encodeTile(nn, [[1, 2, 50, 7, "시골길"], [2, 3, 50, 9, ""], [3, 4, 100, 1, "가고속도로"], [4, 5, 50, 9, "나고속도로"], [5, 6, 50, 9, "나고속도로"], [5, 20, 50, 9, "다고속도로"],
    [6, 7, 100, 1, "나고속도로"], [7, 8, 50, 9, ""], [8, 9, 50, 7, "읍내길"]]))]);
  assert.deepEqual(route(g, [36.512, 127.3], [36.588, 127.3]).guides.map((x) => x.guidance),
    ["출발", "가고속도로 방면으로 고속도로 입구", "나고속도로 방면으로 갈아타기", "읍내길 방면으로 고속도로 출구", "도착"]);
});
