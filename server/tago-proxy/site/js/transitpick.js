// 대중교통 경로 견주기: 무엇으로 맞춘 시간인지(실시간·시간표·배차 어림), 기다림에 따른 시간 범위, 걷는 시간, 줄 세우기.
// 앱 data/TransitPick.kt 와 같은 규칙. 화면·통신 없이 (테스트도 불러옴)

const rides = (r) => r.steps.filter((s) => s.type === "BUS" || s.type === "SUBWAY" || s.type === "TRAIN");
const known = (s) => !!s.live || s.sched != null;

export const BASIS = { live: "실시간 반영", sched: "시간표 기준", mix: "일부 어림", est: "배차로 어림" };
export const BASIS_HELP = {
  live: "지금 오는 버스·지하철의 실시간 도착으로 맞췄고, 새 도착 정보가 올 때마다 다시 계산해요.",
  sched: "기다리는 시간을 시간표로 맞췄어요. 실제 지연은 들어 있지 않아요.",
  mix: "실시간이나 시간표를 아는 탈것만 맞췄고, 나머지 기다림은 배차 간격으로 어림했어요.",
  est: "실제 출발 시각을 몰라 기다림을 배차 간격의 절반으로 어림했어요. 출발 시각이 아니에요.",
};

/** 이 경로의 기다림을 무엇으로 알았는지: live · sched · mix · est */
export function basisOf(r) {
  const all = rides(r), ok = all.filter(known);
  if (!all.length || !ok.length) return "est";
  if (ok.length < all.length) return "mix";
  return ok.some((s) => s.live && s.live.depart == null) ? "live" : "sched";
}

/**
 * 어림한 기다림 때문에 달라질 수 있는 시간 [빠르면, 늦으면] (분). 어림이 없거나 3분도 차이 나지 않으면 null.
 * 배차가 10분이면 바로 올 수도, 10분을 다 기다릴 수도 있음. 배차를 모르면 어림한 만큼 더 기다릴 수 있다고 봄. 길 막힘은 들어 있지 않음
 */
export function rangeOf(r) {
  let lo = r.totalTime, hi = r.totalTime;
  for (const s of rides(r)) {
    if (known(s)) continue;
    const w = s.wait || 0;
    lo -= w;
    hi += s.headway > 0 ? Math.max(0, s.headway - w) : w;
  }
  const a = Math.max(1, Math.ceil(lo / 60)), b = Math.ceil(hi / 60);
  return b - a < 3 ? null : [a, b];
}

/** 걷는 초 (환승 걷기 포함) */
export const walkSec = (r) => r.steps.reduce((a, s) => a + (s.type === "WALKING" ? s.time || 0 : 0), 0);

/** 탈 수 있는 경로만 (막차가 지났거나 3시간 안에 탈 차가 없는 것은 뺌, transitroute.retime 이 missed 로 표시) */
export const rideable = (routes) => routes.filter((r) => !r.missed);
const kstDay = (ms) => Math.floor((ms + 9 * 3600e3) / 86400e3);
/** 오늘 떠나고 기차를 타는 경로인지: 오늘 직접 고친 지연이 걸림 (앱 TransitPick.trainToday 와 같음) */
export const trainToday = (r, now = Date.now()) => r.steps.some((s) => s.type === "TRAIN") && kstDay(r.leaveAt ?? r.t0 ?? now) === kstDay(now);
/** 이 경로가 타는 열차 번호들 ("KTX 101" → "101") */
export const trainNos = (r) => r.steps.filter((s) => s.type === "TRAIN").map((s) => String(s.vehicles[0] || "").split(" ").pop());
/** 고친 지연 {번호: {역: 분}} 이 달라진 열차 번호들. 역 차례는 상관없음 (앱 TransitPick.changedLates 와 같음) */
export function changedLates(a, b) {
  const flat = (p) => JSON.stringify(Object.entries(p || {}).sort(([x], [y]) => (x < y ? -1 : 1)));
  return new Set([...Object.keys(a || {}), ...Object.keys(b || {})].filter((no) => flat(a?.[no]) !== flat(b?.[no])));
}

export const SORTS = [["best", "추천 순"], ["fast", "빠른 순"], ["transfer", "환승 적은 순"], ["walk", "도보 적은 순"], ["fare", "요금 싼 순"]];
const BY = {
  fast: () => 0,
  transfer: (r) => r.transfers,
  walk: (r) => Math.ceil(walkSec(r) / 60),
  fare: (r) => (r.fare == null ? Infinity : r.fare),
};
/** 줄 세운 차례 (routes 안의 번호들). 같으면 빠른 것 먼저, 추천 순은 받은 차례 그대로 */
export function orderOf(routes, sort) {
  const ix = routes.map((_, i) => i), f = BY[sort];
  if (!f) return ix;
  const k = routes.map(f);
  return ix.sort((a, b) => (k[a] === k[b] ? 0 : k[a] < k[b] ? -1 : 1) || routes[a].totalTime - routes[b].totalTime || a - b);
}

/** 견줘서 가장 나은 점 [["가장 빨라요"], …]. 모두 같은 것은 붙이지 않음 (예: 다 환승 1번). 요금을 모르는 경로가 있으면 가장 싸다고 하지 않음 */
export function bestTags(routes) {
  const out = routes.map(() => []);
  if (routes.length < 2) return out;
  const min = (r) => Math.ceil(r.totalTime / 60);
  for (const [f, label] of [[min, "가장 빨라요"], [BY.transfer, "환승이 가장 적어요"], [BY.walk, "가장 적게 걸어요"], [BY.fare, "가장 싸요"]]) {
    const v = routes.map(f), best = Math.min(...v);
    if (!v.every(Number.isFinite) || v.every((x) => x === best)) continue;
    v.forEach((x, i) => { if (x === best) out[i].push(label); });
  }
  return out;
}
