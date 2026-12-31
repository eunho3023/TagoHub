// 화면 이동 (주소 #/이름/id?값) — 여러 화면 모듈이 같이 씀
export const wideQ = matchMedia("(min-width: 860px)");
export const isWide = () => wideQ.matches;

/** 넓은 화면의 왼쪽 창을 접음·폄 (2027-01-01 사용자 "화살표 버튼 만들어서 사라졌다 나왔다"). 다음에 열 때도 그대로 */
const FOLD = "tagohub.leftFolded";
export const folded = () => !!document.getElementById("app")?.classList.contains("folded");
export function foldLeft(on) {
  document.getElementById("app").classList.toggle("folded", on);
  const b = document.getElementById("fold");
  b.setAttribute("aria-expanded", String(!on));
  b.setAttribute("aria-label", b.title = on ? "왼쪽 창 펴기" : "왼쪽 창 접기");
  try { localStorage.setItem(FOLD, on ? "1" : ""); } catch (e) { /* 개인 창 등 */ }
}
/** 접혀 있으면 폄: 지도에서 누른 것이 왼쪽 창에 그려질 때 (주소가 안 바뀌는 곳) */
export const unfold = () => { if (folded()) foldLeft(false); };
export function startFold() {
  const b = document.getElementById("fold");
  let was = false;
  try { was = localStorage.getItem(FOLD) === "1"; } catch (e) { /* 개인 창 등 */ }
  foldLeft(was);
  b.onclick = () => { document.getElementById("app").classList.add("foldfx"); foldLeft(!folded()); };
}
/** 왼쪽 창이 지도를 덮은 너비 (좁은 화면·접었을 때 0) */
export const leftCover = () => (isWide() && !folded() ? 440 : 0);

/** 화면 이동: go("stop", id, {lat, lng}) */
export function go(name, id, params) {
  const q = params ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString() : "";
  unfold();   // 지도에서 정류장·버스를 눌렀으면 그 화면이 보이게
  location.hash = "#/" + name + (id != null ? "/" + encodeURIComponent(id) : "") + q;
}
