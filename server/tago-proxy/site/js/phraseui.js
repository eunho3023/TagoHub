// 설정 › 관리자 › 차량 문구 예약 (서버 src/phrases.js). 시각은 어느 기기에서나 한국 시각
import { BASE, esc } from "./core.js";
import { act, header, note, sectionHead } from "./ui.js";
import * as Edits from "./edits.js";
import { MapView } from "./map.js";
import { go, isWide, unfold } from "./nav.js";
import { loadPhrases } from "./phrases.js";
import { NEW_YEAR_PHRASE, carTarget } from "./vehicle3d.js";

const KST = 9 * 3600000, MAX_LEN = 20, MAX_TEXTS = 60;
export const TARGETS = [["all", "모든 차"], ["bus", "버스"], ["metro", "지하철"], ["rail", "기차"], ["car", "고른 차"]];
const targetName = (t) => carTarget(t)?.name || TARGETS.find(([k]) => k === t)?.[1] || "";
/** ms → 날짜·시각 칸 값 (한국 시각 "2027-01-01T00:00") 과 거꾸로 */
export const toInput = (ms) => new Date(ms + KST).toISOString().slice(0, 16);
export const fromInput = (s) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s || "") ? Date.parse(s.slice(0, 16) + ":00+09:00") : NaN);
/** 쓴 글 → 한 줄에 하나씩 (빈 줄·같은 줄은 뺌) */
export const linesOf = (s) => [...new Set(String(s || "").split(/\r?\n/).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean))];
/** 저장 전에 볼 잘못 (없으면 null) */
export function problem(f) {
  const a = fromInput(f.start), b = fromInput(f.end), t = linesOf(f.text), long = t.find((x) => [...x].length > MAX_LEN);
  if (!(a > 0) || !(b > 0)) return "시작과 끝 시각을 골라 주세요";
  if (b <= a) return "끝 시각이 시작보다 늦어야 해요";
  if (b - a > 60 * 86400000) return "한 번에 60일까지 예약할 수 있어요";
  if (f.target === "car" && !f.car) return "지도에서 차를 골라 주세요";
  if (!t.length) return "문구를 한 줄 이상 써 주세요";
  if (f.target === "car" && t.length > 1) return "고른 차에는 한 줄만 쓸 수 있어요";
  if (t.length > MAX_TEXTS) return `문구는 ${MAX_TEXTS}줄까지예요 (지금 ${t.length}줄)`;
  return long ? `한 줄은 ${MAX_LEN}자까지예요: ${long}` : null;
}
const when = (ms) => new Date(ms).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const stateOf = (p, now = Date.now()) => (now < p.start ? "예약됨" : now < p.end ? "지금 나오는 중" : "끝남");

