// 개인정보 처리방침 2026-12-31 시행분에 맞춰 켜지는 것 (방침 9항: 시행일 7일 전에 알림, 2026-12-24 공지).
// 로그인하면 즐겨찾기 연동이 저절로 켜지고(sync.js), 「내 위치 중심」 검색이 내 위치를 약 1km 단위로 보냄(searchbase.js)
export const POLICY_FROM = Date.parse("2026-12-31T00:00:00+09:00");
export const policyOn = (now = Date.now()) => now >= POLICY_FROM;
