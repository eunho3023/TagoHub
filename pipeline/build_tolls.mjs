// 고속도로 통행료표 → app/src/main/assets/car_tolls.json (웹 site/js/cartoll.js·앱 data/CarToll.kt 가 씀)
//   node pipeline/build_tolls.mjs <받은 폴더>      (먼저 python pipeline/fetch_tolls.py <폴더> 로 받아 둠)
// 자료: 한국도로공사 영업소간 통행요금(data.ex.co.kr 0620, 1종 승용차 정상 요금) + 영업소 위치(ex_places.json)
//       + 자동차 길찾기 도로망 조각(pipeline/cache/car, 유료 링크)
// 꼴: {v, date, gates: [[이름, 혼자 받는 요금(개방식, 없으면 0), "a-b a-b …"(요금소가 있는 링크의 노드), 더 긴 km]…],
//      fare: 영업소 i<j 짝마다 네 글자(요금/100 두 글자 + 거리 km 두 글자, 64진수. 없으면 "0000")}
// 거리도 담는 까닭: 우리 길이 표의 길과 다르면(민자로 돌아가는 등) 요금이 달라서, 거리가 맞을 때만 요금을 보여 줌
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location ??= { search: "", href: "http://localhost/" };
globalThis.document ??= { hidden: false, ...noop };
globalThis.window ??= noop;
const { decodeTile, dist, findDrive } = await import("../server/tago-proxy/site/js/carroute.js");
const { parseTolls, tollRuns } = await import("../server/tago-proxy/site/js/cartoll.js");

const HERE = path.dirname(fileURLToPath(import.meta.url)), ASSETS = path.join(HERE, "../app/src/main/assets");
export const C64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
const two = (n) => C64[n >> 6] + C64[n & 63];
const SNAP_M = 200;
/** 용인서울선은 서수지 요금소의 위치가 없어, 이 요금소만으로 셈하면 실제보다 적음 */
const SKIP = /휴게소|테스트|^금토분기점$/;

/** 점 [위도, 경도] 과 선 사이 m */
function near([la, lo], pts) {
  const kx = 111000 * Math.cos((la * Math.PI) / 180), ky = 111000;
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = (pts[i][1] - lo) * kx, ay = (pts[i][0] - la) * ky, dx = (pts[i + 1][1] - pts[i][1]) * kx, dy = (pts[i + 1][0] - pts[i][0]) * ky, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** 영업소마다 요금소가 있는 유료 링크 ["a-b", …]: 가장 가까운 링크와 같은 종류(본선·연결로)를 40m 넓게 */
export function gateLinks(gates, links) {
  const grid = new Map(), cell = (a, b) => Math.floor(a * 50) + "," + Math.floor(b * 50);
  for (const l of links) {
    const at = new Set();
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const a = l.pts[i], b = l.pts[i + 1], n = Math.ceil(dist(a, b) / 500) + 1;
      for (let k = 0; k <= n; k++) at.add(cell(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n));
    }
    for (const c of at) (grid.get(c) || grid.set(c, []).get(c)).push(l);
  }
  return gates.map((g) => {
    const y = Math.floor(g.at[0] * 50), x = Math.floor(g.at[1] * 50), got = new Map();
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const l of grid.get(y + i + "," + (x + j)) || []) if (!got.has(l)) got.set(l, near(g.at, l.pts));
    // 연결로가 거의 비슷하게 가까우면 연결로 (나들목 영업소가 본선 바로 옆인 곳)
    const min = (ramp) => Math.min(Infinity, ...[...got].filter(([l]) => l.ramp === ramp).map(([, d]) => d));
    const r = min(true), m = min(false), ramp = r <= m + 25, best = ramp ? r : m;
    if (best > SNAP_M) return [];
    g.main = !ramp;
    return [...new Set([...got].filter(([l, d]) => l.ramp === ramp && d <= best + 40).map(([l]) => l.a + "-" + l.b))].sort();
  });
}

/** 받은 줄 [[출발, 이름, 도착, 이름, 운영사, 이름, 1종, 6종, 2차로 km, 4차로 km, 6차로 km, 경로 수]…] → Map("출발|도착" → [원, km]). 운영사별 몫을 더함 */
export function sums(rows) {
  const out = new Map(), seen = new Set();
  for (const r of rows) {
    const k = r[0] + "|" + r[2], id = k + "|" + r[4];
    if (seen.has(id)) continue;
    seen.add(id);
    const s = out.get(k) || [0, 0];
    out.set(k, [s[0] + (+r[6] || 0), s[1] + (+r[8] || 0) + (+r[9] || 0) + (+r[10] || 0)]);
  }
  return out;
}

