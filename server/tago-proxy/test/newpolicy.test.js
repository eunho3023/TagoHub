// 처리방침에 적은 시행일과 웹·앱 코드의 날짜가 같은지 (ChatGPT 점검 2026-12-25 "시행일에 맞게 바뀌는지")
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POLICY_FROM, policyOn, autoState } from "../site/js/newpolicy.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf-8");

test("새 처리방침 기능은 시행일 0시(한국 시각)부터 켜짐", () => {
  const from = Date.parse("2026-12-30T15:00:00Z");
  assert.equal(policyOn(from - 1), false);
  assert.equal(policyOn(from), true);
});

test("웹·앱·처리방침의 시행일이 같음", () => {
  const app = /POLICY_FROM_MS = ([\d_]+)L/.exec(read("../../../app/src/main/java/com/eunho/tagohub/data/SearchBase.kt"));
  assert.equal(Number(app[1].replaceAll("_", "")), POLICY_FROM);
  const d = new Date(POLICY_FROM + 9 * 3600e3);
  assert.match(read("../site/legal/privacy.html"), new RegExp(`즐겨찾기 연동과 「내 위치 중심」 검색은 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일부터`));
});

test("연동 저절로 켜기: 다른 아이디로 쓰던 브라우저에서는 켜지 않음 (앞사람 집·즐겨찾기가 뒷사람 계정에 올라가지 않게)", () => {
  assert.deepEqual(autoState(null, "a", false), { user: "a", seen: true });          // 시행 전 로그인: 주인만 적어 둠
  assert.equal(autoState({ user: "a", seen: true }, "a", false), null);
  assert.deepEqual(autoState({ user: "a", seen: true }, "a", true), { user: "a", base: null });   // 시행일부터 켜짐
  assert.deepEqual(autoState(null, "a", true), { user: "a", base: null });
  assert.equal(autoState({ user: "a", off: true }, "a", true), null);                // 직접 끔
  assert.equal(autoState({ user: "a", base: {}, at: 1 }, "a", true), null);          // 이미 켜져 있음
  for (const s of [{ user: "a", seen: true }, { user: "a", base: {}, at: 1 }, { user: "a", off: true }, { user: "", off: true }]) assert.equal(autoState(s, "b", true), null);
});
