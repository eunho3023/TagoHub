import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globalLimiter, cleanHits, chunkOf } from "../src/globallimit.js";
import { kindLimiter, memLimiter, KIND_LIMITS } from "../src/memlimit.js";

function d1() {
  const db = new DatabaseSync(":memory:"); let writes = 0;
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => { if (/^INSERT/.test(sql)) writes++; return db.prepare(sql).get(...args) ?? null; },
    run: async () => { db.prepare(sql).run(...args); return {}; },
  });
  return { prepare: (sql) => stmt(sql), writes: () => writes };
}
/** 서버 인스턴스 하나 (메모리는 따로, 저장소는 함께) */
const server = (db, now, o = {}) => globalLimiter({ mem: kindLimiter(memLimiter({ now }), KIND_LIMITS, { now }), now, ...o })(db);

test("여러 서버로 나뉘어도 AI 검색은 합쳐서 1분 10번", async () => {
  let t = 0; const db = d1(), now = () => t, s = [0, 1, 2, 3].map(() => server(db, now));
  let ok = 0;
  for (let i = 0; i < 40; i++) if ((await s[i % 4].limit({ key: "ai:1.1.1.1" })).success) ok++;
  assert.equal(ok, 10);
  assert.equal((await s[0].limit({ key: "ai:2.2.2.2" })).success, true);
  t = 60_000;
  assert.equal((await s[1].limit({ key: "ai:1.1.1.1" })).success, true);
});

test("화면 자료: 보통 쓰는 만큼은 저장소에 안 씀, 몰아치면 여러 서버를 합쳐 막음", async () => {
  const db = d1(), now = () => 0, s = [0, 1, 2, 3].map(() => server(db, now));
  for (let i = 0; i < 800; i++) assert.equal((await s[i % 4].limit({ key: "1.1.1.1" })).success, true);
  assert.equal(db.writes(), 0);
  let ok = 800;
  for (let i = 0; i < 8000; i++) if ((await s[i % 4].limit({ key: "1.1.1.1" })).success) ok++;
  assert.ok(ok >= 3000 && ok <= 3000 + 4 * chunkOf(3000), "통과 " + ok);
  assert.ok(db.writes() < 30);
});

test("저장소가 안 되거나 하루 쓰기를 다 쓰면 서버 안 한도만", async () => {
  const bad = { prepare: () => { throw new Error("D1"); } };
  const a = server(bad, () => 0);
  for (let i = 0; i < 10; i++) assert.equal((await a.limit({ key: "ai:1" })).success, true);
  assert.equal((await a.limit({ key: "ai:1" })).success, false);
  const db = d1(), b = server(db, () => 0, { dayWrites: 3 });
  for (let i = 0; i < 10; i++) await b.limit({ key: "ai:1" });
  assert.equal(db.writes(), 3);
});

test("지난 기록 지우기, 주소는 해시로만", async () => {
  const db = d1();
  await cleanHits(db, 0);   // 표가 없어도 됨
  await server(db, () => 0).limit({ key: "ai:9.9.9.9" });
  assert.doesNotMatch((await db.prepare("SELECT key FROM rate_hits").first()).key, /9\.9/);
  await cleanHits(db, 3600_000);
  assert.equal(await db.prepare("SELECT key FROM rate_hits").first(), null);
});
