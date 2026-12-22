import { test } from "node:test";
import assert from "node:assert/strict";
import { countingDb, flushReads, readKey, writeKey, roomToWrite, _resetCount, _pending } from "../src/d1count.js";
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

test("쓴 줄: 6만을 넘으면 부가 기록을 멈추고, 날이 바뀌면(UTC) 다시 씀", async () => {
  _resetCount();
  const now = Date.UTC(2026, 11, 22, 12, 0);
  let total = 59_000, fail = false;
  const db = countingDb({
    prepare: (sql) => { const st = { bind: (...a) => { st.a = a; return st; },
      all: async () => ({ results: [], meta: { rows_read: 1 } }),
      first: async () => { total += st.a[1]; return { v: total }; },
      run: async () => { if (fail && /poll_meta \(k, v\)/.test(sql)) throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row write limit."); return { meta: { rows_read: 1, rows_written: 700 } }; } }; return st; },
  });
  await db.prepare("INSERT x").run();
  assert.equal(roomToWrite(now), true);
  await flushReads(db, now);                    // 다른 서버가 쓴 59,000 + 702
  assert.equal(roomToWrite(now), true);
  await db.prepare("INSERT x").run();
  assert.equal(roomToWrite(now), false);
  assert.equal(roomToWrite(now + 86400000), true);
  assert.equal(writeKey(now), "d1write:2026-12-22");
  _resetCount(); fail = true;                   // 벌써 막혔으면 오늘은 그만
  await db.prepare("SELECT x").all();
  await flushReads(db, now);
  assert.equal(roomToWrite(now), false);
});

test("/w/health: 오늘 D1 쓰기 줄 (90% 넘으면 고장)", async () => {
  const now = Date.UTC(2026, 11, 22, 3, 0), raw = fakeD1(0);
  raw.meta.set(writeKey(now), 64_000);
  let row = (await extraChecks({ DB: raw }, now)).find((c) => c.name === "d1_writes");
  assert.equal(row.ok, true); assert.match(row.msg, /64% · 운행 기록 모으기는/);
  raw.meta.set(writeKey(now), 95_000);
  row = (await extraChecks({ DB: raw }, now)).find((c) => c.name === "d1_writes");
  assert.equal(row.ok, false);
});
