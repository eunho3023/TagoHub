// 대중교통 길찾기의 기다림을 실시간 도착으로: 버스와 수도권 지하철, 갈아타는 것까지 (2026-12-30, 전에는 첫 버스만 2026-12-18 사용자 "1번부터": 배차로 어림한 기다림 → 실제 도착).
// 공공 자료 경로(transitroute.js)는 정류장·노선 ID 가 TAGO 와 같아서, 타는 정류장의 실시간 도착에서 그 노선을 바로 찾음.
// 걸어서 정류장에 닿는 시각 뒤에 오는 첫 버스를 타는 것으로 보고, 걸리는 시간을 (실제 기다림 - 어림 기다림) 만큼 고침.
// 갈아타는 버스(와 실시간이 없는 첫 버스)는 지자체 공식 배차시간표가 있으면 그 시각으로, 없으면 배차 어림 (2026-12-22).

import { retime, kstDaySec } from "./transitroute.js";

/** 노선 ID 비교용: 인천은 바뀐 ID(ICB3·ICB4)를 옛 ID(ICB1·ICB2)로 (busdata.legacyId 와 같음) */
const bare = (id) => { const v = String(id || ""); return v.length >= 5 && v.startsWith("ICB") ? (v[3] === "3" ? "ICB1" + v.slice(4) : v[3] === "4" ? "ICB2" + v.slice(4) : v) : v; };
const cleanNo = (no) => String(no || "").replace(/\s/g, "").replace(/번$/, "");

/** 경로의 첫 탈것 단계 번호 (없으면 -1) */
export const firstRide = (r) => r.steps.findIndex((s) => s.type === "BUS" || s.type === "SUBWAY" || s.type === "TRAIN");
/** 출발해서 첫 탈것 타는 곳까지 걷는 초 */
export const accessSec = (r) => { const i = firstRide(r); return i < 0 ? 0 : r.steps.slice(0, i).reduce((a, s) => a + (s.time || 0), 0); };

/** 도착 정보 한 줄이 이 버스 단계의 노선인지: 노선 ID 가 같거나, 번호가 같음 (자료 시점과 노선 ID 가 바뀐 노선) */
export function sameRoute(a, s) {
  if (a.routeId && s.routeId && bare(a.routeId) === bare(s.routeId)) return true;
  // 한 정류장에 두 시군의 같은 번호가 섬 (701번 등 254곳): 교통안전공단 노선끼리 시군(번호 앞 세 자리)이 다르면 다른 버스
  const tsb = (id) => /^TSB(\d{3})\d{6}$/.exec(id || "")?.[1];
  if (tsb(a.routeId) && tsb(s.routeId) && tsb(a.routeId) !== tsb(s.routeId)) return false;
  return !!a.routeNo && cleanNo(a.routeNo) === cleanNo(s.vehicles?.[0]);
}

/** 도착 목록에서 이 단계의 노선만 (이른 순). 언제 떠날지 모르는 기점 버스는 뺌 */
const busLives = (list, s) => (list || []).filter((a) => a.arrSeconds != null && !(a.departing && a.departInSec == null) && sameRoute(a, s))
  .sort((a, b) => a.arrSeconds - b.arrSeconds).map(liveOf);
/** sec: 받은 때부터 도착까지, depart·due: 기점에 서 있으면 떠날 때까지 남은 초·떠날 시각(하루 중 분), towards: 어느 방면 */
const liveOf = (a) => ({ sec: a.arrSeconds, prev: a.prevStops ?? null, depart: a.departInSec ?? null, due: a.departMin ?? null, towards: a.towards || null });
/** 이보다 뒤에 탈 것은 지금 오는 차와 상관없어 실시간을 묻지 않음 (초) */
export const LIVE_AHEAD_S = 2400;
/** 지금부터 이 경로를 떠난 것으로 셈 (한 번만): t0 = 떠난 때, now0 = 그때의 하루 중 초 */
const begin = (r, nowSec) => { if (r.t0 == null) { r.t0 = Date.now(); r.now0 = nowSec; } };

/**
 * 경로들의 버스·지하철마다 타는 곳 실시간 도착(s.lives)을 새로 받음. 같은 정류장·역은 한 번만 물음. 받은 것이 있으면 true.
 * deps = {stopAt(id, lat, lng), arrivals(stop), trains(단계) → {rows, line}, pick(단계, 받은 것, 덧붙임) → 열차 목록}
 */
