import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// subwaytransfer.js → core.js 가 브라우저 전역을 씀: 최소한으로 흉내
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const { name, transferOf, transfersIn, doorText } = await import("../site/js/subwaytransfer.js");

const table = JSON.parse(readFileSync(new URL("../../../app/src/main/assets/subway_transfer.json", import.meta.url), "utf8"));

test("역 이름은 괄호·띄어쓰기·끝의 역을 빼고 옛 이름을 맞춘다", () => {
  assert.deepEqual(["시청(부산1호선)", "서울역", "서울(4호선)", "이수", "동대문역사문화공원", "불암산(당고개)"].map(name), ["시청", "서울", "서울", "총신대입구", "동대문역사문화공원", "당고개"]);
});

test("온 방향에 따라 다른 칸을 알려 준다 (사당 4호선 → 2호선 방배 쪽)", () => {
  const to = { line: "서울2호선", stops: ["사당(2호선)", "방배"] };
  const down = transferOf(table, { line: "서울4호선", stops: ["동작(4호선)", "총신대입구(4호선)", "사당(4호선)"] }, to);
  const up = transferOf(table, { line: "서울4호선", stops: ["남태령", "사당(4호선)"] }, to);
  assert.deepEqual([down.doors, up.doors], [["1-1"], ["10-4"]]);
  assert.ok(up.lift.some((t) => t.includes("엘리베이터")));
  assert.equal(doorText(["1-1", "10-4"]), "1번째 칸 1번 문(1-1) 또는 10번째 칸 4번 문(10-4)");
});

test("지하철 단계 사이에 걷기가 있어도 잇고, 버스로 갈아타면 안내하지 않는다", () => {
  const sub = (line, ...stops) => ({ type: "SUBWAY", vehicles: [line], stops }), walk = { type: "WALKING", vehicles: [], stops: [] };
  const a = sub("부산1호선", "부전", "서면(부산1호선)"), b = sub("부산2호선", "서면(부산2호선)", "전포");
  assert.deepEqual(transfersIn(table, [a, walk, b]).map((x) => [x.i, x.to, x.doors]), [[0, "부산2호선", ["7-1"]]]);
  assert.deepEqual(transfersIn(table, [a, walk, { type: "BUS", vehicles: ["141"], stops: ["가", "나"] }]), []);
  assert.deepEqual(transferOf(table, { line: "없는선", stops: ["가", "나"] }, { line: "부산2호선", stops: ["나", "다"] }), { doors: [], lift: [] });
});
