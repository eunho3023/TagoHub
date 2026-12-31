/**
 * 갈아탈 때 걷는 길이 직선거리로 어림한 것보다 많이 먼 정류장 짝 (2026-12-31).
 * 길찾기(transitroute.js · TransitRouter.kt)는 300m 안 정류장끼리 직선 × 1.25 로 걸어 갈아탄다고 보는데, 하천·선로·자동차 전용도로 건너편이면
 * 실제로는 한참 돌아가야 함. 전에는 경로를 고른 뒤에야 실제 길로 바꿔 시간이 늘었음 → 미리 재서 길을 찾을 때부터 씀.
 * 걷는 길은 길찾기 화면과 같은 자료(국토지리정보원 도로중심선 조각). 지하철역은 가까운 출구 둘 가운데 덜 걷는 쪽 (transitwalk.js byExit 와 같음).
 *
 * 쓰기: node pipeline/build_transfer_gaps.mjs [--transit <조각 폴더>] [--walk <길 조각 폴더>] [--sub <transit_sub.json>] [--out <파일>] [--only <위도칸_경도칸>]
 *   → pipeline/cache/transit/transfer_gaps.tsv  (정류장 번호, 정류장 번호, 실제로 걷는 m). build_transit.py write 가 지역 조각에 "far" 로 넣음
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { decodeTile, dist, Heap, FLAG } from "../server/tago-proxy/site/js/walkroute.js";
import { meters, passOnly, TRANSFER_M, DETOUR } from "../server/tago-proxy/site/js/transitroute.js";
import { exitsNear } from "../server/tago-proxy/site/js/subride.js";

/** 어림(직선 × 1.25)보다 이만큼(m) 넘게 더 걸으면 적음 (1분 남짓) */
export const MORE_M = 80;
/** 이 안(m)의 정류장끼리는 같은 자리·바로 길 건너로 보고 재지 않음 (길이 끊겨 있거나 터미널 안 길이 자료에 없어 멀게 나온 곳이 대부분이었음) */
const SAME_M = 60;
/** 정류장을 가장 가까운 길뿐 아니라 그보다 이만큼(m) 더 먼 길에도 붙여 봄: 인도·도로 선이 몇 m 사이로 끊겨 있어 9m 옆 정류장이 4km 로 나왔음 */
const MORE_SNAP_M = 20;
/** 길까지 이보다 멀면(m) 길이 없는 곳 */
const SNAP_M = 200;
/** 먼저 짧게, 못 닿은 것만 여기까지(m) 찾아 봄. 이 안에 못 닿으면 이 값 */
export const FAR_M = 2500;
const KX = 88000, KY = 111000;
/** transitwalk.js isDetour 와 같음 (역에서는 이만큼 돌면 통로 자료가 없는 것으로 보고 어림 그대로) */
const isDetour = (m, far) => m > far * 3 && m - far > 400;

/**
 * 길 목록을 한 번만 그물로 만들어 두고 → (a, [[b, 넉넉한 m]…]) => [걷는 m | null…].
 * 넉넉한 m 안에 닿으면 어림이 맞는 짝. null: 길이 없거나, 서로 이어지지 않은 길이라 알 수 없음
 */
