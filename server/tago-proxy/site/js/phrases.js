// 차량 문구 예약을 서버에서 받아 지도에 알려 줌 (서버 src/phrases.js, 보이는 것은 vehicle3d.js setPhrases)
import { getJson } from "./core.js";
import { setPhrases } from "./vehicle3d.js";

const EVERY_MS = 5 * 60000;
let at = 0;
/** 새로 받음 (못 받으면 있던 것 그대로) */
export async function loadPhrases(force = false) {
  if (!force && Date.now() - at < 60000) return;
  at = Date.now();
  try { setPhrases(await getJson(force ? "w/phrases?t=" + at : "w/phrases")); } catch (e) { /* 다음에 다시 */ }
}
let on = false;
/** 지도가 처음 열릴 때 한 번: 받아 두고 5분마다·다시 볼 때 새로 */
export function startPhrases() {
  if (on) return;
  on = true;
  loadPhrases();
  setInterval(() => { if (!document.hidden) loadPhrases(); }, EVERY_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadPhrases(); });
}
