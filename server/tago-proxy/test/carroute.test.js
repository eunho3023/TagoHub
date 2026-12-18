import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeTile, buildGraph, route, tilesFor, turnText } from "../site/js/carroute.js";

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
