// 자동차 길 위의 사고·공사·통제 고르기 (2026-12-30). 전국 목록(/w/its/event)을 받아 이 기기에서 견줌: 경로는 서버로 보내지 않음.
// 자료에 방향이 없어 반대쪽 차로 것이 섞일 수 있고, "전면통제"도 지하차도만인 경우가 있어 길을 바꾸지 않고 알리기만 함
import { eventOn } from "./eventtime.js";

const NEAR_M = 40, KY = 111000;
/** 못 지나갈 수도 있는 것 ("지하차도 전면통제(지상통행 가능)"은 지나갈 수 있음) */
export const mayBlock = (x) => { const s = `${x.detail || ""} ${x.msg || ""}`; return /전면\s*(통제|차단)|폐쇄|통행\s*금지|전체차로/.test(s) && !/통행\s*가능/.test(s); };
/** 같은 일을 두 기관이 따로 알려 준 것: 종류와 시작한 날이 같고 80m 안 */
const same = (a, b) => a.kind === b.kind && String(a.from || "").slice(0, 10) === String(b.from || "").slice(0, 10) && Math.hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * 88000) < 80;
/** 자동차 길 [parts](carroute.js 구간) 위에 있는 것 → 가는 차례대로 [{...x, at: 출발부터 m}] */
export function eventsOn(parts, items, now = Date.now()) {
  if (!parts?.length) return [];
  const boxes = [];
  let at = 0;
  for (const p of parts) {
    let a = 90, b = 180, c = -90, d = -180;
    for (const [y, x] of p.pts) { a = Math.min(a, y); b = Math.min(b, x); c = Math.max(c, y); d = Math.max(d, x); }
    boxes.push({ p, at, a: a - 0.0005, b: b - 0.0006, c: c + 0.0005, d: d + 0.0006 });
    at += p.m;
  }
  const out = new Map();
  for (const x of items || []) {
    if (!(x.lat && x.lng) || !eventOn(x, now)) continue;
    const highway = x.road ? /^고속도로/.test(x.road) : null, kx = KY * Math.cos((x.lat * Math.PI) / 180);
    let best = null;
    for (const q of boxes) {
      if (x.lat < q.a || x.lat > q.c || x.lng < q.b || x.lng > q.d) continue;
      // 고속도로 위 일은 고속도로를 달릴 때만, 아래 일반도로 일은 일반도로를 달릴 때만. 도시고속도로(2)는 자료마다 "고속도로 강변북로"·"올림픽대로"로 달라 둘 다 맞음
      if (!q.p.ramp && (highway ? q.p.rank > 2 : highway === false && q.p.rank === 1)) continue;
      let gone = 0;
      for (let i = 0; i + 1 < q.p.pts.length; i++) {
        const [y1, x1] = q.p.pts[i], [y2, x2] = q.p.pts[i + 1];
        const ax = (x1 - x.lng) * kx, ay = (y1 - x.lat) * KY, dx = (x2 - x1) * kx, dy = (y2 - y1) * KY, len = Math.hypot(dx, dy);
        const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0, d = Math.hypot(ax + dx * t, ay + dy * t);
        if (d <= NEAR_M && (!best || d < best.d)) best = { d, at: q.at + gone + len * t };
        gone += len;
      }
    }
    const key = [x.kind, x.road, x.msg || `${x.lat},${x.lng}`].join("|"), had = out.get(key);
    if (best && !(had && had.at <= best.at)) out.set(key, { ...x, at: Math.round(best.at) });
  }
  return [...out.values()].sort((a, b) => a.at - b.at).filter((x, i, all) => !all.slice(0, i).some((y) => same(x, y)));
}
/** 구간(경유지)마다 찾아 잇기: 앞 구간 거리만큼 뒤로 (도로중심선으로 찾은 구간은 parts 가 없어 거리만 더함) */
export function eventsOnLegs(legs, items, now = Date.now()) {
  let gone = 0;
  return legs.flatMap((x) => { const l = eventsOn(x.parts, items, now).map((e) => ({ ...e, at: e.at + Math.round(gone) })); gone += x.m; return l; });
}
/** "사고 1곳 · 공사 3곳" (급한 것부터) */
export function eventCount(list) {
  const n = new Map();
  for (const x of list) { const k = x.kind === "교통사고" ? "사고" : x.kind === "기타돌발" ? "돌발" : x.kind || "돌발"; n.set(k, (n.get(k) || 0) + 1); }
  const order = ["통제", "사고", "재난", "돌발", "공사"], rank = (k) => (order.indexOf(k) + 1 || order.length);
  return [...n].sort((a, b) => rank(a[0]) - rank(b[0])).map(([k, v]) => `${k} ${v}곳`).join(" · ");
}
