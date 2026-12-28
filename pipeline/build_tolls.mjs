// 고속도로 통행료표 → app/src/main/assets/car_tolls.json (웹 site/js/cartoll.js·앱 data/CarToll.kt 가 씀)
//   node pipeline/build_tolls.mjs <받은 폴더>      (먼저 python pipeline/fetch_tolls.py <폴더> 로 받아 둠)
// 자료: 한국도로공사 영업소간 통행요금(data.ex.co.kr 0620, 1종 승용차 정상 요금) + 영업소 위치(ex_places.json)
//       + 자동차 길찾기 도로망 조각(pipeline/cache/car, 유료 링크)
// 꼴: {v, date, gates: [[이름, 혼자 받는 요금(개방식, 없으면 0), "a-b a-b …"(요금소가 있는 링크의 노드), 더 긴 km,
//         "노드 노드 …"(나들목의 연결로가 본선에 붙는 곳), 민자도로 위면 1·민자도로가 시작하는 분기점(toll_edges.json)이면 2]…],
//      nobase: 도로공사 기본요금이 안 든 짝 "i-j i-j …",
//      fare: 영업소 i<j 짝마다 네 글자(요금/100 두 글자 + 거리 km 두 글자, 64진수. 없으면 "0000")}
// 거리도 담는 까닭: 우리 길이 표의 길과 다르면(민자로 돌아가는 등) 요금이 달라서, 거리가 맞는 요금만 쓰거나 나들목에서 나눠 이음
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location ??= { search: "", href: "http://localhost/" };
globalThis.document ??= { hidden: false, ...noop };
globalThis.window ??= noop;
const { decodeTile, dist, findDrive } = await import("../server/tago-proxy/site/js/carroute.js");
const { parseTolls, tollRuns } = await import("../server/tago-proxy/site/js/cartoll.js");

const HERE = path.dirname(fileURLToPath(import.meta.url)), CACHE = process.env.CAR_CACHE || path.join(HERE, "cache"), ASSETS = path.join(HERE, "../app/src/main/assets");
export const C64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
const two = (n) => C64[n >> 6] + C64[n & 63];
const SNAP_M = 200;
/** 용인서울선은 서수지 요금소의 위치가 없어, 이 요금소만으로 셈하면 실제보다 적음 */
const SKIP = /휴게소|테스트|^금토분기점$/;
/** 옆 연결로가 더 가까워 보여도 본선에 있는 요금소 (대동: 중앙고속도로를 막고 있음) */
const ON_MAIN = new Set(["252"]);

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
    const r = min(true), m = min(false), ramp = !ON_MAIN.has(g.code) && r <= m + 25, best = ramp ? r : m;
    if (best > SNAP_M) return [];
    g.main = !ramp;
    return [...new Set([...got].filter(([l, d]) => l.ramp === ramp && d <= best + 40).map(([l]) => l.a + "-" + l.b))].sort();
  });
}

/** 영업소(links: 요금소가 있는 연결로) → 그 연결로들이 유료 본선에 붙는 노드. 연결로만 따라 LIMIT m 까지, 본선을 만나면 멈춤. 요금소 바로 옆(NEAR_M)의 본선 노드도 (한쪽 방향만 유료로 표시된 대동 등) */
const NEAR_M = 250;
export function joints(gates, links, LIMIT = 2500) {
  const main = new Set(), ramps = new Map(), by = new Map(), spot = new Map();
  for (const l of links) {
    if (!l.ramp) { if (l.toll) { main.add(l.a).add(l.b); spot.set(l.a, l.pts[0]).set(l.b, l.pts[l.pts.length - 1]); } continue; }
    const m = l.pts.reduce((s, p, i) => s + (i ? dist(l.pts[i - 1], p) : 0), 0);
    by.set(l.a + "-" + l.b, l);
    for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) (ramps.get(x) || ramps.set(x, []).get(x)).push([y, m]);
  }
  return gates.map((g) => {
    if (g.main || g.open) return [];
    const far = new Map(), todo = [];
    for (const k of g.links) { const l = by.get(k); if (l) for (const x of [l.a, l.b]) if (!far.has(x)) { far.set(x, 0); todo.push(x); } }
    const out = new Set();
    while (todo.length) {
      todo.sort((x, y) => far.get(y) - far.get(x));
      const x = todo.pop();
      if (main.has(x)) { out.add(x); continue; }
      for (const [y, m] of ramps.get(x) || []) { const d = far.get(x) + m; if (d < LIMIT && d < (far.get(y) ?? Infinity)) { far.set(y, d); todo.push(y); } }
    }
    if (g.at) for (const [x, p] of spot) if (Math.abs(p[0] - g.at[0]) < 0.004 && dist(p, g.at) < NEAR_M) out.add(x);
    return [...out].sort((x, y) => x - y);
  });
}

