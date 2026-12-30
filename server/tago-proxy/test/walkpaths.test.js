import { test } from "node:test";
import assert from "node:assert/strict";
import { build, apply, encode, decode, utmk, midTm, restrict, LinkKinds, Areas, joinBridges } from "../../../pipeline/build_walk_paths.mjs";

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

test("끊긴 다리: 표준노드링크 교량으로 잇고, 이미 이어졌거나 조금만 돌면 되는 곳·두 번째 실행에는 안 넣음", () => {
  // 강 남쪽 길과 북쪽 길, 가운데 떨어진 토막 하나 (도로중심선이 두 곳에서 끊김)
  const south = { flag: 0, pts: [[Y - 600, X], [Y, X]] }, mid = { flag: 4, pts: [[Y + 200, X], [Y + 400, X]] }, north = { flag: 0, pts: [[Y + 600, X], [Y + 1200, X]] };
  const links = [south, mid, north], line = (a, b, d = 5) => [[Y + a, X + d], [Y + b, X + d]];
  // 첫 링크는 남쪽 길 가운데에서 시작해 토막 가운데까지, 다음 링크는 붙을 길이 없는 노드를 지나 북쪽 길로
  const nl = [{ id: "1", f: "a", t: "b", pts: line(-100, 300) }, { id: "2", f: "b", t: "c", pts: line(300, 500) }, { id: "3", f: "c", t: "d", pts: line(500, 800) }, { id: "4", f: "d", t: "c", pts: line(800, 500) }];
  const r = joinBridges(read(links), nl);
  assert.equal(r.add.length, 2);
  assert.ok(r.add.every((l) => l.flag === 2));
  // 이미 길이 있는 곳에는 겹쳐 넣지 않고 빈 곳만 (Y~Y+200, Y+400~Y+600)
  assert.deepEqual(r.add.map((l) => [l.pts[0], l.pts.at(-1)].map((p) => p.join()).sort()).sort(), [[[Y, X], [Y + 200, X]], [[Y + 400, X], [Y + 600, X]]].map((l) => l.map(String)));
  const out = apply(links, null, r.cuts.get(key), r.add);
  // 끝이 다른 길 가운데에 닿기만 하고 안 이어진 곳은 그 길을 잘라 이음
  const touch = [{ flag: 0, pts: [[Y - 600, X], [Y, X]] }, { flag: 0, pts: [[Y - 200, X + 6], [Y + 800, X + 6]] }], t = joinBridges(read(touch), [{ id: "1", f: "a", t: "b", pts: line(-500, 700, 3) }]);
  assert.equal(t.add.length, 1);
  assert.ok(t.m < 40 && t.cuts.get(key).has(1), "짧게 이음 " + t.m);
  assert.equal(joinBridges(read(out), nl).add.length, 0);
  // 옆에 멀쩡한 길이 있으면 넣지 않음
  const side = { flag: 0, pts: [[Y, X], [Y, X + 60], [Y + 600, X + 60], [Y + 600, X]] };
  assert.equal(joinBridges(read([south, north, side]), nl).add.length, 0);
  // 다리 밑 강변 자전거길과 직각으로 지나는 길에는 붙지 않음
  assert.equal(joinBridges(read([{ flag: 16, pts: [[Y - 600, X], [Y, X]] }, { flag: 0, pts: [[Y + 800, X - 300], [Y + 800, X + 300]] }]), nl).add.length, 0);
});

test("육교: 양 끝이 다른 길에 닿을 때만", () => {
  const links = [{ flag: 0, pts: [[Y, X], [Y, X + 300]] }, { flag: 0, pts: [[Y + 60, X], [Y + 60, X + 300]] }], ring = [[Y + 5, X + 150], [Y + 5, X + 154], [Y + 55, X + 154], [Y + 55, X + 150]];
  const r = build(read(links), [], [ring], new Areas());
  assert.equal(r.n.deck, 1);
  assert.equal(r.add[0].flag, 32);
  assert.equal(build(read([links[0]]), [], [ring], new Areas()).n.deck, 0);
});

test("좌표: 표준노드링크(중부원점) → 위경도", () => {
  const [la, ln] = midTm(200000, 600000);
  assert.ok(Math.abs(la - 38) < 1e-9 && Math.abs(ln - 127) < 1e-9);
});

test("자동차 전용도로와 나란한 길은 빼고, 인도 있는 길·고가 밑 일반 도로·직각으로 지나는 길은 남김", () => {
  const kinds = new LinkKinds(), none = new Areas(), road = [[Y, X], [Y, X + 600]];
  kinds.add(1, road); kinds.close();
  assert.deepEqual(restrict({ flag: 0, pts: [[Y + 3, X], [Y + 3, X + 600]] }, kinds, none), []);
  assert.equal(restrict({ flag: 4, pts: road }, kinds, none).length, 1);
  assert.equal(restrict({ flag: 0, pts: [[Y - 300, X + 300], [Y + 300, X + 300]] }, kinds, none).length, 1);
  assert.equal(restrict({ flag: 0, pts: [[Y + 15, X], [Y + 15, X + 600]] }, kinds, none).length, 1);   // 16m 옆 길
  // 길 가운데만 전용도로와 겹치면 그 부분만 빠지고 앞뒤는 남음
  const part = restrict({ flag: 1, pts: [[Y, X - 400], [Y, X + 1000]] }, kinds, none);
  assert.equal(part.length, 2);
  assert.ok(part[0].pts.at(-1)[1] < X + 20 && part[1].pts[0][1] > X + 580 && part.every((l) => l.flag === 1));
  // 고가 밑 일반 도로: 더 가까운 링크가 일반 도로
  kinds.add(0, [[Y + 4, X], [Y + 4, X + 600]], true);
  assert.equal(restrict({ flag: 0, pts: [[Y + 5, X], [Y + 5, X + 600]] }, kinds, none).length, 1);
});

test("인도 없는 터널·지하차도 부분만 잘라 표시 64, 이은 자리는 같은 점", () => {
  const t = new Areas(); t.add([[Y - 8, X + 200], [Y - 8, X + 500], [Y + 8, X + 500], [Y + 8, X + 200]]);
  const l = { flag: 0, pts: [[Y, X], [Y, X + 350], [Y, X + 800]] }, out = restrict(l, new LinkKinds(), t);
  assert.deepEqual(out.map((x) => x.flag), [0, 64, 0]);
  assert.deepEqual(out[0].pts.at(-1), out[1].pts[0]);
  assert.deepEqual(out[1].pts.at(-1), out[2].pts[0]);
  assert.deepEqual([out[0].pts[0], out[2].pts.at(-1)], [l.pts[0], l.pts[2]]);
  assert.equal(restrict({ ...l, flag: 4 }, new LinkKinds(), t).length, 1);
  // 터널 위를 가로지르는 길
  assert.equal(restrict({ flag: 0, pts: [[Y - 300, X + 300], [Y + 300, X + 300]] }, new LinkKinds(), t).length, 1);
});
