// 열어 둔 화면이 옛 판이면 알려 줌 (2026-12-24: 배포한 뒤에도 열어 둔 탭에는 지운 졸음쉼터 점이 계속 보였음).
// 첫 화면 HTML 이 부르는 app 파일 이름(내용마다 다름)이 지금 것과 다르면 새 판. 하던 일이 날아가지 않게 저절로 다시 열지는 않음
const EVERY_MS = 10 * 60000;
/** HTML 에서 app 파일 이름 ("app.1a2b3c4d5e.js"), 없으면 null (로컬 개발은 이름에 해시가 없음) */
export const appName = (html) => (/\ba\/(app\.[0-9a-f]{6,}\.js)/.exec(String(html || "")) || [])[1] || null;
/** 새 판인지: 둘 다 알 때만 */
export const isNewer = (mine, html) => { const now = appName(html); return !!(mine && now && now !== mine); };

const myName = () => appName([...document.scripts].map((s) => s.getAttribute("src") || "").join(" "));

/** 화면 파일을 못 받았을 때: 그사이 새 판이 나왔으면 저절로 다시 엶 → true (2026-12-27 배포 뒤 고속버스 위치가 "화면을 받지 못했어요").
 *  다시 열어도 옛 판이면(배포가 퍼지는 중) 1분 안에는 되풀이하지 않음. [still] 이 거짓이면 이미 다른 화면으로 간 것 */
export async function reopenIfNew(still = () => true, mine = myName()) {
  if (!mine) return false;
  try {
    const at = "tagohub.reopened", res = await fetch("./?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok || !isNewer(mine, await res.text()) || !still()) return false;
    if (Date.now() - (+sessionStorage.getItem(at) || 0) < 60000) return false;
    sessionStorage.setItem(at, String(Date.now()));
  } catch (e) { return false; }
  location.reload();
  return true;
}

export function watchFresh() {
  const mine = myName();
  if (!mine) return;
  let last = Date.now(), shown = false;
  const check = async () => {
    if (shown || document.visibilityState !== "visible" || Date.now() - last < EVERY_MS) return;
    last = Date.now();
    try {
      const res = await fetch("./?t=" + last, { cache: "no-store" });
      if (!res.ok || !isNewer(mine, await res.text()) || shown) return;
    } catch (e) { return; }
    shown = true;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "freshbar";
    b.textContent = "새 판이 나왔어요 · 눌러서 새로고침";
    b.addEventListener("click", () => location.reload());
    document.body.append(b);
  };
  document.addEventListener("visibilitychange", check);
  setInterval(check, 60000);
}
