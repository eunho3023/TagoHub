// 역 좌표가 이름이 같은 다른 도시 역 자리로 들어가지 않았는지 (2026-12-24, 동해선 송정이 광주송정역에 떴음)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseStations } from "../site/js/stations.js";

const tsv = readFileSync(new URL("../../../app/src/main/assets/subway_stations.tsv", import.meta.url), "utf8");
const km = (a, b) => Math.hypot((a.lat - b.lat) * 110.54, (a.lng - b.lng) * 111.32 * Math.cos((a.lat * Math.PI) / 180));

test("모든 지하철역은 같은 노선의 다른 역과 가까움", () => {
  const lines = new Map();
  for (const l of tsv.split(/\r?\n/).slice(1)) {
    const c = l.split("\t");
    if (c.length < 6) continue;
    const k = c[2] + "|" + c[5].replace("서울교통공사", "코레일"); // 1·3·4호선은 두 기관이 이어서 운행
    if (!lines.has(k)) lines.set(k, []);
    lines.get(k).push({ name: c[1], lat: +c[3], lng: +c[4] });
  }
  const far = [];
  for (const [k, v] of lines) {
    if (v.length < 6) continue; // 급행 노선처럼 역이 몇 개 없으면 원래 멂
    for (const s of v) {
      const d = Math.min(...v.filter((x) => x !== s).map((x) => km(s, x)));
      if (d > (k.startsWith("GTX") ? 25 : 12)) far.push(`${k} ${s.name} ${d.toFixed(1)}km`);
    }
  }
  assert.deepEqual(far, []);
});

test("동해선 송정은 부산에, 광주송정역에는 광주 1호선만", () => {
  const gs = parseStations(tsv);
  const near = (lat, lng) => gs.filter((g) => km(g, { lat, lng }) < 0.6);
  assert.deepEqual(near(35.1375, 126.7915).flatMap((g) => g.lines), ["광주 1호선"]);
  assert.ok(near(35.1883, 129.2021).some((g) => g.name === "송정" && g.lines.includes("동해선")));
  assert.ok(near(35.196, 129.08).some((g) => g.name === "교대" && g.lines.includes("동해선") && g.lines.includes("부산 1호선")));
});