/** [more] 영업소 번호 → 떨어져 있는 나머지 요금소 자리 [[위도, 경도]…] */
export function build(places, rows, links, more = {}) {
  const fee = sums(rows), to = new Map();
  for (const k of fee.keys()) { const [a, b] = k.split("|"); if (a !== b) for (const c of [a, b]) to.set(c, (to.get(c) || 0) + 1); }
  let gates = places.map((g) => ({ code: g.unitCode.trim(), name: g.unitName.trim(), at: [+g.yValue, +g.xValue] })).filter((g) => g.at[0] > 32 && !SKIP.test(g.name));
  // 오가는 요금이 다르면 어느 쪽이 맞는지 몰라 비움. 그런 짝이 다섯에 하나를 넘는 영업소(세종포천선 새 영업소)는 통째로 뺌
  const both = new Map(), odd = new Set();
  for (const [k, x] of fee) {
    const [a, b] = k.split("|"), y = a < b && fee.get(b + "|" + a);
    if (!y) continue;
    if (x[0] !== y[0]) odd.add(k);
    for (const c of [a, b]) { const n = both.get(c) || both.set(c, [0, 0]).get(c); n[0]++; if (x[0] !== y[0]) n[1]++; }
  }
  gates = gates.filter((g) => { const n = both.get(g.code); return !n || n[0] < 20 || n[1] <= n[0] / 5; });
  const ln = gateLinks(gates, links);
  gates.forEach((g, i) => { if (ln[i].length && more[g.code]) ln[i] = [...new Set([...ln[i], ...gateLinks(more[g.code].map((at) => ({ at })), links).flat()])].sort(); });
  gates = gates.map((g, i) => ({ ...g, links: ln[i], open: (to.get(g.code) || 0) < 3 ? fee.get(g.code + "|" + g.code)?.[0] || 0 : 0 }))
    .filter((g) => g.links.length && (g.open || (to.get(g.code) || 0) >= 3)).sort((a, b) => (a.code < b.code ? -1 : 1));
  let fare = "", pairs = 0;
  gates.forEach((a, i) => {
    for (const b of gates.slice(i + 1)) {
      const x = odd.has(a.code + "|" + b.code) ? null : fee.get(a.code + "|" + b.code) || fee.get(b.code + "|" + a.code);
      if (x && x[0] > 0 && x[1] > 0) { fare += two(Math.round(x[0] / 100)) + two(Math.round(x[1])); pairs++; } else fare += "0000";
    }
  });
  return { gates, fare, pairs };
}

/** 화면이 읽는 꼴로 */
export const pack = ({ gates, fare }, date) => JSON.stringify({ v: 1, date, gates: gates.map((g) => (g.more ? [g.name, g.open, g.links.join(" "), g.more] : [g.name, g.open, g.links.join(" ")])), fare }) + "\n";

const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

/**
 * 본선에 있는 요금소(서울·군자 등)는 표의 거리가 요금소 자리보다 몇 km 먼저 시작함 → gates[].more 에 재서 넣음.
 * 가까운 나들목 영업소 몇 곳까지 실제로 길을 찾아(way(a, b) → parts) 표의 거리와 견줌. 서로 많이 다르면 넣지 않음
 */
export async function measure(b, way, report = () => {}) {
  const t = parseTolls(pack(b, "")), n = b.gates.length;
  for (let i = 0; i < n; i++) {
    const g = b.gates[i];
    if (!g.main || g.open) continue;
    const to = [...Array(n).keys()].filter((j) => !b.gates[j].main && !b.gates[j].open && t.pair(i, j)?.[1] >= 8).sort((x, y) => t.pair(i, x)[1] - t.pair(i, y)[1]).slice(0, 5);
    const got = [];
    for (const j of to) for (const [x, y] of [[i, j], [j, i]]) {
      const parts = await way(b.gates[x].at, b.gates[y].at);
      for (const run of parts ? tollRuns(t, parts) : []) {
        const p = run.gates.find((q) => q.i === x), q = run.gates.find((z) => z.i === y);
        if (p && q && q.at > p.at) got.push(t.pair(i, j)[1] - (q.at - p.at) / 1000);
      }
    }
    const m = got.length >= 2 ? median(got) : 0;
    const agree = got.filter((x) => Math.abs(x - m) <= 1.5).length;
    if (m > 1 && m < 15 && agree >= 2 && agree >= got.length / 2) g.more = Math.round(m * 10) / 10;
    report(`${g.name} ${g.more || 0} (${got.map((x) => x.toFixed(1)).join(" ")})`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2], tiles = path.join(HERE, "cache/car/2");
  const rows = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const links = fs.readdirSync(tiles).flatMap((f) => { const b = fs.readFileSync(path.join(tiles, f)); return decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).links.filter((l) => l.toll); });
  const more = {};
  for (const l of fs.readFileSync(path.join(HERE, "places_extra.tsv"), "utf8").split(/\r?\n/)) {
    const c = l.split("\t");
    if (c[0] === "gate") (more[c[1]] ??= []).push([+c[5], +c[6]]);
  }
  const got = build(JSON.parse(fs.readFileSync(path.join(ASSETS, "ex_places.json"), "utf8")).ex_toll, rows, links, more);
  console.log(`영업소 ${got.gates.length} (혼자 받는 곳 ${got.gates.filter((g) => g.open).length}), 요금 짝 ${got.pairs}`);
  // 길찾기가 받는 조각을 이 PC 의 파일로
  globalThis.fetch = async (u) => {
    const f = path.join(HERE, "cache", String(u).slice(String(u).indexOf("data/car/") + 5));
    if (!fs.existsSync(f)) return { ok: false, status: 404 };
    const b = fs.readFileSync(f);
    return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
  };
  await measure(got, async (a, b) => (await findDrive(a, b, "recommend", "http://x/", ["area", "area"]).catch(() => null))?.parts, (x) => console.log("  본선", x));
  const out = process.argv[3] || path.join(ASSETS, "car_tolls.json");
  if (!process.argv[3] && got.pairs < 40000) { console.error("너무 적어 멈춤"); process.exit(1); }
  fs.writeFileSync(out, pack(got, new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)));
  console.log(path.basename(out), Math.round(fs.statSync(out).size / 1024) + "KB");
}
