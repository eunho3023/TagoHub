import { test } from "node:test";
import assert from "node:assert/strict";
import { build, apply, encode, decode, utmk, Areas } from "../../../pipeline/build_walk_paths.mjs";

// 0.05° 칸 (730, 2546) 가운데. 1e-5° ≈ 위도 1.11m, 경도 0.89m
const Y = 730 * 5000 + 2500, X = 2546 * 5000 + 2500, key = "730_2546";
const read = (links) => (k) => (k === key ? links : []);

test("좌표: 연속수치지형도(UTM-K) → 위경도", () => {
  const [la, ln] = utmk(1000000, 2000000);
  assert.ok(Math.abs(la - 38) < 1e-9 && Math.abs(ln - 127.5) < 1e-9);
  // 남쪽 100km·서쪽 50km: 위도 약 0.901°, 경도 약 0.564°
  const [a, b] = utmk(950000, 1900000);
  assert.ok(Math.abs(a - 37.0977) < 0.002 && Math.abs(b - 126.9375) < 0.002, a + "," + b);
});

test("나란한 인도는 가까운 길에 표시, 직각으로 지나는 길에는 안 붙음", () => {
  const links = [{ flag: 1, pts: [[Y, X], [Y, X + 300]] }, { flag: 0, pts: [[Y - 100, X + 150], [Y + 100, X + 150]] }];
  const r = build(read(links), [{ bikeOnly: false, bike: true, pts: [[Y + 8, X], [Y + 8, X + 300]] }], [], new Areas());
  assert.deepEqual([...r.flags.get(key)], [[0, 12]]);
  assert.equal(apply(links, r.flags.get(key), null, null)[0].flag, 13);
  // 길의 절반이 안 되면 안 붙임
  assert.equal(build(read(links), [{ bikeOnly: false, bike: false, pts: [[Y + 8, X], [Y + 8, X + 90]] }], [], new Areas()).flags.size, 0);
});

test("찻길과 떨어진 자전거도로는 새 길로 넣고 가까운 길을 잘라 이음 (다리 위 길에는 안 이음)", () => {
  const links = [{ flag: 0, pts: [[Y, X], [Y, X + 300]] }], side = () => [{ bikeOnly: true, bike: true, pts: [[Y + 20, X + 150], [Y + 400, X + 150]] }];
  const r = build(read(links), side(), [], new Areas());
  assert.equal(r.n.path, 1);
  const out = decode(encode(apply(links, r.flags.get(key), r.cuts.get(key), r.add), 730, 2546), 730, 2546);
  assert.equal(out.length, 4);   // 잘린 찻길 둘 + 자전거도로 + 잇는 짧은 길
  const mid = [Y, X + 150];
  assert.deepEqual(out[0].pts.at(-1), mid);
  assert.deepEqual(out[1].pts[0], mid);
  assert.ok(out.some((l) => l.flag === 16 && l.pts.some((p) => p[0] === mid[0] && p[1] === mid[1])));
  const deck = new Areas(); deck.add([[Y - 10, X + 100], [Y - 10, X + 200], [Y + 10, X + 200], [Y + 10, X + 100]]);
  assert.equal(build(read(links), side(), [], deck).n.join, 0);
});

test("육교: 양 끝이 다른 길에 닿을 때만", () => {
  const links = [{ flag: 0, pts: [[Y, X], [Y, X + 300]] }, { flag: 0, pts: [[Y + 60, X], [Y + 60, X + 300]] }], ring = [[Y + 5, X + 150], [Y + 5, X + 154], [Y + 55, X + 154], [Y + 55, X + 150]];
  const r = build(read(links), [], [ring], new Areas());
  assert.equal(r.n.deck, 1);
  assert.equal(r.add[0].flag, 32);
  assert.equal(build(read([links[0]]), [], [ring], new Areas()).n.deck, 0);
});
