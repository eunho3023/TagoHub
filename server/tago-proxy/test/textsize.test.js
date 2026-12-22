import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bag = new Map(), root = { dataset: {} };
globalThis.location = { search: "", href: "http://localhost/", hash: "" };
globalThis.localStorage = { getItem: (k) => bag.get(k) ?? null, setItem: (k, v) => bag.set(k, String(v)), removeItem: (k) => bag.delete(k) };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.document = { documentElement: root, hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.window = { addEventListener() {}, removeEventListener() {} };
const { TextSize, applyTheme } = await import("../site/js/store.js");
const css = readFileSync(new URL("../site/app.css", import.meta.url), "utf8");

test("글자 크기: 처음엔 보통, 고르면 저장하고 바로 바뀜, 모르는 값은 보통", () => {
  applyTheme();
  assert.equal(root.dataset.text, "normal");
  TextSize.set("huge");
  assert.equal(root.dataset.text, "huge");
  assert.equal(TextSize.mode, "huge");
  TextSize.set("엉뚱한 값");
  assert.equal(root.dataset.text, "normal");
});

test("app.css: font-size 는 모두 글자 크기 배율(--fs)을 따름 (px 로만 쓰면 설정이 안 먹힘)", () => {
  assert.deepEqual(css.match(/font-size:\s*[\d.]+px/g) || [], []);
  for (const m of ["big", "huge"]) assert.match(css, new RegExp(`\\[data-text="${m}"\\] \\{ --fs:`));
});
