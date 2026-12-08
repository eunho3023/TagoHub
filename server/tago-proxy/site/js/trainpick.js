// 지도에서 누른 열차를 대중교통 › 기차 탭에서 보여 줌 (사용자 요청 2026-12-08: "기차 누르면 기차 탭으로 넘어가서 뜨게").
// topis.js 가 열차를 고르면 여기에 넣고 탭으로 옮기고, trips.js 기차 화면이 위에 그림.
import { esc } from "./core.js";

let picked = null;
/**
 * get(): 지금 이 열차 카드 내용 {title, lines, stops?, stopsNote?, live?, avgLate?} (운행이 끝났거나 지도에 없으면 null)
 * snap: 누른 때의 내용 (get 이 null 이면 이것을 보여 줌)
 */
export function pickTrain(get, snap) {
  picked = { get, snap, at: Date.now() };
  // 이미 기차 탭이면 주소가 같아 화면이 안 바뀜 → 15초 갱신까지 늦게 떴음. 탭에 알려 바로 다시 그림
  if (location.hash === "#/transit/train") window.dispatchEvent(new Event("trainpick"));
  else location.hash = "#/transit/train";
}
export const pickedTrain = () => picked;
export function clearTrain() { picked = null; }

/** 열차 카드 안쪽 (제목·설명·정차역·출처 안내) */
export function trainCardHtml(x) {
  const stops = x.stops ? x.stops() : [];
  const list = stops.length ? `${x.stopsNote ? `<small>${esc(x.stopsNote)}</small>` : "<small>정차역</small>"}<ol class="trainstops">${stops.map((r) =>
    `<li class="${r.past ? "past" : r.next ? "next" : ""}">${r.time ? `<span>${esc(r.time)}</span>` : ""}${esc(r.name)}</li>`).join("")}</ol>` : "";
  const src = x.live ? "서울 열린데이터광장 실시간 위치예요 (30초마다 받고, 사이엔 달리는 쪽으로 옮겨 그려요)"
    : x.avgLate ? "실시간이 아니에요. 계획 시각에 이 열차의 최근 2주 평균 지연을 더한 자리예요 (오늘 늦거나 빠르면 다를 수 있어요)."
    : "시간표 기준 위치예요. 실시간이 아니라 지연은 반영되지 않아요.";
  return `<div><b>${esc(x.title)}</b>${x.lines.map((l) => `<small>${esc(l)}</small>`).join("")}${list}<small>${src}</small></div>`;
}
