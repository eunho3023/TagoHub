import { test } from "node:test";
import assert from "node:assert/strict";
import { clean, bundle, points, handleEdits, isAdmin, cleanLates, kstDay } from "../src/edits.js";

test("고침 검사: 종류·id·좌표 범위", () => {
  assert.equal(clean("bus", "JUB305001764", [[35.8, 127.1], [35.81, 127.12]]) != null, true);
  assert.equal(clean("bus", "JUB1", [[35.8, 127.1]]), null);                 // 점 하나짜리 선
  assert.equal(clean("bus", "JUB1", [[10, 127.1], [35.8, 127.1]]), null);    // 나라 밖
  assert.equal(clean("hack", "x", [35.8, 127.1]), null);                      // 없는 종류
  assert.equal(clean("stop", "a;drop", [35.8, 127.1]), null);                  // 이상한 id
  assert.equal(clean("stop", "JJB1", [35.8123456, 127.1]), "[35.812346,127.1]");
  // 같은 자리 정류장 묶기: 다른 정류장 id 목록 (빈 목록 = 따로 떼기)
  assert.equal(clean("group", "JUB1", ["TSB2", "TSB2", "JAB3"]), '["TSB2","JAB3"]');
  assert.equal(clean("group", "JUB1", []), "[]");
  assert.equal(clean("group", "JUB1", ["JUB1"]), null);          // 자기 자신
  assert.equal(clean("group", "JUB1", ["a;drop"]), null);
  assert.equal(clean("group", "JUB1", [35.8, 127.1]), null);
  assert.equal(clean("group", "JUB1", Array.from({ length: 9 }, (_, i) => "S" + i)), null);
  assert.equal(clean("station", "2호선 강남", null), "");                      // 원래대로
  assert.equal(clean("rail", "2호선", [[37.5, 127.0], [37.51, 127.03]]) != null, true);
  // 그 밖의 지도 점 (자전거 대여소·주차장·편의시설)
  assert.equal(clean("place", "bike:ST-1234", [37.5, 127.0]), "[37.5,127]");
  assert.equal(clean("place", "park:123-4-56", [37.5, 127.0]), "[37.5,127]");
  assert.equal(clean("place", "pl:x", [10, 10]), null);                          // 나라 밖
  assert.equal(clean("station", "2호선:0222:강남", [37.4979, 127.0276]), "[37.4979,127.0276]");
});

test("배치도 고침: [정류장 id, 칸, 줄] 목록", () => {
  assert.equal(clean("layout", "JJB10001", [["S1", 0, 0], ["S2", 3, 1]]), '[["S1",0,0],["S2",3,1]]');
  assert.equal(clean("layout", "JJB10001", null), "");                              // 원래대로
  assert.equal(clean("layout", "JJB10001", [["S1", 0, 0]]), null);                  // 정류장 하나
  assert.equal(clean("layout", "JJB10001", [["S1", 0, 0], ["S1", 1, 0]]), null);    // 같은 정류장 두 번
  assert.equal(clean("layout", "JJB10001", [["S1", 0, 0], ["S2", 1.5, 0]]), null);  // 칸은 정수
  assert.equal(clean("layout", "JJB10001", [["S1", -1, 0], ["S2", 1, 0]]), null);   // 음수
  assert.equal(clean("layout", "JJB10001", [["S1", 16, 0], ["S2", 1, 0]]), null);   // 칸 상한
  assert.equal(clean("layout", "JJB10001", [["a;drop", 0, 0], ["S2", 1, 0]]), null);
  assert.equal(clean("layout", "JJB10001", [[35.8, 127.1], [35.81, 127.12]]), null); // 좌표 모양이 아님
  assert.equal(clean("layout", "JJB10001", Array.from({ length: 601 }, (_, i) => ["S" + i, i % 4, Math.floor(i / 4)])), null);
  assert.deepEqual(bundle([{ kind: "layout", id: "R1", data: '[["S1",0,0],["S2",1,0]]', at: 4 }]).layout.R1, [["S1", 0, 0], ["S2", 1, 0]]);
});

test("선 고침은 폴리라인으로 저장해 그대로 돌려받음", () => {
  const poly = clean("bus", "R1", [[35.8, 127.1], [35.81, 127.12], [35.82, 127.13]]);
  assert.deepEqual(points(poly), [[35.8, 127.1], [35.81, 127.12], [35.82, 127.13]]);
  const b = bundle([{ kind: "bus", id: "R1", data: poly, at: 5 }, { kind: "stop", id: "S1", data: "[35.8,127.1]", at: 9 }, { kind: "x", id: "?", data: "", at: 99 }]);
  assert.equal(b.bus.R1, poly);
  assert.deepEqual(b.stop.S1, [35.8, 127.1]);
  assert.equal(b.v, 9);
  assert.deepEqual(bundle([{ kind: "place", id: "pl:1", data: "[37.5,127]", at: 3 }]).place["pl:1"], [37.5, 127]);
});

/** 메모리 D1 흉내 (edits·edit_log 만) */
function fakeDb() {
  const edits = new Map(), log = [];
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    async run() { return exec(sql, args); },
    async first() { return exec(sql, args)[0] ?? null; },
    async all() { return { results: exec(sql, args) }; },
  });
  function exec(sql, a) {
    if (sql.startsWith("CREATE")) return [];
    if (sql.startsWith("SELECT kind")) return [...edits.values()];
    if (sql.startsWith("SELECT MAX(seq)")) return [{ v: log.length }];
    if (sql.startsWith("SELECT data")) return edits.has(a[0] + "|" + a[1]) ? [edits.get(a[0] + "|" + a[1])] : [];
    if (sql.startsWith("DELETE")) { edits.delete(a[0] + "|" + a[1]); return []; }
    if (sql.startsWith("INSERT OR REPLACE")) { edits.set(a[0] + "|" + a[1], { kind: a[0], id: a[1], data: a[2], at: a[3] }); return []; }
    if (sql.startsWith("INSERT INTO edit_log")) { log.push(a); return []; }
    throw new Error(sql);
  }
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); }, log };
}

