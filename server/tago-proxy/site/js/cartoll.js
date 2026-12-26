// 자동차 길의 고속도로 통행료 어림 (data/files/car_tolls.json, pipeline/build_tolls.mjs). 계산은 이 기기 안에서만 함.
// 지난 요금소를 도로 링크로 알아내, 들어간 곳~나온 곳의 요금을 한국도로공사 표에서 찾음. 앱 data/CarToll.kt 와 같은 규칙.
// 표의 길과 우리 길의 거리가 다르면(민자로 돌아가는 등) 모른다고 하고(null), 표에 없는 유료도로(도시 터널 등)는 따로 있다고만 알림(more)
import { cachedText } from "./core.js";

const C64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
/** 이보다 짧은 무료 틈은 같은 유료 구간 (분기점·나들목 링크) */
const GAP_M = 3000;
/** 요금소 앞뒤 유료 구간이 이보다 길면 표에 없는 요금소가 더 있을 수 있음 */
const EDGE_M = 15000;
/** 개방식 요금소와 옆 요금소 사이가 이보다 길어도 마찬가지 (수도권제1순환선 북쪽 민자 구간 등) */
const BETWEEN_M = 25000;

/** 파일 글자 → {gates: [{name, open, more}](more: 표의 거리가 요금소 자리보다 더 긴 km), at: Map("a-b" → [요금소 번호…]), pair(i, j) → [원, km] | null} */
export function parseTolls(text) {
  const d = JSON.parse(text), n = d.gates.length, at = new Map();
  d.gates.forEach(([, , links], i) => { for (const k of links.split(" ")) (at.get(k) || at.set(k, []).get(k)).push(i); });
  const num = (o) => C64.indexOf(d.fare[o]) * 64 + C64.indexOf(d.fare[o + 1]);
  return {
    gates: d.gates.map(([name, open, , more]) => ({ name, open, more: more || 0 })), at,
    pair(i, j) {
      const a = Math.min(i, j), b = Math.max(i, j), o = 4 * (a * n - (a * (a + 1)) / 2 + (b - a - 1));
      const won = a === b ? 0 : num(o) * 100;
      return won ? [won, num(o + 2)] : null;
    },
  };
}

/** 길의 유료 구간들 [{from, to, gates: [{i, at}]}] (m) */
export function tollRuns(t, parts) {
  const runs = [];
  let at = 0;
  for (const p of parts) {
    if (p.toll) {
      let run = runs[runs.length - 1];
      if (!run || at - run.to > GAP_M) runs.push((run = { from: at, to: at, gates: [] }));
      run.to = at + p.m;
      for (const i of t.at.get(p.a + "-" + p.b) || []) if (!run.gates.some((g) => g.i === i)) run.gates.push({ i, at: at + p.m / 2 });
    }
    at += p.m;
  }
  return runs;
}

const same = (km, ours) => Math.abs(km - ours) <= 1.5 + 0.02 * km;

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
      if (!best[j + 1] || G.slice(k + 1, j + 1).some((x) => t.gates[x.i].open)) continue;
      const f = t.pair(G[k].i, G[j].i);
      if (f && same(f[1], (G[j].at - G[k].at) / 1000 + t.gates[G[k].i].more + t.gates[G[j].i].more)) best[k] = { won: f[0] + best[j + 1].won };
    }
  }
  return best[0]?.won ?? null;
}

/** 길의 통행료 {won, more}. more: 표에 없는 유료도로(도시 터널 등)도 지남. 요금을 모르는 구간이 있거나 아는 요금이 없으면 null */
export function tollFare(t, parts) {
  let won = 0, more = false;
  for (const r of tollRuns(t, parts)) {
    const f = runFare(t, r), G = r.gates;
    if (f == null) return null;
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