async function askLives(routes, deps, lookup) {
  const asked = new Map(), once = (k, f) => { if (!asked.has(k)) asked.set(k, Promise.resolve().then(f).catch(() => null)); return asked.get(k); };
  let got = false;
  await Promise.all(routes.filter((r) => r.pub).flatMap((r) => {
    let t = 0;
    return r.steps.map(async (s) => {
      const reach = t;
      t += (s.time || 0) + (s.wait || 0);
      if (!s.stopIds?.[0] || s.gone || reach > LIVE_AHEAD_S + (Date.now() - r.t0) / 1000) return;
      const p = s.ends?.[0] || s.points[0];
      let list = null;
      if (s.type === "BUS" && p) {
        const a = await once("B" + s.stopIds[0], async () => { const stop = await deps.stopAt(s.stopIds[0], p[0], p[1]); return stop && { stop, got: await deps.arrivals(stop), at: Date.now() }; });
        if (a?.stop?.no) s.stopNo = a.stop.no;
        if (a?.got?.state === "ok") list = { at: a.at, list: busLives(a.got.list, s) };
      } else if (s.type === "SUBWAY" && deps.trains) {
        const a = await once("S" + s.stopIds[0], async () => { const x = await deps.trains(s); return x && { x, at: Date.now() }; });
        if (a) list = { at: a.at, list: deps.pick(s, a.x, { deps: lookup?.get(s.stopIds[0]), nowSec: r.now0 + (a.at - r.t0) / 1000, now: a.at }) };
      }
      if (!list) return;
      // 탄 것으로 볼 차가 떠났으면 그대로 두고(s.gone), 늦어진 것이면 새 시각으로
      if (s.live && list.at > s.live.dep && !(list.list[0]?.sec < 120)) { s.gone = true; return; }
      s.lives = list; got = true;
    });
  }));
  return got;
}
/**
 * 보고 있는 경로를 새로 받은 실시간으로: 기다림, 갈아탈 차, 걸리는 시간·도착 시각까지 다시. 바뀌었으면 true.
 * 전에는 첫 버스의 글자만 바꾸고 걸리는 시간은 처음 그대로였음 (2026-12-30 사용자)
 */
