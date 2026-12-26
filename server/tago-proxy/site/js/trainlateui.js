// 대중교통 › 기차 › 「열차 지연 고치기」: 오늘 다니는 모든 열차를 한 화면에서 (2026-12-23 사용자 "따로 탭 하나 만들어서 모든 기차 지연 수정 가능하게").
import { esc } from "./core.js";
import { act, note } from "./ui.js";
import { clockKST, lateRows, joinText } from "./railtrains.js";
import { rail, loadRail, putLate, clearLate, clearAllLate, lateCount, lateFrom, canReset, lateForAll, lateError } from "./trainlate.js";

const st = { q: "", all: false, open: null, sel: {}, max: 40 };
const MORE = 40;
const hhmm = (m) => { const v = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(v / 60)).padStart(2, "0") + ":" + String(v % 60).padStart(2, "0"); };

/** 목록 칸 [box] 을 다시 그림 (찾기 칸은 그대로 둬서 글자를 치는 중에도 끊기지 않음) */
function drawList(box) {
  const net = rail();
  if (!net) { box.innerHTML = note("시간표를 불러오는 중..."); return; }
  const list = lateRows(net, clockKST(), st), n = lateCount(), redraw = () => drawList(box);
  const btn = (label, fn, cls = "", name = "") => `<button class="pillbtn${cls}"${name ? ` aria-label="${esc(name)}"` : ""} ${act(fn)}>${esc(label)}</button>`;
  const row = ({ r, state, at }) => {
    const plan = r.plan || r.stops, last = plan.length - 1, i = Math.min(st.sel[r.no] ?? at, last), name = plan[i][0], min = r.late ? r.late[i] : 0;
    const user = r.lateSrc === "user", open = st.open === r.no, join = joinText(r, clockKST().iso);
    const put = (v) => { st.sel[r.no] = i; putLate(r.no, name, v); };
    const stops = !open ? "" : `<ol class="trainstops">${plan.map(([s, d, a], k) => `<li class="${k === i ? "sel" : ""}" ${act(() => { st.sel[r.no] = k; redraw(); })}>` +
      `<span>${hhmm(k === last ? a : d)}${r.late && r.late[k] > 0 ? ` +${r.late[k]}분` : ""}</span>${esc(s)}</li>`).join("")}</ol>`;
    return `<div class="laterow${state === "end" ? " gone" : ""}"><button class="latehead" aria-expanded="${open}" ${act(() => { st.open = open ? null : r.no; redraw(); })}><b>${esc(`${r.kind} ${r.no}`)}</b>` +
      `<small>${esc(`${plan[0][0]} ${hhmm(plan[0][1])} → ${plan[last][0]} ${hhmm(plan[last][2])}`)}${state === "before" ? " · 출발 전" : state === "end" ? " · 운행 끝" : ""}</small>${join ? `<small>${esc(join)}</small>` : ""}</button>` +
      `<div class="flexrow"><span class="grow latefrom">${esc(name)}부터 <b>${min > 0 ? `${min}분 늦음` : "정시"}</b>${user ? (lateFrom(r.no) === "all" ? " (운영자가 고침)" : " (직접 고침)") : r.avgLate ? " (평균)" : ""}</span>` +
      `${btn("−", () => put(min - 1), "", `${r.no} 1분 줄이기`)}${btn("+", () => put(min + 1), "", `${r.no} 1분 늘리기`)}${btn("정시", () => put(0), user && !min ? " on" : "")}${user && canReset(r.no) ? btn("되돌리기", () => clearLate(r.no)) : ""}</div>${stops}</div>`;
  };
  const bad = lateError();
  box.innerHTML = (bad ? `<p class="note err" role="alert">${esc(bad)}</p>` : "") + `<div class="flexrow latebar"><span class="grow">${st.q || st.all ? `오늘 열차 ${list.length}편` : `지금 달리는 열차 ${list.length}편`}</span>${n ? btn(`고친 ${n}편 모두 되돌리기`, clearAllLate) : ""}</div>` +
    (list.length ? list.slice(0, st.max).map(row).join("") : note(st.q ? "찾은 열차가 없어요. 열차 번호나 역 이름으로 찾아 보세요." : "지금 달리는 열차가 없어요.")) +
    (list.length > st.max ? `<button class="link pad" ${act(() => { st.max += MORE; redraw(); })}>${list.length - st.max}편 더 보기</button>` : "");
}

/** 지연 고치기 화면을 [root] 에 ([head]: 위쪽 틀) → 목록만 다시 그리는 함수 */
export function lateScreen(root, head) {
  root.innerHTML = head + `<div class="seg" id="lateseg"><button data-all="0">운행 중</button><button data-all="1">오늘 전체</button></div>` +
    `<div class="searchbar"><input id="lateq" type="search" placeholder="열차 번호·역 이름" value="${esc(st.q)}" autocomplete="off"></div>` +
    note("열차마다 늦은 만큼 고치면 지도와 시간표 카드에 바로 반영돼요. 열차를 누르면 어느 역부터 늦는지 고를 수 있어요. " + (lateForAll() ? "웹과 앱의 모든 사용자에게 오늘 하루 보여요." : "이 기기에만, 오늘 하루 저장돼요.")) + `<div id="latelist"></div>`;
  const box = root.querySelector("#latelist"), inp = root.querySelector("#lateq"), seg = root.querySelectorAll("#lateseg button");
  const paint = () => { seg.forEach((b) => b.classList.toggle("on", (b.dataset.all === "1") === st.all)); if (box.isConnected) drawList(box); };
  seg.forEach((b) => b.addEventListener("click", () => { st.all = b.dataset.all === "1"; st.max = MORE; paint(); }));
  inp.addEventListener("input", () => { st.q = inp.value; st.max = MORE; paint(); });
  loadRail().then(paint, () => { if (box.isConnected) box.innerHTML = note("시간표를 받지 못했어요. 잠시 뒤 다시 열어 주세요."); });
  paint();
  return paint;
}