/** 도로공사 몫 = 기본요금 + 1km 요금 × (2차로는 절반, 6차로부터 1.2배). 표의 99.5% 가 100원 안에서 맞음 (2026-12-28) */
const BASE_WON = 900, KM_WON = 44.3;
const kec = (r) => KM_WON * ((+r[8] || 0) * 0.5 + (+r[9] || 0) + (+r[10] || 0) * 1.2);
const km = (r) => (+r[8] || 0) + (+r[9] || 0) + (+r[10] || 0);

/** 기본요금이 안 든 짝 Set("출발|도착") (민자도로만 지나는 것) */
export function nobase(rows) {
  const has = new Set(), all = new Set();
  for (const r of rows) { const k = r[0] + "|" + r[2]; all.add(k); if (r[4] === "00" && +r[6] >= kec(r) + BASE_WON / 2) has.add(k); }
  return new Set([...all].filter((k) => !has.has(k)));
}

/**
 * 경계(toll_edges.json) → fee 에 더할 [[경계 이름, 영업소 번호 | 경계 이름, 원, km, 기본요금이 들었나]…].
 * 경계 영업소의 요금에는 정산용 값이 섞여 있어 거리만 쓰고, 도로공사 몫은 거리로 셈하고 민자 몫은 실제 영업소 짝에서 같은 거리의 값을 찾음
 */
export function edgeFares(rows, { edges, through, tail = [] }) {
  const of = new Map(), part = new Map(), got = new Map(), share = new Map();
  for (const [name, [codes]] of Object.entries(edges)) for (const c of codes) of.set(c, name);
  // 뒤 번호 '2, 3…' 이나 상·하·JC 가 붙은 가상 영업소가 아닌 짝의 민자 몫: 운영사 → Map("km" → Map(원 → 몇 번))
  const real = (nm) => !/JC|\d$|[상하]$|입구|출구|\(가\)/.test(nm.trim());
  for (const r of rows) {
    const d = km(r).toFixed(1);
    if (r[4] === "00" || !(+r[6] > 0) || !(+d > 0) || !real(r[1]) || !real(r[3])) continue;
    const m = share.get(r[4]) || share.set(r[4], new Map()).get(r[4]), n = m.get(d) || m.set(d, new Map()).get(d);
    n.set(+r[6], (n.get(+r[6]) || 0) + 1);
  }
  const charge = (op, d) => {
    let best = null;
    for (const [k, n] of share.get(op) || []) {
      const [won, times] = [...n].sort((x, y) => y[1] - x[1])[0], off = Math.abs(+k - d);
      if (off <= 1.5 && times >= 20 && (!best || off < best[0])) best = [off, won];
    }
    return best?.[1];
  };
  for (const r of rows) for (const [v, o, nm] of [[r[0], r[2], r[3]], [r[2], r[0], r[1]]]) {
    if (!of.has(v) || of.has(o) || !real(nm)) continue;
    const k = v + "|" + o + "|" + (v === r[0]), p = part.get(k) || part.set(k, { name: of.get(v), o, won: 0, kec: 0, km: 0 }).get(k), d = km(r);
    if (d < 0.05) continue;
    p.km += d;
    if (r[4] === "00") { p.won += kec(r); p.kec = d; } else p.won += d < 1.5 && p.name === "풍세" ? 200 : charge(r[4], d) ?? NaN;
  }
  for (const p of part.values()) {
    const k = p.name + "|" + p.o, x = [p.name, p.o, p.won + (p.kec ? BASE_WON : 0), p.km, p.kec > 0], y = got.get(k);
    if (p.km > 0 && p.won > 0 && (!y || x[3] < y[3])) got.set(k, x);
  }
  return [...got.values(), ...through.map(([a, b, won, d]) => [a, b, won, d, false]), ...tail.map(([a, b, won, d]) => [a, b, won, d, true])];
}

