import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { nextGpsRoute } from "../src/gps.js";

/** D1 흉내 (node:sqlite) */
function d1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { raw: db, prepare: (sql) => stmt(sql) };
}

test("GPS 노선 고르기: 관심 노선 먼저(색인으로 몇 줄만), 관심 밖은 10분에 한 번만 (D1 읽기 줄이기, 2026-12-02)", async () => {
  const db = d1();
  const now = 1_800_000_000_000 + 60000;   // 10분 경계가 아님
  db.raw.exec(`CREATE TABLE route_interest (route_id TEXT PRIMARY KEY, city TEXT, score REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL, polled INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;`);
  await nextGpsRoute(db, now);   // 표 만들기
  const cells = (id, n) => { for (let i = 0; i < n; i++) db.raw.prepare("INSERT INTO gps_cells VALUES (?, ?, 37, 127, ?, 1)").run(id, "c" + i, i); };
  db.raw.prepare("INSERT INTO gps_routes (route_id, city, cells, built, tried) VALUES ('HOT', '21', 40, 0, 5), ('COLD', '21', 40, 0, 0)").run();
  cells("HOT", 40); cells("COLD", 40);
  db.raw.prepare("INSERT INTO route_interest VALUES ('HOT', '21', 9, ?, 0)").run(now);
  assert.equal((await nextGpsRoute(db, now)).route_id, "HOT");                  // 덜 해 본 COLD 보다 관심 노선
  db.raw.prepare("UPDATE gps_routes SET built = 40 WHERE route_id = 'HOT'").run();
  assert.equal(await nextGpsRoute(db, now), null);                               // 관심 밖은 10분 경계에서만
  assert.equal((await nextGpsRoute(db, 1_800_000_000_000)).route_id, "COLD");    // 1,800,000,000,000 ms = 정확히 10분 경계
  // poll.js 가 만드는 색인이 있으면 관심도 질의가 표를 다 훑지 않음
  db.raw.exec("CREATE INDEX route_interest_score ON route_interest (score DESC)");
  const plan = db.raw.prepare("EXPLAIN QUERY PLAN SELECT route_id, score FROM route_interest WHERE at > ? ORDER BY score DESC LIMIT 30").all(0);
  assert.ok(plan.some((p) => /route_interest_score/.test(p.detail)), JSON.stringify(plan));
  const plan2 = db.raw.prepare("EXPLAIN QUERY PLAN SELECT route_id FROM gps_routes ORDER BY tried ASC LIMIT 20").all();
  assert.ok(plan2.some((p) => /gps_routes_tried/.test(p.detail)), JSON.stringify(plan2));
});
