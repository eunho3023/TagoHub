// 즐겨찾기 관리: 종류별로 보기, 순서 바꾸기, 여러 개 지우기, 파일로 내보내기·가져오기, 연동 상태 (2026-12-22)
import { esc, busColor, subwayColor } from "./core.js";
import { act, header, icon, note, sectionHead } from "./ui.js";
import { go } from "./nav.js";
import { Favorites, FavOrder } from "./store.js";
import * as Account from "./account.js";
import * as Sync from "./sync.js";
import { policyOn } from "./newpolicy.js";
import { agoText } from "./databadge.js";
import { rowLine } from "./stations.js";

/** 연동 상태 한 줄 {on, title, text} (설정 화면과 같은 뜻) */
export function syncState(now = Date.now()) {
  if (!Account.current()) return { on: false, title: "연동 안 함", text: "이 브라우저에만 저장돼요. 로그인하면 폰 앱과 같게 맞출 수 있어요" };
  if (!Sync.enabled()) return { on: false, title: "연동 꺼짐", text: "이 브라우저에만 저장돼요. 설정에서 켤 수 있어요" + (policyOn(now) ? "" : ". 12월 31일부터는 로그인하면 저절로 연동돼요") };
  const s = Sync.status, last = Sync.lastAt(), when = last ? `마지막 연동 ${agoText(last, now)}` : "아직 맞춘 적이 없어요";
  if (s.error) return { on: true, bad: true, title: "연동하지 못했어요", text: `${s.error} · ${when}` };
  if (s.busy) return { on: true, title: "연동 중", text: when };
  return { on: true, title: "연동 켜짐", text: when + (s.auto ? " · 새 처리방침에 따라 저절로 켰어요. 설정에서 끌 수 있어요" : "") };
}

const TABS = [["all", "전체"], ["stop", "정류장"], ["station", "지하철·기차역"], ["route", "버스 노선"]];

