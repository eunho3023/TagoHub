import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile, dotKey, lineKey } from "../site/js/mapdiff.js";

test("지도 그림 맞추기: 같은 모양은 그대로 두고, 새것만 만들고 없어진 것만 지움", () => {
  let made = 0;
  const removed = [];
  const make = (d) => ({ obj: ++made, id: d.id });
  const remove = (o) => removed.push(o.id);
  const a = { id: "s1", lat: 37.5, lng: 127, color: "#00f", ring: "#fff", r: 5 };
  const b = { id: "s2", lat: 37.6, lng: 127, color: "#00f", ring: "#fff", r: 5 };
  let cur = reconcile(new Map(), [a, b], dotKey, make, remove);
  assert.equal(made, 2);
  const first = cur.get(dotKey(a));
  // 지도를 옮겨 다시 그려도 그대로인 점은 다시 만들지 않음, 사라진 b 만 지움, 새 c 만 만듦
  const c = { ...b, id: "s3", lat: 37.7 };
  cur = reconcile(cur, [{ ...a }, c], dotKey, make, remove);
  assert.equal(made, 3);
  assert.deepEqual(removed, ["s2"]);
  assert.equal(cur.get(dotKey(a)), first);
  // 모양이 바뀌면(고른 정류장 빨강 + 이름표) 새로 만듦
  cur = reconcile(cur, [{ ...a, color: "#D7262E", label: "시청" }, c], dotKey, make, remove);
  assert.equal(made, 4);
  assert.deepEqual(removed, ["s2", "s1"]);
  // 같은 것 두 번은 한 번만
  cur = reconcile(cur, [c, { ...c }], dotKey, make, remove);
  assert.equal(cur.size, 1);
  // 선: 꼭짓점·색이 같으면 같은 열쇠
  const l = { pts: [[37.5, 127], [37.6, 127.1]], color: "#0f0", width: 4 };
  assert.equal(lineKey(l), lineKey({ ...l, pts: l.pts.map((p) => [...p]) }));
  assert.notEqual(lineKey(l), lineKey({ ...l, color: "#f00" }));
  assert.notEqual(lineKey(l), lineKey({ ...l, pts: [[37.5, 127], [37.6, 127.2]] }));
});

test("빽빽한 점 솎기: 300개 넘을 때만, 화면 22px 칸마다 하나, 고른 점은 늘 남김", async () => {
  const { thinDots } = await import("../site/js/mapdiff.js");
  // 1px = 5m (줌 15 쯤) → 칸 110m. 같은 자리 두 점(길 건너 정류장 30m)은 하나로
  const near = [];
  for (let i = 0; i < 200; i++) {
    const lat = 37.5 + Math.floor(i / 20) * 0.002, lng = 127 + (i % 20) * 0.0025;
    near.push({ id: "a" + i, lat, lng }, { id: "b" + i, lat: lat + 0.0002, lng });
  }
  const out = thinDots(near, 5);
  assert.ok(out.length < 300 && out.length >= 200, `남은 점 ${out.length}`);   // 칸 경계에 걸친 쌍은 둘 다 남을 수 있음
  assert.equal(thinDots(near.slice(0, 300), 5).length, 300);                // 300개까지는 그대로
  const picked = { ...near[1], id: "picked", labelUp: true, label: "시청" };
  assert.ok(thinDots([...near, picked], 5).some((d) => d.id === "picked"));  // 고른 정류장은 남음
  const train = { ...near[1], id: "tr:r:2", label: "KTX 2" }, bus = { ...near[1], id: "lb:1", bus3d: { no: "9" } };
  assert.deepEqual(thinDots([...near, train, bus], 5).slice(-2), [train, bus]);   // 달리는 열차·버스도 남음 (정류장 위를 지날 때 깜박였음)
  assert.equal(thinDots(near, null), near);                                // 축척을 모르면 그대로
});

test("움직이는 점: id 가 같으면 자리만 옮겨 같은 그림을 씀 (달리는 열차를 눌러도 반응 없던 것, 2026-12-08)", async () => {
  const { dotKeys } = await import("../site/js/mapdiff.js");
  let made = 0;
  const moved = [];
  const make = (d) => ({ n: ++made, at: [d.lat, d.lng] });
  const move = (o, d) => { o.at = [d.lat, d.lng]; moved.push(o.n); };
  const t = { id: "tr:r:274", lat: 36.33, lng: 127.43, color: "#00f", ring: "#fff", r: 8, label: "KTX-산천 274", dir: 10 };
  let cur = reconcile(new Map(), [t], dotKeys(), make, () => {}, move);
  const first = [...cur.values()][0];
  cur = reconcile(cur, [{ ...t, lat: 36.34 }], dotKeys(), make, () => {}, move);
  assert.equal(made, 1);
  assert.equal([...cur.values()][0], first);
  assert.deepEqual(first.at, [36.34, 127.43]);
  // 진행 방향 각도만 바뀌면 그대로 옮김 (화살표는 map.js 가 돌림), 열차는 이름표도 map.js 가 바꿈 (깜박이지 않게), 다른 점은 이름표가 바뀌면 새로
  cur = reconcile(cur, [{ ...t, lat: 36.35, dir: 200 }], dotKeys(), make, () => {}, move);
  assert.equal(made, 1);
  cur = reconcile(cur, [{ ...t, lat: 36.35, label: "KTX 274" }], dotKeys(), make, () => {}, move);
  assert.equal(made, 1);
  cur = reconcile(cur, [{ ...t, id: "x", label: "가" }], dotKeys(), make, () => {}, move);
  cur = reconcile(cur, [{ ...t, id: "x", label: "나" }], dotKeys(), make, () => {}, move);
  assert.equal(made, 3);
  // id 가 없는 점·같은 id 가 두 번이면 위치까지 열쇠로 (서로 다른 점이 하나로 합쳐지지 않게)
  const a = { lat: 37.5, lng: 127, color: "#0f0", ring: "#fff", r: 5 };
  cur = reconcile(cur, [a, { ...a, lat: 37.6 }, { ...t, id: "x" }, { ...t, id: "x", lat: 1 }], dotKeys(), make, () => {}, move);
  assert.equal(cur.size, 4);
});

test("미끄러지는 길: 꺾이는 점을 지나며 길이 비율대로", async () => {
  const { glidePath } = await import("../site/js/mapdiff.js");
  const at = glidePath([0, 0], [1, 1], [[0, 1]]);   // ㄱ자: 위로 1, 옆으로 1 (적도 근처)
  assert.deepEqual(at(0), [0, 0]);
  const mid = at(0.5);
  assert.ok(Math.abs(mid[0]) < 1e-6 && Math.abs(mid[1] - 1) < 1e-3, JSON.stringify(mid));   // 모서리
  const q = at(0.75);
  assert.ok(Math.abs(q[0] - 0.5) < 1e-2 && Math.abs(q[1] - 1) < 1e-6);
  assert.deepEqual(at(1), [1, 1]);
  assert.deepEqual(glidePath([0, 0], [2, 0], null)(0.5), [1, 0]);
});

test("연하게 그리는 버스(정류장 자리)로 바뀌면 그림을 새로 만듦", async () => {
  const { dotShapeKey, dotKey } = await import("../site/js/mapdiff.js");
  const d = (faint) => ({ id: "b:1", lat: 37, lng: 127, bus3d: { no: "147", faint } });
  assert.notEqual(dotShapeKey(d(true)), dotShapeKey(d(false)));
  assert.notEqual(dotKey(d(true)), dotKey(d(false)));
  assert.equal(dotShapeKey(d(false)), dotShapeKey(d(undefined)));
});
