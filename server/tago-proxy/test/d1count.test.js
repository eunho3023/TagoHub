import { test } from "node:test";
import assert from "node:assert/strict";
import { countingDb, flushReads, readKey, _resetCount, _pending } from "../src/d1count.js";
import { extraChecks } from "../src/health.js";

/** D1 흉내: 질의마다 meta.rows_read 를 줌, poll_meta 쓰기는 기억 */
function fakeD1(rowsRead = 10) {
  const meta = new Map();
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: sql.startsWith("SELECT v FROM poll_meta") ? (meta.has(args[0]) ? [{ v: meta.get(args[0]) }] : []) : [{ a: 1 }, { a: 2 }], meta: { rows_read: rowsRead } }),
    first: async () => { const r = await stmt(sql, args).all(); return r.results[0] ?? null; },
    run: async () => {
      if (sql.startsWith("INSERT INTO poll_meta")) meta.set(args[0], (meta.get(args[0]) || 0) + args[1]);
      return { meta: { rows_read: rowsRead } };
    },
  });
  return { meta, prepare: (sql) => stmt(sql), batch: async (l) => l.map(() => ({ meta: { rows_read: rowsRead } })) };
}

test("D1 읽은 줄 수를 더해 1분에 한 번 poll_meta 에 (first 는 all 로 물어 첫 줄)", async () => {
  _resetCount();
  const raw = fakeD1(10), db = countingDb(raw);
  assert.deepEqual(await db.prepare("SELECT a FROM t").first(), { a: 1 });
  assert.equal(await db.prepare("SELECT a FROM t").first("a"), 1);
  await db.prepare("SELECT a FROM t").all();
  await db.prepare("UPDATE t SET a = 1").bind().run();
  await db.batch([db.prepare("x"), db.prepare("y")]);
  assert.equal(_pending(), 60);
  const now = Date.UTC(2026, 11, 2, 3, 0);
  assert.equal(await flushReads(db, now), 60);
  assert.equal(raw.meta.get(readKey(now)), 60);
  assert.equal(readKey(now), "d1read:2026-12-02");
  await db.prepare("SELECT a FROM t").all();
  assert.equal(await flushReads(db, now + 1000), 0);      // 1분 안에는 안 씀
  assert.equal(await flushReads(db, now + 61000), 10);
  assert.equal(countingDb(db), db);                        // 두 번 감싸지 않음
});

test("/w/health: 오늘 D1 읽기 줄 (80% 넘으면 고장)", async () => {
  const now = Date.UTC(2026, 11, 2, 3, 0);
  const raw = fakeD1(0);
  raw.meta.set(readKey(now), 1_200_000);
  let row = (await extraChecks({ DB: raw }, now)).find((c) => c.name === "d1_reads");
  assert.equal(row.ok, true); assert.match(row.msg, /^120만 줄 · 하루 한도 500만의 24%/);
  raw.meta.set(readKey(now), 4_300_000);
  row = (await extraChecks({ DB: raw }, now)).find((c) => c.name === "d1_reads");
  assert.equal(row.ok, false);
});
