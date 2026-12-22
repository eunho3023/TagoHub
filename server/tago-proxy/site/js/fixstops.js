// 지도 고치기 (관리자) — 고치기는 이 화면 하나 (2026-11-30 사용자 요청: 노선 화면의 "노선 모양 고치기"와 설정의 지도 고치기를 합침).
// 정류장 모드: 화면 안 정류장을 모두 띄우고, 점을 누른 뒤 새 자리를 누르면 옮김(모아서 한 번에 저장), 같은 자리 정류장 묶기·떼기.
// 노선 모드: 고른 정류장에 서는 버스(또는 노선 화면에서 들어온 노선)의 선 모양 — 점 옮기기·넣기·지우기, 정류장에 붙이기.
// 저장하면 웹·폰 앱 모두에 보임 (서버 /w/edits).
// #/fixstops/<정류장 id>?lat=&lng=   정류장 모드 (좌표를 주면 그 자리로)
// #/fixstops?route=<노선 id>&city=&no=   노선 모드로 바로 (예전 #/fix/<노선 id>?kind=bus 도 여기로)
import { esc, busColor } from "./core.js";
import { act, header, note } from "./ui.js";
import { MapView } from "./map.js";
import * as B from "./busdata.js";
import * as E from "./edits.js";
import { applySegFixes, despike } from "./roadline.js";

const MIN_ZOOM = 15;
/** 노선 모드: 한 화면에 그리는 선 위 점 최대 수, 점 줄이기 기준(m) (앱 EDIT_TOL_M 과 같음) */
const MAX_DOTS = 700, TOL_M = 2;
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;

