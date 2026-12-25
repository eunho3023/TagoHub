import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { soonFile, OPEN, CELLS, SOON_PATHS } from "../src/soon.js";

const env = { ASSETS: { fetch: async (r) => {
  const p = new URL(r.url).pathname;
  if (p === "/new_roads.json") return new Response(readFileSync(new URL("../site/new_roads.json", import.meta.url)));
  return new Response(p);
} } };
const ask = (p, now) => soonFile(new URL("https://tabolkka.pages.dev" + p), env, now);

test("인주~염치는 여는 때까지 길찾기 도로망에서 빼고, 그때부터 넣음", async () => {
  assert.equal(new Date(OPEN).toISOString(), "2026-12-31T01:00:00.000Z");
  assert.ok(CELLS.length > 0);
  const p = `/data/car/${CELLS[0]}.bin`;
  assert.equal(await (await ask(p, OPEN - 1)).text(), p.replace("/car/", "/car_before/"));
  assert.equal(await (await ask(p, OPEN)).text(), p);
});

test("지도의 새 길도 여는 때부터", async () => {
  const names = async (now) => (await (await ask("/new_roads.json", now)).json()).roads.map((r) => r.name);
  const before = await names(OPEN - 1), after = await names(OPEN);
  assert.ok(!before.includes("아산청주고속도로") && after.includes("아산청주고속도로"));
  for (const n of ["강진광주고속도로", "함양울산고속도로", "국도 36호선 음성~충주"]) assert.ok(before.includes(n), n);
});

test("다른 주소는 건드리지 않음", async () => {
  assert.equal(await ask("/data/car/2/1_1.bin", 0), null);
  assert.equal(await ask("/w/health", 0), null);
});

test("_routes.json 이 이 주소들을 서버로 보냄", () => {
  const inc = JSON.parse(readFileSync(new URL("../pages/_routes.json", import.meta.url), "utf8")).include;
  for (const p of SOON_PATHS) assert.ok(inc.includes(p), p);
});
