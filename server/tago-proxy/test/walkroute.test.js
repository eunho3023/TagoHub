import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeTile, tilesFor, route, SPEED, kindText, nearStation } from "../site/js/walkroute.js";

// pipeline/build_walk_tiles.py encode_link 와 같은 방법으로 칸 파일 만들기
function encodeTile(links, ty, tx) {
  const out = [0x57, 0x4b, 0x31];
  const n = links.length;
  out.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255);
  const uv = (v) => { while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); } out.push(v); };
  const zz = (v) => uv(v >= 0 ? v * 2 : -v * 2 - 1);
  for (const { flag = 0, pts } of links) {
    uv(pts.length); out.push(flag);
    let py = ty * 5000, px = tx * 5000;
    for (const [la, ln] of pts) { const a = Math.round(la * 1e5), b = Math.round(ln * 1e5); zz(a - py); zz(b - px); py = a; px = b; }
  }
  return new Uint8Array(out).buffer;
}

// 격자 길: 가로 두 줄(위도 36.500, 36.502), 세로 세 줄(경도 127.300, 127.302, 127.304)
const Y0 = 36.5, Y1 = 36.502, X = [127.3, 127.302, 127.304];
const grid = [
  { pts: [[Y0, X[0]], [Y0, X[1]]] }, { pts: [[Y0, X[1]], [Y0, X[2]]] },
  { pts: [[Y1, X[0]], [Y1, X[1]]] }, { pts: [[Y1, X[1]], [Y1, X[2]]] },
  { pts: [[Y0, X[0]], [Y1, X[0]]] }, { pts: [[Y0, X[1]], [Y1, X[1]]] }, { pts: [[Y0, X[2]], [Y1, X[2]]] },
];

test("칸 파일 풀기: 좌표와 표시가 그대로", () => {
  const links = decodeTile(encodeTile([{ flag: 1, pts: [[36.50001, 127.30002], [36.49999, 127.31]] }], 730, 2546), 730, 2546);
  assert.equal(links.length, 1);
  assert.equal(links[0].flag, 1);
  assert.deepEqual(links[0].pts, [[36.50001, 127.30002], [36.49999, 127.31]]);
  assert.deepEqual(decodeTile(new TextEncoder().encode("<html>").buffer, 0, 0), []);   // 없는 칸 (index.html)
});

test("길찾기: 교차점에서 갈아타 가장 짧은 길, 시간은 걷기 시속 4km", () => {
  const links = decodeTile(encodeTile(grid, 730, 2546), 730, 2546);
  const a = [Y0 + 0.0001, X[0]], b = [Y1, X[2] - 0.0001];
  const r = route(links, a, b, "walk");
  assert.ok(r);
  // 가로 2칸(약 352m) + 세로 1칸(약 222m) 안팎
  assert.ok(r.m > 520 && r.m < 620, String(r.m));
  // 출발·도착 모두 길 위라 길 없는 연결(gaps)이 없음
  assert.deepEqual(r.pts[0], a);
  assert.deepEqual(r.pts[r.pts.length - 1], b);
  assert.deepEqual(r.gaps, []);
  assert.equal(r.sec, Math.round(r.m / SPEED.walk));
});

test("길에서 떨어진 출발·도착(운동장 한가운데 등)은 길 위 가장 가까운 곳까지만 pts, 나머지는 gaps", () => {
  const links = decodeTile(encodeTile(grid, 730, 2546), 730, 2546);
  // 가로 길 Y0 에서 북쪽으로 약 33m (세로 길들과는 멂)
  const a = [Y0 + 0.0003, (X[0] + X[1]) / 2], b = [Y0, X[2]];
  const r = route(links, a, b, "walk");
  assert.ok(r);
  const near = (p, q) => Math.abs(p[0] - q[0]) < 1e-7 && Math.abs(p[1] - q[1]) < 1e-7;
  const foot = [Y0, (X[0] + X[1]) / 2];
  assert.ok(near(r.pts[0], foot), String(r.pts[0]));
  assert.equal(r.gaps.length, 1);
  assert.deepEqual(r.gaps[0][0], a);
  assert.ok(near(r.gaps[0][1], foot));
  // 거리에는 길 없는 연결(약 33m)도 넣음: 길 위 약 270m + 33m
  assert.ok(r.m > 290 && r.m < 320, String(r.m));
});

test("길찾기: 같은 길 위 두 점은 그 길을 따라 바로", () => {
  const links = decodeTile(encodeTile(grid, 730, 2546), 730, 2546);
  const r = route(links, [Y0, 127.3005], [Y0, 127.3015], "walk");
  assert.ok(r.m > 85 && r.m < 92, String(r.m));
  assert.ok(r.pts.every((p) => p[0] === Y0));
});

