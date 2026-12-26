// 지하철 알림·인천공항(출국장 대기·주차·공항버스)·장애인콜택시 대기·여객선 내일 예보. 서버 src/liveinfo.js 가 정리한 것을 그대로 씀.
// 앱 data/LiveInfo.kt 와 같은 규칙. 있으면 좋은 안내라 못 받으면 조용히 null.
import { getJson } from "./core.js";

const memo = new Map();
/** 이름마다 1분 기억. 못 받으면 null (다음에 다시 물음) */
export function liveInfo(name) {
  const hit = memo.get(name);
  if (hit && Date.now() - hit.at < 60000) return hit.p;
  const p = getJson("w/live/" + name).catch(() => { memo.delete(name); return null; });
  memo.set(name, { at: Date.now(), p });
  return p;
}

const lineKey = (x) => String(x || "").replace(/\s/g, "").replace(/^수도권/, "");
/** 이 노선의 지하철 알림 (노선 이름이 그대로 같은 것만) */
export const noticesOf = (list, line) => (list || []).filter((x) => (x.lines || []).some((l) => lineKey(l) === lineKey(line)));

const digits = (x) => String(x || "").replace(/\D/g, "");
/** 이동지원센터 카드(이름·자리·예약 전화가 든 글)에 붙일 센터: 500m 안에서 전화가 같은 곳 먼저, 그다음 가까운 곳. 없으면 null */
export function waitOf(list, place, text = "") {
  const cos = Math.cos((place.lat * Math.PI) / 180), all = digits(text);
  return (list || []).map((x) => ({ x, m: Math.hypot((x.lat - place.lat) * 110540, (x.lng - place.lng) * 111320 * cos), tel: x.tel && all.includes(x.tel) ? 0 : 1 }))
    .filter((v) => v.m <= 500).sort((a, b) => a.tel - b.tel || a.m - b.m)[0]?.x || null;
}
export const waitText = (x) => `지금 대기 ${x.wait}건 (${x.at} 기준)`;

/** 내일 운항 목록에 통제 예보 얹기: 아직 "정상"인 편만 (이미 통제·운항 안 함이면 그대로). 예보가 다른 날 것이면 그대로 */
export function withForecast(list, day, fc) {
  if (!fc || fc.day !== day || !fc.list?.length) return list;
  const by = new Map(fc.list.map((x) => [`${x.port}|${x.time}|${x.ship}`, x]));
  return list.map((s) => {
    const x = s.kind === "통제" || s.kind === "비운" ? null : by.get(`${s.fromName}|${s.time}|${s.ship}`);
    return x ? { ...s, forecast: "통제 예보" + (x.why ? `(${x.why})` : "") } : s;
  });
}

/** 출국장 대기 글: "9~14분" */
export const gateWait = (g) => (g.min === g.max ? `${g.max}분` : `${g.min}~${g.max}분`);
/** "0520" → "05:20" */
const hm = (t) => t.slice(0, 2) + ":" + t.slice(2);
/** [nowMin](분) 뒤에 떠나는 공항버스 시각 [n]개. 새벽 3시 앞 버스는 밤에 보면 그날 밤 버스 (23:50 에 00:10) */
export const nextBuses = (times, nowMin, n = 3) => (times || []).map((t) => [t, +t.slice(0, 2) * 60 + +t.slice(2)])
  .map(([t, m]) => [t, m < 180 && nowMin >= 180 ? m + 1440 : m]).filter(([, m]) => m >= nowMin).sort((a, b) => a[1] - b[1]).slice(0, n).map(([t]) => hm(t));
export const allBuses = (times) => (times || []).map(hm);
