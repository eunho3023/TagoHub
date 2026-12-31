import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSpots, spotsNear, spotText } from "../site/js/accidentspots.js";

const text = ["w,37.00010,127.00500", "w,37.00012,127.00520", "w,37.00000,127.01500", "w,37.00100,127.01000", "b,37.00000,127.01000", "x,37.0,127.0", "w,,", ""].join("\n");
const path = [[37, 127], [37, 127.01], [37, 127.02]];

test("사고가 잦았던 곳: 길에서 30m 안만, 가까이 붙은 지점은 한 곳, 걷기와 자전거를 나눔", () => {
  const s = parseSpots(text);
  assert.deepEqual([s.walk.length, s.bicycle.length], [4, 1]);
  assert.equal(spotsNear(path, s, "walk"), 2);   // 127.005 두 점은 한 곳, 111m 떨어진 점은 뺌
  assert.equal(spotsNear(path, s, "bicycle"), 1);
  assert.equal(spotsNear([[36, 127], [36, 127.02]], s, "walk"), 0);
});

test("사고가 잦았던 곳: 자료나 길이 없으면 아무것도 알리지 않음", () => {
  assert.equal(spotsNear(path, null, "walk"), 0);
  assert.equal(spotsNear([[37, 127]], parseSpots(text), "walk"), 0);
  assert.equal(spotsNear(path, parseSpots("<!doctype html>"), "walk"), 0);
});

test("사고가 잦았던 곳: 지난 통계라고 적음, 실제 자료는 두 종류뿐", () => {
  assert.equal(spotText(2, "walk"), "지난 사고 통계에서 보행자 교통사고가 잦았던 곳 2곳 근처를 지나요. 길을 건널 때 차를 조심하세요");
  assert.equal(spotText(1, "bicycle"), "지난 사고 통계에서 자전거 교통사고가 잦았던 곳 1곳 근처를 지나요. 차와 보행자를 조심하세요");
  const s = parseSpots(readFileSync(new URL("../../../app/src/main/assets/accident_spots.csv", import.meta.url), "utf8"));
  assert.ok(s.walk.length > 5000 && s.bicycle.length > 3000);
});