export function favsScreen(root) {
  let alive = true, tab = "all", msg = "", asking = false, busy = false;
  const picked = new Set();
  const rows = () => [
    ...(tab === "all" || tab === "stop" ? Favorites.stops.items.map((s, i) => ({ k: "stop:" + s.id, kind: "stop", i, s })) : []),
    ...(tab === "all" || tab === "station" ? Favorites.stations.items.map((s, i) => ({ k: "station:" + s.id, kind: "station", i, s })) : []),
    ...(tab === "all" || tab === "route" ? Favorites.routes.items.map((r, i) => ({ k: "route:" + r.id, kind: "route", i, s: { ...r, name: r.no + "번" } })) : []),
  ];
  const listOf = (kind) => (kind === "stop" ? Favorites.stops : kind === "route" ? Favorites.routes : Favorites.stations);
  const move = (x, by) => {
    if (!listOf(x.kind).move(x.i, x.i + by)) return;
    if (x.kind === "stop") FavOrder.set(true);
    msg = "";
    draw();
    // 다시 그려도 같은 단추를 이어 누를 수 있게
    const row = root.querySelector(`[data-fk="${CSS.escape(x.k)}"]`);
    (row?.querySelector(by < 0 ? ".up:not(:disabled)" : ".down:not(:disabled)") || row?.querySelector(".mini:not(:disabled)"))?.focus({ preventScroll: true });
  };
  const removePicked = () => {
    const n = picked.size;
    Favorites.stops.remove((s) => picked.has("stop:" + s.id));
    Favorites.stations.remove((s) => picked.has("station:" + s.id));
    Favorites.routes.remove((r) => picked.has("route:" + r.id));
    picked.clear(); asking = false; msg = `${n}개를 지웠어요`;
    draw();
  };
  const save = async () => {
    try {
      const url = URL.createObjectURL(new Blob([await Sync.exportText()], { type: "application/json" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: "타볼까-즐겨찾기.json" });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      msg = "파일로 저장했어요. 집·회사 위치도 들어 있으니 다른 사람에게 보내지 마세요";
    } catch (e) { msg = "파일을 만들지 못했어요. 인터넷 연결을 확인해 주세요"; }
    if (alive) draw();
  };
  const load = async (file) => {
    if (!file || busy) return;
    busy = true; msg = "가져오는 중..."; draw();
    try {
      if (file.size > 1e6) throw new Error("bad");
      const r = await Sync.importText(await file.text());
      msg = (r.added ? `${r.added}개를 더했어요` : "새로 더할 것이 없어요") + (r.skipped ? ` · ${r.skipped}개는 넣지 못했어요 (웹에서 못 여는 것이거나 30개가 넘음)` : "");
    } catch (e) { msg = e.message === "bad" ? "타볼까 즐겨찾기 파일이 아니에요" : "가져오지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요"; }
    busy = false;
    if (alive) draw();
  };
  function draw() {
    if (!alive) return;
    const list = rows(), sy = syncState();
    for (const k of [...picked]) if (!list.some((x) => x.k === k)) picked.delete(k);
    root.innerHTML = header("즐겨찾기 관리", `정류장 ${Favorites.stops.items.length}개 · 역 ${Favorites.stations.items.length}개 · 노선 ${Favorites.routes.items.length}개`, { back: true }) +
      `<div class="list"><button class="row" ${act(() => go(Account.current() ? "settings" : "login"))}><span class="grow"><b class="${sy.bad ? "warnline" : ""}">${esc(sy.title)}</b><small>${esc(sy.text)}</small></span></button></div>` +
      `<div class="segs">${TABS.map(([k, l]) => `<button class="${tab === k ? "on" : ""}" ${act(() => { tab = k; asking = false; draw(); })}>${l}</button>`).join("")}</div>` +
      (msg ? `<p class="note" role="status">${esc(msg)}</p>` : "") +
      (list.length ? `<div class="favbar"><label><input type="checkbox" id="fall" ${picked.size === list.length ? "checked" : ""}> 모두 고르기</label><span class="grow"></span>${
        asking ? `<span>${picked.size}개를 지울까요?</span><button class="mini on" ${act(removePicked)}>지우기</button><button class="mini" ${act(() => { asking = false; draw(); })}>취소</button>`
          : `<button class="mini on" ${picked.size ? act(() => { asking = true; draw(); }) : "disabled"}>고른 것 지우기${picked.size ? ` (${picked.size})` : ""}</button>`}</div>` +
        `<div class="list">${list.map((x) => { const n = listOf(x.kind).items.length, st = x.kind === "station";
          return `<div class="row favrow" data-fk="${esc(x.k)}"><input type="checkbox" data-pick="${esc(x.k)}" aria-label="${esc(x.s.name)} 고르기" ${picked.has(x.k) ? "checked" : ""}>
          <span class="badge" style="background:${st ? subwayColor(rowLine(x.s)) : busColor(x.s.type)}">${icon(st ? "subway" : "bus", 16)}</span>
          <button class="grow plain" ${act(() => (st ? go("subway", x.s.id, { name: x.s.name, line: x.s.line }) : x.kind === "route" ? go("route", x.s.id, { city: x.s.city, no: x.s.no, type: x.s.type || "" }) : go("stop", x.s.id, { lat: x.s.lat, lng: x.s.lng })))}><b>${esc(x.s.name)}</b><small>${esc(st ? rowLine(x.s) : x.kind === "route" ? [x.s.start, x.s.end].filter(Boolean).join(" ↔ ") : x.s.no ? "정류장 번호 " + x.s.no : "정류장")}</small></button>
          <button class="mini up" aria-label="${esc(x.s.name)} 위로" ${x.i ? act(() => move(x, -1)) : "disabled"}>▲</button><button class="mini down" aria-label="${esc(x.s.name)} 아래로" ${x.i < n - 1 ? act(() => move(x, 1)) : "disabled"}>▼</button></div>`; }).join("")}</div>`
        : note("정류장·역·노선 화면의 ☆ 를 누르면 여기에 모여요.")) +
      ((tab === "all" || tab === "stop") && Favorites.stops.items.length > 1 ? sectionHead("홈에서 보이는 차례") + `<div class="segs">${[[true, "내가 정한 순서"], [false, "이 시간에 자주 보는 순서"]].map(([v, l]) =>
        `<button class="${FavOrder.on === v ? "on" : ""}" ${act(() => { FavOrder.set(v); draw(); })}>${l}</button>`).join("")}</div>` : "") +
      sectionHead("파일로 옮기기") + `<div class="list"><button class="row" ${act(save)}><span class="grow"><b>내보내기</b><small>즐겨찾기와 집·회사·학교를 파일로 저장해요</small></span></button>
        <button class="row" ${act(() => root.querySelector("#ffile")?.click())}><span class="grow"><b>가져오기</b><small>폰 앱이나 다른 브라우저에서 내보낸 파일을 더해요. 지금 있는 것은 그대로예요</small></span></button></div>
        <input type="file" id="ffile" accept=".json,application/json" hidden>` +
      note("순서는 기기마다 따로 정해요.");
    root.querySelectorAll("[data-pick]").forEach((c) => c.addEventListener("change", () => { if (c.checked) picked.add(c.dataset.pick); else picked.delete(c.dataset.pick); asking = false; draw(); root.querySelector(`[data-pick="${CSS.escape(c.dataset.pick)}"]`)?.focus({ preventScroll: true }); }));
    root.querySelector("#fall")?.addEventListener("change", (e) => { picked.clear(); if (e.target.checked) list.forEach((x) => picked.add(x.k)); asking = false; draw(); });
    root.querySelector("#ffile").addEventListener("change", (e) => load(e.target.files?.[0]));
  }
  draw();
  const offs = [Account.onChange(draw), Sync.onChange(draw)];
  return () => { alive = false; offs.forEach((f) => f()); };
}
