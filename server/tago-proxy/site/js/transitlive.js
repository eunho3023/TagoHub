// 대중교통 길찾기의 첫 버스 기다림을 실시간 도착으로 (2026-12-18 사용자 "1번부터": 배차로 어림한 기다림 → 실제 도착).
// 공공 자료 경로(transitroute.js)는 정류장·노선 ID 가 TAGO 와 같아서, 타는 정류장의 실시간 도착에서 그 노선을 바로 찾음.
// 걸어서 정류장에 닿는 시각 뒤에 오는 첫 버스를 타는 것으로 보고, 걸리는 시간을 (실제 기다림 - 어림 기다림) 만큼 고침.
// 갈아타는 버스(와 실시간이 없는 첫 버스)는 지자체 공식 배차시간표가 있으면 그 시각으로, 없으면 배차 어림 (2026-12-22).

import { retime } from "./transitroute.js";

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
  return !!a.routeNo && cleanNo(a.routeNo) === cleanNo(s.vehicles?.[0]);
}

/**
 * 경로 r 의 첫 버스 기다림을 도착 목록(list: [{routeId, routeNo, arrSeconds, prevStops}])으로 고침. 고쳤으면 true.
 * 정류장에 닿기 전에 지나갈 버스는 못 탐 (30초 여유). 그 노선 도착이 없으면 그대로 (어림).
 */
export function applyLive(r, list, slack = 30) {
  const i = firstRide(r), s = r.steps[i];
  if (!s || s.type !== "BUS" || s.live) return false;
  const reach = accessSec(r);
  const next = nextBus(list, s, reach - slack);
  if (!next) return false;
  const wait = Math.max(0, next.arrSeconds - reach);
  r.totalTime = Math.max(1, Math.round(r.totalTime + wait - (s.wait || 0)));
  s.wait = wait;
  s.live = liveOf(next);
  s.reachAt = Date.now() + reach * 1000;   // 정류장에 닿을 때 (새로 받을 때 탈 수 있는 버스를 고르는 데 씀)
  return true;
}
/** at: 받은 때 (화면에 오래 두면 줄여 보여 줌), depart·due: 기점에 서 있으면 떠날 때까지 남은 초·떠날 시각(하루 중 분) */
const liveOf = (a) => ({ sec: a.arrSeconds, prev: a.prevStops ?? null, at: Date.now(), depart: a.departInSec ?? null, due: a.departMin ?? null });
/**
 * 보고 있는 경로의 첫 버스를 새로 받은 도착으로 (글자만, 걸리는 시간·순서는 그대로). 고쳤으면 true.
 * 예전엔 처음 받은 값을 줄여 세기만 해서, 기점 버스가 떠났는지·늦는지가 안 바뀌었음 (2026-12-24)
 */
export async function freshenLive(r, deps, slack = 30) {
  const s = r?.steps[firstRide(r)];
  if (!r?.pub || !s?.live || !s.stopIds?.[0] || !s.points?.[0]) return false;
  try {
    const stop = await deps.stopAt(s.stopIds[0], s.points[0][0], s.points[0][1]);
    const got = stop && await deps.arrivals(stop);
    if (!got || got.state !== "ok") return false;
    const next = nextBus(got.list, s, Math.max(0, ((s.reachAt ?? 0) - Date.now()) / 1000) - slack);
    if (!next) return false;
    s.live = liveOf(next);
    return true;
  } catch (e) { return false; }
}
/** 이 단계의 노선 버스 중 from 초 뒤로 가장 먼저 오는 것. 언제 떠날지 모르는 기점 버스는 뺌 */
const nextBus = (list, s, from) => (list || []).filter((a) => a.arrSeconds != null && !(a.departing && a.departInSec == null) && sameRoute(a, s))
  .sort((a, b) => a.arrSeconds - b.arrSeconds)
  .find((a) => a.arrSeconds >= from);
