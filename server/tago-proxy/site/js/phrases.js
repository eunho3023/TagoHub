// 차량 문구 예약을 서버에서 받아 지도에 알려 줌 (서버 src/phrases.js, 보이는 것은 vehicle3d.js setPhrases)
import { getJson } from "./core.js";
import { setPhrases } from "./vehicle3d.js";

// 처음부터 들어 있는 글을 지웠는지 기억: 다음에 열 때 서버 답이 오기 전에도 지운 글이 비치지 않게
const OFF = "tagohub.phraseOff";
const EVERY_MS = 5 * 60000;
let at = 0;
/** 새로 받음 (못 받으면 있던 것 그대로) */
export async function loadPhrases(force = false) {
  if (!force && Date.now() - at < 60000) return;
  at = Date.now();
  try {
    const list = await getJson(force ? "w/phrases?t=" + at : "w/phrases"), off = list.find((p) => p.target === "off");
    setPhrases(list);
    if (off) localStorage.setItem(OFF, JSON.stringify([off])); else localStorage.removeItem(OFF);
  } catch (e) { /* 다음에 다시 */ }
}
let on = false;
/** 지도가 처음 열릴 때 한 번: 받아 두고 5분마다·다시 볼 때 새로 */
export function startPhrases() {
  if (on) return;
  on = true;
  try { const off = localStorage.getItem(OFF); if (off) setPhrases(JSON.parse(off)); } catch (e) { /* 개인 창 등 */ }
  loadPhrases();
  setInterval(() => { if (!document.hidden) loadPhrases(); }, EVERY_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadPhrases(); });
}
