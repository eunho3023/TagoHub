// 길찾기 경로의 표 요금: 기차(어른 일반실, 국토교통부 열차정보 TrainInfo)와 고속·시외버스(가장 싼 등급, ExpBusInfo·SuburbsBusInfo).
// 앱 data/TrainFare.kt 와 같은 규칙. 앞 버스가 늦어 다른 열차로 바뀌면 요금도 바뀌므로 두 역 사이 그날 요금표를 받아 두고, 그릴 때마다 지금 열차로 셈
// 통신하는 부분(trips.js·core.js)은 물을 때 불러옴 (테스트도 이 파일을 불러옴)
import { fareOf } from "./transitfare.js";

/** 역 이름 맞추기. 시간표 파일의 수서발 역은 앞에 S ("S수서") → 떼지 않아 수서·동탄을 고를 수 없었음 (2026-12-25) */
export const norm = (n) => { const t = n.replace(/\(.*?\)/g, "").replace(/\s+/g, "").replace(/^S(?=[가-힣])/, ""); return t === "여수엑스포" || t === "여수EXPO" ? "여수EXPO" : t === "평택지제" ? "지제" : t; };

const tables = new Map(), asked = new Map(), none = new Set();
const isTrain = (s) => s.type === "TRAIN" && s.stops.length > 1;
/** 고속·시외버스 단계 (transitroute.js KIND.EXPRESS) */
const isCoach = (s) => s.type === "BUS" && s.kind === 1 && s.stopIds?.length > 1;
const ticketed = (s) => isTrain(s) || isCoach(s);
const keyOf = (s) => (isTrain(s) ? norm(s.stops[0]) + ">" + norm(s.stops[s.stops.length - 1]) : s.stopIds[0] + ">" + s.stopIds[s.stopIds.length - 1]);
const family = (kind) => (/^KTX/.test(kind) ? "KTX" : kind);

/** 국토교통부 열차들 [{no, kind, fare}] → 번호·종류로 찾는 요금표 (요금이 없는 열차는 뺌) */
export function fareTable(rows) {
  const no = new Map(), kind = new Map();
  for (const r of rows) {
    if (!r.fare) continue;
    no.set(String(r.no), r.fare);
    for (const k of new Set([r.kind || "", family(r.kind || "")])) kind.set(k, Math.min(kind.get(k) ?? Infinity, r.fare));
  }
  return { no, kind };
}
/** "KTX-산천 101" 의 요금: 그 열차, 없으면 같은 종류의 가장 싼 요금. 모르면 null */
export function fareIn(table, label) {
  const at = label.lastIndexOf(" "), kind = label.slice(0, at);
  return table?.no.get(label.slice(at + 1)) ?? table?.kind.get(kind) ?? table?.kind.get(family(kind)) ?? null;
}
/** 표를 사지 않는 버스·지하철 요금: 기차·고속·시외버스와 경유지에서 나눠 따로 셈 (그 앞뒤로는 환승 할인이 없음). 하나라도 모르면 null */
export function groundFare(steps) {
  let sum = 0, part = [];
  for (const s of [...steps, null]) {
    if (s && !ticketed(s) && s.type !== "VIA") { part.push(s); continue; }
    if (part.some((x) => x.type === "BUS" || x.type === "SUBWAY")) {
      const f = fareOf({ steps: part });
      if (f == null) return null;
      sum += f;
    }
    part = [];
  }
  return sum;
}
/** 기차·고속·시외버스가 있는 경로의 요금을 지금 타는 차로 채움. railFare·coachFare 는 표 값, ticket 은 그 합, fare 는 버스·지하철까지. 하나라도 모르면 null */
export function applyFares(routes, get = (k) => tables.get(k)) {
  for (const r of routes || []) {
    if (!r.steps.some(ticketed)) continue;
    const sum = (list, f) => (list.length ? list.map(f).reduce((a, x) => (a == null || x == null ? null : a + x), 0) : 0);
    const rail = sum(r.steps.filter(isTrain), (s) => fareIn(get(keyOf(s)), s.vehicles[0] || "")), coach = sum(r.steps.filter(isCoach), (s) => get(keyOf(s))?.coach ?? null);
    const known = rail != null && coach != null, ground = known ? groundFare(r.steps) : null;
    r.railFare = known ? rail : null; r.coachFare = known ? coach : null; r.ticket = known ? rail + coach : null;
    r.fare = ground != null ? rail + coach + ground : null;
  }
}
/** 요금 글. long: 경로를 열었을 때 (앱 MapScreen.kt costText 와 같은 글) */
export function fareText(r, long = false) {
  const won = (n) => n.toLocaleString("ko-KR") + "원";
  if (r.ticket == null) return r.fare == null ? "요금 모름" : long ? `요금 약 ${won(r.fare)} (교통카드 성인)` : `약 ${won(r.fare)}`;
  const parts = [r.railFare && `기차 어른 일반실 ${won(r.railFare)}`, r.coachFare && `고속·시외버스 ${won(r.coachFare)}부터`].filter(Boolean).join(" + ");
  if (r.fare == null) return long ? `${parts} (버스·지하철 요금은 모름)` : `표만 약 ${won(r.ticket)}`;
  return long ? `요금 약 ${won(r.fare)} (${parts}${r.fare > r.ticket ? " + 교통카드" : ""})` : `약 ${won(r.fare)}`;
}

