// 대중교통 길찾기에 기차 (KTX·ITX·무궁화 …) 넣기 (2026-12-26 사용자 "대중교통에 버스만 있는 게 아닌데 왜 버스로만 보여주는거야").
// 국가교통DB 조각(transitroute.js)에는 버스·지하철만 있어, 역까지 가는 길 + 한국철도공사 열차 시간표 + 역에서 가는 길을 이어 붙임.
// 배차 어림이 아니라 열차마다 실제 출발·도착 시각. 도착은 계획에 지연(최근 2주 평균, 오늘 직접 고친 것)을 더함 (2026-12-31). 매진은 모름. 앱 data/RailRouter.kt 와 같은 규칙.
import { railNet, runsOn, dayBefore, hopPath, trainNorm, IRREGULAR_KIND } from "./railtrains.js";

/** 이보다 가까우면(km) 기차를 찾지 않음 */
export const RAIL_MIN_KM = 15;
/** 출발·도착에서 역을 찾는 거리 (m), 가까운 역 수, 그 밖에 KTX 가 서는 가까운 역 수 */
export const STATION_M = 35000, NEAR_N = 4, KTX_N = 2;
/** 기차가 가는 두 역 사이 최소 거리 (m) */
const RIDE_MIN_M = 8000;
/** 표를 보고 승강장까지 가는 여유(초), 기차끼리 갈아타는 여유(초) */
export const BOARD_S = 300, CHANGE_S = 600;
/** 이보다 오래(초) 기다려야 하면 없는 것으로 봄 (retime 과 같음) */
export const RAIL_WAIT_S = 3 * 3600;
/** 역까지 걸어갈 수 있는 직선거리 (m). 버스가 없거나 걷는 것보다 훨씬 오래 걸리면(새벽) WALK_FAR_M 까지 */
const WALK_M = 1500, WALK_FAR_M = 3000;
const EXTRA_S = 60;   // transitroute.TRANSFER_EXTRA_S 와 같음 (갈아탈 때 더 드는 시간)

const KY = 110574, rad = Math.PI / 180;
const far = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * 111320 * Math.cos(((a[0] + b[0]) / 2) * rad));
const isKtx = (kind) => kind.startsWith("KTX");

/** 시간표·역·선로 글자 → {net, names} (names: 맞춘 이름 → 보일 이름) */
export function railData(timetable, stations, paths = "") {
  const names = new Map();
  for (const l of stations.split("\n")) { const f = l.split("\t"); if (f.length >= 5) names.set(trainNorm(f[1]), f[1].replace(/\(.*?\)/g, "").replace("EXPO", "엑스포").trim()); }
  return { net: railNet(timetable, stations, paths), names };
}

/**
 * 그날([day] 요일 월 1 … 일 7 또는 {iso, ymd}) 다니는 열차 [{no, kind, dest, st, dep, arr, by, late, user}] (초, 그날 0시부터). 어제 떠나 자정을 넘긴 열차는 하루 뺀 시각으로.
 * arr 는 지연(railtrains.js withDelays·setLates 를 해 둔 net)을 더한 시각. dep 는 오늘 직접 고친 열차만 늦추고, 평소 지연은 더하지 않음 (오늘은 제때 떠날 수 있으므로).
 * by 는 역에 닿아 있어야 하는 때: 늘 계획 출발 시각 (늦는다고 믿고 갔다가 놓치지 않게). late 역마다 늦게 닿는 분
 */
export function dayTrains(data, day) {
  const out = [], yday = dayBefore(day);
  for (const r of data.net.runs) {
    if (r.kind === IRREGULAR_KIND) continue;
    const s = r.plan || r.stops, q = r.stops, user = !!r.today;
    const add = (off) => { const by = s.map((x) => x[1] * 60 + off); out.push({ no: r.no, kind: r.kind, dest: r.dest, st: s.map((x) => x[0]), by, dep: user ? q.map((x) => x[1] * 60 + off) : by, arr: q.map((x) => x[2] * 60 + off), late: q.map((x, i) => x[2] - s[i][2]), user }); };
    if (runsOn(r.remark, day)) add(0);
    if (s[s.length - 1][2] > 1440 && runsOn(r.remark, yday)) add(-86400);
  }
  return out;
}