/** 요금 대부분에 민자 운영사 몫이 있는 영업소(그 민자도로 위에 있음) 번호 */
export function owned(rows) {
  const all = new Map(), has = new Map();
  for (const r of rows) {
    if (r[0] === r[2]) continue;
    for (const c of [r[0], r[2]]) {
      const o = c === r[0] ? r[2] : r[0];
      (all.get(c) || all.set(c, new Set()).get(c)).add(o);
      if (r[4] !== "00" && +r[6] > 0) { const k = c + "|" + r[4]; (has.get(k) || has.set(k, new Set()).get(k)).add(o); }
    }
  }
  return new Set([...has].filter(([k, s]) => s.size > 0.5 * all.get(k.split("|")[0]).size).map(([k]) => k.split("|")[0].trim()));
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
export function build(places, rows, links, more = {}, border = null) {
  const fee = sums(rows), none = nobase(rows), to = new Map();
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
  if (border) {
    for (const [a, b, won, d, base] of edgeFares(rows, border)) { const k = "~" + a + "|" + (border.edges[b] ? "~" + b : b); fee.set(k, [won, d]); if (!base) none.add(k); }
    const main = new Map(links.filter((l) => !l.ramp).flatMap((l) => [[l.a, l.pts[0]], [l.b, l.pts[l.pts.length - 1]]]));
    for (const [name, [, la, lo, r]] of Object.entries(border.edges)) gates.push({ code: "~" + name, name, open: 0, links: [], own: 2, join: [...main].filter(([, p]) => dist(p, [la, lo]) < r).map(([k]) => k) });
  }
  let fare = "", pairs = 0;
  const free = [];
  gates.forEach((a, i) => {
    gates.slice(i + 1).forEach((b, k) => {
      const x = odd.has(a.code + "|" + b.code) ? null : fee.get(a.code + "|" + b.code) || fee.get(b.code + "|" + a.code);
      if (x && x[0] > 0 && x[1] > 0) { fare += two(Math.round(x[0] / 100)) + two(Math.round(x[1])); pairs++; } else fare += "0000";
      if (x && x[0] > 0 && [a.code + "|" + b.code, b.code + "|" + a.code].some((q) => none.has(q) && fee.has(q))) free.push(i + "-" + (i + 1 + k));
    });
  });
  return { gates, fare, pairs, nobase: free.join(" ") };
}

/** 화면이 읽는 꼴로 */
export const pack = ({ gates, fare, nobase }, date) => JSON.stringify({ v: 1, date, gates: gates.map((g) => {
  const row = [g.name, g.open, g.links.join(" "), g.more || 0, (g.join || []).join(" "), +g.own || 0];
  while (!row[row.length - 1] && row.length > 3) row.pop();
  return row;
}), ...(nobase ? { nobase } : {}), fare }) + "\n";

/** 요금소 i 를 1km 넘게 떨어져 두 번 지나나 */
function twice(t, parts, i) {
  let at = 0, last = null;
  for (const p of parts) {
    if ((t.at.get(p.a + "-" + p.b) || []).includes(i)) { if (last != null && at - last > 1000) return true; last = at + p.m; }
    at += p.m;
  }
  return false;
}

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
      // 반대쪽으로 나섰다가 돌아온 길은 같은 요금소를 두 번 지나 잴 수 없음
      if (parts && [x, y].some((z) => twice(t, parts, z))) continue;
      for (const run of parts ? tollRuns(t, parts) : []) {
        const p = run.gates.find((q) => q.i === x), q = run.gates.find((z) => z.i === y);
        if (p && q && q.at > p.at) got.push(t.pair(i, j)[1] - (q.off - p.on) / 1000);
      }
    }
    const m = got.length >= 2 ? median(got) : 0;
    const agree = got.filter((x) => Math.abs(x - m) <= 1.5).length;
    if (m > 1 && m < 15 && agree >= 2 && agree >= got.length / 2) g.more = Math.round(m * 10) / 10;
    report(`${g.name} ${g.more || 0} (${got.map((x) => x.toFixed(1)).join(" ")})`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2], tiles = path.join(CACHE, "car/2");
  const rows = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const roads = fs.readdirSync(tiles).flatMap((f) => { const b = fs.readFileSync(path.join(tiles, f)); return decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).links.filter((l) => l.toll || l.ramp); });
  const links = roads.filter((l) => l.toll);
  const more = {}, called = {};
  for (const l of fs.readFileSync(path.join(HERE, "places_extra.tsv"), "utf8").split(/\r?\n/)) {
    const c = l.split("\t");
    if (c[0] === "gate") { (more[c[1]] ??= []).push([+c[5], +c[6]]); called[c[1]] = c[2]; }
  }
  // 위치 자료에 좌표가 없는 영업소(민자 나들목·하이패스 나들목)는 places_extra.tsv 의 첫 자리를 씀
  const places = JSON.parse(fs.readFileSync(path.join(ASSETS, "ex_places.json"), "utf8")).ex_toll.filter((g) => +g.yValue > 32), known = new Set(places.map((g) => g.unitCode.trim()));
  for (const [unitCode, at] of Object.entries(more)) if (!known.has(unitCode)) places.push({ unitCode, unitName: called[unitCode], yValue: at[0][0], xValue: at[0][1] });
  const got = build(places, rows, links, more, JSON.parse(fs.readFileSync(path.join(HERE, "toll_edges.json"), "utf8")));
  console.log(`영업소 ${got.gates.length} (혼자 받는 곳 ${got.gates.filter((g) => g.open).length}), 요금 짝 ${got.pairs}`);
  const own = owned(rows);
  joints(got.gates, roads).forEach((x, i) => { const g = got.gates[i]; if (g.own !== 2) { g.join = x; g.own = own.has(g.code); } });
  console.log(`본선에 붙는 곳을 아는 나들목 ${got.gates.filter((g) => g.join.length).length}, 민자도로 위 ${got.gates.filter((g) => g.own === true).length}, 경계 ${got.gates.filter((g) => g.own === 2 && g.join.length).length}`);
  // 길찾기가 받는 조각을 이 PC 의 파일로
  globalThis.fetch = async (u) => {
    const f = path.join(CACHE, String(u).slice(String(u).indexOf("data/car/") + 5));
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
