// 자동차 길의 고속도로 통행료 어림 (data/files/car_tolls.json, pipeline/build_tolls.mjs). 계산은 이 기기 안에서만 함.
// 지난 요금소를 도로 링크로 알아내, 들어간 곳~나온 곳의 요금을 한국도로공사 표에서 찾음. 앱 data/CarToll.kt 와 같은 규칙.
// 표의 길과 우리 길의 거리가 다르면 지나친 나들목에서 나눠 거리가 맞는 요금끼리 잇고, 그래도 안 맞으면 모른다고 함(null).
// 표에 없는 유료도로(도시 터널 등)는 따로 있다고만 알림(more)
import { cachedText } from "./core.js";

const C64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
/** 이보다 짧은 무료 틈은 같은 유료 구간 (분기점·나들목 링크) */
const GAP_M = 3000;
/** 요금소 앞뒤 유료 구간이 이보다 길면 표에 없는 요금소가 더 있을 수 있음 */
const EDGE_M = 15000;
/** 개방식 요금소와 옆 요금소 사이가 이보다 길어도 마찬가지 (수도권제1순환선 북쪽 민자 구간 등) */
const BETWEEN_M = 25000;
/** 도로공사 구간의 기본요금: 한 번만 내므로, 나눠 더할 때마다 뺌 */
const BASE_WON = 900;
/** 나눌 수 있는 가장 짧은 토막. 민자도로 경계에서 바로 옆 요금소까지는 더 짧아도 됨 */
const PIECE_M = 4000, TAIL_M = 1000;

/**
 * 파일 글자 → {gates: [{name, open, more, cut}], at: Map("a-b" → [요금소 번호…]), join: Map(노드 → [요금소 번호…]), pair(i, j) → [원, km] | null}
 * more: 표의 거리가 요금소 자리보다 더 긴 km. join: 나들목의 연결로가 본선에 붙는 곳. cut: 지나칠 때 요금을 나눠도 되는 곳 (민자도로 위가 아님).
 * edge: 요금소가 아니라 민자도로가 시작하는 분기점 (나누는 데만 씀). base(i, j): 그 요금에 도로공사 기본요금이 들어 있나
 */
export function parseTolls(text) {
  const d = JSON.parse(text), n = d.gates.length, at = new Map(), join = new Map();
  const put = (m, k, i) => (m.get(k) || m.set(k, []).get(k)).push(i);
  d.gates.forEach(([, , links, , nodes], i) => {
    for (const k of links.split(" ")) put(at, k, i);
    if (nodes) for (const k of nodes.split(" ")) put(join, +k, i);
  });
  const nobase = new Set((d.nobase || "").split(" "));
  const num = (o) => C64.indexOf(d.fare[o]) * 64 + C64.indexOf(d.fare[o + 1]);
  return {
    gates: d.gates.map(([name, open, , more, nodes, own]) => ({ name, open, more: more || 0, cut: !!nodes && own !== 1, edge: own === 2 })), at, join,
    base: (i, j) => !nobase.has(Math.min(i, j) + "-" + Math.max(i, j)),
    pair(i, j) {
      const a = Math.min(i, j), b = Math.max(i, j), o = 4 * (a * n - (a * (a + 1)) / 2 + (b - a - 1));
      const won = a === b ? 0 : num(o) * 100;
      return won ? [won, num(o + 2)] : null;
    },
  };
}

/**
 * 길의 유료 구간들 [{from, to, gates: [{i, at, on, off}], by: [{i, at}]}] (m). by: 지나친 나들목.
 * on·off: 요금소가 있는 연결로가 끝나는 곳·시작하는 곳. 표의 거리는 본선만 잰 것이라 들어간 연결로와 나온 연결로를 빼고 견줌
 */
export function tollRuns(t, parts) {
  const runs = [], on = [], off = [], N = parts.length;
  let at = 0;
  parts.forEach((p, k) => { off[k] = p.ramp && parts[k - 1]?.ramp ? off[k - 1] : at; at += p.m; });
  for (let k = N - 1; k >= 0; k--) { on[k] = parts[k].ramp && parts[k + 1]?.ramp ? on[k + 1] : at; at -= parts[k].m; }
  let street = -1;   // 마지막으로 일반 도로를 달린 자리
  at = 0;
  parts.forEach((p, k) => {
    if (!p.toll && !p.ramp) street = at;
    if (p.toll) {
      let run = runs[runs.length - 1];
      if (!run || at - run.to > GAP_M) runs.push((run = { from: at, to: at, gates: [], first: k, seen: new Map() }));
      run.to = at + p.m;
      run.last = k;
      // 일반 도로로 나왔다가 같은 요금소를 다시 지나면 나갔다가 다시 들어온 것: 요금도 두 번이라 구간을 나눔
      if ((t.at.get(p.a + "-" + p.b) || []).some((i) => street >= run.seen.get(i))) {
        run.to = at;
        run.last = k - 1;
        runs.push((run = { from: at, to: at + p.m, gates: [], first: k, last: k, seen: new Map() }));
      }
      for (const i of t.at.get(p.a + "-" + p.b) || []) run.seen.set(i, at + p.m);
      for (const i of t.at.get(p.a + "-" + p.b) || []) if (!run.gates.some((g) => g.i === i)) run.gates.push({ i, at: at + p.m / 2, on: p.ramp ? on[k] : at + p.m / 2, off: p.ramp ? off[k] : at + p.m / 2 });
    }
    at += p.m;
  });
  for (const run of runs) ends(t, parts, run);
  return runs;
}

