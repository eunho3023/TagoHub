// 완주율의 노선 목록은 자료 파일로만 (busdata.js knownRoute): 어떤 노선을 탔는지 서버에 묻지 않음
import { test } from "node:test";
import assert from "node:assert/strict";
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/", origin: "http://localhost" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const asked = [];
let down = false;
globalThis.fetch = async (u) => {
  const p = new URL(String(u), "http://localhost/").pathname;
  asked.push(p);
  if (down) throw new TypeError("끊김");
  const body = p.includes("/data/ggroutes/") ? { GGB200000085: ["3000", "수원역", "강남역", [[1, "GGB1", "수원역", 37.26, 127.0, "0"], [2, "GGB2", "강남역", 37.49, 127.02, "1"]]] } : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
const { knownRoute, bucket } = await import("../site/js/busdata.js");

test("경기 노선도 자료 파일에서, 서버 통로(/w/)는 부르지 않음", async () => {
  const r = await knownRoute("GGB200000085", "31");
  assert.equal(r.no, "3000"); assert.equal(r.start, "수원역");
  assert.deepEqual(r.stops.map((s) => [s.seq, s.id, s.name, s.lat, s.upDown]), [[1, "GGB1", "수원역", 37.26, "0"], [2, "GGB2", "강남역", 37.49, "1"]]);
  assert.ok(asked.some((p) => p.endsWith(`/data/ggroutes/${bucket("GGB200000085") % 64}.json`)));
  assert.ok(!asked.some((p) => p.includes("/w/") || p.includes("/data/routes/")), asked.join());
});
test("파일에 없는 노선은 모름, 자료를 못 받으면 오류", async () => {
  assert.equal(await knownRoute("GGB200000085".replace("085", "999")), null);
  down = true;
  await assert.rejects(knownRoute(["GGB200000001", "GGB200000002", "GGB200000003"].find((x) => ![85, 999].some((n) => bucket("GGB200000" + String(n).padStart(3, "0")) % 64 === bucket(x) % 64))));
});
