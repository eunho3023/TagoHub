// 교통방송 TBN 주파수 (2026-12-18 사용자 "주파수 표시랑 TBN 앱 여는 단추"). 자료는 tbndata.js (pipeline/build_tbn.py:
// TBN 누리집 방송국 대표 주파수 + 공공데이터포털 지역별 라디오 주파수). 방송을 앱 안에서 트는 것은 TBN 허락 전이라 하지 않음
import { TBN_STATIONS, TBN_POINTS } from "./tbndata.js";

/** 위치에서 가장 가까운 TBN 주파수 자리 → { name, main, areaCode, mhz }. mhz 가 main 과 다르면 그 지역 중계 주파수 */
export function tbnNear(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const c = Math.cos((lat * Math.PI) / 180);
  let best = null, bd = Infinity;
  for (const p of TBN_POINTS) {
    const dy = p[0] - lat, dx = (p[1] - lng) * c, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return null;
  const [name, main, areaCode] = TBN_STATIONS[best[3]];
  return { name, main, areaCode, mhz: best[2] };
}

const UA = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
/** TBN 공식 앱 열기 (한국도로교통공단, 안드로이드 com.mtelo.tbn). 안드로이드는 앱이 있으면 열고 없으면 플레이 스토어, 아이폰은 앱 스토어 */
export function tbnAppUrl(ua = UA) {
  if (/Android/i.test(ua)) return "intent://#Intent;package=com.mtelo.tbn;S.browser_fallback_url=" + encodeURIComponent("https://play.google.com/store/apps/details?id=com.mtelo.tbn") + ";end";
  if (/iPhone|iPad|iPod/i.test(ua)) return "https://apps.apple.com/kr/app/id969867489";
  return "https://play.google.com/store/apps/details?id=com.mtelo.tbn";
}
/** TBN 누리집 그 방송국 첫 화면 (온에어 듣기가 있음) */
export const tbnWebUrl = (areaCode) => `https://www.tbn.or.kr/main.tbn?area_code=${areaCode}`;
export const fmText = (mhz) => `FM ${mhz.toFixed(1)}`;
