// 막 연 역 (site/js/subwaynew.js, pipeline/openings.py)과 옮긴 터미널 (src/moved.js)
import test from "node:test";
import assert from "node:assert/strict";
import { withNew, fixEnds, noteOf } from "../site/js/subwaynew.js";
import { movePlaces } from "../src/pubgeo.js";

const D = { stations: [{ id: "MTRYSY2", name: "사송", line: "양산선" }, { id: "MTRBS20244", name: "양산중앙", line: "2호선" }], names: { MTRBS20243: "양산" },
  ends: [{ op: "MTRBS2", from: "양산(시청)", to: "양산중앙", at: "MTRBS20243" }], notes: { MTRYSY2: "안내" } };
const NONE = { stations: [], names: {}, ends: [], notes: {} };

test("국토교통부에 없는 새 역을 찾기 결과에 더하고, 이미 있으면 안 더함", () => {
  assert.deepEqual(withNew([], "사송", D).map((s) => s.id), ["MTRYSY2"]);
  assert.deepEqual(withNew([{ id: "MTRBS20243", name: "양산(시청)", line: "2호선" }], "양산", D).map((s) => s.name), ["양산", "양산중앙"]);
  assert.equal(withNew([{ id: "MTRBS20244", name: "양산중앙", line: "2호선" }], "양산", D).length, 1);
  assert.equal(withNew([{ id: "다른번호", name: "사송", line: "양산선" }], "사송", D).length, 1);
  assert.deepEqual(withNew([], "사송", NONE), []);
});

test("양산행은 양산중앙행으로, 양산역에서는 이제 떠나는 열차", () => {
  const rows = [{ min: 600, end: "양산(시청)", arrivalOnly: true }, { min: 610, end: "호포", arrivalOnly: true }];
  assert.deepEqual(fixEnds(rows, "MTRBS20243", D), [{ min: 600, end: "양산중앙", arrivalOnly: false }, rows[1]]);
  assert.equal(fixEnds(rows, "MTRBS10119", D), rows);
  assert.equal(noteOf(D, "MTRYSY2"), "안내");
  assert.equal(noteOf(null, "MTRYSY2"), "");
});

test("옮긴 터미널: 옛 자리 둘레의 그 이름만 새 자리로, 겹치면 하나", () => {
  const moved = [{ name: "^해운대시외버스(터미널|정류소)$", near: [35.165, 129.1606], m: 300, to: { address: "새 주소", lat: 35.167, lng: 129.17 } }];
  const p = [{ name: "해운대시외버스터미널", lat: 35.1647, lng: 129.1604 }, { name: "해운대시외버스정류소", lat: 35.1652, lng: 129.1608 }, { name: "해운대시장", lat: 35.1622, lng: 129.1633 }];
  const r = movePlaces(p, moved);
  assert.deepEqual(r.map((x) => x.name), ["해운대시외버스터미널", "해운대시장"]);
  assert.equal(r[0].lat, 35.167);
  assert.deepEqual(movePlaces(p, []), p);
});
