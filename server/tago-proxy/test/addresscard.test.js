import { test } from "node:test";
import assert from "node:assert/strict";
import { stationsAt, namesStation } from "../site/js/placestations.js";
import { copyOf, eventOn, eventWhen, eventMs } from "../site/js/eventtime.js";
import { lotsKey, lotList, pubRequest } from "../src/pubgeo.js";

test("고른 곳이 역이면 그 역: 가까우면 이름이 달라도, 조금 멀면 이름이 그 역일 때만", () => {
  const list = [{ name: "전주", lat: 35.8498, lng: 127.1617 }, { name: "강남", lat: 37.4979, lng: 127.0276 }];
  assert.deepEqual(stationsAt(list, 35.8498, 127.1630, "덕진구 우아동3가 747").map((v) => v.x.name), ["전주"]);
  assert.equal(stationsAt(list, 35.8530, 127.1617, "우아동").length, 0);
  assert.equal(stationsAt(list, 35.8530, 127.1617, "전주역").length, 1);
  assert.ok(namesStation("서울역 1번출구", "서울") && !namesStation("동전주역", "전주") && !namesStation("전주시청", "전주"));
});

test("같은 돌발은 한 번만: 시작한 때가 분까지 같고 150m 안 (앱 EventTime.copyOf 와 같음)", () => {
  const now = Date.parse("2026-12-31T15:00:00+09:00");
  const ev = [{ kind: "공사", from: "2026-12-31 08:22", to: null, lat: 36.345564, lng: 127.487174 }, { kind: "공사", from: "2026-12-31", to: null, lat: 35, lng: 127 }];
  const x = { kind: "작업", from: "2026.12.31 08:22", lat: 36.345564, lng: 127.487174 };   // 도로공사는 종류 이름도 날짜 꼴도 다름
  assert.ok(copyOf(x, ev, now));
  assert.ok(copyOf({ ...x, lat: 36.3468 }, ev, now));               // 약 137m
  assert.ok(!copyOf({ ...x, lat: 36.3470 }, ev, now));              // 약 159m
  assert.ok(!copyOf({ ...x, from: "2026.12.31 08:23" }, ev, now));
  assert.ok(!copyOf({ ...x, from: "2026.12.31", lat: 35, lng: 127 }, ev, now));   // 시각을 모르면 같다고 하지 않음
  assert.ok(!copyOf({ ...x, from: null }, ev, now) && !copyOf(x, [], now));
  assert.ok(!copyOf(x, [{ ...ev[0], to: "2026-12-31 14:00" }], now));  // 끝나서 안 보이는 것과는 견주지 않음
});

test("돌발: 연도까지 쓰고, 끝난 것과 하루 지난 사고는 뺌", () => {
  const now = Date.parse("2026-12-23T22:00:00+09:00");
  const x = { kind: "공사", from: "2026-12-23 14:03", to: "2026-12-24 18:00" };
  assert.equal(eventWhen(x), "2026.12.23 14:03부터 2026.12.24 18:00까지");
  assert.equal(eventWhen({ from: "2026-12-23 14:03", to: null }), "2026.12.23 14:03부터");
  assert.ok(eventOn(x, now) && !eventOn({ ...x, to: "2026-12-23 21:59" }, now));
  assert.ok(eventOn({ kind: "공사", from: "2021-06-30 00:00" }, now) && !eventOn({ kind: "교통사고", from: "2026-12-22 20:00" }, now));
  assert.ok(eventOn({ kind: "기타돌발", from: "2026-12-23 20:00" }, now) && eventOn({ kind: "공사", to: "2026-12-23" }, now));
  assert.equal(eventMs("없음"), null);
});

const body = (s) => ({ response: { status: "OK", result: [{ type: "parcel", text: "전북특별자치도 전주시 덕진구 송천동2가 1035" }, { type: "road", text: "전북특별자치도 전주시 덕진구 고내천변로 58", zipcode: "54816", structure: { level4AC: "5211364200", level4LC: "3267010", level5: "58", ...s } }] } });
test("지번이 여러 개인 주소: 열쇠·목록 (전주 고내천변로 58)", async () => {
  assert.deepEqual(lotsKey(body()), { file: "52113_0", road: "3267010", no: "58" });
  assert.equal(lotsKey(body({ level5: "58-3" })).no, "58-3");
  assert.equal(lotsKey(body({ level5: "지하 58" })).no, "U58");
  assert.equal(lotsKey(body({ level5: "" })), null);
  assert.deepEqual(lotList("송천동2가 1035, 1102-1, 산 9, 전미동2가 5, 구이면 원기리 산 3, 7"), ["송천동2가 1035", "송천동2가 1102-1", "송천동2가 산 9", "전미동2가 5", "구이면 원기리 산 3", "구이면 원기리 7"]);
  const ASSETS = { fetch: async (r) => (r.url.endsWith("/data/lots/52113_0.tsv") ? new Response("\n3267010\t5\t송천동2가 1, 2\n3267010\t58\t송천동2가 1035, 1093\n") : new Response("", { status: 404 })) };
  const run = (env) => pubRequest("/w/pub/where", "?lat=35.87&lng=127.12&quick=1").run({ VWORLD_KEY: "k", ...env }, async () => body());
  assert.deepEqual((await run({ ASSETS })).lots, ["송천동2가 1035", "송천동2가 1093"]);
  assert.equal((await run({})).lots, undefined);
});

test("축소한 지도에서 역 아이콘을 누르면 멀어도 가장 가까운 한 곳은 나옴", async () => {
  const { nearOf, tapSlack, CARD_ONLY } = await import("../site/js/amenity.js");
  const { stationsAt } = await import("../site/js/placestations.js");
  const at = (kind, name, m) => ({ kind, name, lat: 36 + m / 110540, lng: 127, lines: [] });
  const list = [at("drowsy", "가", 500), at("drowsy", "나", 600), at("repair", "다", 300), at("transfer", "라", 150), at("transfer", "마", 400)];
  assert.deepEqual(nearOf(list, 36, 127).map((x) => x.name), ["라"]);
  assert.deepEqual([...CARD_ONLY].sort(), ["drowsy", "ibk", "mobility", "repair", "toilet", "transfer", "wheel"], "주소 카드에 띄우는 것은 레이어에서 뺌");
  assert.deepEqual(stationsAt([at("", "강남", 400), at("", "역삼", 500)], 36, 127, "", { slack: 700 }).map((v) => v.x.name), ["강남"]);
  assert.equal(stationsAt([at("", "강남", 400)], 36, 127, "").length, 0);
  assert.equal(tapSlack(null), 0); assert.equal(tapSlack(30), 660); assert.equal(tapSlack(9999), 3000);
});
