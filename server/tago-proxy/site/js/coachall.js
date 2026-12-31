// 지금 달리는 고속·시외버스 모두 (노선을 고르지 않아도 기차처럼 지도에, 사용자 요청 2026-12-27 "기차처럼 모든버스 다 표시해줘").
// 앱 data/CoachAll.kt 와 같은 규칙. 서버에 묻지 않고 파일 두 개로만 셈함:
//   coach_weekday.tsv  편마다 서는 곳과 시각 (국가교통DB 2025년 3월 평일) · coach_paths.tsv  서는 곳 사이 찻길 (pipeline/build_coach_paths.mjs)
// 전국 버스의 실시간 자리는 공개되지 않아 모두 시간표 기준. 고속버스 실시간은 노선을 골랐을 때만(coachmap.js, 두 터미널씩만 물을 수 있음).
// 쉬는 날에도 이 표로 그림: 2026-12-27(일) 공식 시간표와 견주니 고속은 82%(월요일 85%), 시외는 약 64%가 그날도 다녔음 → 카드에 알림.
import { decodePath } from "./trainpos.js";
import { measure, pointAt } from "./coachpos.js";
import { WEEKDAY_SOURCE } from "./coachweekday.js";
import { coachCar } from "./vehicle3d.js";

const DAY = 1440;
/** "서울경부[서울]"·"전주<고속>[전주]" → "서울경부"·"전주" */
export const stopName = (s) => String(s || "").replace(/<.*?>|\[.*?\]/g, "").trim();

