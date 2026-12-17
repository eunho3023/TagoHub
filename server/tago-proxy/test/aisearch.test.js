import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlan, mergePlaces, handleAiPlace, askPlan, AI_MODEL } from "../src/aisearch.js";

test("AI 장소 검색: 응답 JSON 을 검색어 1~3개로 다듬음, 모양이 틀리면 null", () => {
  assert.deepEqual(parsePlan('{"queries":["카페"," 카페 ","국밥","약국","편의점"],"near":true,"explain":"카페"}'), { queries: ["카페", "국밥", "약국"], near: true, explain: "카페" });
  assert.equal(parsePlan("not json"), null);
  assert.equal(parsePlan('{"near":true}'), null);
});

test("AI 장소 검색: 검색어마다 찾은 곳을 고르게 섞고 같은 곳은 한 번, 가까운 순", () => {
  const a = [{ name: "가", lat: 35.81, lng: 127.1 }, { name: "나", lat: 35.9, lng: 127.1 }];
  const b = [{ name: "가", lat: 35.81, lng: 127.1 }, { name: "다", lat: 35.8001, lng: 127.1 }];
  assert.deepEqual(mergePlaces([a, b], false, null).map((p) => p.name), ["가", "나", "다"]);
  assert.deepEqual(mergePlaces([a, b], true, { lat: 35.8, lng: 127.1 }).map((p) => p.name), ["다", "가", "나"]);
});

test("AI 장소 검색: Claude 에 구조화 출력·낮은 노력·대체 모델로 묻고, 찾은 검색어로 공공 장소 검색", async () => {
  globalThis.caches = undefined;
  let sent = null;
  const fetcher = async (u, init) => {
    sent = { u, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: '{"queries":["카페"],"near":true,"explain":"가까운 카페"}' }] }));
  };
  const asked = [];
  const searchPlace = async (q, x, y) => { asked.push([q, x, y]); return [{ name: "별다방", lat: 35.8, lng: 127.1 }]; };
  const res = await handleAiPlace(new URL("https://x/w/ai/place?q=조용한 카페&x=127.1&y=35.8"), { ANTHROPIC_API_KEY: "k" }, null, searchPlace, { fetcher });
  const out = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(out.places.map((p) => p.name), ["별다방"]);
  assert.equal(out.explain, "가까운 카페");
  assert.deepEqual(asked, [["카페", 127.1, 35.8]]);
  assert.equal(sent.u, "https://api.anthropic.com/v1/messages");
  assert.equal(sent.init.headers["x-api-key"], "k");
  assert.equal(sent.body.model, AI_MODEL);
  assert.equal(sent.body.output_config.effort, "low");
  assert.equal(sent.body.output_config.format.type, "json_schema");
  assert.equal(sent.body.fallbacks, "default");
  assert.equal(sent.body.messages[0].content, "조용한 카페");
});

test("AI 장소 검색: 열쇠가 없으면 503, 거절이면 오류, 하루 한도", async () => {
  globalThis.caches = undefined;
  const sp = async () => [];
  assert.equal((await handleAiPlace(new URL("https://x/w/ai/place?q=카페"), {}, null, sp)).status, 503);
  assert.equal((await handleAiPlace(new URL("https://x/w/ai/place?q="), { ANTHROPIC_API_KEY: "k" }, null, sp)).status, 400);
  const refuse = async () => new Response(JSON.stringify({ stop_reason: "refusal", content: [] }));
  assert.deepEqual(await askPlan("x", { ANTHROPIC_API_KEY: "k" }, refuse), { error: "refusal" });
  let n = 0;
  const db = { prepare: (sql) => ({ run: async () => {}, bind: () => ({ run: async () => { n++; }, first: async () => ({ v: n }) }) }) };
  const ok = async () => new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: '{"queries":[],"near":true,"explain":""}' }] }));
  const env = { ANTHROPIC_API_KEY: "k", DB: db, AI_PER_DAY: "1" };
  assert.equal((await handleAiPlace(new URL("https://x/w/ai/place?q=a"), env, null, sp, { fetcher: ok })).status, 200);
  assert.equal((await handleAiPlace(new URL("https://x/w/ai/place?q=b"), env, null, sp, { fetcher: ok })).status, 429);
});
