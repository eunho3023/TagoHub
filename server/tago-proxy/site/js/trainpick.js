// 지도에서 누른 열차를 대중교통 › 기차 탭에서 보여 줌 (사용자 요청 2026-12-08: "기차 누르면 기차 탭으로 넘어가서 뜨게").
// topis.js 가 열차를 고르면 여기에 넣고 탭으로 옮기고, trips.js 기차 화면이 위에 그림.
import { esc } from "./core.js";
import { dataBadge } from "./databadge.js";

let picked = null;
/**
 * get(): 지금 이 열차 카드 내용 {title, lines, stops?, stopsNote?, live?, avgLate?, avg?: {name, span}} (운행이 끝났거나 지도에 없으면 null)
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

/** 열차 카드 안쪽 (제목·설명·정차역·출처 안내). act: 단추 누름을 다는 ui.js act (없으면 지연 고치기 단추 없이) */
export function trainCardHtml(x, act = null) {
  // 정차역 묶음: 중련이면 붙기 전 열차마다 + 함께 가는 구간 (topis.js railInfo), 그 밖은 하나
  const groups = x.groups ? x.groups() : x.stops ? [{ title: x.stopsNote || null, rows: x.stops() }] : [];
  const c = act && x.lateCtl && x.lateCtl.trains ? x.lateCtl : null, sel = c ? picking(c) : null;
  // 지연 고치기가 있으면 아직 안 지난 역을 눌러 고칠 역으로
  const pick = (r) => act(() => { lateSel = { no: String(r.no), i: r.i }; window.dispatchEvent(new Event("trainpick")); });
  const list = groups.filter((g) => g.rows.length).map((g) => `<small class="stopshead">${esc(g.title || "정차역")}</small><ol class="trainstops">${g.rows.map((r) =>
    `<li class="${r.past ? "past" : r.next ? "next" : ""}${sel && String(r.no) === String(sel.t.no) && r.i === sel.i ? " sel" : ""}"${c && !r.past ? ` ${pick(r)}` : ""}>${r.time ? `<span>${esc(r.time)}</span>` : ""}${esc(r.name)}</li>`).join("")}</ol>`).join("");
  const src = x.live ? "서울 열린데이터광장 실시간 위치예요 (30초마다 받고, 사이엔 달리는 쪽으로 옮겨 그려요)"
    : x.lateAll ? "실시간이 아니에요. 계획 시각에 운영자가 고친 오늘 지연을 더한 자리예요 (오늘 하루)."
    : x.userLate ? "실시간이 아니에요. 계획 시각에 직접 고친 오늘 지연을 더한 자리예요 (이 기기에만, 오늘 하루)."
    : x.avgLate ? `실시간이 아니에요. 계획 시각에 이 열차의 ${esc(x.avg?.name || "최근 2주 평균")} 지연${x.avg?.span ? `(${esc(x.avg.span)})` : ""}을 더한 자리예요 (오늘 늦거나 빠르면 아래에서 고칠 수 있어요).`
    : "시간표 기준 위치예요. 실시간이 아니라 지연은 반영되지 않아요.";
  return `<div><b>${esc(x.title)}</b>${x.lines.map((l) => `<small>${esc(l)}</small>`).join("")}${c ? lateCtlHtml(c, sel, act) : ""}${list}<small>${dataBadge(x.live ? "live" : x.userLate || x.avgLate ? "est" : "sched")} ${src}</small></div>`;
}

/** 지연을 고칠 열차·역 (열차 카드 정차역을 눌러 고름, 기본은 첫 열차의 다음 역) → {t, i} */
let lateSel = null;
function picking(c) {
  const t = lateSel && c.trains.find((v) => String(v.no) === lateSel.no);
  return t && lateSel.i < t.names.length ? { t, i: lateSel.i } : { t: c.trains[0], i: c.trains[0].nextIdx };
}

/**
 * 오늘 지연 고치기 (간선 열차, 사용자 요청 2026-12-10): 고른 역부터 − / + 1분씩, 정시, 평균대로.
 * 앞에서 늦다가 가면서 정시가 될 수 있어 역마다 고침. 고친 값은 오늘 하루만, 개발자 로그인이면 모두에게 · 아니면 이 기기에 (trainlate.js)
 */
function lateCtlHtml(c, { t, i }, act) {
  const name = t.names[i], min = t.late[i] || 0, put = (v) => c.set(t.no, name, Math.max(0, v));
  const btn = (label, fn, cls = "") => `<button class="pillbtn${cls}" ${act(fn)}>${esc(label)}</button>`;
  return `<div class="latectl"><small>오늘 지연 고치기 · ${c.trains.length > 1 ? `${esc(t.no)} ` : ""}<b>${esc(name)}</b>부터 ${min > 0 ? `${min}분 늦음` : "정시"}${t.user ? "" : t.avg ? ` (${esc(c.avgName || "최근 2주 평균")})` : ""}</small>` +
    `<div class="flexrow">${btn("−", () => put(min - 1))}<span class="latemin">${min}분</span>${btn("+", () => put(min + 1))}` +
    `${btn("정시", () => put(0), t.user && min === 0 ? " on" : "")}${t.user && t.reset !== false ? btn(t.avg ? "평균대로" : "되돌리기", () => c.reset(t.no)) : ""}</div>` +
    `<small>아래 정차역을 누르면 그 역부터 고쳐요${c.forAll ? ". 고치면 웹과 앱의 모든 사용자에게 오늘 하루 보여요" : ""}</small>${c.error ? `<small class="err" role="alert">${esc(c.error)}</small>` : ""}</div>`;
}
