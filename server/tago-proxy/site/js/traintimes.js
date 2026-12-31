// 기차 역 시간표·열차 정차역·시간표 고치기 (사용자 요청 2026-12-10 "기차 시간표도 버스처럼 역 누르면 정차·출발 시간, 시간표 수정 가능하게").
// - #/trainstation/<역>?day=N : 그날 이 역에 서는 열차 (출발 순, 도착·출발 시각, 방면 = 종점)
// - #/traintrip/<번호>?day=N  : 열차 정차역 전체 (역을 누르면 그 역 시간표), "시간 고치기"로 고쳐 제안
//   고치기: 한 역 시각을 바꾸면 그 뒤 역들도 같은 만큼 함께 밀림 (끄기 가능). 관리자는 바로 저장, 그 밖은 제안 → 관리자가 승인
import { esc, seoulNow, addDays, isoDay, pad2 } from "./core.js";
import { act, header, note, sectionHead } from "./ui.js";
import { go } from "./nav.js";
import * as Edits from "./edits.js";
import { trainsNow, runsOn, trainDay, norm } from "./trips.js";
import { shiftStops } from "./timecalc.js";
import { trainDisplay, isExtra, IRREGULAR_KIND } from "./railtrains.js";
/** 시간표 파일의 역 이름(수서발 "S수서" 등) → 보이는 이름 */
const show = (n) => trainDisplay(String(n || ""));

const WEEK = "월화수목금토일";
const clock = (m) => (m == null ? "" : pad2(Math.floor(m / 60) % 24) + ":" + pad2(m % 60));
const dayInfo = (day) => { const t = addDays(seoulNow(), +day || 0); return { t, d: trainDay(t), label: `${t.m}.${t.d} (${WEEK[isoDay(t) - 1]})${!+day ? " · 오늘" : +day === 1 ? " · 내일" : ""}` }; };
const nowMin = () => { const t = seoulNow(); return t.h * 60 + t.mi; };
const dayBar = (day, set) => `<div class="seg">${[0, 1, 2].map((k) => `<button class="${+day === k ? "on" : ""}" ${act(() => set(k))}>${k === 0 ? "오늘" : k === 1 ? "내일" : "모레"}</button>`).join("")}</div>`;

/** 이 역에 서는 그날 열차 → [{x, i, arr, dep, dest, from}] (출발 순, 종착은 도착 시각으로) */
export function stationTrains(all, d, name) {
  const k = norm(name), seen = new Set(), out = [];
  for (const x of all) {
    if (x.kind === IRREGULAR_KIND || !runsOn(x.remark, d)) continue;   // 지난 기록에만 있는 열차는 뺌 (지도와 같음)
    const i = x.keys.indexOf(k);
    if (i < 0 || seen.has(x.no)) continue;
    seen.add(x.no);
    const s = x.stops[i], last = i === x.stops.length - 1, first = i === 0;
    out.push({ x, i, arr: first ? null : s[2], dep: last ? null : s[1], dest: x.stops[x.stops.length - 1][0], from: x.stops[0][0] });
  }
  return out.sort((a, b) => (a.dep ?? a.arr) - (b.dep ?? b.arr));
}

