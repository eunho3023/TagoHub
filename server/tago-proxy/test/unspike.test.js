import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unspike, fixTsv, fixSubway } from "../../../pipeline/unspike.mjs";
import { decodePath } from "../site/js/trainpos.js";

const asset = (n) => readFileSync(new URL(`../../../app/src/main/assets/${n}`, import.meta.url), "utf8");
// 위도 36 근처 동쪽으로 [m] 미터
const E = (m, n = 0) => [36 + n / 110540, 127 + m / (111320 * Math.cos((36 * Math.PI) / 180))];

/** 가장 크게 되돌아가는 곳 (꺾임이 120도 넘는 점의 짧은 쪽 길이, m) */
function worstBack(pts) {
  const c = Math.cos((pts[0][0] * Math.PI) / 180), P = pts.map(([a, b]) => [b * 111320 * c, a * 110540]);
  let w = 0;
  for (let i = 1; i + 1 < P.length; i++) {
    const ax = P[i][0] - P[i - 1][0], ay = P[i][1] - P[i - 1][1], bx = P[i + 1][0] - P[i][0], by = P[i + 1][1] - P[i][1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!la || !lb) continue;
    if ((Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / la / lb))) * 180) / Math.PI > 120) w = Math.max(w, Math.min(la, lb));
  }
  return w;
}

test("선로 모양: 갈림목을 지나쳤다 되돌아오는 곳을 잘라 냄 (양 끝 점은 그대로)", () => {
  // 0 → 1000m → 1800m 까지 갔다가 옆 선로(20m 북쪽)로 1000m 까지 돌아와 다시 북쪽으로
  const pts = [E(0), E(1000), E(1800), E(1800, 20), E(1000, 20), E(1000, 900)];
  const u = unspike(pts);
  assert.deepEqual(u[0], pts[0]);
  assert.deepEqual(u.at(-1), pts.at(-1));
  assert.equal(worstBack(u), 0);
  assert.ok(u.every(([la, ln]) => ln <= E(1001)[1]), "1000m 넘어 간 점이 없어야 함");
});

test("선로 모양: 처음·끝 역을 지나쳤다 돌아오는 곳도 자름", () => {
  const start = [E(0), E(-700), E(-700, 15), E(2000, 15)];
  const a = unspike(start);
  assert.deepEqual(a[0], start[0]);
  assert.equal(worstBack(a), 0);
  const end = [E(0), E(2700), E(2700, 15), E(2000, 15)];
  const b = unspike(end);
  assert.deepEqual(b.at(-1), end.at(-1));
  assert.equal(worstBack(b), 0);
  assert.ok(b.every(([, ln]) => ln <= E(2061)[1]));
});

test("선로 모양: 보통 굽은 길·되돌아오지 않는 길은 그대로 (같은 배열)", () => {
  const curve = [E(0), E(1000), E(1000, 1000), E(0, 1000)];   // 90도씩 두 번 꺾는 U자 (돌아오는 길이 1km 떨어짐)
  assert.equal(unspike(curve), curve);
  const line = [E(0), E(500), E(1000)];
  assert.equal(unspike(line), line);
});

test("자료: 기차·도시철도·수도권 지하철 선로 모양에 되돌아오는 곳이 없음 (사용자 제보 2026-12-20 와리가리)", () => {
  for (const n of ["rail_paths.tsv", "metro_paths.tsv"]) {
    const [, fixed] = fixTsv(asset(n));
    assert.equal(fixed, 0, n + " 에 고칠 곳이 남음: node pipeline/unspike.mjs");
    for (const l of asset(n).split("\n")) {
      const f = l.replace(/\r$/, "").split("\t");
      if (f.length < 3) continue;
      const pts = f[f.length - 1].split(";").map((p) => p.split(",").map(Number));
      assert.ok(worstBack(pts) < 20, `${n} ${f.slice(0, -1).join(">")} 되돌아감 ${Math.round(worstBack(pts))}m`);
    }
  }
  const sub = asset("subway_lines.json");
  assert.equal(fixSubway(sub)[1], 0, "subway_lines.json 에 고칠 곳이 남음: node pipeline/unspike.mjs");
  for (const l of Object.values(JSON.parse(sub))) for (const s of l.paths || []) if (s) assert.ok(worstBack(decodePath(s)) < 20, l.name);
});
