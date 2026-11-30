// 웹 역 화면의 이전 역 · 다음 역 (앱 역 화면 노선 띠와 같게, 2026-11-30)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const asset = (f) => readFileSync(new URL("../../../app/src/main/assets/" + f, import.meta.url), "utf-8");

test("수도권은 노선 자료(subway_lines.json)의 이음으로: 갈래·2호선 순환", async () => {
  const { lineNeighbors } = await import("../site/js/neighbors.js");
  const lines = JSON.parse(asset("subway_lines.json"));
  const two = lines["1002"];
  const g = lineNeighbors(two, "강남");
  assert.ok(g && [g.prev, g.next].includes("역삼") && [g.prev, g.next].includes("교대"), JSON.stringify(g));
  const four = lineNeighbors(lines["1004"], "금정");
  assert.ok(four && four.prev && four.next, JSON.stringify(four));
  assert.equal(lineNeighbors(two, "없는역"), null);
});

test("부산·대구 등은 철도공단 역 코드 차례로, 먼 이음은 끊고 가장 가까운 역으로", async () => {
  const { parseKric, kricNeighbors } = await import("../site/js/neighbors.js");
  const rows = parseKric(asset("kric_subway_station_codes.tsv"), asset("subway_stations.tsv"));
  const seomyeon = kricNeighbors(rows, { id: "MTRBS10119", name: "서면", line: "1호선" });
  assert.deepEqual(seomyeon, { prev: "범내골", next: "부전" });
  const two = kricNeighbors(rows, { id: "MTRBS20219", name: "서면", line: "2호선" });
  assert.ok(two && two.prev && two.next && two.prev !== "범내골", JSON.stringify(two));
  // 노포(1호선 끝)는 한쪽만, 다대포 연장(195~)은 노포가 아니라 가까운 역과 이어짐
  const nopo = kricNeighbors(rows, { id: "MTRBS10134", name: "노포", line: "1호선" });
  assert.ok(nopo && nopo.prev === "범어사", JSON.stringify(nopo));
  const dadae = kricNeighbors(rows, rows.filter((r) => r.op === "BS" && r.code === "195").map((r) => ({ id: "MTRBS10195", name: r.name, line: "1호선" }))[0]);
  assert.ok(dadae && ![dadae.prev, dadae.next].some((n) => n && n.startsWith("노포")), JSON.stringify(dadae));
  const bw = kricNeighbors(rows, { id: "MTRDG10130", name: "반월당", line: "1호선" });
  assert.ok(bw && bw.prev && bw.next, JSON.stringify(bw));
  assert.equal(kricNeighbors(rows, { id: "MTRZZ19999", name: "없는역", line: "1호선" }), null);
});