/** 점 p 에서 갈 만한 역 이름들 (가까운 순): 가까운 역 몇 + KTX 가 서는 가까운 역 */
export function stationsFor(data, trains, p) {
  const seen = new Map();
  for (const t of trains) for (const s of t.st) if (!seen.get(s)) seen.set(s, isKtx(t.kind));
  const list = [...seen].map(([s, ktx]) => ({ s, ktx, m: far(p, data.net.coords.get(s)) })).filter((x) => x.m <= STATION_M).sort((a, b) => a.m - b.m || (a.s < b.s ? -1 : 1));
  const near = list.slice(0, NEAR_N);
  return [...near, ...list.slice(NEAR_N).filter((x) => x.ktx).slice(0, KTX_N)].map((x) => x.s);
}

/**
 * ready(역 → 탈 수 있는 시각, 초)에서 기차 한 번 또는 두 번으로 가장 빨리 닿는 역들.
 * → Map(역 → {arr, legs: [{a, z, train}]}). 두 번 타는 것은 한 번보다 20분 넘게 빠를 때만
 */
export function railReach(trains, ready, ok = () => true) {
  const ride = (from, extra) => {
    const got = new Map();
    for (const t of trains) {
      if (!ok(t)) continue;
      let b = -1, br = Infinity;
      for (let i = 0; i < t.st.length; i++) {
        if (b >= 0 && t.arr[i] < (got.get(t.st[i])?.arr ?? Infinity)) got.set(t.st[i], { arr: t.arr[i], a: t.st[b], z: t.st[i], train: t });
        const f = from.get(t.st[i]);
        // 같은 열차면 더 일찍 닿는(역까지 덜 가는) 역에서 탐
        if (f && f.at + extra <= t.by[i] && t.dep[i] - f.at <= RAIL_WAIT_S && f.at < br) { b = i; br = f.at; }
      }
    }
    return got;
  };
  const start = new Map([...ready].map(([s, at]) => [s, { at }]));
  const one = ride(start, 0), out = new Map();
  for (const [s, x] of one) out.set(s, { arr: x.arr, legs: [{ a: x.a, z: x.z, train: x.train }] });
  const two = ride(new Map([...one].map(([s, x]) => [s, { at: x.arr, x }])), EXTRA_S + CHANGE_S);
  for (const [s, y] of two) {
    const x = one.get(y.a), cur = out.get(s);
    if (x.train === y.train || (cur && y.arr > cur.arr - 1200)) continue;
    out.set(s, { arr: y.arr, legs: [{ a: x.a, z: x.z, train: x.train }, { a: y.a, z: y.z, train: y.train }] });
  }
  return out;
}

/** a 에서 z 로 바로 가는 그날 열차들 (떠나는 순) */
const direct = (trains, a, z, ok) => trains.flatMap((t) => {
  const i = t.st.indexOf(a), j = i < 0 ? -1 : t.st.indexOf(z, i + 1);
  return j > 0 && ok(t) ? [{ dep: t.dep[i], by: t.by[i], arr: t.arr[j], t, i, j }] : [];
}).sort((x, y) => x.dep - y.dep || x.arr - y.arr);

/** 기차 단계. trains: 탈 수 있는 열차들 (앞 버스가 늦으면 다음 열차로 바꿈, takeTrain) */
function trainStep(data, options) {
  const step = { type: "TRAIN", guidance: null, distance: 0, time: 0, stops: [], vehicles: [], points: [], stopIds: [], routeId: null, kind: 4, cate: "", wait: 0, headway: null };
  Object.defineProperty(step, "trains", { value: options, enumerable: false });
  Object.defineProperty(step, "rail", { value: data, enumerable: false });
  if (options[0]) fill(step, options[0]);
  return step;
}
/** 열차 o 를 탔을 때의 단계 내용 (구간 길이·정차역·선) */
function filled(step, o) {
  const { net, names } = step.rail, st = o.t.st.slice(o.i, o.j + 1);
  const pts = [net.coords.get(st[0])];
  for (let k = 1; k < st.length; k++) pts.push(...hopPath(net, st[k - 1], st[k], o.t.kind));
  pts.push(net.coords.get(st[st.length - 1]));
  let m = 0;
  for (let k = 1; k < pts.length; k++) m += far(pts[k - 1], pts[k]);
  return { train: o, time: o.arr - o.dep, distance: Math.round(m), stops: st.map((s) => names.get(s) || s), vehicles: [`${o.t.kind} ${o.t.no}`], dest: o.t.dest, points: pts, arrive: o.arr,
    // 지연: dep 떠나는 분, arr 닿는 분, user 오늘 직접 고친 것인지 (아니면 평소). 없으면 null
    late: o.t.user || o.t.late[o.j] > 0 ? { dep: Math.round((o.dep - o.by) / 60), arr: o.t.late[o.j], user: o.t.user } : null };
}
const fill = (step, o) => Object.assign(step, o.done ? { ...o.done, train: o } : filled(step, o));
/**
 * 일꾼(웹 워커)에서 찾은 기차 단계를 화면으로 보낼 수 있게 (2026-12-30): 숨긴 열차 목록·철도 자료는 건너가지 못하므로,
 * 바꿔 탈 수 있는 열차마다 단계 내용을 미리 채움. 서는 역이 같은 열차는 선을 함께 씀
 */
