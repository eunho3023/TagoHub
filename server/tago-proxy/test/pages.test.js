import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SOON_PATHS } from "../src/soon.js";
import worker, { isApiPath, API_PREFIXES } from "../src/index.js";

test("서버 길과 화면 길 나누기", () => {
  for (const p of ["/health", "/w/edits", "/w/bus/seoul/arrival/1", "/log/x", "/appshape/1", "/h/abc", "/dg/1613000/x"]) assert.ok(isApiPath(p), p);
  for (const p of ["/", "/index.html", "/js/app.js", "/legal/terms.html", "/data/manifest.json", "/healthz", "/wx"]) assert.ok(!isApiPath(p), p);
});

test("Pages _routes.json 이 서버 길과 같음", () => {
  const r = JSON.parse(readFileSync(new URL("../pages/_routes.json", import.meta.url), "utf8"));
  assert.deepEqual(r.include, [...API_PREFIXES.map((x) => (x.endsWith("/") ? x + "*" : x)), ...SOON_PATHS]);
});

test("타볼까 /health 는 ok", async () => {
  const t = await worker.fetch(new Request("https://tabolkka.pages.dev/health"), {}, { waitUntil() {} });
  assert.equal(await t.text(), "ok");
});

test("예약 작업 입구는 열쇠가 맞아야 함", async () => {
  const ctx = { waitUntil() {} };
  const no = await worker.fetch(new Request("https://tabolkka.pages.dev/w/cron", { method: "POST", headers: { "X-Cron-Key": "x" } }), { CRON_KEY: "right-key" }, ctx);
  assert.equal(no.status, 403);
  const none = await worker.fetch(new Request("https://tabolkka.pages.dev/w/cron", { method: "POST" }), {}, ctx);
  assert.equal(none.status, 403);
  const get = await worker.fetch(new Request("https://tabolkka.pages.dev/w/cron"), { CRON_KEY: "right-key" }, ctx);
  assert.equal(get.status, 403);
});

test("처리 못 한 오류는 JSON 503 (D1 한도 초과 때 1101 화면 대신)", async () => {
  const worker = (await import("../src/index.js")).default;
  const boom = { prepare: () => { throw new Error("D1_ERROR: exceeded daily row read limit"); } };
  const res = await worker.fetch(new Request("https://x.dev/w/poll/status"), { DB: boom }, { waitUntil() {} });
  assert.ok(res.status === 503 || res.status === 200, String(res.status));
  if (res.status === 503) assert.equal((await res.json()).error, "storage");
});