/** 요금소를 찾아 유료 구간 밖으로 더 보는 거리 (고속도로가 이어질 때만) */
const BEYOND_M = 8000;
/** 유료 고속도로가 시내 도로로 바로 이어질 때, 끝에서 이만큼 안의 나들목을 마지막 요금소로 봄 (울산 등) */
const LAST_M = 3000;

/** 지나친 나들목(by)을 찾고, 요금소 링크를 못 알아본 첫 나들목·마지막 나들목을 연결로가 본선에 붙는 곳으로 알아냄 */
function ends(t, parts, run) {
  const seen = new Map(), main = [];
  let at = run.from;
  for (let k = run.first; k <= run.last; k++) {
    const p = parts[k];
    if (!p.ramp && p.toll) main.push([k, at]);
    if (!p.ramp || !parts[k - 1]?.ramp) for (const i of t.join.get(p.a) || []) (seen.get(i) || seen.set(i, []).get(i)).push(at);
    at += p.m;
  }
  run.open = [run.first === 0, run.last === parts.length - 1];
  run.by = [...seen].map(([i, x]) => ({ i, at: x.reduce((s, y) => s + y, 0) / x.length })).sort((a, b) => a.at - b.at);
  if (!main.length) return;
  const [k0, s0] = main[0], [k1, s1] = main[main.length - 1], end = s1 + parts[k1].m, G = run.gates;
  const add = (node, x, front) => {
    const got = (t.join.get(node) || []).filter((i) => !t.gates[i].edge);
    if (got.length === 1 && !G.some((g) => g.i === got[0])) G[front ? "unshift" : "push"]({ i: got[0], at: x, on: x, off: x });
  };
  // 분기점부터 요금소까지는 요금소 없이 타고 내릴 수 있어 무료로 표시된 곳이 있음: 고속도로로 이어지면 그 요금소도 봄
  const beyond = (k, step, from) => {
    let far = 0;
    for (let q = k + step; parts[q] && !parts[q].toll && far < BEYOND_M && (parts[q].ramp || (parts[q].name || "").includes("고속도로")); q += step) {
      const p = parts[q], got = [...(t.join.get(step > 0 ? p.b : p.a) || [])].filter((i) => !t.gates[i].edge && !t.gates[i].open);
      far += p.m;
      if (got.length === 1 && !p.ramp && parts[q + step]?.ramp && !G.some((g) => g.i === got[0])) {
        const x = from + step * far;
        G[step < 0 ? "unshift" : "push"]({ i: got[0], at: x, on: x, off: x });
        return;
      }
    }
  };
  if (!G.some((g) => g.at <= s0) && !parts[k0].ramp) beyond(run.first, -1, run.from);
  if (!G.some((g) => g.at >= end) && !parts[k1].ramp) beyond(run.last, 1, run.to);
  if (!G.some((g) => g.at <= s0)) add(parts[k0].a, s0, true);
  if (!G.some((g) => g.at >= end)) add(parts[k1].b, end, false);
  const last = (x, front) => {
    if (G.some((g) => Math.abs(g.at - x) <= LAST_M)) return;
    const got = run.by.filter((g) => Math.abs(g.at - x) <= LAST_M && !t.gates[g.i].edge && !t.gates[g.i].open && !G.some((y) => y.i === g.i));
    const g = got[front ? 0 : got.length - 1];
    if (g) G[front ? "unshift" : "push"]({ i: g.i, at: g.at, on: g.at, off: g.at });
  };
  const street = (p) => p && !p.ramp && !p.toll;
  if (street(parts[k0 - 1]) && !G.some((g) => g.at <= s0)) last(s0, true);
  if (street(parts[k1 + 1]) && !G.some((g) => g.at >= end)) last(end, false);
}

const same = (km, ours) => Math.abs(km - ours) <= 1.5 + 0.02 * km;