/** 기점에서 언제 떠나는지: "13:12쯤 출발 (7분 후)", 때가 됐거나 지났는데 아직 서 있으면 "곧 출발 (13:12 예정)" (앱 OriginWait.departWhen) */
export function departWhen(sec, due) {
  const m = Math.ceil(sec / 60), at = due == null ? null : hhmm(due * 60);
  if (sec <= 30) return "곧 출발" + (at ? ` (${at} 예정)` : "");
  const left = m < 60 ? `${m}분 후` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""} 후`;
  return at ? `${at}쯤 출발 (${left})` : `${left} 출발`;
}

const hhmm = (sec) => { const m = Math.floor(sec / 60) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
/** 기다림 문구: 실시간이면 "3분 뒤 도착 · 2정거장 전", 지하철 시간표면 "08:42 출발 (시간표)", 아니면 "배차 약 8분" */
/** 실시간 도착을 받은 뒤 이만큼(초) 지나면 "n분 전 자료"를 붙임 (databadge.STALE_SEC 과 같음) */
export const STALE_SEC = 120;
/** 배차가 이보다 뜸하면 시간표를 확인하라고 덧붙임 */
export const RARE_S = 2400;
export function waitText(s, now = Date.now()) {
  if (s.type === "TRAIN" && s.sched != null) return `${hhmm(s.sched)} 출발 → ${hhmm(s.sched + s.time)} 도착 (열차 시간표)`;
  if (s.sched != null) return s.type === "BUS" ? `${hhmm(s.sched)}쯤 도착 (배차시간표)` : `${hhmm(s.sched)} 출발 (시간표)`;
  if (s.live) {
    // 받은 뒤 지난 만큼 줄여 보여 줌. 2분 넘게 지났으면 몇 분 전 자료인지 함께 (2026-12-21 "몇 분 전 자료" 점검: 예전엔 받은 숫자 그대로 멈춰 있었음)
    // 지난 시간은 초 단위로 내림 (받자마자 그리면 몇 밀리초 지나 9분이 8분으로 보이던 것)
    const gone = s.live.at ? Math.max(0, Math.floor((now - s.live.at) / 1000)) : 0;
    const m = Math.floor((s.live.sec - gone) / 60);
    // 아직 기점에 서 있는 버스: 출발 시각표로 센 것 (출발 안 한 61번이 "5분 뒤 도착"이었음, 사용자 신고 2026-12-24)
    if (s.live.depart != null) return (m < 1 ? "곧 도착" : `${m}분 뒤 도착`) + ` · 기점에서 ${departWhen(s.live.depart - gone, s.live.due)}`;
    if (gone > STALE_SEC) return (m < 1 ? "곧 도착" : `${m}분 뒤 도착`) + ` (${Math.floor(gone / 60)}분 전 실시간 자료)`;
    return (m < 1 ? "곧 도착" : `${m}분 뒤 도착`) + (s.live.prev ? ` · ${s.live.prev}정거장 전` : "") + " (실시간)";
  }
  return s.headway ? `배차 약 ${Math.max(1, Math.round(s.headway / 60))}분` + (s.headway >= RARE_S ? " · 드물게 다녀요, 시간표를 확인하세요" : "") : "";
}

/**
 * 공공 자료 경로들의 첫 버스를 실시간 도착으로, 나머지 버스는 공식 시간표로. 이어서 뒤 환승 시각까지 다시 맞춤.
 * deps = {stopAt(id, lat, lng), arrivals(stop), timesAt(단계) → 그 정류장 시각(분) 목록 또는 null} (busdata.js).
 * 같은 정류장·노선은 한 번만 물음. 하나라도 고쳤으면 true
 */
export async function refineWaits(routes, deps, lookup = null, nowSec = null) {
  const byStop = new Map();
  for (const r of routes) {
    if (!r.pub) continue;
    const s = r.steps[firstRide(r)];
    if (!s || s.type !== "BUS" || !s.stopIds?.[0] || !s.points?.[0]) continue;
    const id = s.stopIds[0];
    if (!byStop.has(id)) byStop.set(id, { at: s.points[0], routes: [] });
    byStop.get(id).routes.push(r);
  }
  let changed = false;
  const planned = deps.timesAt && nowSec != null ? officialWaits(routes, deps.timesAt) : null;
  await Promise.all([...byStop].map(async ([id, g]) => {
    try {
      const stop = await deps.stopAt(id, g.at[0], g.at[1]);
      if (!stop) return;
      const got = await deps.arrivals(stop);
      if (!got || got.state !== "ok") return;
      for (const r of g.routes) if (applyLive(r, got.list)) changed = true;
    } catch (e) { /* 실시간을 못 받으면 어림 그대로 */ }
  }));
  if (planned) {
    await planned;
    for (const r of routes) if (r.pub && retime(r, nowSec, lookup)) changed = true;
  }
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

/** 경로 아래 안내: 시간을 무엇으로 맞췄는지 */
export function timeNote(r) {
  const live = r.steps.some((s) => s.live && s.live.depart == null), origin = r.steps.some((s) => s.live?.depart != null), sched = r.steps.some((s) => s.type === "SUBWAY" && s.sched != null), bus = r.steps.some((s) => s.type === "BUS" && s.sched != null);
  const guess = r.steps.some((s) => (s.type === "BUS" && !s.live && s.sched == null) || (s.type === "SUBWAY" && s.sched == null));
  const train = r.steps.some((s) => s.type === "TRAIN");
  const ro = live && !origin && !bus && !sched && !train ? "으로" : "로";   // 도착으로 · 배차시간표로 · 역 시간표로
  const done = [live ? "첫 버스는 실시간 도착" : "", origin ? "첫 버스는 기점 출발 시각표" : "", bus ? "버스는 지자체 배차시간표" : "", sched ? "지하철은 역 시간표(평일 기준)" : "", train ? "기차는 열차 시간표" : ""].filter(Boolean).join(", ");
  return "국가교통DB 전국 대중교통 자료(공공 자료)로 찾은 경로예요. " +
    (done ? (guess ? `${done}${ro} 맞췄고, 나머지 기다림은 배차 간격으로 어림했어요` : `${done}${ro} 맞췄어요`) : "기다리는 시간은 배차 간격으로 어림했어요") +
    (train ? ". 기차는 한국철도공사 시간표의 계획 시각이라 오늘의 지연·매진은 들어 있지 않아요. 표는 코레일에서 따로 확인해 주세요" : "");
}
