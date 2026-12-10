import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTime, bundle } from "../src/edits.js";
import { cleanSuggest, handleTimefix } from "../src/timefix.js";

test("시간표 고침 검사: 기차 정차역 시각·버스 기점 출발 시각", () => {
  assert.equal(cleanTime("train", "101", [["서울", null, 600], ["대전", 660, 662], ["부산", 750, null]]), '[["서울",null,600],["대전",660,662],["부산",750,null]]');
  assert.equal(cleanTime("train", "101", [["서울", null, 600]]), null);                         // 역 하나
  assert.equal(cleanTime("train", "101", [["서울", null, 600], ["대전", 590, 592]]), null);    // 거꾸로 감
  assert.equal(cleanTime("train", "101", [["서울", null, 600], ["대전", 665, 660]]), null);    // 도착 > 출발
  assert.equal(cleanTime("train", "1a", [["서울", null, 600], ["대전", 660, null]]), null);    // 번호
  assert.equal(cleanTime("train", "101", [["서;울", null, 600], ["대전", 660, null]]), null);  // 이상한 역 이름
  assert.equal(cleanTime("train", "101", [["서울", null, null], ["대전", 660, null]]), null);  // 시각 없음
  assert.equal(cleanTime("bustime", "JUB1", { weekday: [420, 360, 360], sat: [] }), '{"weekday":[360,420],"sat":[]}');
  assert.equal(cleanTime("bustime", "JUB1", { weekday: [] }), null);
  assert.equal(cleanTime("bustime", "JUB1", { weekday: [], exact: true }), '{"weekday":[],"exact":true}');
  assert.equal(cleanTime("bustime", "JUB1", { weekday: [2000] }), null);
  assert.equal(cleanTime("bustime", "JUB1", { weekday: ["06:00"] }), null);
  const b = bundle([{ kind: "train", id: "101", data: '[["서울",null,600],["부산",700,null]]', at: 3 }, { kind: "bustime", id: "R", data: '{"weekday":[360]}', at: 4 }]);
  assert.deepEqual(b.train["101"][1], ["부산", 700, null]);
  assert.deepEqual(b.bustime.R, { weekday: [360] });
  assert.equal(cleanSuggest({ kind: "stop", id: "x", data: [35, 127] }), null);               // 시간표만 제안
  assert.equal(cleanSuggest({ kind: "bustime", id: "JUB1", data: { weekday: [360] }, note: "x".repeat(500) }).note.length, 300);
});

/** time_suggest·edits·edit_log 메모리 흉내 */
function fakeDb() {
  const edits = new Map(), log = [], sug = [];
  const stmt = (sql, args = []) => ({ sql, args, bind: (...a) => stmt(sql, a), async run() { return exec(sql, args); }, async first() { return exec(sql, args)[0] ?? null; }, async all() { return { results: exec(sql, args) }; } });
  function exec(sql, a) {
    if (sql.startsWith("CREATE")) return [];
    if (sql.startsWith("SELECT kind, id, data, at")) return [...edits.values()];
    if (sql.startsWith("SELECT MAX(seq)")) return [{ v: log.length }];
    if (sql.startsWith("SELECT data FROM edits")) return edits.has(a[0] + "|" + a[1]) ? [edits.get(a[0] + "|" + a[1])] : [];
    if (sql.startsWith("INSERT OR REPLACE")) { edits.set(a[0] + "|" + a[1], { kind: a[0], id: a[1], data: a[2], at: a[3] }); return []; }
    if (sql.startsWith("DELETE")) { edits.delete(a[0] + "|" + a[1]); return []; }
    if (sql.startsWith("INSERT INTO edit_log")) { log.push(a); return []; }
    if (sql.startsWith("SELECT COUNT(*)")) return [{ n: sug.filter((s) => s.who === a[0] && s.at > a[1]).length }];
    if (sql.startsWith("INSERT INTO time_suggest")) { sug.push({ seq: sug.length + 1, kind: a[0], id: a[1], data: a[2], note: a[3], at: a[4], who: a[5], status: 0 }); return { meta: { last_row_id: sug.length } }; }
    if (sql.startsWith("SELECT seq")) return sug.filter((s) => s.status === 0);
    if (sql.startsWith("SELECT kind, id, data, status")) return sug.filter((s) => s.seq === a[0]);
    if (sql.startsWith("UPDATE time_suggest")) { const s = sug.find((x) => x.seq === a[2]); s.status = a[0]; s.done_at = a[1]; return []; }
    throw new Error(sql);
  }
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); }, edits, sug };
}

test("제안: 아무나 보냄 → 관리자만 목록·승인 → 승인하면 고친 것으로", async () => {
  const KEY = "k".repeat(32), env = { DB: fakeDb(), EDIT_ADMIN_KEY: KEY }, ctx = { waitUntil() {} };
  const call = (path, method, body, key) => handleTimefix(new Request("https://x" + path, { method, headers: key ? { "X-TagoHub-Admin": key } : {}, body: body ? JSON.stringify(body) : undefined }), env, ctx, path);
  assert.equal((await call("/w/timefix", "POST", { kind: "train", id: "101", data: [["서울", null, 600], ["부산", 700, null]], note: "실제로 10시 출발" })).status, 200);
  assert.equal((await call("/w/timefix", "POST", { kind: "train", id: "101", data: [["서울", null, 600]] })).status, 400);
  assert.equal((await call("/w/timefix", "POST", { kind: "bustime", id: "JUB1", data: { weekday: [360, 420] } })).status, 200);
  assert.equal((await call("/w/timefix", "GET")).status, 403);
  const list = await (await call("/w/timefix", "GET", null, KEY)).json();
  assert.equal(list.items.length, 2);
  assert.deepEqual(list.items[0].data[1], ["부산", 700, null]);
  assert.equal(list.items[0].note, "실제로 10시 출발");
  assert.equal((await call("/w/timefix/review", "POST", { seq: 1, ok: true })).status, 403);
  assert.equal((await call("/w/timefix/review", "POST", { seq: 1, ok: true }, KEY)).status, 200);
  assert.equal(env.DB.edits.get("train|101").data, '[["서울",null,600],["부산",700,null]]');
  assert.equal((await call("/w/timefix/review", "POST", { seq: 1, ok: true }, KEY)).status, 409);
  assert.equal((await call("/w/timefix/review", "POST", { seq: 2, ok: false }, KEY)).status, 200);
  assert.equal(env.DB.edits.has("bustime|JUB1"), false);
  assert.equal((await (await call("/w/timefix", "GET", null, KEY)).json()).items.length, 0);
});