test("저장 → 목록에 보임 → 원래대로 지우면 사라지고 기록은 남음", async () => {
  globalThis.caches = { default: { match: async () => null, put: async () => {}, delete: async () => true } };
  const KEY = "k".repeat(32);
  const env = { DB: fakeDb(), EDIT_ADMIN_KEY: KEY };
  const ctx = { waitUntil() {} };
  const post = (body, key = KEY) => handleEdits(new Request("https://x/w/edits", { method: "POST", headers: { "X-TagoHub-Admin": key }, body: JSON.stringify(body) }), env, ctx);
  // 관리자 키가 없거나 틀리면 못 고침
  assert.equal((await post({ kind: "stop", id: "JJB100", data: [35.18, 128.08] }, "")).status, 403);
  assert.equal((await post({ kind: "stop", id: "JJB100", data: [35.18, 128.08] }, "x".repeat(32))).status, 403);
  assert.equal((await handleEdits(new Request("https://x/w/edits/check", { headers: { "X-TagoHub-Admin": KEY } }), env, ctx, "/w/edits/check")).status, 200);
  const get = async () => (await handleEdits(new Request("https://x/w/edits"), env, ctx)).json();
  assert.equal((await post({ kind: "stop", id: "JJB100", data: [35.18, 128.08] })).status, 200);
  assert.deepEqual((await get()).stop.JJB100, [35.18, 128.08]);
  assert.equal((await post({ kind: "stop", id: "JJB100", data: [0, 0] })).status, 400);
  assert.equal((await post({ kind: "stop", id: "JJB100", data: null })).status, 200);
  assert.equal((await get()).stop.JJB100, undefined);
  assert.equal(env.DB.log.length, 2);
  assert.equal(env.DB.log[1][3], "[35.18,128.08]"); // 지우기 전 값이 기록에
  // 판 번호: 가진 번호가 지금과 같으면 204 (바뀐 것 없음), 다르면 목록
  const v = (await get()).v;
  assert.equal(v, 2);
  assert.equal((await handleEdits(new Request("https://x/w/edits?v=2"), env, ctx)).status, 204);
  assert.equal((await handleEdits(new Request("https://x/w/edits?v=1"), env, ctx)).status, 200);
});

test("관리자 키: 서버에 키가 없거나 짧으면 아무도 못 고침", () => {
  const req = (k) => new Request("https://x/w/edits", { headers: { "X-TagoHub-Admin": k } });
  assert.equal(isAdmin(req("a".repeat(32)), {}), false);
  assert.equal(isAdmin(req("short"), { EDIT_ADMIN_KEY: "short" }), false);
  assert.equal(isAdmin(req("a".repeat(32)), { EDIT_ADMIN_KEY: "a".repeat(32) }), true);
});

test("오늘 열차 지연: 여러 편을 한 번에 저장하고, 지난 날 것은 내보내지 않고 지움 (2026-12-26 웹·앱 모두에게)", async () => {
  const day = kstDay(), KEY = "k".repeat(32), env = { DB: fakeDb(), EDIT_ADMIN_KEY: KEY }, ctx = { waitUntil() {} };
  assert.equal(cleanLates({ d: "2020-01-01", m: { 3: { 서울: 1 } } }), null);         // 오늘이 아님
  for (const m of [{}, { "3a": { 서울: 1 } }, { 3: { 서울: -1 } }, { 3: { 서울: 601 } }, { 3: { 서울: 1.5 } }, { 3: { "<b>": 1 } }, { 3: {} }, { 3: [1] }, []]) assert.equal(cleanLates({ d: day, m }), null, JSON.stringify(m));
  assert.equal(clean("late", "3", null), null);
  const post = (m, key = KEY) => handleEdits(new Request("https://x/w/edits", { method: "POST", headers: { "X-TagoHub-Admin": key }, body: JSON.stringify({ kind: "late", id: "today", data: { d: day, m } }) }), env, ctx);
  const get = async () => (await handleEdits(new Request("https://x/w/edits"), env, ctx)).json();
  assert.equal((await post({ 3: { 서울: 5 } }, "")).status, 403);
  assert.equal((await post({ 3: { 서울: 5, 대전: 0 }, 438: { 익산: 2 } })).status, 200);
  assert.deepEqual((await get()).late, { 3: { d: day, p: { 서울: 5, 대전: 0 } }, 438: { d: day, p: { 익산: 2 } } });
  assert.equal(env.DB.log.length, 2);
  assert.equal((await (await post({ 438: { 익산: 2 }, 999: null })).json()).v, 2);     // 바뀐 것이 없으면 판 번호 그대로
  await env.DB.prepare("INSERT OR REPLACE").bind("late", "7", '{"d":"2020-01-01","p":{"서울":9}}', 1).run();
  assert.equal((await get()).late[7], undefined);
  await post({ 3: null });
  assert.deepEqual(Object.keys((await get()).late), ["438"]);
  assert.equal((await env.DB.prepare("SELECT data").bind("late", "7").first()), null);
});
