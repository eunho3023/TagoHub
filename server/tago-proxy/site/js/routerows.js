// 노선 화면 정류장 줄마다 보이는 것 (네이버·카카오 노선 화면처럼, 사용자 요청 2026-12-21)

import { scheduleIso } from "./holidays.js";
/** "05:50"·"0550" → 분 (못 읽으면 null) */
export function clockMinutes(t) { const m = /^(\d{1,2}):?(\d\d)$/.exec(String(t || "").trim()); return m ? +m[1] * 60 + +m[2] : null; }

const hm = (t) => { const x = ((Math.round(t) % 1440) + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0"); };

/**
 * cum: 첫 정류장부터 각 정류장까지 걸리는 분 (busdata.cumMinutes), busIdx: 버스들이 있는 정류장 순번,
 * firstLast: [기점 첫차 분, 막차 분] 또는 null (막차가 자정을 넘으면 +1440 해서),
 * originWait: 기점(0번)에 서 있는 버스가 출발할 때까지 남은 분 (모르면 null → 기점 버스는 빼고 셈: 출발 전인데 "2분"으로 보였음)
 * edges: 정류장마다 [[실제 첫 통과 분…], [실제 마지막 통과 분…]] 또는 null (busdata.routeEdges), interval: 배차 간격(분), planCum: 첫차·막차 시각에만 쓸 걸리는 분 (정류장 시간표와 같게, 없으면 cum)
 * busIdx 의 버스는 순번 대신 {i, gone} 도 됨: gone 은 그 정류장에 온 뒤 지난 분 (예전엔 안 빼서 정류장 화면은 59초인데 노선 화면은 3분이었음, 2026-12-25 전주 420)
 * official: {at: 정류장 순번, list: [{n: 몇 정류장 전, m: 분}]} 정류장 화면의 도착 예정. 그 버스는 이 시간에 맞춰 앞뒤 정류장도 옮김
 * → 정류장마다 {times: "06:37~22:57" | null, eta: 오는 버스 앞 두 대 [{m: 분, n: 정류장 수}]}
 *   (그 정류장에 서 있는 버스는 빼고, 가까운 차례)
 */
export function stopRowInfo(cum, busIdx, firstLast, originWait = 0, edges = null, interval = null, planCum = cum, official = null) {
  const etas = busEtas(cum, busIdx, originWait, official);
  const fl = firstLast && firstLast[0] != null ? [firstLast[0], firstLast[1] != null ? firstLast[1] : firstLast[0]] : null;
  const side = (k) => { const pred = planCum.map((c) => fl[k] + c); return edges ? realTimes(pred, edges.map((e) => (e ? e[k] : null)), interval) : pred; };
  const first = fl && side(0), last = fl && side(1);
  return cum.map((cj, j) => ({
    times: fl ? `${hm(first[j])}~${hm(last[j])}` : null,
    eta: etas.filter((e) => e.i < j).map((e) => ({ n: j - e.i, m: e.at(j), ...(e.due && official.at === j ? { due: true } : {}) })).sort((a, b) => a.m - b.m).slice(0, 2),
  }));
}
/** 버스마다 {i, at(j): 정류장 j 까지 남은 분} (stopRowInfo 참고) */
export function busEtas(cum, buses, originWait = 0, official = null) {
  const list = buses.map((b) => (typeof b === "number" ? { i: b, gone: 0 } : b)).filter((b) => b.i >= 0 && (b.i > 0 || originWait != null)).map((b) => {
    const seg = b.i + 1 < cum.length ? cum[b.i + 1] - cum[b.i] : 0;
    // 다음 정류장에 왔는지는 위치 자료가 알려 줄 때까지 모르므로 그 앞(95%)까지만 줄임 (앱 RouteLive.TIMED_MAX 와 같음)
    const gone = b.i === 0 ? -originWait : Math.min(Math.max(0, b.gone || 0), seg * 0.95);
    return { i: b.i, at: (j) => cum[j] - cum[b.i] - gone };
  });
  if (!official) return list;
  const used = new Set(), h = official.at;
  for (const o of official.list) {
    const e = list.filter((x) => x.i > 0 && x.i < h && !used.has(x) && Math.abs(h - x.i - o.n) <= 1).sort((a, b) => Math.abs(h - a.i - o.n) - Math.abs(h - b.i - o.n))[0];
    if (!e) continue;
    used.add(e);
    e.due = true;   // 고른 정류장 줄은 정류장 화면과 같은 글(초까지)로
    const raw = e.at, base = raw(h);
    if (base > 0) e.at = (j) => (j < h ? (raw(j) * o.m) / base : raw(j) + o.m - base);
  }
  return list;
}

/** 시간표 어림(기점에서 걸리는 분)을 맞출 때 보는 날 수·가장 적은 기록 수·어림에서 벗어나도 되는 분 */
export const FIT_DAYS = 28, FIT_MIN_N = 8, FIT_WINDOW = 12;
/**
 * 기점에서 이 정류장까지 걸리는 분 off(거리·구간 어림)를 실제 통과 기록에 맞춤 (2026-12-25 전주 420: 어림 21분, 실제 16분이라 버스가 간 뒤에도 "4분 후"). 앱 PassFit.kt 와 같음.
 * depsOf(요일 1·6·7): 그 요일의 기점 출발 분, minutes: 통과 기록(1970년부터 분), day: 1~7. 기록마다 그날 출발 중 어림에 가장 가까운 것과의 차이를 구해 그 가운데 값.
 * 같은 종류 요일의 기록이 모자라면(공휴일) 모든 요일 것으로. 앞뒤 차를 잘못 집지 않게 배차 간격의 절반까지만 봄. 그래도 모자라거나 기점 바로 옆이면 어림 그대로
 */
export function fitOffset(off, depsOf, minutes, day) {
  if (!(off >= 3) || !minutes) return off;
  const kind = (d) => (d >= 6 ? d : 1), memo = new Map(), same = [], all = [];
  const plan = (d) => {
    if (!memo.has(d)) {
      const a = [...(depsOf(d) || [])].sort((x, y) => x - y);
      memo.set(d, { a, win: a.length < 2 ? -1 : Math.min(FIT_WINDOW, middle(a.slice(1).map((x, i) => x - a[i])) / 2) });
    }
    return memo.get(d);
  };
  for (const m of minutes) {
    const k = m + 540, d = Math.floor((k - 180) / 1440), t = k - d * 1440, w = kind(edgeDay(d)), { a, win } = plan(w);   // 운행일은 03시에 바뀜
    let best = null;
    for (const dep of a) { const x = t - dep; if (Math.abs(x - off) <= win && (best == null || Math.abs(x - off) < Math.abs(best - off))) best = x; }
    if (best == null) continue;
    all.push(best);
    if (w === kind(day)) same.push(best);
  }
  return same.length >= FIT_MIN_N ? middle(same) : all.length >= FIT_MIN_N ? middle(all) : off;
}

export const REAL_MIN_DAYS = 3, REAL_WINDOW = 20;
const middle = (xs) => { const a = [...xs].sort((x, y) => x - y), h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };
/**
 * 어림한 시각 pred(정류장 순서대로, 0번은 기점)을 실제 통과 기록 real[정류장] = [분…] 에 맞춤 (2026-12-23 사용자, 앱 RouteEdges.kt 와 같음).
 * 앞뒤 차를 잘못 집지 않게 어림에서 배차 간격의 절반(5~20분) 안인 날만, 사흘 넘게 있을 때만 그 가운데 값. 기록이 없는 정류장은 앞뒤 정류장의 차이를 이어서
 * (마지막 기록 뒤로는 그 차이 그대로). 정류장 차례대로 시각이 거꾸로 가지 않게
 */
export function realTimes(pred, real, interval = null) {
  const win = interval > 0 ? Math.min(REAL_WINDOW, Math.max(5, interval / 2)) : REAL_WINDOW;
  const known = [[0, 0]];
  for (let j = 1; j < pred.length; j++) {
    const xs = (real[j] || []).filter((x) => Math.abs(x - pred[j]) <= win);
    if (xs.length >= REAL_MIN_DAYS) known.push([j, middle(xs) - pred[j]]);
  }
  if (known.length === 1) return pred;
  const out = [];
  for (let j = 0, k = 0; j < pred.length; j++) {
    while (k + 1 < known.length && known[k + 1][0] <= j) k++;
    const [a, da] = known[k], b = known[k + 1];
    let t = pred[j] + (b ? da + ((b[1] - da) * (j - a)) / (b[0] - a) : da);
    if (j && pred[j] >= pred[j - 1]) t = Math.max(t, out[j - 1]);
    out.push(t);
  }
  return out;
}
/** 운행일 번호(서버 /w/log/edges) → 시간표 요일 1~7 (공휴일이면 7) */
function edgeDay(day) { const d = new Date(day * 86400000), w = d.getUTCDay(); return scheduleIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), w === 0 ? 7 : w); }
/** 서버 답 nodes 에서 정류장마다 [[첫…], [마지막…]]: 요일 day(1~7)와 같은 종류의 날만. alts: 같은 정류장의 다른 ID */
export function edgesOf(stops, nodes, day, alts = () => []) {
  const kind = (d) => (d >= 6 ? d : 1), want = kind(day);
  return stops.map((s) => {
    const days = s.id && [s.id, ...alts(s.id)].map((id) => nodes[id]).find(Boolean);
    const same = (days || []).filter((x) => kind(edgeDay(x[0])) === want);
    return same.length ? [same.map((x) => x[1]), same.map((x) => x[2])] : null;
  });
}