export function trainStation(root, p) {
  let alive = true, all = null, failed = false, day = +(p.day || 0);
  const name = p.id;
  const draw = () => {
    if (!alive) return;
    const { d, label } = dayInfo(day);
    let h = header(`${show(name)}역`, `기차 역 시간표 · ${label}`, { back: true }) + dayBar(day, (k) => { day = k; draw(); });
    if (!all) { root.innerHTML = h + note(failed ? "시간표를 받지 못했어요" : "불러오는 중..."); return; }
    const list = stationTrains(all, d, name), now = day ? -1 : nowMin();
    if (!list.length) { root.innerHTML = h + note("그날 이 역에 서는 열차가 시간표에 없어요."); return; }
    h += note(`${list.length}편 · 한국철도공사 운행 시간표${list.some((r) => r.x.fixed) ? " · ✎ 는 사람들이 고친 시간표" : ""}. 열차를 누르면 정차역 전체를 봐요.`);
    h += `<div class="list">${list.map((r) => `<button class="row ${now >= 0 && (r.dep ?? r.arr) < now ? "gone" : ""}" ${act(() => go("traintrip", r.x.no, { day }))}><span class="grow">` +
      `<b class="trip">${r.x.fixed ? "✎" : ""}${r.dep != null ? clock(r.dep) + " 출발" : clock(r.arr) + " 도착 (종착)"}</b>` +
      `<small>${r.dep != null ? `${esc(show(r.dest))} 방면` : `${esc(show(r.from))}에서 옴`}${r.arr != null && r.dep != null && r.arr !== r.dep ? ` · ${clock(r.arr)} 도착` : ""}${r.i === 0 ? " · 시발" : ""}</small></span>` +
      `<span class="right"><b class="sm">${esc([r.x.kind, r.x.no].filter(Boolean).join(" "))}</b>${isExtra(r.x.remark) ? "<small>임시열차</small>" : ""}</span></button>`).join("")}</div>`;
    root.innerHTML = h;
    if (now >= 0) root.querySelector(".row:not(.gone)")?.scrollIntoView({ block: "center" });
  };
  draw();
  trainsNow().then((a) => { all = a; draw(); }, () => { failed = true; draw(); });
  const off = Edits.onChange(() => trainsNow().then((a) => { all = a; draw(); }));
  return () => { alive = false; off(); };
}

/** "HH:MM" (자정 넘으면 앞 역보다 작아짐) → 분, 앞 시각(prev)보다 작으면 하루를 더함 */
const toMin = (s, prev) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
  if (!m) return null;
  let v = +m[1] * 60 + +m[2];
  while (prev != null && v < prev - 720) v += 1440;
  return v;
};

