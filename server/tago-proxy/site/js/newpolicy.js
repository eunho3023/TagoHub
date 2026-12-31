// 개인정보 처리방침 2026-12-31 시행분에 맞춰 켜지는 것 (방침 9항: 시행일 7일 전에 알림, 2026-12-23 공지).
// 로그인하면 즐겨찾기 연동이 저절로 켜지고(sync.js), 「내 위치 중심」 검색이 내 위치를 약 1km 단위로 보냄(searchbase.js)
export const POLICY_FROM = Date.parse("2026-12-31T00:00:00+09:00");
/**
 * 로그인했을 때 연동 기록을 어떻게 바꿀지 (그대로면 null). s: 지금 기록 {user, off, seen, …}, on: 시행일이 지났는지
 *  - 시행 전에 로그인한 아이디는 seen 으로 적어만 둠: 이 브라우저의 즐겨찾기·집이 누구 것인지 알려고
 *  - 시행 뒤에는 그 아이디이거나 처음 로그인하는 브라우저일 때만 저절로 켬. 다른 아이디로 쓰던 브라우저면 켜지 않고 물어봄
 *    (가족 PC 에서 앞사람의 집·회사·즐겨찾기가 뒷사람 계정에 저절로 올라갈 뻔했음, 2026-12-25)
 */
export function autoState(s, user, on) {
  if (s && (s.user !== user || !s.seen)) return null;
  return on ? { user, base: null } : s ? null : { user, seen: true };
}
export const policyOn = (now = Date.now()) => now >= POLICY_FROM;

/** 「나의 이동 지도」를 여는 날 (방침에 이동 기록을 더한 2027-01-08 시행분, 2026-12-31 공지). 앱 MyTrips.kt FROM_MS 와 같음 */
export const TRIPS_FROM = Date.parse("2027-01-08T00:00:00+09:00");
/** 그 전에는 개발자만 미리 써 봄 */
export const tripsOpen = (admin, now = Date.now()) => admin || now >= TRIPS_FROM;