export function measure(links) {
  const ids = new Map(), adj = [], cells = new Map(), S = 0.002, up = [];
  const root = (n) => { while (up[n] !== n) { up[n] = up[up[n]]; n = up[n]; } return n; };
  const node = (p) => { const k = Math.round(p[0] * 1e5) * 2e7 + Math.round(p[1] * 1e5); let n = ids.get(k); if (n === undefined) { n = adj.length; ids.set(k, n); adj.push([]); up.push(n); } return n; };
  const ends = links.map((l, li) => {
    const w = l.flag & FLAG.TUNNEL ? 3 : 1, at = [0];   // 인도 표시 없는 터널은 길찾기처럼 세 배로 (고를 때만, 거리는 그대로)
    for (let i = 1; i < l.pts.length; i++) at.push(at[i - 1] + dist(l.pts[i - 1], l.pts[i]) * w);
    const u = node(l.pts[0]), v = node(l.pts[l.pts.length - 1]), len = at[at.length - 1];
    adj[u].push(v, len, len / w); adj[v].push(u, len, len / w); up[root(u)] = root(v);
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const a = l.pts[i], b = l.pts[i + 1];
      for (let y = Math.floor(Math.min(a[0], b[0]) / S); y <= Math.floor(Math.max(a[0], b[0]) / S); y++) for (let x = Math.floor(Math.min(a[1], b[1]) / S); x <= Math.floor(Math.max(a[1], b[1]) / S); x++) {
        const k = y * 1e6 + x; let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(li, i);
      }
    }
    return { u, v, len, at, w };
  });
  const memo = new Map();
  /** 붙일 길들 [{li, d, pos(길을 따라 잰 자리)}]: 가장 가까운 길 + MORE_SNAP_M 안 */
  const snap = (p) => {
    const key = p[0] + "," + p[1];
    if (memo.has(key)) return memo.get(key);
    const got = new Map(), cy = Math.floor(p[0] / S), cx = Math.floor(p[1] / S);
    let min = SNAP_M;
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      const c = cells.get(y * 1e6 + x) || [];
      for (let k = 0; k < c.length; k += 2) {
        const li = c[k], i = c[k + 1], a = links[li].pts[i], b = links[li].pts[i + 1];
        const ax = (a[1] - p[1]) * KX, ay = (a[0] - p[0]) * KY, dx = (b[1] - a[1]) * KX, dy = (b[0] - a[0]) * KY, l = dx * dx + dy * dy;
        const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy), old = got.get(li);
        if (d > min + MORE_SNAP_M || (old && old.d <= d)) continue;
        if (d < min) min = d;
        got.set(li, { li, d, pos: ends[li].at[i] + t * Math.sqrt(l) * ends[li].w });
      }
    }
    const out = [...got.values()].filter((x) => x.d <= min + MORE_SNAP_M);
    memo.set(key, out);
    return out;
  };
  const search = (from, targets, max) => {
    const g = new Map(), real = new Map(), done = new Set(), heap = new Heap();
    const put = (n, v, m) => { if (v <= max && v < (g.get(n) ?? Infinity)) { g.set(n, v); real.set(n, m); heap.push(v, n); } };
    for (const s of from) { const { u, v, len, w } = ends[s.li]; put(u, s.d + s.pos, s.d + s.pos / w); put(v, s.d + len - s.pos, s.d + (len - s.pos) / w); }
    while (heap.size) { const u = heap.pop(); if (done.has(u)) continue; done.add(u); const v = g.get(u), m = real.get(u), e = adj[u]; for (let k = 0; k < e.length; k += 3) put(e[k], v + e[k + 1], m + e[k + 2]); }
    return targets.map((to) => {
      let best = Infinity, m = Infinity;
      const take = (cost, len) => { if (cost < best) { best = cost; m = len; } };
      for (const t of to) {
        const f = ends[t.li], s = from.find((x) => x.li === t.li);
        if (s) take(t.d + s.d + Math.abs(t.pos - s.pos), t.d + s.d + Math.abs(t.pos - s.pos) / f.w);
        if (g.has(f.u)) take(t.d + g.get(f.u) + t.pos, t.d + real.get(f.u) + t.pos / f.w);
        if (g.has(f.v)) take(t.d + g.get(f.v) + f.len - t.pos, t.d + real.get(f.v) + (f.len - t.pos) / f.w);
      }
      return [best, m];
    });
  };
  return (a, list) => {
    const from = snap(a), to = list.map(([b]) => snap(b));
    if (!from.length) return list.map(() => null);
    const out = search(from, to, Math.max(...list.map((x) => x[1])));
    const rest = list.map((x, i) => i).filter((i) => out[i][0] > list[i][1]);
    if (rest.length) search(from, rest.map((i) => to[i]), FAR_M).forEach(([cost, m], k) => {
      const i = rest[k], same = new Set(from.map((s) => root(ends[s.li].u)));
      out[i] = cost <= FAR_M ? [cost, m] : [cost, to[i].some((t) => same.has(root(ends[t.li].u))) ? FAR_M : null];
    });
    return out.map(([, m]) => (m == null ? null : Math.round(m)));
  };
}
/** 정류장 a ↔ 역 z(출구로) */
export function stationM(walk, a, z, id, sub) {
  let best = null;
  for (const x of exitsNear(id, z, a, 2, sub)) {
    const far = dist(x.at, a), m = far < 30 ? far : walk(x.at, [[a, far * DETOUR + MORE_M]])[0];
    if (m == null || isDetour(m, far)) continue;
    if (best == null || m + x.inside < best) best = m + x.inside;
  }
  return best == null ? null : Math.round(best);
}

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };

