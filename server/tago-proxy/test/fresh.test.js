import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appName, isNewer, reopenIfNew } from "../site/js/fresh.js";

test("첫 화면의 app 파일 이름이 바뀌면 새 판", () => {
  const html = (h) => `<link rel="modulepreload" href="a/account.2b8b88367d.js"><script type="module" src="a/app.${h}.js"></script>`;
  assert.equal(appName(html("0123456789")), "app.0123456789.js");
  assert.equal(isNewer("app.0123456789.js", html("0123456789")), false);
  assert.equal(isNewer("app.0123456789.js", html("abcdef0123")), true);
  assert.equal(isNewer("app.0123456789.js", "점검 중"), false);
  assert.equal(isNewer(null, html("abcdef0123")), false);
});

test("화면 파일을 못 받았을 때 새 판이면 한 번만 저절로 다시 엶", async (t) => {
  const keep = { fetch: globalThis.fetch, location: globalThis.location, sessionStorage: globalThis.sessionStorage };
  t.after(() => { for (const [k, v] of Object.entries(keep)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); });
  const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const m = new Map(); let n = 0, page = `src="a/app.abcdef0123.js"`;
  put("sessionStorage", { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  put("location", { reload: () => { n++; } });
  put("fetch", async () => ({ ok: true, text: async () => page }));
  const old = "app.0123456789.js";
  assert.equal(await reopenIfNew(() => false, old), false);   // 이미 다른 화면
  assert.equal(await reopenIfNew(undefined, "app.abcdef0123.js"), false);   // 같은 판
  assert.equal(await reopenIfNew(undefined, null), false);
  assert.equal(n, 0);
  assert.equal(await reopenIfNew(undefined, old), true);
  assert.equal(await reopenIfNew(undefined, old), false);   // 되풀이 안 함
  put("fetch", async () => { throw new Error("인터넷 끊김"); }); m.clear();
  assert.equal(await reopenIfNew(undefined, old), false);
  assert.equal(n, 1);
});

test("나중에 받는 화면은 모두 미리 받기 목록에 있음", () => {
  const app = readFileSync(new URL("../site/js/app.js", import.meta.url), "utf8");
  const lazy = [...app.matchAll(/([A-Z]+) = \(\) => import\(/g)].map((x) => x[1]), list = /for \(const load of \[([^\]]+)\]\)/.exec(app)[1].split(/,\s*/);
  assert.ok(lazy.length >= 4);
  assert.deepEqual(lazy.filter((x) => !list.includes(x)), []);
});
