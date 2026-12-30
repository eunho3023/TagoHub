import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { coverageStep, handleCoverage, roadBySido, sidoWarnings, _resetCoverageMemo } from "../src/coverage.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: (sql) => stmt(sql) };
}
const assets = (files) => ({ fetch: async (req) => { const p = new URL(req.url).pathname.slice(1); return files[p] ? new Response(JSON.stringify(files[p])) : new Response("", { status: 404 }); } });

test("도로 수신률을 칸에서 시도로 나눔: 오래된 칸은 빼고 100% 넘으면 100%", () => {
  const now = 10 * 3600 * 1000;
  const counts = { A: { 대전: 60, 충남: 40 }, B: { 충남: 100 }, C: { 충남: 50 } };
  const got = { A: { n: 50, at: now }, B: { n: 150, at: now }, C: { n: 50, at: 0 } };
  const r = roadBySido(counts, got, now);
  assert.deepEqual(r.대전, { pct: 50, tiles: 1, checked: 1 });
  // 충남: A 40×0.5 + B 100×1 = 120 / 140
  assert.deepEqual(r.충남, { pct: 86, tiles: 3, checked: 2 });
});

test("눈여겨볼 것: 순서·첫막차·경로·도로 수신이 모자라면 적음", () => {
  assert.deepEqual(sidoWarnings({ stops: 10, routes: 10, seq: 10, times: 10, shape: 10, gbis: 0, road: { pct: 90 } }), []);
  assert.deepEqual(sidoWarnings({ stops: 10, routes: 10, seq: 8, times: 4, shape: 5, gbis: 0, road: { pct: 30 } }),
    ["정류장 순서 없는 노선 2개", "첫차·막차 없는 노선 6개", "실제 경로 없는 노선 5개", "도로 소통 수신 30%"]);
  assert.deepEqual(sidoWarnings({ stops: 0, routes: 0, seq: 0, times: 0, shape: 0, gbis: 0, road: null }), ["정류장 자료 없음", "노선 자료 없음"]);
});

test("예약 작업이 한 칸씩 돌고, /w/coverage 가 버스 자료와 도로 수신을 합침", async () => {
  _resetCoverageMemo();
  const env = {
    DB: d1(),
    ASSETS: assets({
      "data/files/road_links/index.json": { T: 0.5, tiles: ["254_71", "254_72"], n: { "254_71": { 전북: 100 }, "254_72": { 대전: 80, 충남: 20 } } },
      "data/files/road_links/express.json": { l: [["e1", "p", "q", "", 0]] },
      "data/manifest.json": { built: 1000, dbVersion: "v1", sido: { 전북: { stops: 5, routes: 4, seq: 4, times: 1, shape: 4, realtime: 4, gbis: 0 } } },
    }),
  };
  const asked = [];
  const getTile = async (t) => { asked.push(t); return t === "254_71" ? { s: { a: 1, b: 2, e1: 80 } } : { s: Object.fromEntries([...Array(100)].map((_, i) => ["x" + i, 30])) }; };
  const now = 2000 * 1000;
  assert.deepEqual(await coverageStep(env, getTile, now), { tile: "254_71", n: 2 });
  assert.deepEqual(await coverageStep(env, getTile, now), { tile: "254_72", n: 100 });
  assert.deepEqual(await coverageStep(env, async () => ({ pending: true }), now), { tile: "254_71", skipped: true });
  assert.deepEqual(asked, ["254_71", "254_72"]);
  const j = await (await handleCoverage(env, now)).json();
  const by = Object.fromEntries(j.sido.map((s) => [s.name, s]));
  assert.equal(j.roadChecked, 2);
  assert.equal(by.전북.road.pct, 2);
  assert.deepEqual(by.전북.pct, { seq: 100, times: 25, shape: 100, realtime: 100 });
  assert.ok(by.전북.warn.includes("첫차·막차 없는 노선 3개") && by.전북.warn.includes("도로 소통 수신 2%"));
  assert.equal(by.대전.road.pct, 100);
  assert.equal(j.stale, false);
  assert.equal(j.hasBus, true);
});