const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 88000);
/** 이름이 같은 역 가운데 타고 내리는 자리에서 가장 가까운 역 (판교는 경기·충남 두 곳). rows: [{id, name, at}] */
export function stationAt(rows, name, at) {
  return rows.filter((s) => norm(s.name) === name).sort((a, b) => dist(a.at, at) - dist(b.at, at))[0] || null;
}
/** 길찾기 자료의 정류장 자리 a·z 에서 가까운 국토교통부 터미널 짝 [[출발, 도착]…] 가까운 순. 고속(NAEK)·시외(NAI)끼리만. rows: [{id, at}].
 * 한 터미널에 번호가 여럿이고 그중 하나에만 요금이 있음 (동서울→부산은 NAEK032→NAEK700 만) → 10짝까지 */
export function terminalPairs(rows, a, z, max = 10, near = 400) {
  const by = (p) => rows.map((t) => ({ id: t.id, m: dist(t.at, p) })).filter((t) => t.m <= near && /^NA(EK|I)/.test(t.id));
  const A = by(a), Z = by(z), kind = (id) => id.slice(0, 4) === "NAEK";
  return A.flatMap((x) => Z.filter((y) => x.id !== y.id && kind(x.id) === kind(y.id)).map((y) => ({ p: [x.id, y.id], m: Math.round((x.m + y.m) / 50), k: kind(x.id) ? 0 : 1 })))
    .sort((x, y) => x.m - y.m || x.k - y.k || (x.p.join() < y.p.join() ? -1 : 1)).slice(0, max).map((x) => x.p);
}
async function fileRows(file) {
  const { cachedText } = await import("./core.js");
  return (await cachedText("data/files/" + file)).split("\n").map((l) => l.split("\t")).filter((f) => f.length > 4 && f[3] && f[4]).map((f) => ({ id: f[0], name: f[1].trim(), at: [+f[3], +f[4]], on: (f[5] || "").trim() }));
}
/** 두 역 요금표. 못 받으면 오류, 요금이 없으면 null */
async function askTrain(s, day) {
  const [{ trainApi }, { addDays, ymd }, rows] = await Promise.all([import("./trips.js"), import("./core.js"), fileRows("train_stations.tsv")]);
  const on = rows.filter((x) => x.on === "1"), n = s.stops.length - 1;
  const a = stationAt(on, norm(s.stops[0]), s.points[0]), z = stationAt(on, norm(s.stops[n]), s.points[s.points.length - 1]);
  if (!a || !z) return null;
  // 그날 열차를 주지 않는 날이 있음 → 다음 날 요금으로 (같은 구간·종류면 날마다 같음)
  for (const d of [day, addDays(day, 1)]) {
    const got = await trainApi(a.id, z.id, ymd(d));
    if (!got) throw new Error("no answer");
    const t = fareTable(got);
    if (t.no.size) return t;
  }
  return null;
}
/** 고속·시외버스: 가까운 터미널 짝부터 요금이 나올 때까지. 시외는 그날 것만 주므로 고른 날이 아니라 오늘 것으로.
 * 한쪽 방향만 자료에 있는 곳이 있어(광주→전주시외) 없으면 반대 방향 요금으로 (2026-12-30 양쪽이 다 있는 9구간은 모두 같았음) */
async function askCoach(s) {
  const [{ coachPair, EXP_PATH, SUB_PATH }, { ymd }, rows] = await Promise.all([import("./trips.js"), import("./core.js"), fileRows("coach_terminals.tsv")]);
  let failed = null;
  const pairs = terminalPairs(rows, s.points[0], s.points[s.points.length - 1]);
  for (const [a, z] of [...pairs, ...pairs.map(([x, y]) => [y, x])]) {
    try {
      const won = (await coachPair(a.startsWith("NAEK") ? EXP_PATH : SUB_PATH, a, z, ymd())).map((x) => x.fare).filter(Boolean);
      if (won.length) return { coach: Math.min(...won) };
    } catch (e) { failed = e; }
  }
  if (failed) throw failed;
  return null;
}
/** 경로들의 기차·고속·시외버스 요금을 받음 (받은 것은 다시 묻지 않음, 못 받은 것은 다음에 다시, 없던 것은 다른 날에 다시). 새로 받은 게 있으면 true. day: {y, m, d} */
export async function loadFares(routes, day) {
  const want = new Map(), on = ` ${day.y}-${day.m}-${day.d}`;
  for (const s of (routes || []).flatMap((r) => r.steps)) if (ticketed(s) && s.points?.length > 1) { const k = keyOf(s); if (!tables.has(k) && !none.has(k + on)) want.set(k, s); }
  const got = await Promise.all([...want].map(([k, s]) => {
    if (!asked.has(k)) asked.set(k, (isTrain(s) ? askTrain(s, day) : askCoach(s)).then((t) => { if (t) tables.set(k, t); else none.add(k + on); return !!t; }, () => false).finally(() => asked.delete(k)));
    return asked.get(k);
  }));
  return got.some(Boolean);
}
