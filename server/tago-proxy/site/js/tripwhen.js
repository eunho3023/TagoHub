// 길찾기 출발·도착 시각: 지금 출발(now) · 고른 시각에 출발(dep) · 고른 시각까지 도착(arr). 2026-12-29 사용자
// 앱 data/TripWhen.kt 와 같은 규칙. 화면·통신 없이 (테스트도 불러옴). 시각은 모두 한국 시각 기준, 값은 밀리초

const KST = 9 * 3600e3, DAY = 86400e3, MIN = 60e3;
export const NOW = { kind: "now", at: null };
/** 고를 수 있는 가장 먼 날 */
export const MAX_DAYS = 30;

/** 그 시각이 든 날(한국)의 0시 */
export const dayStart = (ms) => Math.floor((ms + KST) / DAY) * DAY - KST;
export const daySec = (ms, day = dayStart(ms)) => Math.round((ms - day) / 1000);
export const isPlanned = (w) => !!w && w.kind !== "now" && w.at != null;
/** 고른 시각이 1분 넘게 지났는지 */
export const isPast = (w, now = Date.now()) => isPlanned(w) && w.at < now - MIN;

/** 고를 수 없는 까닭 (고를 수 있으면 null) */
export function whenError(at, now = Date.now()) {
  if (!Number.isFinite(at)) return "날짜와 시각을 골라 주세요";
  if (at < now - MIN) return "이미 지난 시각이에요. 지금보다 뒤로 골라 주세요";
  return at > now + MAX_DAYS * DAY ? `${MAX_DAYS}일 안의 시각만 고를 수 있어요` : null;
}

const two = (n) => String(n).padStart(2, "0");
/** datetime-local 칸 글 ↔ 밀리초 (기기 시간대와 상관없이 한국 시각) */
export function toInput(ms) { return !Number.isFinite(ms) ? "" : new Date(Math.floor(ms / MIN) * MIN + KST).toISOString().slice(0, 16); }
export function fromInput(s) { return /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s || "") ? Date.parse(s.slice(0, 16) + ":00Z") - KST : NaN; }

export function clockText(ms) { const d = new Date(ms + KST); return two(d.getUTCHours()) + ":" + two(d.getUTCMinutes()); }
/** 오늘 · 내일 · 모레 · 1월 3일(토) */
export function dayText(ms, now = Date.now()) {
  const n = Math.round((dayStart(ms) - dayStart(now)) / DAY);
  if (n >= 0 && n <= 2) return ["오늘", "내일", "모레"][n];
  const d = new Date(ms + KST);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${"일월화수목금토"[d.getUTCDay()]})`;
}
/** 단추 글: "지금 출발" · "오늘 14:30 출발" · "내일 09:00까지 도착" */
export const whenText = (w, now = Date.now()) => (!isPlanned(w) ? "지금 출발" : `${dayText(w.at, now)} ${clockText(w.at)}${w.kind === "arr" ? "까지 도착" : " 출발"}`);

/** 지금 도로 속도를 써도 되는 때인지: 30분 안에 떠날 때만 (내일 아침 길을 오늘 밤 속도로 세지 않음). sec: 걸리는 시간 (도착 시각이면 그만큼 앞서 떠남) */
export const nearNow = (w, sec = 0, now = Date.now()) => !isPlanned(w) || w.at - (w.kind === "arr" ? sec * 1000 : 0) - now <= 30 * MIN;

/** 걸리는 시간(초)을 알 때 언제 나가 언제 닿는지 {leave, arrive, late}. late: 지금 나가도 늦음 */
export function spanOf(w, sec, now = Date.now()) {
  if (!isPlanned(w)) return null;
  if (w.kind === "dep") return { leave: w.at, arrive: w.at + sec * 1000, late: false };
  const leave = Math.floor((w.at - sec * 1000) / MIN) * MIN;
  return leave < now - MIN ? { leave: now, arrive: now + sec * 1000, late: true } : { leave, arrive: leave + sec * 1000, late: false };
}

/** 도착 시각으로 찾을 때 처음 어림하는 걸리는 시간(초): 짧은 길은 시속 15km, 먼 길은 시속 60km 쯤 + 기다림 */
export const guessSec = (km) => Math.round(1500 + Math.min(km, 30) / 15 * 3600 + Math.max(0, km - 30) / 60 * 3600);

/** 가장 늦게 떠날 때를 찾아 이만큼 앞까지 봄 */
const LOOK_BACK = 5 * 3600e3, STEP = 10;
/**
 * [target] 까지 닿으려면 가장 늦게 언제 떠나면 되는지 (밀리초, 분 단위). 없으면 null.
 * total(초): 그날 0시([day])부터 몇 초에 떠나면 걸리는 초 (탈 차가 없으면 null). min: 아무리 빨라도 걸리는 초.
 * 시간표가 그날 것이라 [day] 하루 안에서만, 지금([now])보다 앞서지 않게.
 * 늦게 떠나면 늦게 닿으므로 10분씩 앞으로 훑다가, 되는 때를 찾으면 그 뒤 10분을 1분씩 봄.
 * total 은 마지막에 돌려준 때로 한 번 더 부름 (부른 쪽 경로가 그때로 맞춰져 있게)
 */
export function latestStart(total, min, target, day, now = Date.now()) {
  const hi = Math.floor(Math.min(target - min * 1000, day + DAY - MIN) / MIN) * MIN;
  const lo = Math.max(day, Math.floor(now / MIN) * MIN, hi - LOOK_BACK);
  if (hi < lo) return null;
  const ok = (s) => { const t = total(daySec(s, day)); return t != null && s + t * 1000 <= target; };
  for (let s = hi; ; s = Math.max(lo, s - STEP * MIN)) {
    if (ok(s)) {
      for (let k = STEP - 1; k > 0; k--) if (s + k * MIN <= hi && ok(s + k * MIN)) return s + k * MIN;
      ok(s);
      return s;
    }
    if (s === lo) return null;
  }
}