/** 들어간 곳 a ~ 나온 곳 b 의 요금. 표의 거리가 다르면 지나친 나들목에서 가장 적게 나눠, 토막마다 그리고 모두 더한 거리가 맞는 것 */
export function between(t, a, b, by, whole = true) {
  const f = whole && t.pair(a.i, b.i), A = a.on - 1000 * t.gates[a.i].more, B = b.off + 1000 * t.gates[b.i].more, all = (B - A) / 1000;
  // 표가 연결로까지 잰 곳도 있어, 본선만 잰 거리와 요금소 사이 거리 가운데 어느 쪽에 맞아도 됨
  if (f && (same(f[1], all) || same(f[1], all + (a.on - a.at + b.at - b.off) / 1000))) return f[0];
  const P = [{ i: a.i, at: A }, ...by.filter((x) => t.gates[x.i].cut && x.i !== a.i && x.i !== b.i && x.at > a.on && x.at < b.off), { i: b.i, at: B }];
  const best = [{ n: 0, won: 0, km: 0, base: false }], z = P.length - 1;
  for (let j = 1; j <= z; j++) for (let k = 0; k < j; k++) {
    const p = best[k], d = P[j].at - P[k].at;
    if (!p || d < (t.gates[P[k].i].edge || t.gates[P[j].i].edge ? TAIL_M : PIECE_M) || (!k && j === z)) continue;
    const g = t.pair(P[k].i, P[j].i);
    if (!g || !same(g[1], d / 1000)) continue;
    const base = t.base(P[k].i, P[j].i), c = { n: p.n + 1, won: p.won + g[0] - (base && p.base ? BASE_WON : 0), km: p.km + g[1], base: base || p.base }, x = best[j];
    const miss = (o) => Math.abs(o.km - (P[j].at - A) / 1000);
    if (!x || c.n < x.n || (c.n === x.n && miss(c) < miss(x))) best[j] = c;
  }
  return best[z] && same(best[z].km, all) ? best[z].won : null;
}

/** 유료 구간 하나의 요금. 표에 있는 요금소를 안 지나면 0, 지나는데 요금을 모르면 null */
export function runFare(t, run) {
  const G = run.gates, n = G.length;
  if (!n) return 0;
  // best[k] = k 번째 요금소부터 끝까지의 요금. 개방식은 혼자, 폐쇄식은 들어간 곳~나온 곳 (사이의 폐쇄식 요금소는 지나친 것)
  const best = Array(n + 1).fill(null);
  best[n] = { won: 0 };
  for (let k = n - 1; k >= 0; k--) {
    const g = t.gates[G[k].i];
    if (g.open) { if (best[k + 1]) best[k] = { won: g.open + best[k + 1].won }; continue; }
    for (let j = n - 1; j > k && !best[k]; j--) {
      // 두 짝 사이에 요금을 모르는 유료 구간이 길게 남으면 안 됨
      if (j + 1 < n && !t.gates[G[j + 1].i].open && G[j + 1].at - G[j].at > EDGE_M) continue;
      if (!best[j + 1] || G.slice(k + 1, j + 1).some((x) => t.gates[x.i].open)) continue;
      const f = between(t, G[k], G[j], run.by);
      if (f != null) best[k] = { won: f + best[j + 1].won };
    }
  }
  return best[0]?.won ?? null;
}

/** 들어가거나 나온 요금소를 모르나: 폐쇄식 요금소 바깥으로 유료 구간이 길거나, 길이 고속도로 위(휴게소 등)에서 시작하거나 끝남 */
function inside(t, r) {
  const G = r.gates, z = G.length - 1;
  if (z < 0) return false;
  const far = (g, m, cut) => !t.gates[g.i].open && m > (cut ? LAST_M : EDGE_M);
  return far(G[0], G[0].at - r.from, r.open[0]) || far(G[z], r.to - G[z].at, r.open[1]);
}

/** 길의 통행료 {won, more}. more: 표에 없는 유료도로(도시 터널 등)도 지남. 요금을 모르는 구간이 있거나 아는 요금이 없으면 null */
export function tollFare(t, parts) {
  let won = 0, more = false;
  for (const r of tollRuns(t, parts)) {
    const f = runFare(t, r), G = r.gates;
    if (f == null || inside(t, r)) return null;
    won += f;
    if (!G.length || G[0].at - r.from > EDGE_M || r.to - G[G.length - 1].at > EDGE_M
      || G.some((g, i) => i && g.at - G[i - 1].at > BETWEEN_M && (t.gates[g.i].open || t.gates[G[i - 1].i].open))) more = true;
  }
  return won ? { won, more } : null;
}

/** 여러 구간(경유지)의 통행료를 더함. 유료도로를 지나는데 모르는 구간이 있으면 null */
export function sumTolls(legs) {
  if (legs.some((x) => x.toll == null || (x.toll && !x.fare))) return null;
  const got = legs.filter((x) => x.toll);
  return got.length ? { won: got.reduce((s, x) => s + x.fare.won, 0), more: got.some((x) => x.fare.more) } : null;
}

/** 찾은 자동차 길의 통행료 {won, more} | null (자료를 못 받아도 null) */
export async function carToll(parts) {
  // 요금표가 늦으면 길부터 보여 줌
  let timer;
  const late = new Promise((ok) => { timer = setTimeout(ok, 4000, null); });
  try {
    const t = await Promise.race([(tableP ||= cachedText("data/files/car_tolls.json").then(parseTolls)), late]);
    return t && tollFare(t, parts);
  } catch { tableP = null; return null; } finally { clearTimeout(timer); }
}
let tableP = null;
