import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlan, mergePlaces, handleAiPlace, askPlan, ruleQueries, findOne, AI_MODEL } from "../src/aisearch.js";
import { boxAround } from "../src/pubgeo.js";

test("AI 장소 검색: 응답(객체·JSON 글)을 검색어 1~3개로 다듬음, 모양이 틀리면 null", () => {
  assert.deepEqual(parsePlan('{"queries":["카페"," 카페 ","국밥","약국","편의점"],"near":true,"explain":"카페"}'), { queries: ["카페", "국밥", "약국"], near: true, explain: "카페" });
  assert.deepEqual(parsePlan({ queries: ["약국"], near: false, explain: "" }), { queries: ["약국"], near: false, explain: "" });
  assert.equal(parsePlan("not json"), null);
  assert.equal(parsePlan({ near: true }), null);
});

test("AI 장소 검색: AI 없이 꾸밈말을 뺀 검색어", () => {
  assert.deepEqual(ruleQueries("조용한 카페 추천"), ["카페"]);
  assert.deepEqual(ruleQueries("전주역 근처 24시 약국?"), ["전주역 약국"]);
  assert.deepEqual(ruleQueries("근처"), ["근처"]);
});

test("AI 장소 검색: 검색어마다 찾은 곳을 고르게 섞고 같은 곳은 한 번, 가까운 순", () => {
  const a = [{ name: "가", lat: 35.81, lng: 127.1 }, { name: "나", lat: 35.9, lng: 127.1 }];
  const b = [{ name: "가", lat: 35.81, lng: 127.1 }, { name: "다", lat: 35.8001, lng: 127.1 }];
  assert.deepEqual(mergePlaces([a, b], false, null).map((p) => p.name), ["가", "나", "다"]);
  assert.deepEqual(mergePlaces([a, b], true, { lat: 35.8, lng: 127.1 }).map((p) => p.name), ["다", "가", "나"]);
});

test("AI 장소 검색: Workers AI 에 JSON 응답으로 묻고, 찾은 검색어로 공공 장소 검색", async () => {
  globalThis.caches = undefined;
  let sent = null;
  const AI = { run: async (model, input) => { sent = { model, input }; return { response: { queries: ["카페"], near: true, explain: "가까운 카페" } }; } };
  const asked = [];
  const searchPlace = async (q, x, y, r) => { asked.push([q, x, y, r]); return [{ name: "별다방", lat: 35.8, lng: 127.1 }]; };
  const res = await handleAiPlace(new URL("https://x/w/ai/place?q=조용한 카페&x=127.1&y=35.8"), { AI }, null, searchPlace);
  const out = await res.json();
  assert.equal(res.status, 200);
  assert.equal(out.ai, true);
  assert.deepEqual(out.places.map((p) => p.name), ["별다방"]);
  assert.equal(out.explain, "가까운 카페");
  assert.deepEqual(asked, [["카페", 127.1, 35.8, 3]]);
  assert.equal(sent.model, AI_MODEL);
  assert.equal(sent.input.response_format.type, "json_schema");
  assert.equal(sent.input.messages[1].content, "조용한 카페");
});

test("AI 장소 검색: AI 가 없거나 실패하거나 하루 한도를 넘으면 AI 없이 찾음", async () => {
  globalThis.caches = undefined;
  const asked = [];
  const sp = async (q) => { asked.push(q); return [{ name: q + "집", lat: 35.8, lng: 127.1 }]; };
  let out = await (await handleAiPlace(new URL("https://x/w/ai/place?q=맛있는 국밥"), {}, null, sp)).json();
  assert.equal(out.ai, false);
  assert.deepEqual(out.queries, ["국밥"]);
  const broken = { run: async () => { throw new Error("JSON Mode couldn't be met"); } };
  out = await (await handleAiPlace(new URL("https://x/w/ai/place?q=조용한 카페"), { AI: broken }, null, sp)).json();
  assert.equal(out.ai, false);
  assert.deepEqual(out.queries, ["카페"]);
  assert.equal((await handleAiPlace(new URL("https://x/w/ai/place?q="), {}, null, sp)).status, 400);
  let n = 0, calls = 0;
  const db = { prepare: () => ({ run: async () => {}, bind: () => ({ run: async () => { n++; }, first: async () => ({ v: n }) }) }) };
  const AI = { run: async () => { calls++; return { response: { queries: ["약국"], near: true, explain: "" } }; } };
  const env = { AI, DB: db, AI_PER_DAY: "1" };
  assert.equal((await (await handleAiPlace(new URL("https://x/w/ai/place?q=a"), env, null, sp)).json()).ai, true);
  assert.equal((await (await handleAiPlace(new URL("https://x/w/ai/place?q=b"), env, null, sp)).json()).ai, false);
  assert.equal(calls, 1);
  assert.deepEqual(await askPlan("x", null), { error: "no_ai" });
  const en = { run: async () => ({ response: { queries: ["서울역 맛집", "When in Seoul", "KTX"], near: false, explain: "" } }) };
  assert.deepEqual((await askPlan("서울역 KTX 맛집", en)).queries, ["서울역 맛집", "KTX"]);
});

test("AI 장소 검색: 근처는 3km, 없으면 10km 둘레에서. 못 찾은 '전주역 약국'은 전주역 둘레 2km 에서 약국", async () => {
  const calls = [];
  const sp = async (q, x, y, r) => {
    calls.push([q, r ?? null]);
    if (q === "카페" && r === 10) return [{ name: "먼카페", lat: 35.85, lng: 127.1 }, { name: "덜먼카페", lat: 35.82, lng: 127.1 }];
    if (q === "전주역") return [{ name: "전주역", lat: 35.85, lng: 127.16 }];
    if (q === "약국" && r === 2) return [{ name: "역앞약국", lat: 35.851, lng: 127.16 }];
    if (q === "스타벅스 강남") return [{ name: "스타벅스 강남점", lat: 37.5, lng: 127.03 }];
    return [];
  };
  assert.deepEqual((await findOne("카페", true, { lat: 35.8, lng: 127.1 }, sp)).map((p) => p.name), ["덜먼카페", "먼카페"]);
  assert.deepEqual(calls, [["카페", 3], ["카페", 10]]);
  assert.deepEqual((await findOne("전주역 약국", false, null, sp)).map((p) => p.name), ["역앞약국"]);
  assert.deepEqual((await findOne("스타벅스 강남", false, null, sp)).map((p) => p.name), ["스타벅스 강남점"]);
  assert.equal(boxAround(35.8, 127.1, 1.11), "127.08767,35.79000,127.11233,35.81000");
});
