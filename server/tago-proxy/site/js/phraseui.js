// 설정 › 관리자 › 차량 문구 예약 (서버 src/phrases.js). 시각은 어느 기기에서나 한국 시각
import { BASE, esc } from "./core.js";
import { act, header, note, sectionHead } from "./ui.js";
import * as Edits from "./edits.js";
import { loadPhrases } from "./phrases.js";
import { NEW_YEAR_PHRASE } from "./vehicle3d.js";

const KST = 9 * 3600000, MAX_LEN = 20, MAX_TEXTS = 60;
export const TARGETS = [["all", "모든 차"], ["bus", "버스"], ["metro", "지하철"], ["rail", "기차"]];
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
  if (!t.length) return "문구를 한 줄 이상 써 주세요";
  if (t.length > MAX_TEXTS) return `문구는 ${MAX_TEXTS}줄까지예요 (지금 ${t.length}줄)`;
  return long ? `한 줄은 ${MAX_LEN}자까지예요: ${long}` : null;
}
const when = (ms) => new Date(ms).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const stateOf = (p, now = Date.now()) => (now < p.start ? "예약됨" : now < p.end ? "지금 나오는 중" : "끝남");

export function phraseScreen(root) {
  if (!Edits.isAdmin()) { root.innerHTML = header("차량 문구 예약", null, { back: true }) + note("관리자만 쓸 수 있어요. 설정에서 관리자 아이디로 로그인해 주세요."); return null; }
  let alive = true, list = null, form = null, saving = false, err = null;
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
    try { list = (await ask(body)).phrases; form = null; loadPhrases(true); } catch (e) { err = e.message || "저장하지 못했어요"; }
    saving = false; draw();
  };
  const open = (p, id = null) => {
    const start = p ? p.start : Math.ceil(Date.now() / 3600000) * 3600000;
    form = { id, start: toInput(start), end: toInput(p ? p.end : start + 86400000), target: p ? p.target : "all", text: p ? p.texts.join("\n") : "" };
    err = null; draw(); root.scrollTop = 0;
  };
  const save = () => {
    err = problem(form);
    if (err) { draw(); return; }
    send({ ...(form.id != null ? { id: form.id } : {}), start: fromInput(form.start), end: fromInput(form.end), target: form.target, texts: linesOf(form.text) });
  };
  const count = () => { const n = linesOf(form.text).length; return n ? `${n}줄 · 차마다 한 줄씩 다르게 나와요` : "한 줄에 하나씩, 한 줄 20자까지"; };
  const formHtml = () => `<div class="searchbox notice-form">
      <label class="fl">시작 (한국 시각)<input id="ps" type="datetime-local" value="${esc(form.start)}"></label>
      <label class="fl">끝<input id="pe" type="datetime-local" value="${esc(form.end)}"></label>
      <div class="seg">${TARGETS.map(([k, l]) => `<button class="${form.target === k ? "on" : ""}" ${act(() => { form.target = k; draw(); })}>${l}</button>`).join("")}</div>
      <textarea id="pt" rows="8" maxlength="2000" placeholder="설 잘 보내세요\n안전 운전할게요">${esc(form.text)}</textarea>
      <small id="pc">${count()}</small>
      <div class="flexrow">${form.id != null ? `<button class="mini" ${saving ? "disabled" : ""} ${act(() => { if (confirm("이 예약을 지울까요? 지도에서도 사라져요.")) send({ id: form.id, delete: true }); })}>지우기</button>` : ""}<span class="grow"></span>
        <button class="mini" ${act(() => { form = null; err = null; draw(); })}>취소</button>
        <button class="btn" ${saving ? "disabled" : ""} ${act(save)}>${saving ? "저장하는 중..." : form.id != null ? "고쳐서 저장" : "예약하기"}</button></div>
      ${err ? `<p class="note red">${esc(err)}</p>` : ""}</div>`;
  const row = (p, own) => `<button class="row" ${act(() => open(p, own ? p.id : null))}><span class="grow"><b>${esc(p.texts[0])}${p.texts.length > 1 ? ` 외 ${p.texts.length - 1}개` : ""}</b>
      <small><span class="${stateOf(p) === "지금 나오는 중" ? "blue" : ""}">${stateOf(p)}</span> · ${esc(when(p.start))} ~ ${esc(when(p.end))} · ${TARGETS.find(([k]) => k === p.target)?.[1] || ""}${own ? "" : " · 처음부터 들어 있는 글 (누르면 고쳐 쓸 수 있어요)"}</small></span></button>`;
  function draw() {
    if (!alive) return;
    root.innerHTML = header("차량 문구 예약", "관리자", { back: true }) +
      note("정한 시각이 되면 지도 위 달리는 차 아래에 나오고, 끝나면 저절로 사라져요. 저장한 뒤 다른 사람 화면에 퍼지기까지 5분쯤 걸려요.") +
      (form ? formHtml() : `<div class="list"><button class="row" ${act(() => open(null))}><b class="blue grow">+ 문구 예약하기</b></button></div>` + (err ? note(err) : "") +
        sectionHead("예약 목록") + (list == null ? (err ? "" : note("불러오는 중...")) : `<div class="list">${list.map((p) => row(p, true)).join("")}${NEW_YEAR_PHRASE.end > Date.now() ? row(NEW_YEAR_PHRASE, false) : ""}</div>`) +
        note("같은 시간에 여러 예약이 겹치면 늦게 시작한 것이 나와요. 직접 예약한 것이 새해 글보다 먼저예요."));
    if (!form) return;
    const bind = (sel, k, f) => { const el = root.querySelector(sel); if (el) el.oninput = () => { form[k] = el.value; f?.(); }; };
    bind("#ps", "start"); bind("#pe", "end"); bind("#pt", "text", () => { root.querySelector("#pc").textContent = count(); });
  }
  draw(); load();
  return () => { alive = false; };
}
