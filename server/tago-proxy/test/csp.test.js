import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const at = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(at(p), "utf8");
const pages = ["../site/index.html", "../site/404.html", ...readdirSync(at("../site/legal/")).filter((f) => f.endsWith(".html")).map((f) => "../site/legal/" + f)];

test("보안 정책이 있고, 아무 스크립트나 허락하지 않음", () => {
  const csp = /^\/\*\s+Content-Security-Policy: (.+)$/m.exec(read("../public/_headers").replace(/\r/g, ""))[1];
  const script = csp.split("; ").find((x) => x.startsWith("script-src"));
  assert.doesNotMatch(script, /unsafe|\*|https:(\s|$)|data:/);
  for (const need of ["object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"]) assert.ok(csp.includes(need), need);
  // Pages 는 한 줄 2,000자까지
  assert.ok(csp.length < 1900);
});

test("보안 정책에 막히는 HTML 안 코드가 없음", () => {
  for (const p of pages) assert.doesNotMatch(read(p), /<script(?![^>]*\ssrc=)|\son[a-z]+=|javascript:/i, p);
  for (const f of readdirSync(at("../site/js/"))) assert.doesNotMatch(read("../site/js/" + f), /<[a-z][^<>]*\son[a-z]+=["'\\]|javascript:|\beval\(|new Function/i, f);
});

test("화면이 부르는 밖 스크립트는 정책에 있음", () => {
  const csp = read("../public/_headers"), all = readdirSync(at("../site/js/")).map((f) => read("../site/js/" + f)).join("\n");
  for (const [, host] of all.matchAll(/["'`](https:\/\/[^/"'`]+)\/[^"'`]*\.js[?"'`]/g)) assert.ok(csp.includes(host), host);
});
