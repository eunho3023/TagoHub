import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { parseRoads, parseRails, railWidth, mainWidth, badge } = await import("../site/js/newroads.js");

test("새 도로 자료: 강진광주고속도로 선과 나들목이 제자리", async () => {
  const [r] = parseRoads(JSON.parse(await readFile(new URL("../site/new_roads.json", import.meta.url), "utf8")));
  assert.equal(r.no, "255");
  const len = (l) => l.slice(1).reduce((s, p, i) => s + Math.hypot((p[0] - l[i][0]) * 110.9, (p[1] - l[i][1]) * 91.2), 0);
  const km = r.main.reduce((s, l) => s + len(l), 0);
  assert.ok(km > 98 && km < 108, `상·하행 본선 ${km}km`);
  for (const l of [...r.main, ...r.ramp]) for (const p of l) assert.ok(p[0] > 34.68 && p[0] < 35.14 && p[1] > 126.72 && p[1] < 126.85, String(p));
  assert.deepEqual(r.ic.map((m) => m[0]), ["강진JC", "영암IC", "월출산하이패스IC", "북영암IC", "봉황·남나주IC", "동나주IC", "대촌IC", "남광주IC"]);
});

test("새 도로 자료: 함양~창녕은 연 두 구간만, 국도는 옅게", async () => {
  const all = parseRoads(JSON.parse(await readFile(new URL("../site/new_roads.json", import.meta.url), "utf8")));
  const hy = all.find((r) => r.no === "14");
  assert.deepEqual([...hy.ic.map((m) => m[0])].sort(), ["거창JC", "북함양JC", "신원IC", "의령IC", "창녕JC", "합천IC", "합천호IC"].sort());
  const at = Object.fromEntries(hy.ic.map((m) => [m[0], m[2]]));
  const mid = (at["합천호IC"] + at["합천IC"]) / 2;   // 2027년에 여는 합천호~합천 가운데에는 선이 없어야 함
  for (const l of hy.main) for (const p of l) assert.ok(Math.abs(p[1] - mid) > 0.01, String(p));
  assert.equal(all.find((r) => r.no === "36").kind, 103);
  assert.equal(hy.kind, 101);
  assert.ok(all.every((r) => r.main.length), "선이 없는 길이 없음");
});

test("자료가 비거나 깨져도 그리지 않을 뿐", () => {
  assert.deepEqual(parseRoads(null), []);
  assert.deepEqual(parseRoads({ roads: [{ name: "가" }] })[0].main, []);
  assert.ok(mainWidth(7) < mainWidth(12) && mainWidth(12) < mainWidth(17));
});

test("새 도시철도 자료: 양산선 노포~북정, 부산 2호선 양산~양산중앙", async () => {
  const all = parseRails(JSON.parse(await readFile(new URL("../site/new_rails.json", import.meta.url), "utf8")));
  assert.deepEqual(all.map((r) => [r.name, r.main.length]), [["부산 2호선", 1], ["양산선", 6]]);
  const ys = all[1];
  assert.deepEqual(ys.st.map((m) => m[0]), ["사송", "내송", "양산시청", "양산중앙", "신기", "북정"]);
  const len = (l) => l.slice(1).reduce((s, p, i) => s + Math.hypot((p[0] - l[i][0]) * 110.9, (p[1] - l[i][1]) * 90.8), 0);
  const km = ys.main.reduce((s, l) => s + len(l), 0);
  assert.ok(km > 11 && km < 13, `양산선 ${km}km`);      // 공식 11.4km
  for (let i = 1; i < 6; i++) assert.ok(len([ys.main[i - 1].at(-1), ys.main[i][0]]) < 0.05, "구간이 이어짐");
  assert.deepEqual(parseRails(null), []);
  assert.equal(parseRails({ rails: [{ color: "red;x" }] })[0].color, "#4B5563");
  assert.ok(railWidth(8) < railWidth(12) && railWidth(12) < railWidth(17));
});

test("나들목 이름과 배지", () => {
  assert.deepEqual(badge("영암IC"), ["영암", "IC"]);
  assert.deepEqual(badge("강진JC"), ["강진", "JC"]);
});