/** 두 파일 → { trips: [{ s: 정류장번호들, d: 떠나는 분들, a: 닿는 분들 }], spots, term: 정류장번호 → 터미널ID들, paths } */
export function coachNet(weekday, pathText) {
  const trips = [], spots = new Map(), term = new Map(), filled = new Set(), paths = new Map();
  for (const line of String(weekday).split(/\r?\n/)) {
    const f = line.split("\t");
    if (f[0] === "S") { const [lat, lng] = f[2].split(",").map(Number); spots.set(+f[1], { at: [lat, lng], name: stopName(f[4]), tag: /<(고속|시외)>/.exec(f[4] || "")?.[1] || "" }); }
    else if (f[0] === "M") { for (const n of f[2].split(",")) (term.get(+n) || term.set(+n, []).get(+n)).push(f[1]); if (f[3] === "+") filled.add(f[1]); }
    else if (f[0] === "T") {
      const s = [], d = [], a = [];
      for (const x of f[2].split(";")) { const p = x.split("@"); s.push(+p[0]); d.push(+p[1]); a.push(+p[2]); }
      trips.push({ s, d, a });
    }
  }
  for (const line of String(pathText).split(/\r?\n/)) { const k = line.indexOf("\t"); if (k > 0) paths.set(line.slice(0, k), line.slice(k + 1)); }
  return { trips, spots, term, filled, paths, lines: new Map() };
}
/** 두 정류장 사이 길 (처음 쓸 때 풂). 길을 못 찾은 구간은 곧은 선, 자리를 모르면 null */
export function legLine(net, a, b) {
  const k = a + "-" + b;
  let l = net.lines.get(k);
  if (l === undefined) {
    const p = net.spots.get(a), q = net.spots.get(b), enc = net.paths.get(k);
    l = enc ? measure(decodePath(enc)) : p && q ? measure([p.at, q.at]) : null;
    net.lines.set(k, l);
  }
  return l;
}
const isExpress = (id) => id.startsWith("NAEK");   // 시외는 NAI(국토교통부 번호)·NAG(국토교통부 목록에 없어 정류장 번호로 만든 것)
/** "고속"·"시외", 자료로 알 수 없으면 "" : 터미널 이름의 <고속>·<시외>, 아니면 양 끝이 한 가지 터미널로만 쓰일 때 (서울경부-부산처럼 둘 다 쓰는 곳이 6,336편) */
export function kindOf(net, t) {
  const a = t.s[0], b = t.s[t.s.length - 1], tag = net.spots.get(a)?.tag || net.spots.get(b)?.tag;
  if (tag) return tag;
  // 고속 터미널에 시외로도 고르게 덧붙인 번호(filled)는 세지 않음: 세면 센트럴시티→광주 같은 고속버스가 "고속·시외"가 됨
  const idsAt = (n) => { const l = net.term.get(n) || []; return l.some(isExpress) ? l.filter((x) => !net.filled.has(x)) : l; };
  const has = (want) => [a, b].every((n) => idsAt(n).some((x) => isExpress(x) === want)), ex = has(true), inter = has(false);
  return ex === inter ? "" : ex ? "고속" : "시외";
}
/** 터미널 번호 짝 (고속끼리·시외끼리만) → [출발, 도착] 또는 null */
export function endsOf(net, t) {
  const A = net.term.get(t.s[0]) || [], B = net.term.get(t.s[t.s.length - 1]) || [];
  for (const want of kindOf(net, t) === "시외" ? [false] : [true, false]) { const a = A.find((x) => isExpress(x) === want), b = B.find((x) => isExpress(x) === want); if (a && b) return [a, b]; }
  return null;
}
/** 이 편이 [min](0시부터 분, 소수)에 어디쯤인지 { k: 지난 정류장 차례, f: 다음 정류장까지 간 비율 } 또는 null (안 달림) */
export function legAt(t, min) {
  const n = t.s.length - 1;
  if (min < t.d[0] || min >= t.a[n]) return null;
  let k = 0;
  while (k < n - 1 && min >= t.a[k + 1]) k++;
  // 닿았지만 아직 안 떠남: 그 정류장에 서 있음 (k 는 아직 서 있는 곳)
  if (min < t.d[k]) return { k, f: 0, stopped: true };
  const span = t.a[k + 1] - t.d[k];
  return { k, f: span > 0 ? Math.min(1, (min - t.d[k]) / span) : 1, stopped: false };
}
/** 지금 화면 안(box {s, n, w, e}, 없으면 전국)에서 달리는 버스 [{ id, lat, lng, i(편 차례), day(어제 떠났으면 1440), k, stopped }] */
export function coachesNow(net, min, box = null) {
  const out = [];
  net.trips.forEach((t, i) => {
    for (const day of [0, DAY]) {
      const w = legAt(t, min + day);
      if (!w) continue;
      const l = legLine(net, t.s[w.k], t.s[w.k + 1]);
      if (!l) continue;
      const p = pointAt(l, l.len * w.f);
      if (box && (p[0] < box.s || p[0] > box.n || p[1] < box.w || p[1] > box.e)) continue;
      out.push({ id: "tr:c:" + i, lat: p[0], lng: p[1], i, day, k: w.k, stopped: w.stopped });
    }
  });
  return out;
}
/** 진행 방향 (북쪽 0도) */
export function coachDir(net, b, min) {
  const t = net.trips[b.i], w = legAt(t, min + b.day), l = w && legLine(net, t.s[w.k], t.s[w.k + 1]);
  if (!l || l.len < 1) return null;
  const m = l.len * w.f, p = pointAt(l, Math.max(0, m - 200)), q = pointAt(l, Math.min(l.len, m + 200));
  return (Math.atan2((q[1] - p[1]) * Math.cos((p[0] * Math.PI) / 180), q[0] - p[0]) * 180) / Math.PI;
}
const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const inMin = (m) => (m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}`);
/** 그 편이 떠난 날이 쉬는 날(토·일·공휴일)인지. 자정을 넘겨 달리는 버스는 어제로 봄. dayAt(며칠 전) → 요일(1~7, 공휴일 7) */
export const coachOff = (net, i, min, dayAt) => dayAt(!legAt(net.trips[i], min) && legAt(net.trips[i], min + DAY) ? 1 : 0) > 5;
/** 카드 { title, lines, ends(버스 위치 화면으로 갈 터미널 짝 또는 null) }. off: 쉬는 날인지 */
export function coachInfo(net, i, min, off = false) {
  const t = net.trips[i], name = (n) => net.spots.get(n)?.name || "정류장", last = t.s.length - 1;
  const day = legAt(t, min) ? 0 : DAY, w = legAt(t, min + day), ends = endsOf(net, t);
  const kind = (kindOf(net, t) || "고속·시외") + "버스";
  const next = w ? (w.stopped ? w.k : w.k + 1) : last, left = w ? Math.max(1, Math.round((w.stopped ? t.d[w.k] : t.a[next]) - min - day)) : 0;
  return { title: `${name(t.s[0])} → ${name(t.s[last])}`, ends,
    lines: [`${kind} · ${hm(t.d[0])} 출발 → 약 ${hm(t.a[last])} 도착 (평일 시간표)`,
      !w ? "도착했어요" : w.stopped ? `${name(t.s[w.k])} 정차 중 · 약 ${inMin(left)} 뒤 출발` : `다음 ${name(t.s[next])} 약 ${inMin(left)} 뒤`,
      "실시간 위치가 아니라 예상 위치예요. " + `${WEEKDAY_SOURCE} 시간표로 계산해서, 지금은 없어지거나 바뀐 편일 수 있어요` + (off ? ". 떠난 날이 쉬는 날이라 다니지 않는 편일 수 있어요" : "")] };
}
/**
 * 지도 버스 그림에 쓸 글 { no: 간판, caption: 말풍선(14 축척부터) }. 실시간 버스로 보이지 않게 간판이 늘 "예상"으로 시작.
 * off: 떠난 날이 쉬는 날이면 평일 시간표라고 함께 적음 (앱 CoachAll.mark 와 같음)
 */
export function coachMark(net, i, zoom, off = false) {
  const t = net.trips[i], name = (n) => net.spots.get(n)?.name || "", to = name(t.s[t.s.length - 1]).slice(0, 6);
  return { no: "예상" + (to ? ` · ${to}` : ""), caption: zoom >= 14 ? `${name(t.s[0])} 출발${off ? " · 평일 시간표" : ""}` : null };
}
/** 문구를 붙일 차 (vehicle3d.js coachCar) */
export function coachCarOf(net, i) {
  const t = net.trips[i], n = t.s.length - 1, name = (k) => (net.spots.get(k)?.name || "").slice(0, 10);
  return coachCar(t.s[0], t.s[n], t.d[0], t.a[n], `${name(t.s[0])} → ${name(t.s[n])} ${hm(t.d[0])} 버스`);
}
/** 멀리 볼 때 겹치는 점은 하나만 (화면 [px] 칸마다 하나). mpp: 1px 이 몇 m 인지 */
export function thin(list, mpp, px = 5) {
  if (!mpp) return list;
  const dLat = (mpp * px) / 111000, dLng = dLat / 0.8, seen = new Set();
  return list.filter((b) => { const k = Math.floor(b.lat / dLat) + "|" + Math.floor(b.lng / dLng); return !seen.has(k) && seen.add(k); });
}