export function trainTrip(root, p) {
  let alive = true, all = null, failed = false, day = +(p.day || 0), editRows = null, follow = true, msg = "", busy = false, noteText = "";
  const no = String(p.id);
  const pick = () => {
    const { d } = dayInfo(day);
    const runs = all.filter((x) => x.no === no);
    return runs.find((x) => runsOn(x.remark, d)) || runs[0] || null;
  };
  const send = async (x) => {
    if (busy) return;
    noteText = root.querySelector("#fixnote")?.value || "";
    const payload = editRows.map(([n, a, d], k) => [n, k === 0 ? null : a, k === editRows.length - 1 ? null : d]);
    busy = true; msg = "보내는 중..."; draw();
    try {
      if (Edits.isAdmin()) { await Edits.save("train", no, payload); editRows = null; msg = "고쳤어요. 모두에게 바로 보여요."; all = await trainsNow(); }
      else { await Edits.suggestTime("train", no, payload, noteText); editRows = null; msg = "보냈어요. 관리자가 확인하면 모두에게 반영돼요."; }
    } catch (e) { msg = e.message; }
    busy = false; draw();
  };
  const draw = () => {
    if (!alive) return;
    const { d, label } = dayInfo(day);
    if (!all) { root.innerHTML = header(`열차 ${no}`, "정차역", { back: true }) + note(failed ? "시간표를 받지 못했어요" : "불러오는 중..."); return; }
    const x = pick();
    if (!x) { root.innerHTML = header(`열차 ${no}`, "정차역", { back: true }) + note("이 열차는 시간표 파일에 정차역 정보가 없어요 (국토교통부 목록에만 있는 열차)."); return; }
    const runsToday = runsOn(x.remark, d);
    let h = header(`${[x.kind, x.no].filter(Boolean).join(" ")} · ${show(x.stops[x.stops.length - 1][0])}행`, `정차역 · ${label}`, { back: true }) + dayBar(day, (k) => { day = k; draw(); });
    if (!runsToday) h += note(`이 열차는 ${label.split(" ")[0]} 운행 시간표에 없어요. 다른 날 시간표를 보여 드려요.`);
    if (isExtra(x.remark)) h += note("정해진 날에만 다니는 임시열차예요.");
    if (x.fixed) h += note("✎ 사람들이 고친 시간표예요.");
    if (!editRows) {
      const now = day ? -1 : nowMin();
      h += `<div class="list">${x.stops.map(([n, dep, arr], k) => {
        const last = k === x.stops.length - 1;
        const t = k === 0 ? `${clock(dep)} 출발` : last ? `${clock(arr)} 도착` : arr !== dep ? `${clock(arr)} 도착 · ${clock(dep)} 출발` : `${clock(dep)} 정차`;
        return `<button class="row ${now >= 0 && (last ? arr : dep) < now ? "gone" : ""}" ${act(() => go("trainstation", n, { day }))}><span class="grow"><b>${esc(show(n))}</b><small>${t}</small></span><small class="muted">역 시간표 ›</small></button>`;
      }).join("")}</div>`;
      h += `<button class="link pad" ${act(() => { editRows = x.stops.map(([n, dep, arr], k) => [n, k === 0 ? null : arr, k === x.stops.length - 1 ? null : dep]); msg = ""; draw(); })}>✎ 시간 고치기</button>` + (msg ? note(msg) : "");
      root.innerHTML = h;
      return;
    }
    // 고치기: 역마다 도착·출발 칸 (time), 바꾸면 뒤 역도 같은 만큼
    h += sectionHead("시간 고치기") + note(`한 역 시각을 바꾸면 ${follow ? "그 뒤 역들도 같은 만큼 함께 바뀌어요." : "그 칸만 바뀌어요."} ${Edits.isAdmin() ? "" : "보내면 관리자가 확인한 뒤 모두에게 반영돼요."}`) +
      `<label class="flexrow"><input type="checkbox" id="follow" ${follow ? "checked" : ""}> 뒤 역도 함께 밀기</label>` +
      `<div class="list">${editRows.map(([n, a, dd], k) => `<div class="row"><span class="grow"><b>${esc(show(n))}</b></span>` +
        `${a != null ? `<label class="tin"><small>도착</small><input type="time" data-k="${k}" data-w="1" value="${clock(a)}"></label>` : ""}` +
        `${dd != null ? `<label class="tin"><small>출발</small><input type="time" data-k="${k}" data-w="2" value="${clock(dd)}"></label>` : ""}</div>`).join("")}</div>` +
      `<input id="fixnote" type="text" maxlength="300" placeholder="고친 까닭 (예: 코레일 시간표 12월 개정)" value="${esc(noteText)}">` +
      `<div class="flexrow"><button class="btn" ${act(() => send(x))}>${Edits.isAdmin() ? "바로 고치기 (관리자)" : "고치기 제안 보내기"}</button><button class="link" ${act(() => { editRows = null; msg = ""; draw(); })}>취소</button></div>` + (msg ? note(msg) : "");
    root.innerHTML = h;
    root.querySelector("#follow").onchange = (e) => { follow = e.target.checked; noteText = root.querySelector("#fixnote").value; draw(); };
    for (const inp of root.querySelectorAll("input[type=time]")) inp.onchange = () => {
      const k = +inp.dataset.k, w = +inp.dataset.w;
      const prev = editRows[k][w] ?? (w === 2 ? editRows[k][1] : k > 0 ? editRows[k - 1][2] ?? editRows[k - 1][1] : null);
      const v = toMin(inp.value, prev);
      if (v == null) return;
      noteText = root.querySelector("#fixnote").value;
      editRows = shiftStops(editRows, k, w, v, follow);
      draw();
    };
  };
  draw();
  trainsNow().then((a) => { all = a; draw(); }, () => { failed = true; draw(); });
  const off = Edits.onChange(() => { if (!editRows) trainsNow().then((a) => { all = a; draw(); }); });
  return () => { alive = false; off(); };
}