/** 지도에서 차를 고르는 동안: 쓰던 예약과 안내 띠. 폰은 지도 화면으로 갔다가 돌아오고, 넓은 화면은 옆 지도에서 바로 */
let draft = null, bar = null, shown = null;
function stopPick() { MapView.onCar(null); bar?.remove(); bar = null; window.removeEventListener("hashchange", left); }
/** 폰: 고르다가 지도 화면을 떠나면 그만 (문구 화면으로 돌아온 것이면 쓰던 글은 그대로) */
function left() { if (isWide() || /^#\/map/.test(location.hash)) return; stopPick(); if (!/^#\/phrases/.test(location.hash)) draft = null; }
function startPick(form) {
  stopPick();
  draft = form;
  bar = document.createElement("div");
  bar.id = "carpick"; bar.setAttribute("role", "status");
  const text = document.createElement("span"), no = document.createElement("button");
  text.textContent = "지도에서 문구를 붙일 차를 누르세요";
  no.className = "link"; no.type = "button"; no.textContent = "취소";
  bar.append(text, no);
  document.body.appendChild(bar);
  const back = () => { stopPick(); if (shown) { unfold(); shown(); } else go("phrases"); };
  no.onclick = back;
  MapView.onCar((car) => {
    if (!car) { text.textContent = "이 차는 여기서 고를 수 없어요. 다른 차를 눌러 주세요"; return; }
    draft.car = car;
    back();
  });
  window.addEventListener("hashchange", left);
  if (!isWide()) go("map");
}

export function phraseScreen(root) {
  if (!Edits.isAdmin()) { root.innerHTML = header("차량 문구 예약", null, { back: true }) + note("관리자만 쓸 수 있어요. 설정에서 관리자 아이디로 로그인해 주세요."); return null; }
  let alive = true, list = null, form = draft, saving = false, err = null;
  const ask = async (body) => {
    const r = await fetch(BASE + "w/phrases" + (body ? "" : "?all=1"), { method: body ? "POST" : "GET", cache: "no-store", headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(await Edits.authHeaders()) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(r.status === 403 ? "관리자만 쓸 수 있어요. 설정에서 다시 로그인해 주세요" : r.status === 429 ? "잠시 뒤에 다시 해 주세요" : /[가-힣]/.test(j?.error || "") ? j.error : "저장하지 못했어요 (" + r.status + ")");
    return j;
  };
  const load = async () => {
    err = null;
    try { list = await ask(null); } catch (e) { err = "예약을 받지 못했어요"; }
    draw();
  };
  const send = async (body) => {
    if (saving) return;
    saving = true; err = null; draw();
    try { list = (await ask(body)).phrases; close(); loadPhrases(true); } catch (e) { err = e.message || "저장하지 못했어요"; }
    saving = false; draw();
  };
  const close = () => { form = null; draft = null; err = null; stopPick(); };
  const open = (p, id = null) => {
    const car = p && carTarget(p.target);
    const start = p ? p.start : Math.ceil(Date.now() / 3600000) * 3600000;
    form = { id, builtin: p === NEW_YEAR_PHRASE, car, start: toInput(start), end: toInput(p ? p.end : start + 86400000), target: car ? "car" : p ? p.target : "all", text: p ? p.texts.join("\n") : "" };
    err = null; draft = form; draw(); root.scrollTop = 0;
  };
  const save = () => {
    err = problem(form);
    if (err) { draw(); return; }
    send({ ...(form.id != null ? { id: form.id } : {}), start: fromInput(form.start), end: fromInput(form.end), target: form.target === "car" ? `car:${form.car.keys.join(",")}#${form.car.name}` : form.target, texts: linesOf(form.text) });
  };
  const count = () => { const n = linesOf(form.text).length; if (form.target === "car") return "고른 차 한 대에만 나와요. 한 줄, 20자까지"; return n ? `${n}줄 · 차마다 한 줄씩 다르게 나와요` : "한 줄에 하나씩, 한 줄 20자까지"; };
  const formHtml = () => `<div class="searchbox notice-form">
      <label class="fl">시작 (한국 시각)<input id="ps" type="datetime-local" value="${esc(form.start)}"></label>
      <label class="fl">끝<input id="pe" type="datetime-local" value="${esc(form.end)}"></label>
      <div class="seg targets">${TARGETS.map(([k, l]) => `<button class="${form.target === k ? "on" : ""}" ${act(() => { form.target = k; if (k !== "car") stopPick(); draw(); })}>${l}</button>`).join("")}</div>
      ${form.target === "car" ? `<div class="flexrow"><b class="grow">${form.car ? esc(form.car.name) : "아직 고른 차가 없어요"}</b><button class="mini" ${act(() => startPick(form))}>${form.car ? "다른 차 고르기" : "지도에서 고르기"}</button></div>
      <small>버스·전동차·기차를 누르면 골라져요. 안 보이면 지도를 확대하거나 레이어에서 열차·고속시외버스를 켜 주세요. 열차는 열차 번호로 기억해서 날마다 같은 번호 열차에 나와요.</small>` : ""}
      <textarea id="pt" rows="${form.target === "car" ? 2 : 8}" maxlength="2000" placeholder="${form.target === "car" ? "생일 축하해요" : "설 잘 보내세요\n안전 운전할게요"}">${esc(form.text)}</textarea>
      <small id="pc">${count()}</small>
      <div class="flexrow">${form.id != null ? `<button class="mini" ${saving ? "disabled" : ""} ${act(() => { if (confirm("이 예약을 지울까요? 지도에서도 사라져요.")) send({ id: form.id, delete: true }); })}>지우기</button>` : form.builtin ? `<button class="mini" ${saving ? "disabled" : ""} ${act(() => { if (confirm("처음부터 들어 있는 글을 지울까요? 지도에서도 사라져요. 나중에 다시 넣을 수 있어요.")) send({ start: NEW_YEAR_PHRASE.start, end: NEW_YEAR_PHRASE.end, target: "off", texts: ["지움"] }); })}>지우기</button>` : ""}<span class="grow"></span>
        <button class="mini" ${act(() => { close(); draw(); })}>취소</button>
        <button class="btn" ${saving ? "disabled" : ""} ${act(save)}>${saving ? "저장하는 중..." : form.id != null ? "고쳐서 저장" : form.builtin ? "새로 예약하기" : "예약하기"}</button></div>
      ${err ? `<p class="note red">${esc(err)}</p>` : ""}</div>`;
  const row = (p, own) => `<button class="row" ${act(() => open(p, own ? p.id : null))}><span class="grow"><b>${esc(p.texts[0])}${p.texts.length > 1 ? ` 외 ${p.texts.length - 1}개` : ""}</b>
      <small><span class="${stateOf(p) === "지금 나오는 중" ? "blue" : ""}">${stateOf(p)}</span> · ${esc(when(p.start))} ~ ${esc(when(p.end))} · ${esc(targetName(p.target))}${own ? "" : " · 처음부터 들어 있는 글 (누르면 고쳐 쓰거나 지울 수 있어요)"}</small></span></button>`;
  const builtinRow = () => {
    if (NEW_YEAR_PHRASE.end <= Date.now()) return "";
    const off = list.find((p) => p.target === "off");
    return off ? `<div class="row"><span class="grow"><b>처음부터 들어 있는 새해 글</b><small>지웠어요</small></span><button class="mini" ${saving ? "disabled" : ""} ${act(() => send({ id: off.id, delete: true }))}>다시 넣기</button></div>` : row(NEW_YEAR_PHRASE, false);
  };
  function draw() {
    if (!alive) return;
    root.innerHTML = header("차량 문구 예약", "관리자", { back: true }) +
      note("정한 시각이 되면 지도 위 달리는 차 아래에 나오고, 끝나면 저절로 사라져요. 저장한 뒤 다른 사람 화면에 퍼지기까지 5분쯤 걸려요.") +
      (form ? formHtml() : `<div class="list"><button class="row" ${act(() => open(null))}><b class="blue grow">+ 문구 예약하기</b></button></div>` + (err ? note(err) : "") +
        sectionHead("예약 목록") + (list == null ? (err ? "" : note("불러오는 중...")) : `<div class="list">${list.filter((p) => p.target !== "off").map((p) => row(p, true)).join("")}${builtinRow()}</div>`) +
        note("같은 시간에 여러 예약이 겹치면 늦게 시작한 것이 나와요. 차를 골라 붙인 문구가 가장 먼저, 그다음이 직접 예약한 것, 마지막이 새해 글이에요."));
    if (!form) return;
    const bind = (sel, k, f) => { const el = root.querySelector(sel); if (el) el.oninput = () => { form[k] = el.value; f?.(); }; };
    bind("#ps", "start"); bind("#pe", "end"); bind("#pt", "text", () => { root.querySelector("#pc").textContent = count(); });
  }
  shown = draw;
  draw(); load();
  return () => { alive = false; if (shown === draw) shown = null; if (isWide()) stopPick(); if (!bar) draft = null; };
}
