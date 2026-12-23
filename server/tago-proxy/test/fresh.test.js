import { test } from "node:test";
import assert from "node:assert/strict";
import { appName, isNewer } from "../site/js/fresh.js";

test("첫 화면의 app 파일 이름이 바뀌면 새 판", () => {
  const html = (h) => `<link rel="modulepreload" href="a/account.2b8b88367d.js"><script type="module" src="a/app.${h}.js"></script>`;
  assert.equal(appName(html("0123456789")), "app.0123456789.js");
  assert.equal(isNewer("app.0123456789.js", html("0123456789")), false);
  assert.equal(isNewer("app.0123456789.js", html("abcdef0123")), true);
  assert.equal(isNewer("app.0123456789.js", "점검 중"), false);
  assert.equal(isNewer(null, html("abcdef0123")), false);
});
