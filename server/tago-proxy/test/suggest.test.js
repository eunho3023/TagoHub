import { test } from "node:test";
import assert from "node:assert/strict";
import { toKorean, jamo, distance, similar } from "../site/js/suggest.js";

test("영어 자판으로 친 한글", () => {
  assert.equal(toKorean("rkdska"), "강남");
  assert.equal(toKorean("tjdnfdur"), "서울역");
  assert.equal(toKorean("wjswn dur"), "전주 역");
  assert.equal(toKorean("RKDSKA"), "강남");   // 대문자 잠금
  assert.equal(toKorean("ghkwjdtk"), "화정사");
  assert.equal(toKorean("ekfrrhrl"), "닭고기");
  // 영어 이름·짧은 말·번호는 그대로
  for (const q of ["starbucks", "coex", "cgv", "KTX", "M4108", "강남", "gs25", ""]) assert.equal(toKorean(q), null, q);
});

test("낱자와 고칠 수", () => {
  assert.equal(jamo("강 남"), "ㄱㅏㅇㄴㅏㅁ");
  assert.equal(jamo("왕"), "ㅇㅗㅏㅇ");
  assert.equal(distance("abc", "abd", 2), 1);
  assert.equal(distance("abc", "xyz", 1), 2);
  assert.equal(distance("abc", "abcdefgh", 1), 2);
  assert.equal(distance("abc", "abcdefgh", 1, true), 0);
});

test("비슷한 이름", () => {
  const names = ["강남", "강남역", "강동", "신도림", "서울시청", "전북대학교정문", "사당", "이수"];
  assert.equal(similar("강남억", names)[0], "강남역");
  assert.deepEqual(similar("신도람", names), ["신도림"]);
  assert.deepEqual(similar("서울시철", names), ["서울시청"]);
  assert.deepEqual(similar("전북대햑교", names), ["전북대학교정문"]);
  assert.deepEqual(similar("사", names), []);
  assert.ok(!similar("강남", names).includes("강남역"));   // 이미 찾은 이름은 추천이 아님
  assert.deepEqual(similar("부산타워", names), []);
});