test("자전거는 좁은 길을 조금 돌아서라도 피함", () => {
  // 가운데 세로 길은 좁은 길, 20m 옆에 넓은 세로 길 → 걷기는 좁은 길로 바로, 자전거는 넓은 길로
  const W = X[1] + 0.0002;
  const links = decodeTile(encodeTile([
    { pts: [[Y0, X[1]], [Y0, W]] }, { pts: [[Y1, X[1]], [Y1, W]] },
    { flag: 1, pts: [[Y0, X[1]], [Y1, X[1]]] }, { pts: [[Y0, W], [Y1, W]] },
  ], 730, 2546), 730, 2546);
  const a = [Y0, X[1]], b = [Y1, X[1]];
  const walk = route(links, a, b, "walk"), bike = route(links, a, b, "bicycle");
  assert.ok(!walk.pts.some((p) => Math.abs(p[1] - W) < 1e-7));
  assert.ok(bike.pts.some((p) => Math.abs(p[1] - W) < 1e-7));
  assert.ok(bike.m > walk.m);
});

test("이어지지 않은 길이나 1km 넘게 떨어진 곳은 못 찾음", () => {
  const links = decodeTile(encodeTile([{ pts: [[Y0, X[0]], [Y0, X[1]]] }, { pts: [[Y1 + 0.02, X[2]], [Y1 + 0.02, 127.306]] }], 730, 2546), 730, 2546);
  assert.equal(route(links, [Y0, X[0]], [Y1 + 0.02, 127.305], "walk"), null);
  assert.equal(route(links, [Y0, X[0]], [36.6, 127.3], "walk"), null);
});

test("가장 가까운 길이 외딴 길이면 이어지는 다른 길에 붙임, 300m 안에 없으면 1km 까지", () => {
  // 도착점 바로 옆(약 10m)에 아무 데도 안 이어진 짧은 길, 100m 북쪽에 출발과 이어진 길
  const links = decodeTile(encodeTile([{ pts: [[Y0, X[0]], [Y0, X[1]]] }, { pts: [[Y0 - 0.0010, X[1]], [Y0 - 0.0010, X[1] + 0.0003]] }], 730, 2546), 730, 2546);
  const near = route(links, [Y0, X[0]], [Y0 - 0.0009, X[1]], "walk");
  assert.ok(near && Math.abs(near.pts.at(-1)[0] - Y0) < 1e-6);
  const far = route(links, [Y0, X[0]], [Y0 + 0.006, X[1]], "walk");   // 약 670m
  assert.ok(far && far.gaps.length);
});

test("받을 칸: 출발·도착 둘레 띠만", () => {
  const t = tilesFor([36.5, 127.3], [36.5, 127.31]);
  assert.ok(t.some(([y, x]) => y === 730 && x === 2546));
  assert.ok(t.length <= 9, String(t.length));
  const far = tilesFor([36.0, 127.0], [36.3, 127.3]);
  assert.ok(far.length < 60, String(far.length));   // 네모 전체(약 10×9칸)가 아니라 띠
});

test("인도·자전거도로 있는 길을 먼저 고르고, 자동차는 자전거길·육교로 안 감", () => {
  // 위아래 두 길: 아래(Y0)가 조금 짧고, 위(Y1)로 돌면 세로 길만큼 더 멂
  const Y = 36.5002, a = [Y0, X[0]], b = [Y0, X[2]], up = (flag) => [{ flag: 0, pts: [a, b] }, { flag, pts: [a, [Y, X[0]], [Y, X[2]], b] }];
  assert.ok(route(up(8), a, b, "bicycle").bike > 350);     // 자전거도로로 돌아감 (44m 더 멂)
  assert.equal(route(up(8), a, b, "walk").bike, 0);        // 걷기는 자전거도로를 따로 고르지 않음
  assert.equal(route(up(0), a, b, "bicycle").bike, 0);
  assert.equal(route(up(16), a, b, "car").m, route([up(0)[0]], a, b, "car").m);
  assert.equal(route([{ flag: 16, pts: [a, b] }], a, b, "car"), null);
  const r = route([{ flag: 4, pts: [a, [Y0, X[1]]] }, { flag: 32, pts: [[Y0, X[1]], b] }], a, b, "walk");
  assert.equal(r.over, 1);
  assert.match(kindText(r, "walk"), /^인도 있는 길 \d+m \(50%\) · 육교 1곳$/);
  assert.equal(kindText({ m: 1000, bike: 0, side: 0, over: 0 }, "bicycle"), "자전거도로 거의 없음");
});