function work({ walk: dir, sub }) {
  const cache = new Map();
  const tile = (y, x) => {
    const k = y + "_" + x;
    if (!cache.has(k)) {
      const f = path.join(dir, k + ".bin");
      cache.set(k, fs.existsSync(f) ? decodeTile(fs.readFileSync(f), y, x) : []);
      if (cache.size > 30) cache.delete(cache.keys().next().value);
    }
    return cache.get(k);
  };
  parentPort.on("message", ({ ty, tx, pairs }) => {
    const links = [];
    for (let y = ty - 1; y <= ty + 1; y++) for (let x = tx - 1; x <= tx + 1; x++) links.push(...tile(y, x));
    const walk = measure(links), out = new Array(pairs.length).fill(null), by = new Map();
    pairs.forEach(([a, b, id], i) => {
      if (id) { out[i] = stationM(walk, a, b, id, sub); return; }
      const k = a[0] + "," + a[1];
      (by.get(k) || by.set(k, []).get(k)).push([b, meters(a[0], a[1], b[0], b[1]) * DETOUR + MORE_M, i]);
    });
    for (const l of by.values()) walk(pairs[l[0][2]][0], l).forEach((m, k) => { out[l[k][2]] = m; });
    parentPort.postMessage(out);
  });
}

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url)), C = path.join(here, "cache"), site = path.join(here, "../server/tago-proxy/site/data/files");
  const dir = arg("transit", path.join(C, "transit/tiles")), out = arg("out", path.join(C, "transit/transfer_gaps.tsv")), only = arg("only", null);
  const walk = arg("walk", ["walk_paths", "walk"].map((n) => path.join(C, "walk", n)).find((p) => fs.existsSync(p)));
  const sub = JSON.parse(fs.readFileSync(arg("sub", path.join(here, "../app/src/main/assets/transit_sub.json")), "utf8"));
  const stops = new Map(), rail = new Set();
  for (const f of fs.readdirSync(dir).filter((n) => /^\d+_\d+\.json$/.test(n) && (!only || n === only + ".json"))) {
    const t = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    for (const s of t.stops) if (!passOnly(s[1])) stops.set(s[0], [s[2] / 1e5, s[3] / 1e5]);
    for (const p of t.pats) if (p[1] === 3) for (const k of p[7]) rail.add(t.stops[k][0]);
  }
  const L = [...stops], G = 0.003, grid = new Map();
  L.forEach(([, p], i) => { const k = Math.floor(p[0] / G) + "," + Math.floor(p[1] / G); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  const jobs = new Map();
  let n = 0;
  L.forEach(([id, p], i) => {
    const cy = Math.floor(p[0] / G), cx = Math.floor(p[1] / G);
    for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) for (const j of grid.get(y + "," + x) || []) {
      if (j <= i) continue;
      const [jd, q] = L[j], m = meters(p[0], p[1], q[0], q[1]);
      if (m > TRANSFER_M || m < SAME_M || (rail.has(id) && rail.has(jd))) continue;
      // 역이면 [정류장, 역, 역 번호]
      const pair = rail.has(id) ? [q, p, id] : rail.has(jd) ? [p, q, jd] : [p, q, null];
      if (pair[2] && !sub.exits?.[pair[2]]) continue;
      const ty = Math.floor(p[0] * 20), tx = Math.floor(p[1] * 20), k = ty + "_" + tx;
      const o = jobs.get(k) || jobs.set(k, { ty, tx, pairs: [], ids: [] }).get(k);
      o.pairs.push(pair); o.ids.push([id, jd, m]); n++;
    }
  });
  console.log(`정류장 ${L.length.toLocaleString()} · 300m 안 짝 ${n.toLocaleString()} · 칸 ${jobs.size}`);
  const list = [...jobs.values()].sort((a, b) => b.pairs.length - a.pairs.length), rows = [], cnt = { 못찾음: 0, 멂: 0 };
  let at = 0, done = 0;
  const t0 = Date.now(), tick = setInterval(() => console.log(`  ${Math.round((Date.now() - t0) / 1000)}초 · ${done.toLocaleString()}/${n.toLocaleString()}`), 20000);
  await Promise.all(Array.from({ length: Math.min(+arg("threads", 0) || Math.max(1, Math.floor(os.cpus().length / 2)), list.length) }, () => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { walk, sub } });
    let job = null;
    const next = () => { job = list[at++]; if (!job) { w.terminate(); ok(); } else w.postMessage({ ty: job.ty, tx: job.tx, pairs: job.pairs }); };
    w.on("error", no);
    w.on("message", (res) => {
      done += res.length;
      res.forEach((m, i) => {
        const [a, b, far] = job.ids[i];
        if (m == null) cnt.못찾음++;
        else if (m > far * DETOUR + MORE_M) { cnt.멂++; rows.push([a, b, m, Math.round(far)]); }
      });
      next();
    });
    next();
  })));
  clearInterval(tick);
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  fs.writeFileSync(out, rows.map((r) => r.slice(0, 3).join("\t")).join("\n") + "\n");
  if (arg("debug", null)) fs.writeFileSync(arg("debug"), rows.map((r) => [...r, stops.get(r[0]), stops.get(r[1])].join("\t")).join("\n"));
  console.log(`실제로는 더 먼 짝 ${cnt.멂.toLocaleString()} (${((cnt.멂 / n) * 100).toFixed(1)}%) · 길을 못 찾은 짝 ${cnt.못찾음.toLocaleString()} (어림 그대로) → ${out}`);
}
if (!isMainThread) work(workerData);
else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
