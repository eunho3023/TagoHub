import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPhrase, handlePhrases, MAX_LEN } from "../src/phrases.js";

const T = Date.parse("2027-02-06T00:00:00+09:00"), H = 3600000, KEY = "k".repeat(20);
const ok = { start: T, end: T + H, target: "bus", texts: ["설 잘 보내세요"] };

test("문구 검사: 시각·길이·대상, 빈 줄·같은 줄 빼기, 줄바꿈·보이지 않는 글자 지우기", () => {
  assert.deepEqual(cleanPhrase({ ...ok, texts: [" 설  잘\n보내세요 ", "", "설 잘 보내세요", "안전\u202e 운전"] }).texts, ["설 잘 보내세요", "안전 운전"]);
  assert.equal(cleanPhrase({ ...ok, target: undefined }).target, "all");
  for (const bad of [null, {}, { ...ok, end: T }, { ...ok, start: "x" }, { ...ok, start: 5 }, { ...ok, end: T + 61 * 24 * H }, { ...ok, target: "ship" }, { ...ok, texts: [" "] }, { ...ok, texts: "글" },
    { ...ok, texts: ["가".repeat(MAX_LEN + 1)] }, { ...ok, texts: Array.from({ length: 61 }, (_, i) => "글" + i) }]) assert.equal(typeof cleanPhrase(bad), "string", JSON.stringify(bad)?.slice(0, 60));
});

function fakeDb() {
  const rows = [];
  let seq = 0;
  return { rows, prepare(sql) {
    let a = [];
    const st = { bind(...v) { a = v; return st; },
      async run() {
        if (sql.startsWith("CREATE")) return {};
        if (sql.startsWith("INSERT")) { rows.push({ id: ++seq, start: a[0], stop: a[1], target: a[2], texts: a[3], deleted: 0 }); return { meta: { changes: 1 } }; }
        const r = rows.find((x) => x.id === a[a.length - 1] && !x.deleted);
        if (r && sql.includes("SET deleted")) r.deleted = 1; else if (r) Object.assign(r, { start: a[0], stop: a[1], target: a[2], texts: a[3] });
        return { meta: { changes: r ? 1 : 0 } };
      },
      async all() { return { results: rows.filter((r) => !r.deleted && (!a.length || (r.stop > a[0] && r.start < a[1]))).sort((x, y) => y.start - x.start) }; } };
    return st;
  } };
}

test("예약하기: 관리자만 쓰고 모두 보기, 다른 사람은 하루 안에 시작하는 것만", async () => {
  const env = { DB: fakeDb(), EDIT_ADMIN_KEY: KEY }, opts = { devCheck: async () => false, now: T - 48 * H };
  const post = (body, key = KEY) => handlePhrases(new Request("https://x/w/phrases", { method: "POST", headers: key ? { "X-TagoHub-Admin": key } : {}, body: JSON.stringify(body) }), env, opts);
  const get = (q, now, key) => handlePhrases(new Request("https://x/w/phrases" + q, { headers: key ? { "X-TagoHub-Admin": key } : {} }), env, { ...opts, now });
  assert.equal((await post(ok, null)).status, 403);
  assert.equal((await post(ok, "w".repeat(20))).status, 403);
  assert.equal((await get("?all=1", T)).status, 403);
  const bad = await post({ ...ok, end: T });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /끝 시각/);

  let j = await (await post(ok)).json();
  assert.deepEqual(j.phrases, [{ id: 1, start: T, end: T + H, target: "bus", texts: ["설 잘 보내세요"] }]);
  assert.deepEqual(await (await get("", T - 48 * H)).json(), []);           // 아직 먼 예약은 미리 알리지 않음
  assert.equal((await (await get("?all=1", T - 48 * H, KEY)).json()).length, 1);
  assert.equal((await (await get("", T - H)).json()).length, 1);
  assert.deepEqual(await (await get("", T + H)).json(), []);                // 끝남
  j = await (await post({ ...ok, id: 1, texts: ["고침"] })).json();
  assert.deepEqual(j.phrases[0].texts, ["고침"]);
  assert.deepEqual((await (await post({ id: 1, delete: true })).json()).phrases, []);
  assert.equal((await post({ ...ok, id: 1 })).status, 404);
  assert.equal((await handlePhrases(new Request("https://x/w/phrases", { method: "PUT" }), env, opts)).status, 405);
});