export function fixStopsScreen(root, p, ctx) {
  if (!E.isAdmin()) { root.innerHTML = header("지도 고치기", null, { back: true }) + note("지도 고치기는 개발자만 할 수 있어요. 설정에서 개발자 아이디로 로그인하거나 관리자 키를 넣어 주세요."); return () => {}; }
  let alive = true, stops = [], sel = null, busy = false, msg = "", routes = null, timer = null, preset = false;
  /** 같은 자리 정류장 묶기: 고른 정류장과 한 점으로 묶인 것, 묶기 중이면 함께 묶을 정류장 */
  let mates = [], joining = false;
  const joinPick = new Map();
  /** 정류장 id → {orig:[위도,경도], to:[위도,경도], name} (아직 저장 안 함) */
  const moves = new Map();
  /** 노선 모드: {id, city, no, color, stops, orig, pts, sel, hasEdit} (null 이면 정류장 모드) */
  let rt = null;
  root.innerHTML = header("지도 고치기", "정류장 위치·묶기·노선 모양", { back: true }) + `<div class="map-slot full"></div><div id="fixbar"></div>`;
  ctx.useMap(root.querySelector(".map-slot"));
  if (p.lat) MapView.view(+p.lat, +p.lng, 17);

  const posOf = (s) => moves.get(s.id)?.to || [s.lat, s.lng];
  // 어느 방면인지 (지나는 노선의 다음 정류장, 같은 이름의 길 건너 정류장을 가려 고치게): 고른 정류장 + 확대하면 화면 가운데 가까운 정류장들
  const toward = new Map();   // 정류장 id → "○○" · null(모름) · undefined(받는 중)
  const buses = new Map();    // 정류장 id → 서는 버스 [{id, no, start, end}] (같은 자리 정류장 것까지, 정류장 화면과 같은 목록)
  const TOWARD_ZOOM = 17, TOWARD_MAX = 25;
  function wantToward(s) {
    if (toward.has(s.id)) return;
    toward.set(s.id, undefined);
    B.stopRoutes(s).then((rs) => { buses.set(s.id, rs || []); if (alive && sel === s) drawBar(); return B.towardOf(s, rs); })
      .catch(() => { if (!buses.has(s.id)) buses.set(s.id, []); return null; })
      .then((t) => { toward.set(s.id, t || null); if (alive) drawAll(); });
  }
  const towardText = (s) => { const t = toward.get(s.id); return t ? t + " 방면" : ""; };
  /** 노선 모드: 선 위의 점에 붙지 않은 정류장 */
  const looseStops = () => rt.stops.filter((st, i) => st.lat != null && !rt.at.has(i) && !rt.pts.some((q) => same(q, [st.lat, st.lng])));
  /** 자동·저장된 선에 정류장 점을 넣어 고칠 점으로 (정류장 순번 → 선 위의 점은 rt.at) */
  const withStops = (line) => E.passStops(line, rt.stops, 80, rt.at);
  const drawRoute = () => {
    MapView.lines([{ pts: rt.pts, color: rt.color, width: 5 }]);
    const b = MapView.bounds();
    const inView = b ? rt.pts.map((q, i) => [q, i]).filter(([q]) => q[0] >= b.s && q[0] <= b.n && q[1] >= b.w && q[1] <= b.e) : [];
    const dots = [];
    // 선에 아직 안 붙은 정류장만 회색 (누르면 그 자리에 선을 붙임). 길가에 찍힌 정류장은 선 위의 점에 붙어 있음 (rt.at):
    // 예전엔 정류장 좌표와 선 위 점이 같은 자리여야만 붙은 것으로 봐서, 선 바로 옆 정류장이 모두 회색으로 남았음 (2026-12-22)
    const loose = new Set(looseStops()), onStops = new Set(rt.at.values());
    const stopsIn = b ? rt.stops.filter((st) => st.lat != null && st.lat >= b.s && st.lat <= b.n && st.lng >= b.w && st.lng <= b.e && loose.has(st)) : [];
    if (MapView.zoom() >= 14 || stopsIn.length <= 120) stopsIn.forEach((st) => dots.push({ id: "s:" + rt.stops.indexOf(st), lat: st.lat, lng: st.lng, color: "#9aa3b2", ring: "#fff", r: 6 }));
    // 선 위 점: 정류장 자리 점은 노선 색으로 크게, 고른 점은 빨강
    const isStop = (q) => onStops.has(q) || rt.stops.some((st) => st.lat != null && same(q, [st.lat, st.lng]));
    if (inView.length <= MAX_DOTS) for (const [q, i] of inView) {
      const st = isStop(q);
      dots.push({ id: "v:" + i, lat: q[0], lng: q[1], color: i === rt.sel ? "#D7262E" : st ? rt.color : "#fff", ring: i === rt.sel ? "#fff" : st ? "#fff" : rt.color, r: i === rt.sel ? 8 : st ? 7 : 5 });
    }
    MapView.dots(dots, (d) => {
      if (d.id.startsWith("s:")) { const st = rt.stops[+d.id.slice(2)]; if (st) routeTap([st.lat, st.lng], true); return; }
      if (!d.id.startsWith("v:")) return;
      const i = +d.id.slice(2); rt.sel = rt.sel === i ? -1 : i; drawAll();
    });
  };
  const drawMap = () => {
    if (!alive) return;
    if (rt) { if (rt.pts) drawRoute(); return; }
    const lines = [], dots = [];
    for (const [, m] of moves) lines.push({ pts: [m.orig, m.to], color: "#9aa3b2", width: 2, dash: true });
    for (const s of stops) {
      const at = posOf(s), on = sel && sel.id === s.id, moved = moves.has(s.id), pick = joinPick.has(s.id);
      const tw = towardText(s), near = MapView.zoom() >= TOWARD_ZOOM;
      dots.push({ id: s.id, lat: at[0], lng: at[1], color: on ? "#D7262E" : pick ? "#16A34A" : moved ? "#E08A00" : "#2F7CF6", ring: "#fff", r: on || pick ? 11 : 8, bus: true,
        label: on || pick ? s.name + (tw ? " · " + tw : "") : near && tw ? "→ " + toward.get(s.id) : null, labelUp: on || pick, labelPass: true });
    }
    MapView.lines(lines);
    MapView.dots(dots, (d) => {
      const s = stops.find((x) => x.id === d.id);
      if (!s) return;
      if (joining) {
        // 묶기 중: 누른 정류장을 함께 묶을 목록에 넣고 빼기
        if (sel && s.id !== sel.id) { if (joinPick.has(s.id)) joinPick.delete(s.id); else joinPick.set(s.id, s); }
        msg = ""; drawAll();
        return;
      }
      sel = sel && sel.id === s.id ? null : s; routes = null; msg = ""; mates = [];
      if (sel) wantToward(sel);
      drawAll();
      if (sel) { loadRoutes(sel); loadMates(sel); }
    });
  };
  async function loadMates(s) {
    const m = await B.spotMates(s).catch(() => []);
    if (!alive || sel !== s) return;
    mates = m;
    drawBar();
  }
  async function loadRoutes(s) {
    const sums = await B.routeSums(s.routes || []).catch(() => ({}));
    if (!alive || sel !== s) return;
    routes = (s.routes || []).map((id) => ({ id, no: sums[id]?.no || id })).sort((a, b) => String(a.no).localeCompare(String(b.no), "ko", { numeric: true })).slice(0, 30);
    drawBar();
  }
  const drawBar = () => {
    if (!alive) return;
    const box = root.querySelector("#fixbar");
    if (!box) return;
    if (rt) {
      box.innerHTML = !rt.pts ? note(rt.err || "노선 정보를 받는 중...") + `<div class="toolrow"><button class="link" ${act(() => closeRoute())}>← 정류장 고치기로</button></div>` :
        note(`「${rt.no}」 노선 모양 고치기 · 정차하는 정류장은 처음부터 선 위의 점(노선 색)이에요. 점을 누르고 → 옮길 곳을 누르면 옮겨지고, 점을 고르지 않고 선 가까이를 누르면 점이 새로 생겨요. 회색 점은 선에서 멀어 아직 안 붙은 정류장이에요. 누르면 선이 정류장까지 이어져요.`) +
        (msg ? `<p class="note"><b>${esc(msg)}</b></p>` : "") +
        mapPick() + `<div class="toolrow">
          <button class="link" ${act(() => closeRoute())}>← 정류장 고치기로</button>
          ${rt.sel >= 0 ? `<button class="link" ${act(() => { if (rt.pts.length > 2) { const [q] = rt.pts.splice(rt.sel, 1); for (const [i, v] of rt.at) if (v === q) rt.at.delete(i); rt.sel = -1; drawAll(); } })}>고른 점 지우기</button>` : ""}
          <button class="link" ${act(() => { rt.pts = withStops(E.simplify(rt.orig, TOL_M)); rt.sel = -1; msg = "자동으로 만든 모양으로 돌렸어요 (저장해야 반영돼요)"; drawAll(); })}>처음 모양으로</button>
          ${rt.hasEdit ? `<button class="link" ${act(() => resetRoute())}>고친 모양 지우기</button>` : ""}
          <span class="grow"></span>
          <button class="btn" ${act(() => saveRoute())} ${busy ? "disabled" : ""}>${busy ? "저장 중..." : "노선 모양 저장"}</button>
        </div>`;
      return;
    }
    const zoomOk = MapView.zoom() >= MIN_ZOOM;
    if (joining && sel) {
      let j = note(`「${sel.name}」과(와) 한 정류장으로 묶을 정류장 점을 누르세요 (다시 누르면 빠져요).`);
      if (joinPick.size) j += `<p class="note">${[...joinPick.values()].map((s) => esc(s.name + (s.no ? " " + s.no : ""))).join(" · ")}</p>`;
      if (msg) j += `<p class="note"><b>${esc(msg)}</b></p>`;
      j += `<div class="toolrow"><span class="grow"></span>
        <button class="link" ${act(() => { joining = false; joinPick.clear(); drawAll(); })}>취소</button>
        <button class="btn" ${act(() => saveJoin())} ${busy || !joinPick.size ? "disabled" : ""}>${busy ? "저장 중..." : `묶기 저장 (${joinPick.size}곳)`}</button></div>`;
      box.innerHTML = j;
      return;
    }
    let h = note(!zoomOk ? "지도를 더 확대하면 정류장이 모두 보여요." : sel ? `「${sel.name}」${toward.get(sel.id) ? ` (${toward.get(sel.id)} 방면)` : toward.has(sel.id) && toward.get(sel.id) === undefined ? " (방면 찾는 중)" : ""} 고름 → 지도에서 새 위치를 누르면 옮겨져요.` : "정류장 점을 누르고 → 지도에서 새 위치를 누르면 옮겨져요. 여러 곳을 옮긴 뒤 한 번에 저장해요.");
    if (msg) h += `<p class="note"><b>${esc(msg)}</b></p>`;
    if (sel) {
      const manual = E.groupFix(sel.id);
      if (mates.length) h += `<p class="note">같이 묶인 정류장: ${mates.map((s) => esc(s.name + (s.no ? " " + s.no : ""))).join(" · ")}</p>`;
      h += `<div class="toolrow">
        <button class="link" ${act(() => { joining = true; joinPick.clear(); msg = ""; drawAll(); })}>다른 정류장과 묶기</button>
        ${mates.length && !(manual && !manual.length) ? `<button class="link" ${act(() => saveGroup(sel.id, [], `「${sel.name}」을(를) 따로 떼었어요.`))}>따로 떼기</button>` : ""}
        ${manual || E.groupListedBy(sel.id).length ? `<button class="link" ${act(() => saveGroup(sel.id, null, "손으로 고친 묶음을 지웠어요. 자동 규칙대로 보여요."))}>손으로 묶은 것 지우기</button>` : ""}</div>`;
      const fixed = E.stopFix(sel.id);
      h += `<div class="toolrow">
        ${moves.has(sel.id) ? `<button class="link" ${act(() => { moves.delete(sel.id); drawAll(); })}>이 정류장 되돌리기</button>` : ""}
        ${fixed ? `<button class="link" ${act(() => resetStop(sel))}>고친 위치 지우기 (원래 자료로)</button>` : ""}
        <button class="link" ${act(() => { sel = null; routes = null; drawAll(); })}>고르기 취소</button></div>`;
      // 이 정류장에 서는 버스 (누르면 그 노선 모양 고치기)
      const got = buses.get(sel.id);
      const list = (got && got.length ? got : routes || []).slice().sort((a, b) => String(a.no).localeCompare(String(b.no), "ko", { numeric: true }));
      if (list.length) h += `<p class="note">이 정류장에 서는 버스 ${list.length}개 · 누르면 노선 모양 고치기 · 옆으로 밀어서 더 보기</p><div class="toolrow chiprow">${list.map((r) => `<button class="link" title="${esc([r.start, r.end].filter(Boolean).join(" → "))}" ${act(() => openRoute(r.id, r.city || sel.city, r.no))}>${esc(r.no)}</button>`).join("")}</div>`;
      else h += `<p class="note">${got || routes ? "서는 버스 정보가 없어요." : "서는 버스 찾는 중..."}</p>`;
    }
    h += `<div class="toolrow"><span class="grow muted">${moves.size ? `${moves.size}곳 옮김 (저장 전)` : ""}</span>
      ${moves.size ? `<button class="link" ${act(() => { moves.clear(); sel = null; drawAll(); })}>모두 취소</button>` : ""}
      <button class="btn" ${act(() => saveAll())} ${busy || !moves.size ? "disabled" : ""}>${busy ? "저장 중..." : "저장"}</button></div>`;
    box.innerHTML = mapPick() + h;
  };
  const drawAll = () => { drawMap(); drawBar(); };
  /** 지도 고르기 (카카오 · 브이월드): 바꾸면 페이지를 다시 읽으므로 저장 안 한 것이 있으면 먼저 물음, 보던 자리·노선은 주소로 이어 감 */
  const mapPick = () => {
    const cur = MapView.engine() === "kakao" ? "kakao" : "vworld";
    const pick = (v) => {
      // 이미 그 지도로 보이면 고른 것만 기억 (카카오를 못 불러 브이월드로 보이는데 브이월드를 누른 경우)
      if (v === cur) { if (MapView.editMap() !== v) { MapView.setEditMap(v, null, false); drawBar(); } return; }
      if ((moves.size || (rt && rt.pts && JSON.stringify(rt.pts) !== rt.saved)) && !confirm("지도를 바꾸면 저장하지 않은 고침이 없어져요. 바꿀까요?")) return;
      const c = MapView.center();
      const back = rt ? `#/fixstops?route=${encodeURIComponent(rt.id)}&city=${encodeURIComponent(rt.city || "")}&no=${encodeURIComponent(rt.no || "")}`
        : c ? `#/fixstops${sel ? "/" + encodeURIComponent(sel.id) : ""}?lat=${c[0].toFixed(6)}&lng=${c[1].toFixed(6)}` : null;
      MapView.setEditMap(v, back);
    };
    const nw = 'style="white-space:nowrap"';
    return `<div class="toolrow"><span class="muted" ${nw}>지도</span>
      <button class="${cur === "kakao" ? "btn" : "link"}" ${nw} ${act(() => pick("kakao"))}>카카오</button>
      <button class="${cur === "vworld" ? "btn" : "link"}" ${nw} ${act(() => pick("vworld"))}>브이월드</button></div>` +
      (MapView.editMap() === "kakao" && cur !== "kakao" ? `<p class="note">카카오 지도를 불러오지 못해 브이월드로 보여요.</p>` : "");
  };

  /** 노선 모드로: 노선 정류장·자동 모양(지도에 보이는 선과 같게)·저장된 고친 모양을 받아 선 위 점으로 */
  async function openRoute(id, city, no) {
    rt = { id, city, no: no || "노선", color: "#2563eb", stops: [], orig: [], pts: null, at: new Map(), sel: -1, hasEdit: false };
    const mine = rt;
    msg = ""; drawAll();
    const all = await E.ready(true);
    const r = await B.route(id, city).catch(() => null);
    if (!alive || rt !== mine) return;
    if (!r) { rt.err = "노선 정보를 받지 못했어요"; drawBar(); return; }
    rt.stops = r.stops; rt.color = busColor(r.type); rt.no = r.no !== "노선" ? r.no : no || "노선"; rt.id = r.id;
    const auto = await B.shape(r.id, city || r.city, r.stops, rt.no, { noEdit: true });
    if (!alive || rt !== mine) return;
    // 지도에 보이는 선과 같게: 정류장 사이 길 고치기(회차 길 등)를 끼우고 골목 들르기를 뺀 선에서 시작 (roadline.js)
    const stopInfo = r.stops.filter((st) => st.lat != null).map((st) => [st.lat, st.lng, st.name, st.id]);
    rt.orig = auto && auto.length >= 2 ? despike(applySegFixes(auto, stopInfo), stopInfo) : r.stops.filter((st) => st.lat != null).map((st) => [st.lat, st.lng]);
    const fix = all.bus[r.id] || all.bus[B.legacyId(r.id)];
    rt.hasEdit = !!fix;
    rt.pts = withStops(fix ? B.decodePolyline(String(fix), 5) : E.simplify(rt.orig, TOL_M));
    rt.saved = JSON.stringify(rt.pts);
    if (rt.pts.length) MapView.fit(rt.pts);
    drawAll();
  }
  function closeRoute() { rt = null; msg = ""; load(); drawAll(); }
  /** 노선 모드: 누른 곳에 점 옮기기·넣기. 정류장 가까이(손가락 크기)면 정류장 자리에 딱 붙임 */
  function routeTap(ll, onStop = false) {
    if (!ll || busy || !rt || !rt.pts) return;
    const b = MapView.bounds();
    const finger = b ? Math.max(2, Math.min(60, E.dist([b.s, b.w], [b.s, b.e]) * 0.02)) : 10;
    const snap = onStop ? ll : E.nearestStop(looseStops(), ll, finger);   // 이미 붙은 정류장은 선 위 점으로 보이므로 원래 자리로 끌어당기지 않음
    const q = snap || ll;
    if (rt.sel >= 0) { const was = rt.pts[rt.sel]; for (const [i, v] of rt.at) if (v === was) rt.at.set(i, q); rt.pts[rt.sel] = q; rt.sel = -1; }
    else E.insertNear(rt.pts, q, snap ? 600 : 80);   // 정류장은 선에서 좀 떨어져 있어도 가까운 구간 사이에 넣음
    msg = snap ? "정류장에 연결했어요" : ""; drawAll();
  }
  async function saveRoute() {
    if (busy || !rt || !rt.pts || rt.pts.length < 2) return;
    busy = true; msg = ""; drawBar();
    try { await E.save("bus", rt.id, rt.pts.map((q) => [+q[0].toFixed(5), +q[1].toFixed(5)])); rt.hasEdit = true; rt.saved = JSON.stringify(rt.pts); msg = "노선 모양을 저장했어요. 웹과 폰 앱에서 모두 이 모양으로 보여요."; }
    catch (e) { msg = e.message || "저장하지 못했어요"; }
    busy = false; drawBar();
  }
  async function resetRoute() {
    if (busy || !rt) return;
    busy = true; drawBar();
    try { await E.save("bus", rt.id, null); rt.hasEdit = false; rt.pts = withStops(E.simplify(rt.orig, TOL_M)); rt.sel = -1; msg = "고친 모양을 지웠어요. 원래 자료로 보여요."; }
    catch (e) { msg = e.message || "지우지 못했어요"; }
    busy = false; drawAll();
  }

  async function saveAll() {
    if (busy || !moves.size) return;
    busy = true; msg = ""; drawBar();
    let done = 0;
    try {
      for (const [id, m] of [...moves]) {
        await E.save("stop", id, [+m.to[0].toFixed(6), +m.to[1].toFixed(6)]);
        moves.delete(id); done++;
      }
      msg = `${done}곳 저장했어요. 웹과 폰 앱에서 모두 새 위치로 보여요.`;
    } catch (e) { msg = (done ? `${done}곳 저장, ` : "") + (e.message || "저장하지 못했어요"); }
    busy = false; sel = null; load(); drawAll();
  }
  async function saveJoin() {
    if (!sel || !joinPick.size) return;
    const ids = [...new Set([...(E.groupFix(sel.id) || []), ...joinPick.keys()])].slice(0, 8);
    await saveGroup(sel.id, ids, `「${sel.name}」과(와) ${joinPick.size}곳을 한 정류장으로 묶었어요.`);
  }
  /** 같은 자리 정류장 묶음 저장 (ids: 함께 묶을 정류장, [] 는 따로 떼기, null 은 지우기) */
  async function saveGroup(id, ids, ok) {
    if (busy) return;
    busy = true; msg = ""; drawBar();
    try {
      await E.save("group", id, ids);
      // 따로 떼기·지우기: 다른 정류장 기록에 이 정류장을 묶어 둔 것도 지움 (그쪽 목록이 비면 지우기, 빈 목록은 "따로 떼기"라는 뜻이라). 앱과 같음
      if (!ids || !ids.length) for (const o of E.groupListedBy(id)) { const rest = E.groupFix(o).filter((x) => B.legacyId(String(x)) !== B.legacyId(id)); await E.save("group", o, rest.length ? rest : null); }
      msg = ok; sel = null; mates = []; joining = false; joinPick.clear();
    }
    catch (e) { msg = e.message || "저장하지 못했어요"; }
    busy = false; load(); drawAll();
  }
  async function resetStop(s) {
    if (busy) return;
    busy = true; drawBar();
    try { await E.save("stop", s.id, null); moves.delete(s.id); msg = "고친 위치를 지웠어요. 원래 자료 위치로 보여요."; sel = null; }
    catch (e) { msg = e.message || "지우지 못했어요"; }
    busy = false; load(); drawAll();
  }
  /** 화면 안 정류장 다시 읽기 (고친 위치가 들어간 자료 조각) */
  function load() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const b = MapView.bounds();
      if (!b || !alive) return;
      if (rt) { drawMap(); return; }   // 노선 모드는 노선 정류장만
      await E.ready();
      const got = MapView.zoom() < MIN_ZOOM ? [] : await B.stopsIn(b.s, b.w, b.n, b.e, 1500).catch(() => stops);
      if (!alive) return;
      // 정류장 화면에서 왔으면 그 정류장을 골라 둠 (처음 한 번)
      if (p.id && !preset) { preset = true; sel = got.find((x) => x.id === p.id || B.legacyId(x.id) === B.legacyId(p.id)) || null; if (sel) { loadRoutes(sel); loadMates(sel); } }
      // 고른 정류장은 화면 밖으로 나가도 남김
      stops = sel && !got.some((x) => x.id === sel.id) ? [...got, sel] : got;
      // 확대하면 화면 가운데에 가까운 정류장부터 방면을 구해 이름표로 (→ ○○)
      if (MapView.zoom() >= TOWARD_ZOOM) {
        const c = MapView.bounds(), cla = (c.s + c.n) / 2, clo = (c.w + c.e) / 2;
        [...stops].sort((a, b) => Math.hypot(a.lat - cla, a.lng - clo) - Math.hypot(b.lat - cla, b.lng - clo)).slice(0, TOWARD_MAX).forEach(wantToward);
      }
      drawAll();
    }, 250);
  }
  MapView.onTap((ll) => {
    if (rt) { routeTap(ll); return; }
    if (!ll || busy || !sel || joining) return;
    const orig = moves.get(sel.id)?.orig || [sel.lat, sel.lng];
    moves.set(sel.id, { orig, to: ll, name: sel.name });
    msg = `「${sel.name}」을(를) 옮겼어요 (저장을 눌러야 반영돼요)`;
    sel = null; routes = null;
    drawAll();
  });
  const offIdle = MapView.onIdle(load);
  const offEdit = E.onChange(load);
  MapView.ready.then(() => { if (p.route) openRoute(p.route, p.city, p.no); else load(); });
  drawBar();
  return () => { alive = false; clearTimeout(timer); offIdle(); offEdit(); MapView.onTap(null); };
}