export function packTrains(step) {
  if (step.type !== "TRAIN" || !step.rail) return step;
  const lines = new Map();
  const opts = step.trains.map((o) => {
    const { train, ...done } = filled(step, o), key = done.stops.join() + "|" + o.t.kind, had = lines.get(key);
    if (had) { done.points = had.points; done.stops = had.stops; } else lines.set(key, done);
    return { dep: o.dep, by: o.by, arr: o.arr, done };
  });
  return { ...step, train: opts[step.trains.indexOf(step.train)] || null, options: opts };
}
/** 화면에서 받은 뒤: 열차 목록을 다시 숨김 (기록에 저장하거나 훑을 때 딸려 가지 않게) */
export function unpackTrains(step) {
  if (!step.options) return step;
  const { options, ...s } = step;
  return Object.defineProperty(s, "trains", { value: options, enumerable: false });
}
/**
 * 역에 at(초)에 닿았을 때 탈 열차로 단계를 맞춤: 여유(기차끼리면 더 길게) 뒤에 떠나는 것 중 가장 먼저 도착하는 것.
 * → 떠나는 시각(초, at 과 같은 기준). 3시간 안에 없으면 null
 */
export function takeTrain(step, at, afterTrain = false) {
  const from = at + (afterTrain ? CHANGE_S : BOARD_S);
  // 자정을 넘겨 다음 날로 넘어간 구간(경유지 뒤)은 하루 더한 시각으로도 봄
  for (const day of [0, 86400]) {
    let best = null;
    for (const o of step.trains) if (o.by + day >= from && o.dep + day - at <= RAIL_WAIT_S && (!best || o.arr < best.arr)) best = o;
    if (best) { if (step.train !== best) fill(step, best); return best.dep + day; }
  }
  return null;
}
/** 기차 차례가 같은 경로를 알아보는 글 (기차가 없으면 null) */
const keyOfTrains = (r) => r.steps.filter((s) => s.type === "TRAIN").map((s) => s.vehicles[0] + "@" + s.stops[0]).join(">") || null;
export const trainKey = keyOfTrains;
/** 경유지로 이어 붙인 경로는 뒤 구간의 버스가 다르면 다른 경로 */
export const rideKey = (r) => r.steps.filter((s) => s.stops.length).map((s) => s.vehicles[0] + "@" + s.stops[0]).join(">") || null;
/** 단계 복사 (기차 단계의 숨긴 열차 목록까지) */
export const cloneStep = (s) => Object.defineProperties({}, Object.getOwnPropertyDescriptors(s));
/** 다시 맞춘 뒤 같은 기차를 타게 된 경로는 앞의 것만 남김 (받은 배열을 고침) */
export function dropSameTrains(list, trainKey = keyOfTrains) {
  const seen = new Set();
  for (let i = 0; i < list.length; i++) { const k = trainKey(list[i]); if (!k) continue; if (seen.has(k)) list.splice(i--, 1); else seen.add(k); }
  return list;
}

/**
 * 기차를 타는 경로들. from·to [위도, 경도], now 하루 중 초.
 * reach(a, b, sec): 버스·지하철로 a → b 경로 (없으면 null), walkSec(m): 직선거리 걷는 초, retime(r): 시각 맞추기 (transitroute.js)
 */