test("강가 자전거길에 붙어 크게 돌면 옆 큰길에서 시작", () => {
  const a = [Y0, X[0]], b = [Y0 + 0.0005, X[2]], up = 36.52;   // 자전거길은 2km 위까지 올라가야 큰길과 이어짐
  const links = [{ flag: 0, pts: [[Y0 + 0.0005, X[0]], [Y0 + 0.0005, X[2]]] }, { flag: 16, pts: [[Y0, X[0]], [up, X[0]], [Y0 + 0.0005, X[2]]] }];
  assert.ok(route(links, a, b, "walk").m < 700);
  assert.equal(route(links.slice(1), a, b, "walk").bike > 3000, true);
});

test("인도 표시 없는 터널·지하차도는 돌아갈 길이 3배보다 짧으면 피하고, 지나면 몇 곳인지 알림", () => {
  const a = [37, 127], b = [37, 127.01], tunnel = (n) => ({ flag: 64, pts: [[37, 127 + 0.005 * n], [37, 127.005 + 0.005 * n]] });
  const around = (h) => ({ flag: 0, pts: [a, [37 + h, 127], [37 + h, 127.01], b] });
  const near = route([tunnel(0), tunnel(1), around(0.003)], a, b);
  assert.equal(near.tunnel, 0);
  const far = route([tunnel(0), tunnel(1), around(0.02)], a, b);
  assert.equal(far.tunnel, 1);   // 잘린 두 토막이라도 한 곳
  assert.deepEqual(far.spans.map((x) => x.kind), ["tunnel"]);   // 이어진 같은 종류는 한 구간
  const bike = route([{ flag: 8, pts: [[37, 127], [37, 127.005]] }, { flag: 0, pts: [[37, 127.005], [37, 127.01]] }], a, b, "bicycle");
  assert.deepEqual(bike.spans.map((x) => [x.kind, Math.round(x.m)]), [["good", 440], ["road", 440]]);
  assert.deepEqual(bike.spans[0].pts[bike.spans[0].pts.length - 1], bike.spans[1].pts[0]);
  assert.match(kindText(far, "walk"), /인도 표시 없는 터널·지하차도 1곳$/);
});

test("기차역: 가장 가까운 길이 선로 건너편이어도 역 앞 길로, 역이 아니면 그대로", () => {
  // 역 뒷길(북쪽 44m)과 앞길(남쪽 111m)은 동쪽 끝 1.8km 를 돌아야 이어짐
  const back = { flag: 0, pts: [[37.0014, 127], [37.0014, 127.01]] }, side = { flag: 0, pts: [[37.0014, 127.01], [37, 127.01]] }, front = { flag: 0, pts: [[37, 127], [37, 127.01]] };
  const links = [back, side, front], st = [37.001, 127.001], stop = [37, 127.003];
  const old = route(links, st, stop), near = route(links, st, stop, "walk", [true, false]), home = route(links, stop, st, "walk", [false, true]);
  assert.ok(old.m > 1200, String(old.m));
  assert.ok(near.m > 200 && near.m < 330, String(near.m));
  assert.equal(home.m, near.m);
  assert.deepEqual(near.gaps[0][0], st);
  assert.ok(Math.abs(near.gaps[0][1][0] - 37) < 1e-7);
  assert.ok(Math.abs(near.pts.at(-1)[1] - 127.003) < 1e-7);
  assert.equal(route(links, st, stop, "bicycle", [true, true]).m, route(links, st, stop, "bicycle").m);   // 자전거는 그대로
  assert.ok(nearStation(st, [[37.0015, 127.001]]) && !nearStation(st, [[37.004, 127.001]]));
});

test("기차역 옆 보행자 길에 붙어도 따로 떨어진 도로 쪽 길을 놓치지 않음", () => {
  const L = (flag, ...p) => ({ flag, pts: p });
  const links = [L(16, [37.0013, 127], [37.0013, 127.002]), L(0, [37.0013, 127.002], [37.008, 127.002]), L(0, [37.008, 127.002], [37.008, 127.009]), L(0, [37.008, 127.009], [37.0009, 127.009]),
    L(0, [37.0009, 127.009], [37.0009, 127.0055]), L(0, [37.0002, 127], [37.0002, 127.002]), L(0, [37.0002, 127.002], [36.997, 127.002]), L(0, [36.997, 127.002], [36.997, 127.009]),
    L(0, [36.997, 127.009], [37.0009, 127.009]), L(0, [37.0006, 127.0005], [37.0006, 127.007])];
  assert.ok(route(links, [37.001, 127.001], [37.0008, 127.006], "walk", [true, false]).m < 600);
});
