// 도로 사고·공사·돌발의 때: 연도까지 쓰고, 끝난 것은 지도에서 뺌 (2026-12-23 사용자 "년도도 써주고 시간이 끝났으면 지워줘").
// 앱 data/EventTime.kt 와 같은 규칙. 때 글자는 "2026-12-23 14:03" (한국 시각, 시각이 없으면 날짜만)

const DAY_MS = 86400000;
/** 끝나는 때가 없는 사고·돌발은 이만큼 지나면 끝난 것으로 봄 (공사·통제·재난은 여러 날이라 그대로) */
const OPEN_MAX_MS = DAY_MS;

/** 글자 → ms (못 읽으면 null). 날짜만 있으면 [end] 일 때 그날 끝 */
export function eventMs(s, end = false) {
  const m = /^(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(s || "").trim());
  if (!m) return null;
  const day = Date.UTC(+m[1], +m[2] - 1, +m[3]) - 9 * 3600000;
  return m[4] != null ? day + (+m[4] * 60 + +m[5]) * 60000 : end ? day + DAY_MS : day;
}
/** 지금 보여 줄 것인지. x: {kind, from, to} */
export function eventOn(x, now = Date.now()) {
  const to = eventMs(x.to, true);
  if (to != null) return to > now;
  const from = eventMs(x.from);
  return !(from != null && /사고|돌발|고장/.test(x.kind || "") && now - from > OPEN_MAX_MS);
}
/**
 * 국가교통정보센터와 도시교통정보센터(UTIC)가 같은 일을 따로 알려 준 것은 하나만: 종류와 시작한 날이 같고 80m 안이면 UTIC 것을 뺌
 * (같은 기관이 준 둘은 다른 일일 수 있어 그대로, 2026-12-31. 앱 EventTime.same 과 같음)
 */
export function dropCopies(items, now = Date.now()) {
  const day = (x) => String(x.from || "").slice(0, 10), its = items.filter((x) => x.src !== "UTIC" && x.from && eventOn(x, now));
  return items.filter((x) => x.src !== "UTIC" || !its.some((y) => y.kind === x.kind && day(y) === day(x) && Math.hypot((x.lat - y.lat) * 111000, (x.lng - y.lng) * 88000) < 80));
}
/**
 * 한국도로공사 돌발·서울시 돌발([x])이 공사·사고·통제([events])에도 있는지: 시작한 때가 분까지 같고 150m 안 (2026-12-31 돌발 129건 가운데 122건이 같은 자리·같은 분이었음).
 * 그 레이어가 켜져 보일 때만 하나를 뺌. 앱 EventTime.copyOf 와 같음
 */
export function copyOf(x, events, now = Date.now()) {
  if (!/\d:\d{2}/.test(x.from || "")) return false;
  const at = eventMs(x.from);
  return at != null && events.some((y) => /\d:\d{2}/.test(y.from || "") && eventMs(y.from) === at && Math.hypot((x.lat - y.lat) * 111000, (x.lng - y.lng) * 88000) < 150 && eventOn(y, now));
}
const text = (s) => String(s).replace(/^(\d{4})-(\d{2})-(\d{2})/, "$1.$2.$3");
/** "2026.12.23 14:03부터 2026.12.24 18:00까지" (없는 쪽은 뺌) */
export const eventWhen = (x) => [x.from && text(x.from) + "부터", x.to && text(x.to) + "까지"].filter(Boolean).join(" ");