export function railRoutes(data, trains, from, to, now, { reach, walkSec, retime }) {
  const at = (s) => data.net.coords.get(s);
  const nameOf = (s) => (data.names.get(s) || s) + "역";
  // 역까지(역에서) 가는 길: 걷기와 버스·지하철 가운데 빠른 것
  const go = (a, b, sec) => {
    const m = far(a, b), walk = m <= WALK_FAR_M ? { totalTime: walkSec(m), steps: [], access: Math.round(walkSec(m)), m } : null;
    if (walk && m < 500) return walk;
    const r = reach(a, b, sec);
    return r && (!walk || r.totalTime < walk.totalTime * (m > WALK_M ? 1.5 : 1)) ? r : walk;
  };
  const A = new Map(), ready = new Map();
  for (const s of stationsFor(data, trains, from)) {
    const g = go(from, at(s), now);
    if (!g) continue;
    A.set(s, g);
    ready.set(s, now + g.totalTime + (g.steps.length ? EXTRA_S : 0) + BOARD_S);
  }
  if (!ready.size) return [];
  const ends = stationsFor(data, trains, to);
  const egress = new Map();
  const leave = (z, sec) => { const k = z + "|" + Math.floor(sec / 300); if (!egress.has(k)) egress.set(k, go(at(z), to, sec)); return egress.get(k); };
  const walkStep = (a, b, guidance) => { const m = Math.round(far(a, b) * 1.25); return { type: "WALKING", guidance, distance: m, time: Math.round(walkSec(m / 1.25)), stops: [], vehicles: [], points: [a, b], from: a, to: b, rough: true }; };
  const build = (ok) => {
    const got = railReach(trains, ready, ok);
    // 어림(18km/h + 10분)으로 추려 셋만 실제로 이어 봄
    const cand = ends.filter((z) => got.has(z) && far(at(got.get(z).legs[0].a), at(z)) >= RIDE_MIN_M)
      .map((z) => { const m = far(at(z), to); return { z, est: got.get(z).arr + (m < 800 ? walkSec(m) : m / 5 + 600) }; }).sort((x, y) => x.est - y.est).slice(0, 3);
    let best = null;
    for (const { z } of cand) {
      const x = got.get(z), acc = A.get(x.legs[0].a), eg = leave(z, x.arr);
      if (!eg) continue;
      const steps = acc.steps.map((s) => ({ ...s })), a = at(x.legs[0].a);
      const la = steps[steps.length - 1];
      if (la) steps.push(walkStep(la.points[la.points.length - 1], a, `내려서 기차 타는 ${nameOf(x.legs[0].a)}까지`));
      for (const L of x.legs) steps.push(trainStep(data, direct(trains, L.a, L.z, ok)));
      const fe = eg.steps[0];
      if (fe) steps.push(walkStep(at(z), fe.points[0], `${nameOf(z)}에서 ${fe.vehicles[0] || ""} 타는 곳까지`));
      steps.push(...eg.steps.map((s) => ({ ...s })));
      const rides = steps.filter((s) => s.type !== "WALKING").length, le = eg.steps[eg.steps.length - 1];
      const tail = walkSec(far(le ? le.points[le.points.length - 1] : at(z), to));
      const access = acc.access || 0;
      const r = { totalTime: Math.round(access + steps.reduce((n, s) => n + (s.time || 0) + (s.wait || 0), 0) + EXTRA_S * (rides - 1) + tail),
        totalDistance: 0, transfers: rides - 1, fare: null, steps, pub: true, access };
      retime(r);
      if (r.missed) continue;
      r.totalDistance = steps.reduce((n, s) => n + (s.distance || 0), 0);
      if (!best || r.totalTime + 300 * r.transfers < best.totalTime + 300 * best.transfers) best = r;
    }
    return best;
  };
  const out = [], push = (r) => { if (r) { out.push(r); dropSameTrains(out); } return r; };
  const first = push(build(() => true));
  if (!first) return out;
  // 그다음 열차 (먼저 떠나 늦게 닿는 열차와 붙어 떠나는 열차는 뺌), KTX 를 안 타는 길
  const t0 = first.steps.find((s) => s.type === "TRAIN").train, a0 = t0.t.st[t0.i];
  push(build((t) => { const i = t.st.indexOf(a0); return t !== t0.t && !(i >= 0 && t.dep[i] <= t0.dep); }));
  if (first.steps.some((s) => s.train && isKtx(s.train.t.kind))) push(build((t) => !isKtx(t.kind)));
  return out;
}

/**
 * 기차 경로와 버스·지하철 경로를 한 목록으로. 가장 빠른 것의 1.6배 + 10분 넘는 기차는 빼고,
 * 기차를 안 타는 경로도 하나는 꼭 남김 (3배까지). pick: transitroute.pickRoutes
 */
export function mergeRail(rail, base, pick) {
  if (!rail.length) return base;
  const fastest = Math.min(...[...rail, ...base].map((r) => r.totalTime)), max = fastest * 1.6 + 600;
  const R = rail.filter((r) => r.totalTime <= max);
  if (!R.length) return base;
  const near = base.filter((r) => r.totalTime <= max);
  const B = near.length ? pick(near, 3) : base.filter((r) => r.totalTime <= fastest * 3).slice(0, 1);
  const score = (r) => r.totalTime + 300 * r.transfers;
  return [...R, ...B].sort((a, b) => score(a) - score(b));
}