export async function freshenLive(r, deps) {
  if (!r?.pub || r.t0 == null) return false;
  return (await askLives([r], deps, r.look)) && retime(r, r.now0, r.look);
}
/** 기점에서 언제 떠나는지: "13:12쯤 출발 (7분 후)", 때가 됐거나 지났는데 아직 서 있으면 "곧 출발 (13:12 예정)" (앱 OriginWait.departWhen) */
export function departWhen(sec, due) {
  const m = Math.ceil(sec / 60), at = due == null ? null : hhmm(due * 60);
  if (sec <= 30) return "곧 출발" + (at ? ` (${at} 예정)` : "");
  const left = m < 60 ? `${m}분 후` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""} 후`;
  return at ? `${at}쯤 출발 (${left})` : `${left} 출발`;
}

const hhmm = (sec) => { const m = ((Math.floor(sec / 60) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
/** 기다림 문구: 실시간이면 "3분 뒤 도착 · 2정거장 전", 지하철 시간표면 "08:42 출발 (시간표)", 아니면 "배차 약 8분" */
/** 실시간 도착을 받은 뒤 이만큼(초) 지나면 "n분 전 자료"를 붙임 (databadge.STALE_SEC 과 같음) */
export const STALE_SEC = 120;
/** 기차 시각: 계획 시각 뒤에 지연을 더한 때를 따로 (평소 = 최근 2주 평균, 오늘 = 직접 고친 것). 앱 TransitLive.trainText 와 같음 */
export function trainText(s) {
  const L = s.late, end = s.sched + s.time, plan = `${hhmm(s.sched - (L?.dep || 0) * 60)} 출발 → ${hhmm(end - (L?.arr || 0) * 60)} 도착 (열차 시간표)`;
  if (!L) return plan;
  if (L.user) return plan + (L.dep > 0 ? ` · 오늘 ${L.dep}분 늦게 ${hhmm(s.sched)}쯤 출발, ${hhmm(end)}쯤 도착` : L.arr > 0 ? ` · 오늘 ${L.arr}분 늦게 ${hhmm(end)}쯤 도착` : " · 오늘 정시");
  return plan + ` · 평소 ${L.arr}분 늦어 ${hhmm(end)}쯤 도착`;
}
/** 배차가 이보다 뜸하면 시간표를 확인하라고 덧붙임 */
export const RARE_S = 2400;
export function waitText(s, now = Date.now()) {
  if (s.type === "TRAIN" && s.sched != null) return trainText(s);
  if (s.live) {
    // 받은 뒤 지난 만큼 줄여 보여 줌. 2분 넘게 지났으면 몇 분 전 자료인지 함께 (2026-12-21 "몇 분 전 자료" 점검: 예전엔 받은 숫자 그대로 멈춰 있었음)
    // 지난 시간은 초 단위로 내림 (받자마자 그리면 몇 밀리초 지나 9분이 8분으로 보이던 것)
    const L = s.live, gone = L.at ? Math.max(0, Math.floor((now - L.at) / 1000)) : 0, m = Math.floor((L.sec - gone) / 60);
    if (s.gone) return `${clockOf(L.dep)}에 떠났어요 (실시간)`;
    const soon = `${L.guess && m >= 1 ? "약 " : ""}${m < 1 ? "곧 도착" : `${m}분 뒤 도착`}`;
    // 갈아탈 차는 몇 시에 오는지도 (그 앞 차는 못 탐)
    const head = L.later && L.dep ? `${clockOf(L.dep)}쯤 오는 ${s.type === "SUBWAY" ? "열차" : "버스"} · ${soon}` : soon;
    // 아직 기점에 서 있는 버스: 출발 시각표로 센 것 (출발 안 한 61번이 "5분 뒤 도착"이었음, 사용자 신고 2026-12-24)
    if (L.depart != null) return head + ` · 기점에서 ${departWhen(L.depart - gone, L.due)}`;
    if (gone > STALE_SEC) return head + ` (${Math.floor(gone / 60)}분 전 실시간 자료)`;
    return head + (L.prev ? ` · ${L.prev}${s.type === "SUBWAY" ? "역" : "정거장"} 전` : "") + (L.express ? " · 급행" : "") + (L.last ? " · 막차" : "") + (L.guess ? " (실시간 열차 위치로 어림)" : " (실시간)");
  }
  if (s.sched != null && coachStep(s)) return `${hhmm(s.sched)}쯤 출발 (2025년 3월 평일 시간표)`;
  if (s.sched != null) return s.type === "BUS" ? `${hhmm(s.sched)}쯤 도착 (배차시간표)` : `${hhmm(s.sched)} 출발 (시간표)`;
  if (s.after) return `지금 오는 버스는 닿기 전에 지나가요 · 그다음은 ${clockOf(s.after.dep)}쯤 (실시간 + 배차 ${Math.max(1, Math.round(s.headway / 60))}분 어림)`;
  return s.headway ? `배차 약 ${Math.max(1, Math.round(s.headway / 60))}분` + (s.headway >= RARE_S ? " · 드물게 다녀요, 시간표를 확인하세요" : "") : "";
}
const clockOf = (ms) => hhmm(Math.floor(ms / 1000) + 9 * 3600);

/**
 * 공공 자료 경로들의 기다림을 실시간 도착으로 (버스·지하철, 첫 탈것과 갈아타는 것 모두), 실시간이 없으면 공식 시간표로.
 * deps = askLives 의 것 + timesAt(단계) → 그 정류장 시각(분) 목록 또는 null (busdata.js). 하나라도 고쳤으면 true
 */
export async function refineWaits(routes, deps, lookup = null, nowSec = kstDaySec()) {
  const pub = routes.filter((r) => r.pub);
  pub.forEach((r) => { begin(r, nowSec); r.look = lookup; });
  await Promise.all([deps.timesAt && officialWaits(pub, deps.timesAt), askLives(pub, deps, lookup)]);
  let changed = false;
  for (const r of pub) if (retime(r, r.now0, lookup)) changed = true;
  return changed;
}

/** 버스 단계마다 그 정류장 공식 시간표 시각(s.times)을 붙임 (같은 정류장·노선은 한 번만 물음). 이어서 retime 이 그 시각으로 맞춤 */
export async function officialWaits(routes, timesAt) {
  const asked = new Map();
  await Promise.all(routes.filter((r) => r.pub).flatMap((r) => r.steps).filter((s) => s.type === "BUS" && s.routeId && s.stopIds?.[0]).map(async (s) => {
    const k = s.stopIds[0] + "|" + s.routeId;
    if (!asked.has(k)) asked.set(k, Promise.resolve(timesAt(s)).catch(() => null));
    const ts = await asked.get(k);
    if (ts?.length) s.times = ts;
  }));
}

/** 갈아타려고 이만큼(초) 넘게 기다리면 경로에 따로 알림 */
export const LONG_WAIT_S = 1200;
/**
 * 갈아탈 때 오래 기다리는(시간표로 아는 것) 또는 놓치면 오래 기다릴 수 있는(배차가 뜸한 것) 경로 안내. 없으면 null.
 * 첫 탈것은 집에서 시간을 맞춰 나갈 수 있어 보지 않음. 앱 TransitLive.longWait 와 같음
 */
export function longWait(r) {
  const rides = r.steps.filter((s) => s.type === "BUS" || s.type === "SUBWAY" || s.type === "TRAIN").slice(1);
  const name = (s) => (s.vehicles?.[0] || (s.type === "BUS" ? "버스" : "지하철"));
  const known = rides.filter((s) => (s.sched != null || s.live) && s.wait >= LONG_WAIT_S).sort((a, b) => b.wait - a.wait)[0];
  if (known) return `${name(known)} 갈아탈 때 약 ${Math.round(known.wait / 60)}분 기다려요`;
  const rare = rides.filter((s) => s.sched == null && !s.live && s.headway >= RARE_S).sort((a, b) => b.headway - a.headway)[0];
  return rare ? `${name(rare)} 배차가 약 ${Math.round(rare.headway / 60)}분이라, 갈아탈 때 놓치면 오래 기다릴 수 있어요` : null;
}

/** 여유가 이보다 짧고(초) 배차가 이보다 길면(초) 빠듯한 환승으로 알림 */
const TIGHT_S = 120, TIGHT_HEAD_S = 600;
/** 시각을 아는 갈아타는 차인데 여유가 2분도 안 되고, 놓치면 10분 넘게 기다리는 것. 없으면 null. 앱 TransitLive.tightWait 와 같음 */
export function tightWait(r) {
  const s = r.steps.filter((x) => x.type === "BUS" || x.type === "SUBWAY" || x.type === "TRAIN").slice(1)
    .filter((x) => x.type !== "TRAIN" && (x.sched != null || x.live) && x.wait < TIGHT_S && x.headway >= TIGHT_HEAD_S).sort((a, b) => b.headway - a.headway)[0];
  return s ? `${s.vehicles?.[0] || (s.type === "BUS" ? "버스" : "지하철")} 갈아탈 시간이 빠듯해요. 놓치면 다음 차까지 약 ${Math.round(s.headway / 60)}분이에요` : null;
}

/** 고속·시외버스 단계인지 (transitroute.js KIND.EXPRESS) */
export const coachStep = (s) => s.type === "BUS" && s.kind === 1;
/** 고속·시외버스가 든 경로의 주의 글, 없으면 null. off: 타는 날이 토·일·공휴일. 앱 TransitLive.coachNote 와 같음 */
export function coachNote(r, off = false) {
  if (!r.steps.some(coachStep)) return null;
  return "고속·시외버스는 2025년 3월 평일 자료로 찾았어요. 지금은 없어지거나 시간이 바뀌었을 수 있으니" + (off ? ", 쉬는 날인 만큼 더더욱" : "") + " 대중교통 › 고속·시외버스 시간표나 터미널에서 확인하고 가세요";
}

/** 경로 아래 안내: 시간을 무엇으로 맞췄는지 */
export function timeNote(r) {
  const some = (f) => r.steps.some(f), real = (s) => s.live && s.live.depart == null;
  const live = [some((s) => s.type === "BUS" && real(s)) ? "버스" : "", some((s) => s.type === "SUBWAY" && real(s)) ? "지하철" : ""].filter(Boolean).join("·");
  const origin = some((s) => s.live?.depart != null), sched = some((s) => s.type === "SUBWAY" && !s.live && s.sched != null), bus = some((s) => s.type === "BUS" && !coachStep(s) && !s.live && s.sched != null);
  const coach = some((s) => coachStep(s) && !s.live && s.sched != null);
  const guess = some((s) => (s.type === "BUS" || s.type === "SUBWAY") && !s.live && s.sched == null), train = some((s) => s.type === "TRAIN");
  const ro = live && !origin && !bus && !coach && !sched && !train ? "으로" : "로";   // 도착으로 · 배차시간표로 · 역 시간표로
  const done = [live ? `${live}은 실시간 도착`.replace("버스은", "버스는") : "", origin ? "기점에 서 있는 버스는 출발 시각표" : "", bus ? "버스는 지자체 배차시간표" : "", coach ? "고속·시외버스는 2025년 3월 평일 시간표" : "", sched ? (live.includes("지하철") ? "실시간에 아직 없는 지하철은 역 시간표(평일 기준)" : "지하철은 역 시간표(평일 기준)") : "", train ? "기차는 열차 시간표" : ""].filter(Boolean).join(", ");
  return "국가교통DB 전국 대중교통 자료(공공 자료)로 찾은 경로예요. " +
    (done ? (guess ? `${done}${ro} 맞췄고, 나머지 기다림은 배차 간격으로 어림했어요` : `${done}${ro} 맞췄어요`) : "기다리는 시간은 배차 간격으로 어림했어요") +
    (train ? ". " + (some((s) => s.late?.user) ? "기차는 한국철도공사 시간표에 오늘 지연을 더했어요" : some((s) => s.late) ? "기차는 한국철도공사 시간표에 최근 2주 평균 지연을 더했고, 오늘 지연은 다를 수 있어요" : "기차는 한국철도공사 시간표의 계획 시각이라 오늘 지연은 들어 있지 않아요") + ". 매진은 알 수 없으니 표는 코레일에서 따로 확인해 주세요" : "");
}
