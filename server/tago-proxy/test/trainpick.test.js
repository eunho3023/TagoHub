import { test } from "node:test";
import assert from "node:assert/strict";

test("지도에서 열차 고르기: 다른 탭이면 기차 탭으로, 이미 기차 탭이면 바로 다시 그리라고 알림", async () => {
  const fired = [];
  globalThis.location = { hash: "#/map", search: "", href: "https://tabolkka.pages.dev/", origin: "https://tabolkka.pages.dev" };
  globalThis.window = { dispatchEvent: (e) => fired.push(e.type) };
  const { pickTrain, pickedTrain } = await import("../site/js/trainpick.js");
  pickTrain(() => null, { title: "KTX 1" });
  assert.equal(location.hash, "#/transit/train");
  assert.deepEqual(fired, []);
  // 기차 탭에서 다른 열차를 누르면 주소가 같아 바뀌지 않음 → 이벤트로 바로 (15초 갱신까지 늦게 떴음)
  pickTrain(() => null, { title: "KTX 2" });
  assert.deepEqual(fired, ["trainpick"]);
  assert.equal(pickedTrain().snap.title, "KTX 2");
  delete globalThis.location; delete globalThis.window;
});
