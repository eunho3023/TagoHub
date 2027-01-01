// 버스 화면: 정류장 찾기, 정류장(실시간 도착), 노선(지도·버스 위치·정류장 목록), 지도 탭.
import { dataBadge, liveKind, dataTime, vehicleNote } from "./databadge.js";
import { esc, busColor, naturalCompare, isoDay, scheduleDay, meters, distText, seoulNow, livePoll, onReturn, tryLater } from "./core.js";
import { act, header, note, sectionHead, bindInput, icon, skeleton, rollText, staggerIn, STAR } from "./ui.js";
import { go, isWide } from "./nav.js";
import { busCar } from "./vehicle3d.js";
import { MapView } from "./map.js";
import { Favorites, Recent, Usage } from "./store.js";
import * as B from "./busdata.js";
import { searchSpot } from "./searchbase.js";
import * as Edits from "./edits.js";
import { parseTimes, dayKey, busFixPayload } from "./timecalc.js";
import { tidyRoad, removeKnots } from "./roadline.js";
import * as Ahead from "./busahead.js";
import { MAX_SIDE_M, twoWayMask, offsetRight, shiftRight } from "./sideline.js";
import { trafficLayer } from "./topis.js";
import { liveTracker, lineOf, STOP_GAP_M, WIN_PAD_M, GPS_LEAD_S, project as projectOn, noseAt } from "./klidlive.js";
export { offsetRight };

// 버스 위치는 15초마다 (사용자 요청 2026-11-25: 5초일 때 TAGO 버스 위치 하루 한도가 아침에 바닥남). 그 사이는 늦은 만큼 앞으로 움직여 그리고, 새로고침 단추로 바로
const REFRESH_MS = 15000, BUS_POS_MS = 15000;
/** 못 받아서 다시 묻는 동안(livePoll) 받은 지 이만큼 안 된 자료는 그대로 보여 줌 */
const KEEP_LIVE_MS = 120000;
const fresh = (x) => x?.state === "ok" && Date.now() - x.at < KEEP_LIVE_MS;
/** 처음 열 때 지역 도착(전주시 등)을 이만큼 기다리고, 안 오면 TAGO 를 먼저 보여 줌 */
const QUICK_LOCAL_MS = 3000;
const stopParams = (s) => ({ lat: s.lat, lng: s.lng });
/** 화면 사이에 정류장 정보를 넘김 (주소에는 id·좌표만) */
const known = new Map();
export const remember = (s) => { known.set(s.id, s); return s; };

function stopLine(s, sub) {
  remember(s);
  return `<button class="row" ${act(() => go("stop", s.id, stopParams(s)))}>
    <span class="stopmark"></span>
    <span class="grow"><b>${esc(s.also || s.name)}</b><small>${esc(sub ?? (s.no ? "정류장 번호 " + s.no : ""))}</small></span>
  </button>`;
}

// ── 정류장 찾기 (대중교통 → 버스) ──
const search = { q: "", result: [] };
export function busSearch(root, chipsHtml) {
  root.innerHTML = header("타볼까", "버스 정류장 실시간 도착", { action: { label: "지도", run: () => go("map") } }) + chipsHtml +
    `<div class="searchbox"><input id="q" type="search" placeholder="정류장 이름·번호, 노선 번호" value="${esc(search.q)}" autocomplete="off"></div><div id="out"></div>`;
  const out = root.querySelector("#out");
  let seq = 0;
  const draw = async () => {
    const q = search.q.trim();
    if (!q) {
      const fav = Favorites.stops.items, rec = Recent.stops.items;
      out.innerHTML = note("정류장 이름·번호나 노선 번호를 입력해 주세요") +
        (fav.length ? sectionHead("즐겨찾기") + `<div class="list">${fav.map((s) => stopLine(s)).join("")}</div>` : "") +
        (rec.length ? sectionHead("최근 본 정류장", () => { Recent.stops.clear(); draw(); }) + `<div class="list">${rec.map((s) => stopLine(s)).join("")}</div>` : "");
      return;
    }
    const my = ++seq;
    out.innerHTML = note("찾는 중...");
    // 숫자가 든 검색어는 노선 번호·정류장 번호로도 (사용자 요청 2026-12-07)
    const [named, routes, byNo] = await Promise.all([
      B.searchStops(q).catch(() => null), B.searchRoutes(q, 30, searchSpot()).catch(() => []), B.searchStopsByNo(q).catch(() => []),
    ]);
    if (my !== seq) return;
    lastFailed = !named && !routes.length && !byNo.length;
    if (lastFailed) { out.innerHTML = note("정류장 목록을 받지 못했어요"); return; }
    // 번호로 찾은 정류장 먼저, 이름으로 찾은 것 중 같은 정류장은 뺌
    const seen = new Set(byNo.map((s) => s.id));
    const r = [...byNo, ...(named || []).filter((s) => !seen.has(s.id))];
    if (!r.length && !routes.length) { out.innerHTML = note("찾는 정류장·노선이 없어요"); return; }
    const routeHtml = routes.length ? sectionHead("노선") + `<div class="list">${routes.map((x) => `<button class="row route" ${act(() => go("route", x.id, { city: x.city, no: x.no, type: x.type }))}>
        <span class="grow">${x.type ? `<span class="badge rtype" style="background:${busColor(x.type)}">${esc(String(x.type).replace(/버스$/, ""))}</span>` : ""}<span class="badge big" style="background:${busColor(x.type)}">${esc(x.no)}</span><small>${esc([x.cityName, x.start && x.end ? `${x.start} ↔ ${x.end}` : x.start || x.end].filter(Boolean).join(" · "))}</small></span></button>`).join("")}</div>` : "";
    out.innerHTML = routeHtml + (routes.more ? note(B.moreRoutes(routes)) : "") + (r.length ? (routes.length ? sectionHead("정류장") : "") + `<div class="list" id="stoplist">${r.map((s) => stopLine(s, "")).join("")}</div>` : "");
    // 시군 이름과 방면(지나는 노선의 다음 정류장)은 나중에 채움
    const rows = out.querySelectorAll("#stoplist .row small");
    const info = r.map(() => ({ c: null, t: null, n: null }));
    const fill = (i) => { if (rows[i] && my === seq) rows[i].textContent = [info[i].c, r[i].no ? "정류장 번호 " + r[i].no : null, info[i].n, info[i].t ? info[i].t + " 방면" : null].filter(Boolean).join(" · "); };
    r.forEach((s, i) => B.cityName(s.city).then((c) => { info[i].c = c; fill(i); }));
    // 서는 노선 번호 몇 개 (비슷한 이름이 많을 때 고르기 쉽게, busdata.routeNoLabels). 위 12곳
    B.routeNoLabels(r.slice(0, 12)).then((ls) => ls.forEach((l, i) => { if (l) { info[i].n = l; fill(i); } })).catch(() => {});
    r.slice(0, 15).forEach((s, i) => {
      if (!s.routes.length) return;
      B.towardOf(s, s.routes.slice(0, 4).map((id) => ({ id, city: s.city }))).then((t) => { info[i].t = t; fill(i); }).catch(() => {});
    });
  };
  let lastFailed = false;
  const inp = bindInput(root, "#q", (v) => { search.q = v; draw(); });
  if (!isWide()) inp?.focus({ preventScroll: true });
  draw();
  // 못 받은 채로 다른 앱에 갔다 돌아오거나 인터넷이 다시 켜지면 다시 받음 (onReturn)
  return onReturn(() => { if (lastFailed) draw(); });
}

// ── 정류장 화면 ──
/** 노선 요약과 실시간 도착을 합친 줄 (실시간 있는 노선 먼저, 없으면 번호순) */
function mergeRows(sums, arrivals, stopName, infos) {
  const byId = new Map();
  for (const a of arrivals) { const k = a.routeId || a.routeNo; if (!byId.has(k)) byId.set(k, []); byId.get(k).push(a); }
  const rows = sums.map((s) => ({ id: s.id, no: s.no, type: s.type, sum: s, arr: (byId.get(s.id) || arrivals.filter((a) => !a.routeId && a.routeNo === s.no)) }));
  const knownIds = new Set(sums.map((s) => s.id));
  for (const [k, l] of byId) if (!knownIds.has(k) && !rows.some((r) => r.arr.some((a) => a.routeId === k))) rows.push({ id: k, no: l[0].routeNo, type: l[0].routeType, sum: null, arr: l });
  rows.forEach((r) => { r.city = r.arr.find((a) => a.city)?.city || r.sum?.city || null; });
  // 노선 기점 정류장이면 서 있는 버스는 "출발 대기" (기점·종점은 자료 파일 노선 요약, 없으면 받아 둔 노선 정보)
  rows.forEach((r) => { const s = r.sum?.start ? r.sum : infos?.get(r.id); if (s) r.arr = B.markDeparting(s.start, B.markWaiting(stopName, s.start, s.end, r.arr)); });
  rows.forEach((r) => r.arr.sort((a, b) => (a.arrSeconds ?? 1e9) - (b.arrSeconds ?? 1e9)));
  return rows.sort((x, y) => (x.arr.length ? 0 : 1) - (y.arr.length ? 0 : 1) || (x.arr[0]?.arrSeconds ?? 1e9) - (y.arr[0]?.arrSeconds ?? 1e9) || naturalCompare(x.no, y.no));
}

export function stopScreen(root, p) {
  let stop = known.get(p.id);
  let alive = true, live = null, sums = null, city = null, toward = null, title = null;
  // 노선 목록이 오면 바로 줄을 그리고, 실시간 도착은 오는 대로 채움 (노선 목록이 늦으면 도착이 온 뒤 3초까지 기다림)
  let waited = false, liveWait = null;
  const timers = [];
  const ensure = async () => {
    if (!stop && p.lat) {
      try { stop = await B.stopAt(p.id, +p.lat, +p.lng); }
      catch (e) { root.innerHTML = header("정류장", null, { back: true }) + note("정류장 정보를 받지 못했어요. " + tryLater()); return null; }
    }
    if (!stop) { root.innerHTML = header("정류장", null, { back: true }) + note("정류장을 찾지 못했어요"); return false; }
    remember(stop);
    Recent.addStop(stop);
    Usage.visit(stop.id);   // 시간대별 홈 (이 시간에 자주 여는 정류장을 위로)
    return true;
  };
  let rows = [], entered = false;
  /** 노선 id → 1분 30초 안으로 다가온 실시간 버스를 마지막으로 본 때(분): 그 버스가 간 뒤 같은 차의 시간표 시각을 "4분 후"로 다시 보이지 않게 (2026-12-25) */
  const nearAt = new Map();
  /** 한 줄 오른쪽 (남은 시간은 매초 줄어듦) */
  const rightOf = (r, elapsed, day) => {
    const f = r.arr.find((a) => !B.passed(a, elapsed));
    if (!f) {
      const s = r.sum && (r.sum.first || r.sum.last || r.sum.interval) ? r.sum : infos.get(r.id) || r.sum;
      // "도착 정보 없음" 대신 첫차·막차·배차로: 운행종료 + 첫차까지 남은 시간, 운행 중이면 다음 출발 어림 (앱과 같음)
      const sn = seoulNow();
      // 이 정류장 시간표(공식 배차시간표·배차 간격)로 다음 시각을 알면 그것 (첫차·막차만으로 "막차 22:25"를 보이지 않게)
      // 종점(내리는 곳)만인 정류장: 여기서 타는 버스가 아니라서 "다음 출발 · 기점" 대신
      const pl = plans.get(r.id);
      if (pl && pl.alightOnly) {
        const na = pl.sum ? B.nextPlanned(pl, day, sn.h * 60 + sn.mi) : null;
        // 몇 분 뒤 도착하는지 먼저 (사용자 요청 2026-11-30), 아래에 종점·예상 시각
        if (na) return `<span class="muted">${esc(na.wait <= 0 ? "곧 도착" : B.waitText(na.wait) + " 후 도착")}</span><small>종점 · 내리는 곳 · 예상 ${esc(B.clockText(na.at))}</small>`;
        return `<span class="muted">종점 · 내리는 곳</span><small>여기서는 타지 않아요</small>`;
      }
      const np = live && live.state === "ok" ? B.nextPlanned(pl, day, sn.h * 60 + sn.mi, nearAt.get(r.id) ?? null) : null;
      if (np) return `<span class="muted">시간표 ${esc(B.clockText(np.at))}</span><small>${esc(np.wait <= 0 ? "곧" : B.waitText(np.wait) + " 후")} · 예상</small>`;
      const nl = s && live && live.state === "ok" ? B.noLive(s.first, s.last, B.intervalOn(s, day), sn.h * 60 + sn.mi) : null;
      if (nl) return `<span class="muted">${esc(nl.main)}</span><small>${esc(nl.sub)}</small>`;
      const plan = B.planText(s, day);
      return `<span class="muted">${live && live.state === "ok" ? "도착 정보 없음" : ""}</span>${plan ? `<small>${esc(plan)}</small>` : ""}`;
    }
    if (!f.waiting && !f.departing && f.arrSeconds != null && f.arrSeconds - elapsed <= 90) { const sn = seoulNow(); nearAt.set(r.id, sn.h * 60 + sn.mi); }
    const parts = B.arrivalParts(f, elapsed);
    const soon = !f.hold && !f.estimated && (f.arrSeconds ?? 0) - elapsed <= 180;   // 어림한 시간은 빨갛게 하지 않음 (앱과 같음)
    const coming = r.arr.filter((a) => !B.passed(a, elapsed));
    const next = coming[1];
    // 오는 차가 첫차·막차면 시각 앞에 표시, 막차 뒤로는 "이후 운행 종료" (앱과 같음, 사용자 요청 2026-12-17)
    const ts = r.sum && (r.sum.first || r.sum.last) ? r.sum : infos.get(r.id) || r.sum;
    const tsn = seoulNow();
    const tag = (i) => { const t = ts && !coming[i]?.hold ? B.tripTag(ts.first, ts.last, B.intervalOn(ts, day), tsn.h * 60 + tsn.mi, i, coming.length) : null; return t ? `<span class="ttag ${t === "막차" ? "last" : ""}">${t}</span>` : ""; };
    const tag0 = tag(0);
    const last = lastSoon(r);
    // 다음 저상버스: 먼저 오는 차가 저상이 아니면 그 뒤 저상버스 (차 종류를 주는 지역만)
    const nl = B.LowFloor.on() ? null : B.nextLow(r.arr, elapsed);
    // 회차·출발 대기뿐이면 언제 올지 모르니 첫차·막차·배차를 함께
    const plan = f.hold && !next ? B.planText(ts, day) : null;
    const low = nl ? `다음 저상 ${B.arrivalParts(nl, elapsed)[0]}` : nl === false ? `오는 ${r.arr.filter((a) => !B.passed(a, elapsed)).length}대 중 저상 없음` : null;
    return `${tag0}<b class="eta ${soon ? "soon" : ""}">${esc(parts[0])}</b>${parts.length > 1 ? `<small>${esc(parts.slice(1).join(" · "))}</small>` : ""}` +
      (next ? `<small>${tag(1)}다음 ${esc(B.arrivalParts(next, elapsed).join(" · "))}</small>` : tag0.includes("막차") ? `<small>이후 운행 종료</small>` : "") + (plan ? `<small>${esc(plan)}</small>` : "") + (last ? `<small class="eta soon">${esc(last)}</small>` : "") + (low ? `<small>${esc(low)}</small>` : "");
  };
  // 막차가 떠난 뒤 아직 달려오는 버스 (버스 위치로): 도착 정보가 오면 그것을 씀
  let lateBus = { at: 0, list: [] };
  const withLate = () => {
    const l = live?.list || [];
    if (!lateBus.list.length || live?.state !== "ok" || Date.now() - lateBus.at > 60000) return l;
    const have = new Set(l.map((a) => a.routeId)), d = Math.round((lateBus.at - live.at) / 1000);
    return [...l, ...lateBus.list.filter((a) => !have.has(a.routeId)).map((a) => ({ ...a, arrSeconds: a.arrSeconds + d }))];
  };
  const elapsedNow = () => (live ? Math.max(0, Math.floor((Date.now() - live.at) / 1000)) : 0);
  /** 기점 막차가 한 시간 안이면 "막차 22:30 · 40분 남음" (기점 출발 시각 기준) */
  const lastSoon = (r) => {
    const s = r.sum && r.sum.last ? r.sum : infos.get(r.id);
    if (!s || !s.last || !s.first || s.first === s.last) return null;
    const sn = seoulNow();
    let n = sn.h * 60 + sn.mi, l = B.toMinutes(s.last), f = B.toMinutes(s.first);
    if (l == null || f == null) return null;
    if (l < f) { l += 1440; if (n < f) n += 1440; }
    return l - n >= 0 && l - n <= 60 ? `막차 ${s.last} · ${l - n < 1 ? "곧" : l - n + "분 남음"}` : null;
  };
  /** 매초: 남은 시간 글자만 바꿈 (줄을 다시 만들면 누르는 중인 것이 사라짐) */
  const tickTimes = () => {
    if (!alive) return;
    const el = elapsedNow(), day = scheduleDay();
    rows.forEach((r, i) => {
      const sp = root.querySelector(`[data-r="${i}"]`);
      const html = rightOf(r, el, day);
      if (sp && sp.dataset.h !== html) {
        // 남은 시간이 바뀌면 바뀐 숫자만 굴러 올라옴 (ui.js rollText)
        const old = sp.querySelector("b.eta")?.textContent;
        sp.innerHTML = html; sp.dataset.h = html;
        const e = sp.querySelector("b.eta");
        if (e && old) { e.dataset.roll = old; rollText(e, e.textContent); }
      }
    });
  };
  // 노선 줄 아래 글: 기점 → 종점 (자료에 없으면 노선을 받아 채움, 경기는 "○○ 방면")
  const ends = new Map();
  const infos = new Map(), asked = new Set();
  // 실시간 버스가 없는 노선의 이 정류장 시간표 재료 (plannedFor, 노선마다 한 번)
  const plans = new Map(), planAsked = new Set();
  const askPlan = (r) => {
    if (!r.id || planAsked.has(r.id)) return;
    planAsked.add(r.id);
    B.plannedFor(stop, { ...(r.sum || {}), id: r.id, no: r.no, city: (r.sum && r.sum.city) || r.city })
      .then((x) => { if (x && alive) { plans.set(r.id, x); draw(); } }).catch(() => {});
  };
  const endsOf = (r) => {
    // 기점 → 종점이나 첫차·막차·배차가 없는 노선(자료 파일에 없는 노선)은 노선 정보를 한 번 받아 채움
    const hasPlan = r.sum && (r.sum.first || r.sum.last || r.sum.interval);
    const own = r.sum && [r.sum.start, r.sum.end].filter(Boolean).join(" → ");
    // 기점·종점이 없거나, 지금 오는 버스가 없어 첫차·막차를 보여 줄 줄만 (노선마다 한 번씩. 예전엔 한도를 아끼려고 한 화면에 15개까지만)
    if (r.id && (!own || (live && !hasPlan && !r.arr.length)) && !asked.has(r.id)) {
      asked.add(r.id);
      B.routeInfo(r.id, r.city || (/^\d+$/.test(stop.city) ? stop.city : null))
        .then((x) => {
          if (!x || !alive) return;
          infos.set(r.id, x);
          const t = [x.start, x.end].filter(Boolean).join(" → ");
          if (t) ends.set(r.id, t);
          draw();
        }).catch(() => {});
    }
    if (own) return own;
    if (ends.get(r.id)) return ends.get(r.id);
    const towards = r.arr.find((a) => a.towards)?.towards;
    return towards ? towards + " 방면" : "";
  };
  let refresh = null, downNote = null;
  // 막차가 끊겼을 때: 근처 700m 정류장 중 시간표상 아직 다니는 노선이 있는 곳 [{s, m, routes}] (한 번만 찾음)
  let late = null;
  // 정류장 주변 상권 이름("○○ 상권 근처")은 뺌: 4초쯤 늦게 와서 화면이 한 번 더 바뀌고 꼭 필요한 정보가 아님 (사용자 요청 2026-12-21)
  const loadLate = async () => {
    late = "loading";
    const now = B.kstMinute();
    const near = (await B.stopsIn(stop.lat - 0.0065, stop.lng - 0.008, stop.lat + 0.0065, stop.lng + 0.008).catch(() => []))
      .map((s) => ({ s, m: meters(stop.lat, stop.lng, s.lat, s.lng) }))
      .filter((x) => x.m <= 700 && x.s.id !== stop.id && !B.sameStop(x.s, stop)).sort((a, b) => a.m - b.m).slice(0, 15);
    const got = await Promise.all(near.map(async (x) => ({ ...x, routes: B.runningNow(await B.stopRoutes(x.s).catch(() => []), now) })));
    late = got.filter((x) => x.routes.length).slice(0, 5);
    draw();
  };
  const draw = () => {
    if (!alive || !stop) return;
    const elapsed = elapsedNow();
    const cur = withLate();
    const arr = cur.filter((a) => !B.passed(a, elapsed));
    // 도착이 먼저 오고 노선 목록이 늦으면 0.7초 뒤엔 도착만으로라도 그림 (나머지 노선은 목록이 오면 덧붙임).
    // 서울 정류장은 노선 목록을 경기도 자료에서 받아 3초 넘게 걸려, 예전 3초 기다림만큼 도착이 늦게 떴음 (2026-12-21)
    if (live && sums == null && !liveWait) liveWait = setTimeout(() => { waited = true; draw(); }, LIST_WAIT_MS);
    const both = waited || sums != null;
    // 저상버스만 보기: 차 종류를 주는 지역에서만 (아무 도착도 차 종류가 없으면 거르지 않음)
    const knowsLow = cur.some((a) => B.isLowArrival(a) != null);
    const lowOnly = B.LowFloor.on() && knowsLow;
    const list0 = cur.filter((a) => !lowOnly || B.isLowArrival(a));
    rows = both ? mergeRows(sums || [], list0, stop.name, infos) : [];
    // 오는 버스가 없는 갈래 노선들이 번호·기점→종점·오른쪽 글(시간표 시각 등)까지 같으면 한 줄만
    // (제주공항 202번 갈래 여러 개가 "시간표 19:53 · 12분 후" 로 똑같이 여러 줄 나왔음, 2026-11-27. 제주 시간표는 노선 번호로 받음)
    {
      const seen = new Set(), day = scheduleDay();
      rows = rows.filter((r) => {
        if (r.arr && r.arr.some((a) => !B.passed(a, elapsed))) return true;
        const k = [r.no, endsOf(r), rightOf(r, elapsed, day)].join("|");
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
    if (live && live.state === "ok") for (const r of rows) if (!r.arr.some((a) => !B.passed(a, elapsed))) askPlan(r);
    let status = "";
    if (!both) status = "불러오는 중...";
    else if (!live) status = "실시간 도착을 받는 중...";
    else if (live.state === "unsupported") status = "이 정류장의 실시간 도착은 웹 버전에서 볼 수 없어요. 폰 앱에서 볼 수 있어요.";
    else if (live.state === "retry") status = "실시간 도착을 다시 받는 중...";
    else if (live.state === "failed") status = downNote ? downNote + ". 받는 대로 저절로 보여 드려요." : "실시간 도착을 받지 못했어요. " + tryLater();
    else if (live.partial && downNote) status = downNote + ". 일부 도착이 빠졌을 수 있어요.";
    else if (!rows.length) status = "이 정류장에 서는 버스 정보가 없어요";
    // 일부를 못 받고 비었으면 버스가 없는 것인지 모름 (2026-12-23 출근 시간에 "버스가 없어요"로 보였음)
    else if (!arr.length && live.partial) status = "실시간 도착을 받지 못했어요. 아래는 시간표예요. " + tryLater();
    else if (!arr.length) status = "지금 도착 예정인 버스가 없어요";
    const loading = !both ? "불러오는 중" : !live ? "받는 중" : live.state === "retry" ? "다시 받는 중" : "";
    const sub = [city, stop.no ? "정류장 번호 " + stop.no : null, toward ? toward + " 방면" : null].filter(Boolean).join(" · ");
    // 이 정류장 노선이 다 끊겼으면(첫차·막차를 아는 노선 모두 운행 시간 밖) 근처에서 아직 다니는 노선
    const ended = both && live?.state === "ok" && !arr.length && B.allEnded(rows.map((r) => (r.sum && r.sum.last ? r.sum : infos.get(r.id))).filter(Boolean), B.kstMinute());
    if (ended && late == null) loadLate();
    const lateHtml = !ended ? "" : sectionHead("막차가 끊겼어요 · 근처에서 아직 다니는 노선") + (late == null || late === "loading" ? note("근처 700m 안 정류장을 찾는 중...") :
      late.length ? `<div class="list">${late.map((x) => stopLine(x.s, `${distText(x.m)} · 시간표상 운행 중 ${x.routes.slice(0, 6).map((q) => q.no).join(", ")}${x.routes.length > 6 ? " 외" : ""}`)).join("")}</div>` :
      note("근처 700m 안 정류장에도 시간표상 지금 다니는 노선이 없어요. 첫차 시각은 위 노선 줄에서 볼 수 있어요."));
    root.innerHTML = header(title || stop.name, sub || null, {
      back: true,
      star: { on: Favorites.hasStop(stop), toggle: () => { Favorites.toggleStop(stop); draw(); } },
      action: isWide() ? null : { label: "위치", run: () => go("map", stop.id, { lat: stop.lat, lng: stop.lng }) },
    // 받는 중이면 회색 줄을 따로 띄우지 않고 단추 줄 맨 앞(실시간 표시 자리)에 짧게: 단추 줄이 그 아래로 밀려 내려갔다 올라왔음 (사용자 요청 2026-12-21)
    }) + `<div class="sacts">${both && live && live.state === "ok" && live.at ? dataBadge(liveKind(live.at), live.at) : loading ? `<span class="sload">${esc(loading)}</span>` : ""}<button class="link" ${act(() => refresh && refresh())}>↻ 새로고침</button><button class="link" ${act(() => go("stoptable", stop.id, stopParams(stop)))}>정류장 시간표</button><button class="link lowbtn ${B.LowFloor.on() ? "on" : ""}" ${act(() => { B.LowFloor.set(!B.LowFloor.on()); draw(); })}>저상버스만</button></div>` +
      // 실시간·새로고침·정류장 시간표·저상버스만은 한 줄로 (사용자 요청 2026-12-21). 다른 사이트 시간표 바로가기·차 종류 모름 안내는 그 아래
      (status && both && !loading ? note(status) : "") + (B.LowFloor.on() && live && !knowsLow ? note("이 지역은 차 종류를 몰라요 · 저상버스만 거르지 않아요") : "") + `${outsideLinks(stop)}${Edits.editing() ? `<button class="link pad" ${act(() => go("fixstops", stop.id, { lat: stop.lat, lng: stop.lng }))}>위치 고치기</button>` : ""}<div class="list">${rows.map((r, i) => {
      const ends = endsOf(r);
      return `<button class="row route" ${act(() => go("route", r.id, { from: stop.id, city: r.city || (/^\d+$/.test(stop.city) ? stop.city : null), no: r.no, type: r.type }))}>
        <span class="grow">${r.type ? `<span class="badge rtype" style="background:${busColor(r.type)}">${esc(String(r.type).replace(/버스$/, ""))}</span>` : ""}<span class="badge big" style="background:${busColor(r.type)}">${esc(r.no)}</span><small>${esc(ends)}</small></span>
        <span class="right" data-r="${i}"></span></button>`;
    }).join("")}</div>${!both ? skeleton(6) : ""}${lateHtml}${both ? `<button class="link pad" ${act(() => go("report", null, { about: `정류장 ${stop.name}${stop.no ? " " + stop.no : ""} · ${stop.id}` }))}>틀린 정보 알리기</button>` : ""}`;
    if (!entered && rows.length) { entered = true; staggerIn(root.querySelector(".list")); }
    tickTimes();
  };
  let poll = null, offRetry = null;
  const start = async () => {
    root.innerHTML = header("정류장", null, { back: true }) + skeleton(6);
    const ok = await ensure();
    if (!alive) return;
    // 연결 실패(null)면 다른 앱에서 돌아오거나 인터넷이 다시 켜질 때 처음부터 다시
    if (ok === null) { offRetry = onReturn(() => { offRetry(); offRetry = null; start(); }); return; }
    if (!ok) return;
    draw();
    timers.push(setTimeout(() => { waited = true; draw(); }, 6000));
    B.cityName(stop.city).then((c) => { city = c; draw(); });
    // 한 점으로 묶인 다른 이름 정류장이 있으면 제목에 이름을 함께 (서는 버스·방면이 같아 다른 정류장처럼 보이지 않게)
    B.spotMates(stop).then((m) => { const t = B.joinNames(stop, m); if (alive && t !== stop.name) { title = t; draw(); } }).catch(() => {});
    // 저장해 둔 노선 목록은 바로, 서버에서 달라진 목록이 오면 바꿔 그림
    B.stopRoutes(stop, { onNewer: (s) => { if (alive) { sums = s; draw(); } } }).then((s) => {
      sums = s; draw();
      if (alive && live?.state === "ok") askLate(live);   // 도착 정보가 노선 목록보다 먼저 온 때: 다음 새로고침까지 기다리지 않음
      // 어느 방면인지: 지나는 노선의 다음 정류장
      B.towardOf(stop, s).then((t) => { if (t && alive) { toward = t; draw(); } }).catch(() => {});
    }).catch(() => { sums = []; draw(); });
    // 못 받았을 때(폰에서 다른 앱에 갔다 돌아오면 통신이 깨어나기 전에 물어 실패하곤 했음): livePoll 이 2·4·6초 뒤 다시 묻고,
    // 그동안은 받은 지 2분이 안 된 도착을 그대로 보여 줌 (없으면 "다시 받는 중"). 세 번 더 실패해야 "받지 못했어요".
    // 다른 앱에서 돌아오면 15초를 기다리지 않고 바로 새로 받음
    let tickSeq = 0;
    // 못 받았을 때 원인: 이 정류장이 쓰는 자료 중 서버 확인(30분마다)에서 막혀 있는 것 ("TAGO 버스 도착 (전국) 자료가 14:05부터 잘 안 와요")
    const explain = (got) => {
      if (got.state !== "failed" && !got.partial) { if (downNote) { downNote = null; draw(); } return; }
      B.downFor(stop).then((d) => {
        if (!alive) return;
        downNote = d.length ? d.map((x) => `${x.label} 자료가 ${new Date(x.since).toTimeString().slice(0, 5)}부터 잘 안 와요`).join(" · ") : null;
        draw();
      }).catch(() => {});
    };
    // 새로 받은 도착: 같은 자리 버스는 남은 시간을 이어 세고(carryArrivals), 기점에 선 버스는 출발 시각표로 (withDepartures)
    const startOf = (id) => (sums || []).find((s) => s.id === id)?.start || infos.get(id)?.start || null;
    const waitingAt = (a) => {
      const s = (sums || []).find((x) => x.id === a.routeId && x.start) || infos.get(a.routeId);
      return !!s && B.markWaiting(stop.name, s.start, s.end, [a])[0].waiting === true;
    };
    const prep = async (g) => (g && g.state === "ok" && g.list?.length
      ? { ...g, list: await B.withDepartures(B.carryArrivals(live, g.list, g.at), startOf, waitingAt).catch(() => B.carryArrivals(live, g.list, g.at)) } : g);
    const setLate = (l) => { if (!alive || (!l.length && !lateBus.list.length)) return; lateBus = { at: Date.now(), list: l }; draw(); };
    let lateBusy = false;
    const askLate = (g) => {
      if (lateBusy) return;   // 노선이 많은 정류장: 앞의 것이 끝나기 전에 또 묻지 않음
      lateBusy = true;
      // 처음엔 찾는 대로 보여 주고, 새로고침 때는 다 모아 한 번에 (줄이 지워졌다 다시 뜨지 않게)
      B.lateRuns(stop, sums, g.list, lateBus.list.length ? {} : { onPart: setLate }).then(setLate).catch(() => {}).finally(() => { lateBusy = false; });
    };
    const tick = async ({ lastTry = true } = {}) => {
      const my = ++tickSeq;
      // 처음 열 때만: 지역 도착(전주시 등)이 3초 안에 안 오면 TAGO 를 먼저 보여 주고, 지역 도착이 오면 바꿈
      let got = B.keepMissing(live, await prep(await B.arrivals(stop, { quickMs: live?.state === "ok" ? null : QUICK_LOCAL_MS })));
      if (!alive) return;
      if (got.state !== "failed" || lastTry) explain(got);
      got.later?.then(async (g0) => {
        if (!alive || my !== tickSeq || g0.state !== "ok") return;
        const g2 = await prep(g0);
        if (!alive || my !== tickSeq) return;
        live = g2; draw();
        const fixed = g2.list.length ? await B.refineArrivals(stop, g2.list) : g2.list;
        if (alive && live === g2 && fixed !== g2.list) { live = { ...g2, list: fixed }; draw(); }
      });
      if (got.state === "failed" && !lastTry) {
        if (!fresh(live)) { live = { state: "retry", list: [], at: Date.now() }; draw(); }
        return false;
      }
      // 직전엔 도착이 있었는데 갑자기 하나도 없으면(공공데이터가 잠깐 빈 응답을 줄 때) 3초 뒤 한 번 더 물음
      if (got.state === "ok" && !got.list.length && live?.list?.length) {
        await new Promise((r) => setTimeout(r, 3000));
        if (!alive) return;
        const again = await prep(await B.arrivals(stop));
        if (!alive) return;
        if (again.state === "ok" && again.list.length) got = again;
      }
      // 처음: 받은 도착 정보를 바로 보여 주고, 버스 위치로 고친 것이 오면 바꿈 (위치 확인에 1~3초 걸림)
      // 새로고침: 고친 것을 1.5초까지 기다렸다가 보여 줌 (지나간 버스가 잠깐 다시 보이는 깜빡임 없게)
      const refine = got.state === "ok" && got.list.length ? B.refineArrivals(stop, got.list, undefined, live ? undefined : 9000) : null;
      if (refine && live) {
        const fixed = await Promise.race([refine, new Promise((r) => setTimeout(() => r(null), 1500))]);
        if (!alive) return;
        if (fixed) { live = { ...got, list: fixed }; draw(); askLate(got); return true; }
      }
      live = got; draw();
      if (got.state === "ok") STOP_LIVE.set(B.legacyId(stop.id), { stop, list: got.list, at: Date.now() });
      if (got.state === "ok") askLate(got);
      if (refine) refine.then((fixed) => { if (alive && live === got && fixed !== got.list) { live = { ...got, list: fixed }; draw(); } });
      return got.state !== "failed";
    };
    poll = livePoll(tick, REFRESH_MS);
    // 새로고침 단추: 도착 정보만 다시 (3초 안에 여러 번 누르면 한 번만)
    let lastRefresh = 0;
    refresh = () => {
      if (Date.now() - lastRefresh < 3000) return;
      lastRefresh = Date.now();
      // 받지 못했어요가 떠 있으면 누르자마자 "다시 받는 중"으로 (그대로 남아 안 눌린 것 같았음)
      if (live?.state === "failed") { live = { state: "retry", list: [], at: Date.now() }; draw(); }
      poll.now();
    };
    timers.push(setInterval(tickTimes, 1000));
  };
  start();
  return () => { alive = false; timers.forEach(clearInterval); poll?.stop(); offRetry?.(); };
}

// ── 정류장 시간표: 지난 운행 기록(최근 6주)으로 요일별 "몇 시에 몇 번 버스가 오는지" ──
const DAY_NAMES = ["월", "화", "수", "목", "금", "토", "일"];
const hhmm = (m) => String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
/** 우리가 옮기지 못하는 시간표(완주 고산북부권 등)는 원본 사이트로 (busdata.js OUTSIDE_TIMES) */
const outsideLinks = (stop) => (stop ? B.outsideTimes(stop.lat, stop.lng, stop.city) : []).map((x) => `<a class="link pad" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)} ›</a>`).join("");

const DAY_KEY_NAME = { weekday: "평일(월~금)", sat: "토요일", holi: "일요일·공휴일" };

export function stopTable(root, p) {
  let alive = true, day = scheduleDay(), log = null, sums = null, failed = false, planMiss = false, stop = known.get(p.id);
  // 계획 시각 ↔ 지난 운행 기록 (앱 정류장 시간표와 같게 따로 봄, 사용자 요청 2026-12-17)
  let view = "plan";
  const plans = new Map();   // 노선 id → {sum, offset} (예상 시간표 재료)
  // 시간표 고치기 (사용자 요청 2026-12-10): null | {rid: 노선 id 또는 null(고르는 중), text, noteText, msg, busy}
  let fixing = null;
  const fixHtml = (head, rows) => {
    const fixable = sums.filter((s) => plans.get(s.id) && plans.get(s.id).baseOffset != null);
    if (!fixing.rid) {
      return head + note("고칠 노선을 골라 주세요. 이 정류장에서 시각을 고치면 다른 정류장 시각은 기점에서 걸리는 시간(거리)에 맞춰 함께 바뀌어요.") +
        (fixable.length ? `<div class="list">${fixable.map((s) => `<button class="row" ${act(() => {
          fixing.rid = s.id;
          fixing.text = rows.filter((r) => r.s.id === s.id).map((r) => hhmm(r.m) === "00:00" && r.m >= 1440 ? "24:00" : (r.m >= 1440 ? `${Math.floor(r.m / 60)}:${String(r.m % 60).padStart(2, "0")}` : hhmm(r.m))).join(" ");
          draw();
        })}><span class="badge" style="background:${busColor(s.type)}">${esc(s.no)}</span><span class="grow"><small>${esc([s.start, s.end].filter(Boolean).join(" → ") || "")}</small></span></button>`).join("")}</div>`
          : note("이 정류장에서 고칠 수 있는 노선을 아직 불러오는 중이거나, 노선 정류장 정보가 없어요.")) +
        `<button class="link pad" ${act(() => { fixing = null; draw(); })}>취소</button>`;
    }
    const s = sums.find((x) => x.id === fixing.rid), plan = plans.get(fixing.rid), key = dayKey(day);
    const off = Math.round(plan.baseOffset || 0), admin = Edits.isAdmin();
    return head + `<div class="list"><div class="row col"><b><span class="badge" style="background:${busColor(s.type)}">${esc(s.no)}</span> ${esc(DAY_KEY_NAME[key])} · 이 정류장 시각</b>` +
      `<small>기점에서 이 정류장까지 약 ${off}분으로 계산해요. 저장되면 기점 출발 = 이 시각 − ${off}분, 다른 정류장은 거리에 맞춰 함께 바뀌어요.</small>` +
      `<textarea id="fixtimes" rows="6" placeholder="06:10 06:40 07:10 …">${esc(fixing.text || "")}</textarea>` +
      `<input id="fixnote" type="text" maxlength="300" placeholder="고친 까닭 (예: 정류장 안내판 사진 기준)" value="${esc(fixing.noteText || "")}">` +
      `<div class="flexrow"><button class="btn" ${act(() => sendFix(s, plan, key))}>${admin ? "바로 고치기 (관리자)" : "고치기 제안 보내기"}</button><button class="link" ${act(() => { fixing.rid = null; draw(); })}>다른 노선</button><button class="link" ${act(() => { fixing = null; draw(); })}>취소</button></div>` +
      (fixing.msg ? note(fixing.msg) : "") + (admin ? "" : `<small>관리자가 확인하면 모두에게 반영돼요.</small>`) + `</div></div>`;
  };
  const sendFix = async (s, plan, key) => {
    if (fixing.busy) return;
    fixing.text = root.querySelector("#fixtimes")?.value || "";
    fixing.noteText = root.querySelector("#fixnote")?.value || "";
    const { times, bad } = parseTimes(fixing.text);
    if (bad.length) { fixing.msg = `읽지 못한 시각이 있어요: ${bad.slice(0, 5).join(", ")} (예: 06:10)`; draw(); return; }
    const cur = plan.sum && plan.sum.deps ? plan.sum.deps : { weekday: B.plannedTimes(plan.sum, 0, 1), sat: B.plannedTimes(plan.sum, 0, 6), holi: B.plannedTimes(plan.sum, 0, 7) };
    const payload = busFixPayload(times, plan.baseOffset, key, cur);
    fixing.busy = true; fixing.msg = "보내는 중..."; draw();
    try {
      if (Edits.isAdmin()) { await Edits.save("bustime", s.id, payload); fixing = null; plans.delete(s.id); B.plannedFor(stop, s).then((x) => { if (x) plans.set(s.id, x); draw(); }); return; }
      await Edits.suggestTime("bustime", s.id, payload, `${stop.name} 정류장 ${DAY_KEY_NAME[key]} 기준. ${fixing.noteText}`.trim());
      fixing.msg = "보냈어요. 관리자가 확인하면 모두에게 반영돼요."; fixing.busy = false; draw();
    } catch (e) { fixing.busy = false; fixing.msg = e.message; draw(); }
  };
  const draw = () => {
    if (!alive) return;
    const head = header(stop ? stop.name : "정류장", "정류장 시간표 · 계획 시각 / 지난 운행 기록", { back: true }) +
      outsideLinks(stop) + `<div class="seg">${DAY_NAMES.map((n, i) => `<button class="${day === i + 1 ? "on" : ""}" ${act(() => { day = i + 1; draw(); })}>${n}</button>`).join("")}</div>` +
      `<div class="seg">${[["plan", "계획 시각"], ["log", "지난 운행 기록"]].map(([k, n]) => `<button class="${view === k ? "on" : ""}" ${act(() => { view = k; draw(); })}>${n}</button>`).join("")}</div>`;
    if (!log || !sums) { root.innerHTML = head + note("불러오는 중..."); return; }
    const editBtn = `<button class="link pad" ${act(() => { fixing = { rid: null }; draw(); })}>✎ 시간표 고치기</button>`;
    const noOf = new Map(sums.map((s) => [s.id, s]));
    // 계획 시각: 기점 출발 시각(고친 시간표 > 지자체 공식 배차시간표 > 첫차·막차·배차 간격) + 기점에서 이 정류장까지 걸리는 시간
    const planRows = [];
    let estCount = 0, officialCount = 0;
    for (const s of sums) {
      if (!plans.get(s.id)) continue;
      const { sum, downOffset } = plans.get(s.id), offset = B.offsetOn(plans.get(s.id), day);
      if (!sum) continue;
      const ts = B.plannedTimes(sum, offset, day, downOffset);
      if (ts.length && !sum.fixed) { if (sum.deps) officialCount++; else estCount++; }
      for (const m of ts) planRows.push({ m, est: true, s, sum });
    }
    // 지난 운행 기록: 노선마다 이 요일 시간표. 여러 날(2일 넘게) 같은 무렵에 기록된 운행은 진하게,
    // 하루만 기록된 운행은 흐리게 (사용자 요청 2026-12-17: 기록이 모자란 시각도 보이게)
    const logRows = [];
    let recDays = 0;
    for (const [rid, mins] of Object.entries(log)) {
      const s = noOf.get(rid);
      if (!s) continue;
      const t = B.timetable(mins, day);
      recDays = Math.max(recDays, t.days);
      for (const sl of t.slots) logRows.push({ m: sl.expected, early: sl.earliest, late: sl.latest, days: sl.days, of: t.days, s, once: sl.days < 2 });
    }
    const byTime = (a, b) => a.m - b.m || naturalCompare(a.s.no, b.s.no);
    planRows.sort(byTime); logRows.sort(byTime);
    if (fixing) { root.innerHTML = fixHtml(head, planRows); return; }
    const rows = view === "log" ? logRows : planRows;
    const fixedCount = new Set(planRows.filter((r) => r.sum && r.sum.fixed).map((r) => r.s.id)).size;
    const today = day === scheduleDay(), sn = seoulNow(), nowMin = sn.h * 60 + sn.mi;
    let html = head;
    if (view === "plan") {
      html += note("계획 시각: 버스가 기점을 떠나는 시각에 기점에서 이 정류장까지 걸리는 시간을 더한 예상이에요. " +
        "걸리는 시간은 버스들의 실제 운행 기록으로 잰 정류장 사이 시간을 쓰고, 아직 못 잰 구간은 거리로 어림해요." +
        (officialCount ? ` 노선 ${officialCount}개는 지자체 공식 배차시간표의 출발 시각이에요.` : "") +
        (estCount ? ` ~ 표시 노선 ${estCount}개는 첫차·막차·배차 간격으로 출발 시각을 어림했어요.` : "") +
        (fixedCount ? ` ✎ 표시 노선 ${fixedCount}개는 사람들이 고친 시간표예요.` : "")) + editBtn;
      if (!rows.length) {
        html += note(planMiss ? "계획 시각을 만들 자료를 받지 못했어요. " + tryLater() : "이 요일에 계산할 첫차·막차·배차 정보가 없어요." + (logRows.length ? " 지난 운행 기록을 보세요." : ""));
        html += sectionHead("노선별 첫차·막차·배차") + `<div class="list">${sums.map((s) => {
          const plan = B.planText(s, day);
          return `<div class="row"><span class="badge" style="background:${busColor(s.type)}">${esc(s.no)}</span><span class="grow"><small>${esc(plan || "정보 없음")}</small></span></div>`;
        }).join("")}</div>`;
        root.innerHTML = html;
        return;
      }
    } else {
      html += note(`지난 운행 기록: 최근 6주 동안 버스가 실제로 이 정류장을 지난 시각이에요. 여러 날 같은 무렵에 온 운행은 가운데 시각을 보여 주고, 하루만 기록된 시각은 흐리게 보여요 (${DAY_NAMES[day - 1]}요일 기록 ${recDays}일). 시각을 누르고 있으면 가장 이르고 늦었던 시각이 보여요.`);
      if (failed) html += note("지난 운행 기록을 받지 못했어요. " + tryLater());
      if (!rows.length) {
        html += note("아직 이 요일 기록이 없어요." + (planRows.length ? " 계획 시각을 보세요." : ""));
        root.innerHTML = html;
        return;
      }
    }
    // 시간대별로 묶어 보여 줌, 오늘이면 지금부터 오는 것을 먼저 표시
    const byHour = new Map();
    for (const r of rows) { const h = Math.floor(r.m / 60) % 24; if (!byHour.has(h)) byHour.set(h, []); byHour.get(h).push(r); }
    html += `<div class="list">${[...byHour.entries()].map(([h, list]) => `<div class="row col"><b>${String(h).padStart(2, "0")}시</b><span class="ttimes">${list.map((r) => {
      const tip = r.est && r.sum.deps ? `${r.sum.source || "공식 배차시간표"} 출발 시각 + 이 정류장까지 걸리는 시간 (예상)` : r.est ? `예상 · 기점 첫차 ${r.sum.first || "?"} 막차 ${r.sum.last || "?"}${B.intervalOn(r.sum, day) > 0 ? " 배차 " + B.intervalOn(r.sum, day) + "분" : ""}` : r.once ? "하루만 기록된 시각이에요 (그날만 늦거나 빨랐을 수 있어요)" : `${hhmm(r.early)}~${hhmm(r.late)} · ${r.days}일 기록`;
      return `<span class="tt ${today && r.m < nowMin ? "muted" : ""} ${r.once ? "once" : ""}" title="${esc(r.sum && r.sum.fixed ? "고친 시간표 출발 시각 + 이 정류장까지 걸리는 시간" : tip)}"><b>${r.sum && r.sum.fixed ? "✎" : r.est && !r.sum.deps ? "~" : ""}${hhmm(r.m)}</b> <span class="badge" style="background:${busColor(r.s.type)}">${esc(r.s.no)}</span></span>`;
    }).join(" ")}</span></div>`).join("")}</div>`;
    root.innerHTML = html;
    // 지금 시각 쪽으로 옮기는 건 요일·탭을 바꿨을 때만 (15초 새로고침 때마다 보던 자리에서 튀지 않게)
    const at = view + day;
    if (today && scrolledAt !== at) root.querySelector(`.tt:not(.muted)`)?.scrollIntoView({ block: "center" });
    scrolledAt = at;
  };
  let scrolledAt = null;
  // 15초마다 새로고침 (사용자 요청 2026-12-17): 지난 운행 기록을 다시 받고, 계획 시각은 지난 시각 흐리게를 다시 그림.
  // 다른 탭·앱을 보는 동안은 쉼, 고치는 중에는 다시 그리지 않음
  const tick = setInterval(async () => {
    if (!alive || document.hidden || !stop || !sums || fixing) return;
    if (view === "log") {
      const l = await B.stopLog(stop, sums.map((s) => s.id), true).catch(() => null);
      if (!alive) return;
      if (l) { log = l; failed = false; }
    }
    if (!fixing) draw();
  }, 15000);
  (async () => {
    draw();
    if (!stop && p.lat) stop = await B.stopAt(p.id, +p.lat, +p.lng).catch(() => null);
    if (!stop) { if (alive) root.innerHTML = header("정류장 시간표", null, { back: true }) + note("정류장을 찾지 못했어요"); return; }
    draw();
    // 저장해 둔 노선 목록(30일)과 새로 받은 목록이 다르면 새 목록으로 다시 그림: 노선이 늘어도 처음 열 땐 옛 목록만 보였음 (고산터미널 2 → 9개, 2026-11-25)
    const onNewer = (v) => {
      if (!alive) return;
      sums = v;
      draw();
      Promise.all(v.filter((rt) => !plans.has(rt.id)).map((rt) => B.plannedFor(stop, rt).then((x) => { if (x) plans.set(rt.id, x); }).catch(() => null))).then(draw);
    };
    // 노선 목록을 먼저 받고 그 노선들로 기록을 물음 (서버가 표 전체를 훑지 않게)
    const s = await B.stopRoutes(stop, { onNewer }).catch(() => { planMiss = true; return []; });
    const l = await B.stopLog(stop, s.map((x) => x.id)).catch(() => null);
    if (l == null) failed = true;
    log = l || {}; sums = s;
    draw();
    // 예상 시간표 재료: 노선 정류장 목록(기점에서 걸리는 시간)과 첫차·막차 (모든 노선, 받는 대로 다시 그림. 예전엔 15개까지만)
    await Promise.all(sums.map((rt) => B.plannedFor(stop, rt).then((x) => { if (x) plans.set(rt.id, x); }).catch(() => { planMiss = true; })));
    draw();
  })();
  return () => { alive = false; clearInterval(tick); };
}

// ── 노선 화면 ──
/** 점 p 를 선분 a-b 에 내린 자리와 거리(m). 좁은 범위라 평면으로 계산 */
function project(p, a, b) {
  const kx = 111320 * Math.cos((p[0] * Math.PI) / 180), ky = 110540;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.hypot(x, y), t, pt: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] };
}
/** 도로 선의 처음부터 각 꼭짓점까지 거리(m) */
function roadCum(road) {
  const cum = [0];
  for (let i = 0; i < road.length - 1; i++) {
    const kx = 111320 * Math.cos((road[i][0] * Math.PI) / 180);
    cum.push(cum[i] + Math.hypot((road[i + 1][1] - road[i][1]) * kx, (road[i + 1][0] - road[i][0]) * 110540));
  }
  return cum;
}
/** 노선 선 굵기(px)와, 오른쪽 통행에 맞춰 진행 방향 오른쪽으로 비키는 거리(px: 굵기 절반 + 조금 → 오가는 두 줄이 겹치지 않음) */
const LINE_W = 7, LINE_SIDE_PX = 4.5;
/** 선 단순화 (tol 미터 안의 꼭짓점은 뺌, Douglas-Peucker). 축소했을 때 촘촘한 꼭짓점 때문에 비킨 선이 톱니처럼 되지 않게 */
export function simplifyLine(line, tol) {
  if (!line || line.length < 3 || !(tol > 0)) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1, fd = tol;
    for (let i = a + 1; i < b; i++) { const d = project(line[i], line[a], line[b]).d; if (d > fd) { fd = d; far = i; } }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return line.filter((_, i) => keep[i]);
}
// 정류장 점을 노선 선 위로 옮기는 최대 거리 (좌표가 골목 쪽으로 잘못 찍힌 정류장도 큰길 선 위로, 서버 shape.js OFF_COORD_M 과 같게)
const STOP_SNAP_M = 1000;
/** 주변 정류장이 노선 정류장과 이만큼(m) 안이면 같은 정류장 (노선 점 하나만 그림) */
const SAME_STOP_M = 40;
/** 역 점 열쇠 (화면 안 순서 번호였을 때 지도를 옮기면 이름표가 다른 역으로 바뀌며 다시 그려졌음) */
/** 노선 선 위 방향 화살표 자리 (화면 안, 약 [gapPx] px 마다, 최대 300개) → 지도 점 [{chevron}] */
function lineArrows(line, gapPx = 90) {
  const mpp = MapView.metersPerPx(), b = MapView.bounds();
  if (!line || line.length < 2 || !mpp || !b) return [];
  const step = gapPx * mpp, padLat = (b.n - b.s) * 0.1, padLng = (b.e - b.w) * 0.1;
  const inView = (p) => p[0] >= b.s - padLat && p[0] <= b.n + padLat && p[1] >= b.w - padLng && p[1] <= b.e + padLng;
  const out = [];
  let next = step / 2;
  let walked = 0, k = 0;
  for (let i = 0; i < line.length - 1 && out.length < 300; i++) {
    const a = line[i], c = line[i + 1];
    const len = Math.hypot((c[0] - a[0]) * 111000, (c[1] - a[1]) * 111000 * Math.cos((a[0] * Math.PI) / 180));
    if (!len) continue;
    while (next <= walked + len && out.length < 300) {
      const t = (next - walked) / len, p = [a[0] + t * (c[0] - a[0]), a[1] + t * (c[1] - a[1])];
      // 열쇠는 선 처음부터 몇 번째 화살표인지 (화면 안 순서였을 때 지도를 옮길 때마다 다 지우고 새로 그렸음, 2026-12-20)
      if (inView(p)) out.push({ id: "a:" + k, lat: p[0], lng: p[1], chevron: bearingAt(line, i) });
      next += step; k++;
    }
    walked += len;
  }
  return out;
}
/** 도로 선 seg 번째 조각의 진행 방향 (북쪽 0도, 시계 방향) */
function bearingAt(road, seg) {
  const a = road[Math.max(0, Math.min(seg, road.length - 2))], b = road[Math.max(1, Math.min(seg + 1, road.length - 1))];
  const y = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), x = b[0] - a[0];
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
/** 정류장을 노선 순서대로 도로 선 위로 (뒤로 돌아가지 않게, 가장 가까운 곳과 15m 안이면 먼저 나오는 쪽). 멀면 원래 자리 */
export function snapStops(stops, road) { return snapStopsFull(stops, road).map((x) => x && x.pt); }
/** [{pt, seg, t}] (선 위로 못 옮긴 정류장은 seg 없음) */
function snapStopsFull(stops, road) {
  if (!road || road.length < 2) return stops.map((s) => (s.lat == null ? null : { pt: [s.lat, s.lng] }));
  let cur = 0;
  return stops.map((s) => {
    if (s.lat == null) return null;
    const p = [s.lat, s.lng];
    const hits = [];
    for (let i = cur; i < road.length - 1; i++) hits.push([i, project(p, road[i], road[i + 1])]);
    if (!hits.length) return { pt: p };
    const best = Math.min(...hits.map(([, h]) => h.d));
    // 정류장 점은 항상 노선 선 위로 (1km 넘게 떨어진 것만 자료가 틀린 것으로 보고 원래 자리)
    if (best > STOP_SNAP_M) return { pt: p };
    const [i, h] = hits.find(([, h2]) => h2.d <= best + 15);
    cur = i;
    return { pt: h.pt, seg: i, t: h.t };
  });
}
/** 버스 이름표: 차량번호 전체 + 차 종류(아는 지역만: 저상·일반·굴절·2층) */
export const busLabel = (b) => [str0(b.vehicleNo), b.kind].filter(Boolean).join(" · ") || null;
/** 지도 입체 버스 아래 이름표: "저상 · 12가3456" (앱 busCaption 과 같게: 차 종류 먼저, 모르면 차량번호만) */
export const busCaption = (b) => [b.kind, str0(b.vehicleNo)].filter(Boolean).join(" · ") || null;
const str0 = (v) => (v == null ? "" : String(v).trim());

/** 정류장 화면: 도착을 받은 뒤 노선 목록을 기다리는 시간 */
const LIST_WAIT_MS = 700;
/** 정류장 자리만 오는 버스가 그 정류장에 처음 보인 때 (차량 번호 → {key: 차량|정류장, at}), 이 탭 동안 기억 */
const ARRIVED = new Map();
try { for (const [k, v] of JSON.parse(sessionStorage.getItem("tagohub.arrived") || "[]")) if (Date.now() - v.at < 3600000) ARRIVED.set(k, v); } catch (e) { /* 없으면 새로 */ }
let arrivedTimer = 0;
function saveArrived() {
  clearTimeout(arrivedTimer);
  arrivedTimer = setTimeout(() => { try { sessionStorage.setItem("tagohub.arrived", JSON.stringify([...ARRIVED].filter(([, v]) => Date.now() - v.at < 3600000).slice(-300))); } catch (e) { /* 저장 못 하면 이번만 */ } }, 1000);
}
/** 정류장 화면이 마지막으로 받은 도착 (정류장 id → {stop, list, at}): 그 정류장에서 연 노선 화면 머리줄을 같은 시간으로 */
const STOP_LIVE = new Map();
export function routeScreen(root, p, ctx) {
  let edges = null;   // 정류장마다 실제 첫·마지막 통과 (busdata.routeEdges)
  let depFL = null, depList = null;   // 공식 배차시간표의 오늘 첫·막 출발, 출발 시각들 (분)
  let r = null, pos = null, road = null, snapped = null, alive = true, fitted = false, focusSeq = null, linesOf = null, refreshing = false;
  // 지도에서 방금 받은 이 노선 버스 위치가 있으면 처음부터 그것으로 (노선 정보를 받는 동안에도 "받는 중..." 대신, 사용자 보고 2026-12-09)
  { const seen = B.recentPositions(p.id); if (seen) pos = { ...seen.got, at: seen.at }; }
  // 화면에 그린 노선 선 (도로 선을 진행 방향 오른쪽으로 비킨 것)과 그때의 m/px·비킨 거리(m)
  let drawn = null, drawnMpp = 0, sideM = 0, roadTwoWay = null, twoWayOf = null;
  const timers = [];
  // 지도 종류(일반·위성)·레이어 단추 (지도 탭과 같은 topis.js): 노선 화면에서도 소통·자전거·주차장·편의시설·주유소 등을 켬
  let traffic = null, layerCard = null, cardSeq = 0;
  // 노선 모양을 못 받았으면(서버가 아직 못 만듦) 정류장을 곧게 이어 그리고, 잠시 뒤 다시 받음
  let shapeMissing = false;
  // 노선을 보는 중에도 지도 탭처럼 다른 정류장(줌 15부터)을 함께 (app.js nearbyMarks). 노선 정류장은 빼고 노선 점이 위에
  let near = { stops: [] }, nearTimer = null;
  const loadNear = () => {
    clearTimeout(nearTimer);
    nearTimer = setTimeout(async () => { const got = await nearbyMarks().catch(() => null); if (got && alive) { near = got; drawMap(); } }, 300);
  };
  timers.push(() => clearTimeout(nearTimer));
  /** 다른 정류장 점을 누르면 지도 아래 카드 (지도 탭 카드와 같은 단추) */
  const nearCard = (d) => {
    if (!layerCard) return false;
    let h = "", onBtn = null;
    if (d.id.startsWith("os:")) {
      const st = near.stops.find((x) => "os:" + x.id === d.id);
      if (!st) return false;
      // 바로 그 정류장 화면으로 (2026-12-24 사용자 "누르면 넘어가게". 예전엔 카드의 「도착 정보」를 한 번 더 눌러야 했음)
      if (!Edits.editing()) { go("stop", st.id, { lat: st.lat, lng: st.lng }); return true; }
      h = `<div><b>${esc(st.name)}</b><small>${st.no ? "정류장 번호 " + esc(st.no) : ""}</small></div><button class="btn" data-go="1">도착 정보</button>`;
      onBtn = () => go("stop", st.id, { lat: st.lat, lng: st.lng });
    } else return false;
    layerCard.innerHTML = h + `<button class="link" data-x="1">닫기</button>`;
    layerCard.style.display = "flex";
    layerCard.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { if (b.dataset.x) layerCard.style.display = "none"; else onBtn(b); }));
    return true;
  };
  /** 노선 정류장 좌표 (선 다듬기에서 실제로 들르는 곳을 남기려고) */
  const stopPts = () => (r ? r.stops.filter((s) => s.lat != null).map((s) => [s.lat, s.lng, s.name, s.id]) : []);
  // 버스는 받은 GPS 좌표를 노선 선 위 가장 가까운 곳에 놓기만 함 (사용자 결정 2026-11-25: "선형에 어디인지만, 초정밀처럼 움직이지는 마").
  // 앞으로 당기거나 미끄러지게 움직이지 않고, 새 좌표를 받을 때(15초마다·새로고침)만 자리를 옮김. 선에서 100m 넘게 떨어지면 받은 자리 그대로.
  // 예전(PR 374·381): 실제 GPS 자리에서 늦은 만큼 앞으로 당기고 새 좌표로 미끄러져 옮겼음
  const track = new Map(); // 차량 번호 → {a: busahead 기록, from, at, idx, back}
  const heading = B.headingTracker();   // 지도 버스 진행 방향 화살표
  const JUMP_M = 1500, MOVE_M = 8, BACK_CONFIRM = 3;
  const meters = Ahead.meters;
  const stopIdx = (b) => { let i = b.nodeId && b.ord != null ? r.stops.findIndex((s) => s.seq === b.ord && s.id === b.nodeId) : -1; if (i < 0) i = b.nodeId ? r.stops.findIndex((s) => s.id === b.nodeId) : -1; if (i < 0 && b.ord != null) i = r.stops.findIndex((s) => s.seq === b.ord); return i; };
  /** 새 버스 위치를 받으면 */
  const learn = () => {
    if (!r || !pos) return;
    const now = Date.now(), seen = new Set();
    for (const b of pos.buses || []) {
      if (b.lat == null || !b.vehicleNo) continue;
      seen.add(b.vehicleNo);
      const p = [b.lat, b.lng], idx = stopIdx(b), prev = track.get(b.vehicleNo);
      if (!prev || meters(prev.a.raw, p) > JUMP_M) { track.set(b.vehicleNo, { a: Ahead.update(null, p, now, b.dataAt), from: null, at: now, idx, back: 0 }); continue; }
      const moved = meters(prev.a.raw, p) >= MOVE_M;
      // 늦게 온 옛 좌표(정류장 순번이 줄어듦)는 무시. 세 번 연속이거나 노선 절반 넘게 줄면(새 운행) 받아들임
      if (moved && idx >= 0 && prev.idx >= 0 && idx < prev.idx && prev.idx - idx < r.stops.length / 2 && prev.back + 1 < BACK_CONFIRM) { prev.back++; continue; }
      const a = Ahead.update(prev.a, p, now, b.dataAt, MOVE_M);
      if (a === prev.a) continue; // 자료가 아직 안 바뀜
      track.set(b.vehicleNo, { a, from: null, at: now, idx: moved ? idx : prev.idx, back: 0 });
    }
    for (const k of [...track.keys()]) if (!seen.has(k)) track.delete(k);
    // 받아들인 좌표를 지도 탭과 같은 움직임 계산(klidlive.js)에 넘김: 자료가 오는 사이에도 노선 선을 따라 매초 앞으로
    for (const b of pos.buses || []) {
      const t = track.get(b.vehicleNo);
      if (t) live.update(b.vehicleNo, { lat: t.a.raw[0], lng: t.a.raw[1], at: b.dataAt || (b.atStop && b.nodeId ? arrivedAt(b, now) : t.at), spd: b.spd, dir: b.dir });
    }
    live.keep(new Set(track.keys()));
  };
  // 지도 탭은 버스를 노선 선 따라 매초 앞으로 그리는데 노선 화면은 받은 자리에 세워 둬서, 지도에서 움직이던 버스를 누르면 노선 화면에선 멈춰 보였음 (사용자 보고 2026-12-09)
  const live = liveTracker();
  // 정류장 자리만 오는 버스(전주, b.atStop): 그 정류장에 처음 보인 때. 화면을 나갔다 들어와도 이어서 (예전엔 다시 정류장으로 돌아가 보였음, 2026-12-21)
  const arrivedAt = (b, now) => {
    const key = b.vehicleNo + "|" + b.nodeId, m = ARRIVED.get(b.vehicleNo);
    if (m && m.key === key) return m.at;
    ARRIVED.set(b.vehicleNo, { key, at: now });
    saveArrived();
    return now;
  };
  let liveLine = null, liveLineOf = null, liveStops = null, stopM = null, stopMOf = null;
  const lastS = new Map();   // 차량 번호 → 지난번 그린 자리 (선 처음부터 m): 그 사이 꺾이는 곳을 따라 미끄러지게
  /**
   * 지금 보일 자리 {xy, dir, via}: 받아들인 마지막 좌표(늦게 온 옛 좌표는 뺌)에서 노선 선(도로 모양)을 따라 앞으로 간 곳.
   * i = 목록에서 이 버스가 있는 정류장 순번 → 지도 버스도 그 정류장과 다음 정류장 사이에 (목록과 지도가 어긋났음, 2026-12-21)
   */
  /** 노선 선의 누적 거리와 정류장 자리 (선 처음부터 m): 노선 순서대로 붙인 자리(snapStopsFull)라 왕복 노선에서도 오는 길·가는 길이 섞이지 않음 */
  const readyLine = () => {
    if (!road) return false;
    if (liveLineOf !== road) { liveLineOf = road; liveLine = lineOf(road); }
    if (snapped?.road !== road) snapped = { road, full: snapStopsFull(r.stops, road), cum: roadCum(road) };
    if (stopMOf !== snapped) {
      stopMOf = snapped;
      const cum = liveLine.cum;
      stopM = snapped.full.map((x) => (x && x.seg != null ? cum[x.seg] + (cum[x.seg + 1] - cum[x.seg]) * (x.t || 0) : null));
      liveStops = stopM.filter((x) => x != null).sort((a, c) => a - c);
    }
    return true;
  };
  /** 정류장 i 다음으로 선에 붙은 정류장 (없으면 stopM.length) */
  const nextOnLine = (i) => { let j = i + 1; while (j < stopM.length && (stopM[j] == null || stopM[j] <= stopM[i])) j++; return j; };
  /** 정류장 i 와 j 사이 걸리는 분 (목록의 "n분"과 같은 값) */
  const legMin = (i, j) => { let m = 0; for (let k = i; k < j; k++) m += B.segMinutes(r.stops, k); return m; };
  /** 실제 GPS 자리가 오는 버스인지: 속도가 함께 오거나, 정류장 자리에서 25m 넘게 떨어져 있음 (앱 GpsTracker.OFF_STOP_M 과 같음) */
  const isGps = (b, i) => b.lat != null && !b.atStop && (Number.isFinite(b.spd) || (i < 0 ? r.stops : [r.stops[i], r.stops[i + 1]]).every((s) => !s || s.lat == null || meters([s.lat, s.lng], [b.lat, b.lng]) > 25));
  /** 이 노선에서 GPS 자리를 한 번이라도 봤는지 (한 대가 마침 정류장에 서 있다고 "정류장 기준"으로 바뀌지 않게) */
  let gpsSeen = false;
  const gpsRoute = () => (gpsSeen ||= (pos?.buses || []).some((b) => isGps(b, stopIdx(b))));
  /** GPS 버스가 정류장 i 를 떠나 다음 정류장까지 온 만큼 (분, 정류장 사이 걸리는 시간 중). 모르면 0 → 목록의 "n분"과 지도 자리가 맞음 */
  const gpsGone = (b, i) => {
    if (i < 0 || !isGps(b, i) || !readyLine() || stopM[i] == null) return 0;
    const j = nextOnLine(i);
    if (j !== i + 1) return 0;   // 사이 정류장 자리를 모르면 나눌 수 없음
    const s = projectOn(liveLine, [b.lat, b.lng], b.spd >= 4 && Number.isFinite(b.dir) ? b.dir : null, [stopM[i] - WIN_PAD_M, stopM[j] + WIN_PAD_M]);
    if (s == null) return 0;
    const age = b.dataAt && !(b.spd < 4) ? Math.min(GPS_LEAD_S, Math.max(0, (Date.now() - b.dataAt) / 1000)) : 0;
    return Math.max(0, Math.min(1, (s - stopM[i]) / (stopM[j] - stopM[i]))) * legMin(i, j) + age / 60;
  };
  const busXY = (b, i = -1) => {
    const t = track.get(b.vehicleNo);
    if (!t) return { xy: onLine([b.lat, b.lng]) };
    readyLine();
    let win = null;
    if (road && stopM && i >= 0 && stopM[i] != null) {
      const j = nextOnLine(i);
      // 정류장 자리만 오는 버스는 다음 정류장에 닿기 전(구간의 30%, 15~80m 앞)에서 기다림: 실제로 닿기 전에 먼저 가 서 있었음 (2026-12-21)
      const gap = j < stopM.length ? (b.atStop ? Math.max(STOP_GAP_M, Math.min(80, (stopM[j] - stopM[i]) * 0.3)) : STOP_GAP_M) : 0;
      win = { lo: stopM[i], hi: j < stopM.length ? Math.max(stopM[i], stopM[j] - gap) : null, assume: !!b.atStop, gps: isGps(b, i),
        mps: j < stopM.length ? (stopM[j] - stopM[i]) / Math.max(20, legMin(i, j) * 60) : 0 };
      // 기점(첫 정류장)에 있는 정류장 자리만 오는 버스는 출발 대기: 첫차 출발 전인데 움직여 보였음 (사용자 보고 2026-12-21 386번 09:02 첫차)
      if (b.atStop && i === 0) win = { lo: stopM[0], hi: stopM[0], assume: false };
    }
    const q = live.pos(b.vehicleNo, road ? liveLine : null, Date.now(), road ? liveStops : null, win);
    if (!q || q.seg == null) return { xy: onLine(q ? [q.lat, q.lng] : t.a.raw) };
    // 선 위 자리를 그 조각의 진행 방향 오른쪽으로 (그린 선과 같이). 예전엔 그린 선에서 가장 가까운 곳에 붙여서
    // 꺾이는 곳에서 맞은편 줄로 붙거나 모서리를 가로질렀음 (사용자 보고 2026-12-21 "좌회전·우회전 때 선을 안 따라가")
    const xy = toRight([q.lat, q.lng], q.seg);
    const prev = lastS.get(b.vehicleNo), via = [];
    lastS.set(b.vehicleNo, q.s);
    if (prev != null && prev !== q.s && Math.abs(q.s - prev) < 1500) {
      const cum = liveLine.cum, up = q.s > prev, lo = Math.min(prev, q.s), hi = Math.max(prev, q.s);
      const ks = [];
      for (let k = 1; k < road.length - 1; k++) if (cum[k] > lo && cum[k] < hi) ks.push(k);
      if (!up) ks.reverse();
      // 꺾이는 점마다 들어오는 조각·나가는 조각 기준 오른쪽 두 점 (그린 선의 모서리와 같게)
      for (const k of ks.slice(0, 40)) { const a = toRight(road[k], up ? k - 1 : k), c = toRight(road[k], up ? k : k - 1); via.push(a); if (c[0] !== a[0] || c[1] !== a[1]) via.push(c); }
    }
    return { xy, dir: noseAt(liveLine, q.s) ?? q.dir, via, back: prev != null && q.s < prev };
  };
  const ON_LINE_M = 100;
  /** 점을 그린 노선 선(drawn) 위 가장 가까운 곳으로. 선이 없거나 [ON_LINE_M] 넘게 멀면 그대로 */
  const onLine = (p) => {
    const line = drawn;
    if (!line || line.length < 2) return p;
    let best = null;
    for (let i = 0; i < line.length - 1; i++) { const h = project(p, line[i], line[i + 1]); if (!best || h.d < best.d) best = h; }
    return best && best.d <= ON_LINE_M ? best.pt : p;
  };
  /** 도로 선 위 점을 그 자리 진행 방향 오른쪽으로 (그린 선과 같은 거리) */
  const toRight = (pt, seg) => (road && sideM && seg != null && roadTwoWay?.[seg] ? shiftRight(pt, bearingAt(road, seg), sideM) : pt);
  root.innerHTML = header("노선", null, { back: true }) + skeleton(8, "stops");
  const drawMap = () => {
    if (!r) return;
    const color = busColor(r.type);
    const pts = r.stops.filter((s) => s.lat != null).map((s) => [s.lat, s.lng]);
    // 도로 선은 오른쪽 통행에 맞춰 진행 방향 오른쪽으로 선 굵기 절반쯤 비켜 그림 → 같은 길을 오가는 노선은 두 줄로 나란히 (폰 앱과 같음)
    const mpp = MapView.metersPerPx() || 0;
    if (linesOf !== (road || pts) || (road && Math.abs(mpp - drawnMpp) > drawnMpp * 0.05)) {
      linesOf = road || pts; drawnMpp = mpp;
      sideM = road && mpp ? Math.min(mpp * LINE_SIDE_PX, MAX_SIDE_M) : 0;
      // 같은 길을 오가는 구간만 오른쪽으로 (한 바퀴 도는 골목 구간은 도로 한가운데)
      if (road && twoWayOf !== road) { twoWayOf = road; roadTwoWay = twoWayMask(road); }
      const simp = road ? simplifyLine(road, mpp * 0.7) : null;
      // 비켜 그리면 급한 꺾임에서 작은 매듭이 생겨 없앰 (roadline.js removeKnots)
      drawn = sideM && simp ? removeKnots(offsetRight(simp, twoWayMask(simp).map((t) => (t ? sideM : 0)))) : linesOf;
    }
    // 레이어(소통 선)는 노선 선 아래에. 같은 선은 지도가 그대로 둠 (map.js)
    // 길 모양을 아직 못 받았으면(서버가 처음 만드는 중) 정류장을 곧게 이은 선은 가는 점선으로, 화살표 없이 (진짜 길처럼 보였음, 2026-11-30 구례 1-1)
    MapView.flow(traffic ? traffic.flows() : []);
    MapView.lines([road ? { pts: drawn, color, width: LINE_W } : { pts: drawn, color, width: 3, dash: true }]);
    const z = MapView.zoom();
    // 다른 정류장 (맨 아래), 레이어 점, 노선 선 위 진행 방향 화살표 (정류장 점이 아니라 선에, 화면에서 약 90px 마다)
    const mine = new Set(r.stops.map((s) => s.id && B.legacyId(s.id)).filter(Boolean));
    const nearMine = (s) => s.lat != null && r.stops.some((m) => m.lat != null && Math.abs(m.lat - s.lat) < 0.0005 && Math.abs(m.lng - s.lng) < 0.0006 && Ahead.meters([m.lat, m.lng], [s.lat, s.lng]) <= SAME_STOP_M);
    const others = thinDots([
      // 노선 정류장과 같은 정류장은 빼고 노선 점 하나로 (번호 체계가 달라 id 로 못 맞추는 지역도 있어 40m 안이면 같은 정류장으로)
      ...near.stops.filter((s) => !mine.has(B.legacyId(s.id)) && !nearMine(s)).map((s) => ({ id: "os:" + s.id, lat: s.lat, lng: s.lng, color: BUS_STOP_COLOR, ring: "#fff", r: 7, bus: true })),
    ], MapView.metersPerPx());
    const dots = [...others, ...(traffic ? traffic.dots() : []), ...(road ? lineArrows(drawn) : [])];
    // 정류장·버스 점은 도로 선 위에 (선을 받은 뒤)
    readyLine();
    // 지도 고치기로 손으로 옮긴 정류장은 고친 자리 그대로 (앱 RoutePin.fixed; 선 위로 붙이면 고친 것이 안 보였음)
    const at = (i) => (r.stops[i].id && (Edits.stopFix(r.stops[i].id) || Edits.stopFix(B.legacyId(r.stops[i].id))) && r.stops[i].lat != null ? [r.stops[i].lat, r.stops[i].lng] : road && snapped ? (snapped.full[i] ? toRight(snapped.full[i].pt, snapped.full[i].seg) : null) : r.stops[i].lat == null ? null : [r.stops[i].lat, r.stops[i].lng]);
    r.stops.forEach((s, i) => {
      const xy = at(i);
      if (!xy) return;
      const here = p.from && s.id && B.legacyId(s.id) === B.legacyId(p.from), focused = focusSeq === s.seq;
      if (z >= 14 || here || focused) dots.push({ id: "s:" + s.seq, lat: xy[0], lng: xy[1], color: here || focused ? "#D7262E" : color, ring: "#fff", r: here || focused ? 8 : 6, label: focused || here || z >= 16 ? s.name : null });
    });
    // 목록과 같은 정류장 순번 (busAtStops: 오가는 길에 같은 정류장이 두 번 있으면 방향으로 고름)
    const listIdx = new Map();
    for (const [i, list] of B.busAtStops(r.stops, pos?.buses || [])) for (const b of list) if (b.vehicleNo) listIdx.set(b.vehicleNo, i);
    // 기점에 서 있는 버스만 (실제 GPS 버스는 첫 구간을 달리는 동안에도 첫 정류장으로 셈)
    const s0 = r.stops[0], atStart = (b) => !!b.atStop || (!(b.spd >= 4) && s0?.lat != null && meters([b.lat, b.lng], [s0.lat, s0.lng]) < 60);
    for (const b of pos?.buses || []) {
      if (b.lat == null) continue;
      const m = busXY(b, listIdx.get(b.vehicleNo) ?? -1);
      if (B.LowFloor.on() && b.kind && b.kind !== "저상") continue;
      // 진행 방향은 노선 선의 방향 (선에 붙였을 때). GPS 두 점으로 구한 방향은 꺾인 뒤에도 한동안 예전 방향이었음
      const hd = heading(b.vehicleNo, b.lat, b.lng);
      // GPS 자리로 오해하지 않게: 정류장 자리뿐인 버스·1분 넘게 지난 위치는 연하게 그리고 이름표에 알림
      const note = vehicleNote(!!b.atStop || !gpsRoute(), b.dataAt);
      dots.push({ id: "b:" + b.vehicleNo, car: busCar(p.id, r.no !== "노선" ? r.no : p.no || "", b.vehicleNo), lat: m.xy[0], lng: m.xy[1], via: m.via, back: m.back, color, ring: "#fff", r: 8, bus3d: { no: r.no !== "노선" ? r.no : p.no || "", caption: [note, busCaption(b)].filter(Boolean).join(" · ") || null, faint: !!note, state: z >= 14 && listIdx.get(b.vehicleNo) === 0 && atStart(b) ? "출발 대기" : null, dir: m.dir ?? hd } });
    }
    // 좌표가 없는 지역(경기 등): 버스가 있는 정류장 자리에 (폰 앱과 같음)
    for (const [i, list] of B.busAtStops(r.stops, (pos?.buses || []).filter((b) => b.lat == null))) {
      const xy = at(i);
      if (!xy) continue;
      list.forEach((b, k) => dots.push({ id: "b:" + b.vehicleNo, car: busCar(p.id, r.no !== "노선" ? r.no : p.no || "", b.vehicleNo), lat: xy[0] + k * 0.00008, lng: xy[1], color, ring: "#fff", r: 8, bus3d: { no: r.no !== "노선" ? r.no : p.no || "", caption: [vehicleNote(true), busCaption(b)].filter(Boolean).join(" · "), faint: true, state: z >= 14 && i === 0 ? "출발 대기" : null, dir: B.aheadDir(r.stops, b) } }));
    }
    MapView.dots(B.declutterCaptions(dots, MapView.zoom(), MapView.metersPerPx()), (d) => {
      // 레이어 점(돌발·자전거·주차장·편의시설·주유소·휴게소·CCTV): 지도 아래 카드 (topis.js card)
      if (/^(acc|ev|bu|jm|sl|rk|sg|dam|rv|fy|wr|bike|park|pl|cctv|rest|gas|st|bd|tr:c):/.test(d.id) && traffic && layerCard) {
        const asked = ++cardSeq;
        const show = (h) => { if (!h || asked !== cardSeq || !layerCard) return; layerCard.innerHTML = h + `<button class="link">닫기</button>`; layerCard.style.display = "flex"; layerCard.querySelector("button.link:last-child").onclick = () => { layerCard.style.display = "none"; }; };
        show(traffic.card(d.id, show));
        return;
      }
      // 열차는 그 열차·지하철 노선 화면으로 (지도 탭과 같음)
      if (d.id.startsWith("tr:")) { traffic?.openTrain(d.id); return; }
      if (nearCard(d)) return;
      if (layerCard) layerCard.style.display = "none";
      const seq = d.id.startsWith("s:") ? +d.id.slice(2) : null;
      // 이 노선의 정류장을 누르면 목록만 움직이지 않고 그 정류장 화면으로 (2026-12-24 사용자)
      const st = seq != null && !Edits.editing() ? r.stops.find((s) => s.seq === seq) : null;
      if (st && st.id && st.lat != null) { openStop(st); return; }
      const idx = seq != null ? r.stops.findIndex((s) => s.seq === seq) : [...B.busAtStops(r.stops, pos?.buses || []).entries()].find(([, l]) => l.some((b) => "b:" + b.vehicleNo === d.id))?.[0];
      root.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      // 노선 정류장 점을 누르면 그 정류장 이름을 지도에 (사용자 요청 2026-12-21 "노선 누르면 정류장 이름 표시". 크게 확대하면(16~) 모든 정류장 이름)
      if (seq != null && focusSeq !== seq) { focusSeq = seq; drawMap(); }
    });
    // 맞추기 전에 표시: fit 이 moveend 를 바로 부르면 drawMap 이 다시 불려 끝없이 맞추던 것(호출 스택 넘침)을 막음
    if (!fitted && pts.length) { fitted = true; MapView.fit(pts); }
  };
  /** 정류장을 자료 조각에서 찾고, 없으면 노선 자료로 만듦 (전주 등) */
  const stopOf = async (st) => (await B.stopAt(st.id, st.lat, st.lng).catch(() => null)) || { id: st.id, name: st.name, lat: st.lat, lng: st.lng, no: st.no || null, city: r.city, routes: [] };
  const openStop = async (st) => { const s2 = await stopOf(st); if (!alive) return; remember(s2); go("stop", s2.id, stopParams(s2)); };
  const favOn = (st) => !!st.id && Favorites.stops.items.some((x) => B.legacyId(x.id) === B.legacyId(st.id));
  /** 정류장 자리만 오는 버스(전주)가 그 정류장에 온 뒤 지난 분 */
  const goneMin = (b) => (b.atStop && b.nodeId && b.vehicleNo ? Math.max(0, Date.now() - arrivedAt(b, Date.now())) / 60000 : gpsGone(b, stopIdx(b)));
  /** 들어온 정류장의 순번과, 그 정류장 화면이 받은 이 노선의 도착 예정 (머리줄과 같은 조건) */
  const focusIdx = () => (p.from ? r.stops.findIndex((st) => st.id && B.legacyId(st.id) === B.legacyId(p.from)) : -1);
  const officialMine = () => {
    const saved = STOP_LIVE.get(B.legacyId(p.from));
    if (!saved) return null;
    const mine = saved.list.filter((a) => (a.routeId ? B.legacyId(a.routeId) === B.legacyId(r.id || p.id) : a.routeNo === (p.no || r.no)));
    // 전주시 서버가 늦을 때 쓰는 TAGO 값은 기점에서 기다리는 버스를 크게 다르게 줌 → 버스 위치 어림으로 (앱 MapScreen 과 같음)
    if (String(r.id || p.id).startsWith("JUB") && !mine.some((a) => a.atStop)) return null;
    return { mine, elapsed: Math.floor((Date.now() - saved.at) / 1000) };
  };
  const officialAt = () => {
    const at = focusIdx(), o = at > 0 ? officialMine() : null;
    if (!o || o.elapsed > B.OFFICIAL_MAX_AGE_SEC) return null;
    return { at, list: o.mine.filter((a) => !a.estimated && !a.scheduled && !a.waiting && !a.departing && a.arrSeconds != null && a.prevStops > 0 && !B.passed(a, o.elapsed) && !B.implausibleTime(a)).map((a) => ({ n: a.prevStops, m: Math.max(0, a.arrSeconds - o.elapsed) / 60 })) };
  };
  let siblings = [];   // 같은 번호의 다른 갈래 중 버스가 다니는 것 (B.siblingBuses)
  const drawList = () => {
    if (!r || !alive) return;
    const color = busColor(r.type);
    // 정류장마다 첫차~막차·오는 버스 (공식 배차시간표를 받았으면 그 첫·막 출발, 아니면 노선 요약의 첫차·막차)
    const fl0 = depFL || (r.sum ? [clockMinutes(r.sum.first), clockMinutes(r.sum.last)] : null);
    const fl = fl0 && fl0[0] != null ? [fl0[0], fl0[1] != null && fl0[1] < fl0[0] ? fl0[1] + 1440 : fl0[1]] : null;
    // 기점에 서 있는 버스가 출발할 때까지 남은 분: 배차시간표의 다음 출발, 없으면 첫차 전일 때만 첫차까지 (모르면 null: 그 버스는 도착 계산에서 뺌)
    const nowMin = B.kstMinute();
    const nextDep = depList ? depList.find((t) => t >= nowMin - 2) : fl && nowMin < fl[0] ? fl[0] : null;
    const rowInfo = stopRowInfo(B.cumMinutes(r.stops), pos && pos.state === "ok" && !pos.stale ? (pos.buses || []).map((b) => ({ i: stopIdx(b), gone: goneMin(b) })) : [], fl, nextDep != null ? Math.max(0, nextDep - nowMin) : null, edges, r.sum ? B.intervalOn(r.sum, scheduleDay()) : null, B.cumMinutes(r.stops, r.id || p.id), officialAt());
    const at = B.busAtStops(r.stops, pos?.buses || []);
    const status = !pos ? "버스 위치를 받는 중..." : pos.stale ? `연결이 불안정해요 · ${Math.max(1, Math.round((Date.now() - pos.at) / 60000))}분 전에 받은 위치예요 (다시 받는 중)` : refreshing && pos.state !== "ok" ? "버스 위치를 다시 받는 중..." : pos.state === "unsupported" ? "이 노선의 실시간 버스 위치는 웹 버전에서 볼 수 없어요" :
      pos.state === "failed" ? "버스 위치를 받지 못했어요" : pos.buses.length ? `운행 중 ${pos.buses.length}대 · 15초마다 새로` :
      // 운행 시간 안인데 버스가 없음: 위치를 보내지 않는 노선일 수 있음 (여수 365-5 초도처럼 버스가 다녀도 위치 자료가 아예 안 옴)
      r.sum && B.inService(r.sum.first, r.sum.last, B.kstMinute()) ? `실시간 위치가 들어오지 않아요 · 시간표상 운행 시간이에요 (${B.planText({ first: r.sum.first, last: r.sum.last }, 0).startsWith("하루") ? B.planText({ first: r.sum.first, last: r.sum.last }, 0) : r.sum.first + "~" + r.sum.last})` :
      "지금 운행 중인 버스가 없어요";
    const s = r.sum;
    const plan = B.planText(s, scheduleDay());
    const list = root.querySelector("#stops");
    // 들어온 정류장까지 오는 버스: "3정류장 전 · 5분 후" (앞 두 대, 걸리는 시간은 정류장 시간표와 같은 거리 어림)
    let come = "", aways = null;
    const fi = focusIdx();
    if (fi >= 0 && pos && pos.buses) {
      const ids = new Set([r.stops[fi].id]);
      if (pos.state === "ok") aways = pos.buses.map((b) => stopIdx(b)).filter((i) => i >= 0 && i <= fi).map((i) => fi - i);
      let near = pos.buses.map((b) => [stopIdx(b), goneMin(b)]).filter(([i]) => i >= 0 && i <= fi)
        .map(([i, gone]) => ({ n: fi - i, m: i === fi ? 0 : (B.offsetMinutes(r.stops, ids, i) ?? 0) - (i > 0 ? Math.min(gone, B.segMinutes(r.stops, i) * 0.95) : 0), origin: i === 0 }));
      // 기점에 서 있는 버스는 출발할 때까지 남은 시간을 더함 (둘째 버스는 그다음 출발). 모르면 뺌 (앱 RouteLive.approachAt 과 같음)
      const deps = depList || (fl && nowMin < fl[0] ? [fl[0]] : []);
      const ords = pos.state === "ok" ? pos.buses.map((b) => stopIdx(b) + 1) : null;   // 막 지난 출발 시각의 버스가 떠났는지
      near.filter((a) => a.origin).forEach((a, k) => { a.dep = B.nextDeparture(deps, B.kstSecond(), k, ords); if (a.dep != null && fi > 0) a.m += a.dep / 60; });
      near = near.filter((a) => !a.origin || fi === 0 || a.dep != null)
        .sort((x, y) => x.m - y.m).slice(0, 2);
      // 기점(첫 정류장)에 서 있는 버스는 출발을 기다리는 중: "도착"이 아니라 "출발 대기"
      const txt = (a) => (a.n === 0 ? (fi === 0 ? (a.dep != null ? B.departText(a.dep) : "출발 대기") : "도착") : `${a.n}정류장 전 · ${a.m < 1 ? "곧 도착" : Math.floor(a.m) + "분 후"}${a.origin ? B.originNote(a.dep) : ""}`);
      // 먼저 오는 버스가 이 정류장에 서 있으면 "○○ 도착 / 다음 …" ("까지"가 아니라, 사용자 요청 2026-11-30)
      const rest = near.slice(1).map((a) => " / 다음 " + txt(a)).join("");
      come = !near.length ? `${r.stops[fi].name}까지 · 오는 버스 없음${B.noneWhy(pos.buses.map((b) => stopIdx(b)).filter((i) => i >= 0), fi)}` : near[0].n === 0 ? `${r.stops[fi].name} ${txt(near[0])}${rest}` : `${r.stops[fi].name}까지 · ${txt(near[0])}${rest}`;
    }
    // 정류장 화면에서 연 그 정류장이면 정류장 화면과 같은 도착 예정 시간으로 (없거나 2분 넘게 못 받았으면 위 버스 위치 어림)
    const om = fi >= 0 ? officialMine() : null, official = om && B.officialHeadline(r.stops[fi].name, om.mine, om.elapsed, aways);
    if (official) come = official;
    // 버스 몰림 (정류장 순번을 아는 버스끼리, 걸리는 시간은 거리 어림)
    let spacing = "";
    if ((pos?.buses || []).length >= 2) {
      const sp = B.busSpacing(r.stops, pos.buses.map((b) => stopIdx(b)), B.intervalOn(r.sum || {}, scheduleDay()));
      // 셋 넘게 붙어 다니면 이웃한 쌍이 여럿이라 같은 정류장 이름이 겹침 → 정류장마다 한 번, 대수는 붙은 만큼
      const near = new Map();
      for (const x of sp.bunched) { const k = r.stops[x.j].name; near.set(k, (near.get(k) || 1) + 1); }
      const parts = [...near].slice(0, 2).map(([name, n]) => `${name} 부근 ${n}대 연달아`);
      // 앞뒤 차 사이 빈 구간("A~B 사이엔 버스 없음")은 뜻이 헷갈린다는 의견으로 뺌 (사용자 요청 2026-12-21). 몰림만 알림
      spacing = parts.join(" · ");
    }
    // 정보 종류: 못 받아 전 위치를 보이는 중이면 연결 지연, 좌표 없이 정류장 순번만 오는 노선(경기 등)이면 정류장 기준(앱과 같은 말), 아니면 실시간 (받은 때와 함께)
    // 받은 때가 아니라 기관이 자료를 만든 때로 (알 때만). 1분 넘게 지난 자료는 초록 실시간으로 보이지 않게
    const some = pos && pos.state === "ok" && pos.buses && pos.buses.length, made = some ? dataTime(pos.at, pos.buses.map((b) => b.dataAt)) : null;
    const age = !some ? null : pos.stale ? "late" : liveKind(made, Date.now(), pos.at), kind = age === "live" && !gpsRoute() ? "stop" : age;
    root.querySelector("#status").innerHTML = (kind ? dataBadge(kind, kind === "late" ? pos.at : made, Date.now(), pos.at) : "") + `<b>${esc(status)}</b>${come ? `<small><b>${esc(come)}</b></small>` : ""}${spacing ? `<small>${esc(spacing)}</small>` : ""}${plan ? `<small>${esc(plan)}</small>` : ""}` +
      siblings.map((x) => `<button class="link pad" ${act(() => go("route", x.id, { from: p.from, city: x.city, no: x.no, type: x.type || "" }))}>같은 ${esc(x.no)}번 다른 노선${x.first && x.last ? esc(x.first === x.last ? `(${x.first} 출발)` : `(${x.first}~${x.last})`) : ""}에 ${x.n}대 운행 중 ›</button>`).join("") +
      (shapeMissing ? `<small>노선 길 모양을 아직 받지 못해 지도에는 정류장 사이를 곧게 이었어요. 잠시 뒤 다시 받아요</small>` : "");
    list.innerHTML = r.stops.map((st, i) => {
      const turn = i > 0 && st.upDown && r.stops[i - 1].upDown && st.upDown !== r.stops[i - 1].upDown ? `<div class="turn">회차</div>` : "";
      const here = p.from && st.id && B.legacyId(st.id) === B.legacyId(p.from);
      const buses = at.get(i) || [];
      return turn + `<div class="rstop" data-i="${i}">
        <button class="dotbtn" ${act(() => { if (st.lat != null) { const xy = snapped?.full[i]?.pt || [st.lat, st.lng]; focusSeq = st.seq; MapView.view(xy[0], xy[1], 17); drawMap(); } })}>
          <span class="rdot ${buses.length ? "bus" : ""}" style="--c:${color}"></span></button>
        <button class="grow rinfo" ${act(async () => {
          if (!st.id || st.lat == null) return;
          await openStop(st);
        })}><span class="rname ${here ? "here" : ""}">${esc(st.name)}</span>${(() => {
          const x = rowInfo[i], sub = [st.no ? esc(st.no) : "", x.times ? `${icon("clock", 12)} ${x.times}` : ""].filter(Boolean).join(" · ");
          return (sub ? `<small class="rsub">${sub}</small>` : "") +
            (x.eta.length ? `<small class="reta">${x.eta.map((a) => `<b>${a.due ? B.timeText(Math.round(a.m * 60)) : a.m < 1 ? "곧 도착" : Math.floor(a.m) + "분"}</b> ${a.n}정류장`).join(", ")}</small>` : "");
        })()}</button>
        ${buses.length ? `<span class="plate" style="background:${color}">${esc(buses.map((b) => (busLabel(b) || "버스") + (b.crowd ? " · " + b.crowd : "")).join(", "))}</span>` : ""}
        ${st.id && st.lat != null ? `<button class="rstar ${favOn(st) ? "on" : ""}" aria-label="${esc(st.name)} 즐겨찾기" aria-pressed="${favOn(st)}" ${act(async () => {
          if (favOn(st)) Favorites.stops.remove((x) => B.legacyId(x.id) === B.legacyId(st.id)); else Favorites.toggleStop(await stopOf(st));
          drawList();
        })}>${STAR}</button>` : ""}
      </div>`;
    }).join("");
    placeBuses(at, color);
  };
  // 정류장 목록 위 버스: 목록은 새로 그려도 버스 표는 차량마다 남겨 두고 자리(top)만 바꿔, 다음 정류장으로 미끄러져 내려감
  const busEls = new Map();
  let listEntered = false;
  const placeBuses = (at, color) => {
    const layer = root.querySelector(".rbuses"), list = root.querySelector("#stops");
    if (!layer || !list) return;
    if (!listEntered && r.stops.length) { listEntered = true; staggerIn(list); }
    const seen = new Set();
    at.forEach((buses, i) => {
      const row = list.querySelector(`.rstop[data-i="${i}"]`);
      if (!row) return;
      const top = row.offsetTop + row.offsetHeight / 2;
      buses.forEach((b, k) => {
        const key = b.vehicleNo || `i${i}-${k}`;
        seen.add(key);
        let el = busEls.get(key);
        if (!el) {
          el = document.createElement("span");
          el.className = "rbus new";
          el.innerHTML = icon("bus", 14);
          layer.appendChild(el);
          busEls.set(key, el);
          requestAnimationFrame(() => el.classList.remove("new"));
        }
        if (!el.isConnected) layer.appendChild(el);
        el.style.background = color;
        el.style.transform = `translate(${k * 6}px, ${Math.round(top)}px)`;
      });
    });
    for (const [k, el] of busEls) if (!seen.has(k)) { el.remove(); busEls.delete(k); }
  };
  let offRetry = null;
  const start = async () => {
    let failed = false;
    try { r = await B.route(p.id, p.city); } catch (e) { r = null; failed = true; }
    // 정류장 사이 실제 소요시간 (다가오는 버스 "N분 후"). 기다리지 않고 받는 대로 다음 새로고침부터
    if (r) B.withSegs(r, p.id).catch(() => {});
    // 자료 조각에 없는 노선은 번호·종류를 정류장 화면에서 넘겨받음
    if (r && r.no === "노선" && p.no) { r.no = p.no; if (!r.type && p.type) r.type = p.type; }
    if (!alive) return;
    if (!r) {
      // 받긴 했는데 정류장 목록이 없는 노선 (경기 시외·광역처럼 경기도 노선 인가 목록에만 있고 버스정보시스템엔 없는 노선, 2501 홍천-광주광역 등):
      // 한도·서버 탓이 아니므로 "받지 못했어요·한도" 대신 (2026-11-25)
      const none = !failed && /^GGB/.test(p.id);
      root.innerHTML = header(p.no || "노선", null, { back: true }) + note(none ? "이 노선은 경기도 버스정보에 정류장 목록이 없어요. 시외·광역 노선으로 등록만 되어 있어 노선도와 실시간 위치를 볼 수 없어요." : "노선 정보를 받지 못했어요. " + tryLater());
      if (none) return;
      // 다른 앱에서 돌아오거나 인터넷이 다시 켜지면 다시
      offRetry = onReturn(() => { offRetry(); offRetry = null; start(); });
      return;
    }
    root.innerHTML = header(r.no, [[r.start, r.end].filter(Boolean).join(" → "), r.region].filter(Boolean).join(" · "), { back: true,
      star: { on: Favorites.hasRoute(p.id), toggle: () => { Favorites.toggleRoute({ id: p.id, no: r.no, type: r.type || p.type || null, city: p.city || r.city || "", start: r.start, end: r.end });
        // 화면을 통째로 다시 그리면 지도가 되돌아가므로 별만 바꿈
        const b = root.querySelector(".bar-star"), on = Favorites.hasRoute(p.id);
        b?.classList.toggle("on", on); b?.setAttribute("aria-pressed", String(on)); } } }) +
      `<div class="map-slot"></div><div class="under-map rfix"><div id="status" class="status"></div><div class="racts"><button class="link pad" id="rrefresh">↻ 새로고침</button>${Edits.editing() ? `<button class="link pad" ${act(() => go("fix", r.id, { kind: "bus", city: p.city || r.city, no: r.no !== "노선" ? r.no : p.no, name: r.no }))}>✏️ 노선 모양 고치기</button>` : ""}</div><div id="rtimes"></div><div class="rlist" style="--c:${busColor(r.type)}"><div id="stops" class="list"></div><div class="rbuses" aria-hidden="true"></div></div></div>`;
    // 폰: 지도 앱처럼 지도가 화면 가득, 노선 이름·운행 줄·정류장 목록은 아래에서 끌어올리는 시트 (사용자 요청 2026-12-21 "웹은 이런식으로",
    // 네이버·카카오 노선 화면). 예전엔 지도 아래 칸이 좁아 정류장 목록이 안 보였음. 넓은 화면은 그대로 (지도는 오른쪽)
    if (!isWide()) {
      const under = root.querySelector(".under-map"), bar = root.querySelector("header.bar");
      // 시트 안에서도 노선 이름·운행 줄·기점 출발 시각 줄은 고정, 정류장 목록만 움직임 (사용자 요청 2026-12-21)
      const sh = document.createElement("div");
      sh.className = "hsheet rsheet";
      sh.innerHTML = `<div class="hgrab" aria-label="목록 크기 바꾸기"><i></i></div>`;
      sh.append(bar, under);
      // 새로고침은 시트 머리 오른쪽 단추로 (목록이 한 줄이라도 더 보이게)
      const rf = under.querySelector("#rrefresh");
      if (rf) { rf.className = "bar-act"; rf.textContent = "↻ 새로고침"; bar.append(rf); }
      root.append(sh);
      root.classList.add("routemap");
      // 끝까지 올리면 지도를 다 덮는 전체 화면, 끝까지 내리면 노선 화면을 나감 (사용자 요청 2026-12-21)
      const s = bottomSheet({ sheet: sh, host: root, body: under.querySelector(".rlist"), grab: [sh.querySelector(".hgrab"), bar, under.querySelector("#status"), under.querySelector("#rtimes")],
        topOf: () => 0, start: "half", onDismiss: () => { if (!alive) return; if (history.length > 1) history.back(); else go("home"); } });
      // 지도에서 정류장·버스를 누르면 목록이 그 줄로 가도록, 시트가 조금만 보일 때는 절반까지 올림
      // (손잡이 자체는 제 눌림으로 크기를 바꾸므로 뺌: 안 빼면 한 번 눌러 전체까지 올라감)
      sh.addEventListener("focusin", (e) => { if (s.state === "peek" && !e.target.closest?.(".hgrab")) s.set("half"); });
      timers.push(() => { root.classList.remove("routemap"); s.destroy?.(); });
    }
    // 공식 배차시간표가 있는 노선(전주·울산·천안·창원·대구·제주·진주·구미·안동·거제): 오늘 기점 출발 시각 전체
    B.routeDeps(r.id, r.no !== "노선" ? r.no : p.no).then((deps) => {
      const el = alive && root.querySelector("#rtimes");
      const list = B.todayDeps(deps);
      if (!list.length) return;
      depFL = [Math.min(...list), Math.max(...list)];
      depList = list;
      drawList();
      if (!el) return;
      const sn = seoulNow(), now = sn.h * 60 + sn.mi;
      const hm = (m) => String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
      el.innerHTML = `<details class="rtimes"><summary>오늘 기점 출발 시각 ${list.length}회 · ${esc(deps.source || "공식 배차시간표")}</summary><div class="tt">${list.map((m) => `<span class="${m < now ? "past" : ""}">${hm(m)}</span>`).join("")}</div></details>`;
    }).catch(() => {});
    // 첫차~막차를 거리 어림 대신 실제로 지난 시각에 맞춤 (2026-12-23 사용자)
    Promise.all([B.routeEdges(r.stops, p.id), B.withSegs(r, p.id)]).then(([e]) => { if (!alive) return; edges = e; drawList(); }).catch(() => {});
    // 하차("내릴 곳")·도착 알림 단추는 뺌: 웹은 화면을 끄거나 다른 앱으로 가면 알림을 받아 볼 수 없음 (사용자 요청 2026-12-21 "웹은 알림 해도 못 보니깐 지워줘")
    let tickNow = () => {};
    // 새로고침: 누르자마자 "다시 받는 중"으로 바꾸고(받지 못했어요가 그대로 남아 안 눌린 것 같았음) 받는 대로 그림
    root.querySelector("#rrefresh")?.addEventListener("click", () => {
      refreshing = true; drawList();
      Promise.resolve(tickNow()).finally(() => { refreshing = false; if (alive) drawList(); });
    });
    ctx.useMap(root.querySelector(".map-slot"));
    layerCard = document.createElement("div");
    layerCard.className = "side-card";
    // 넓은 화면은 지도가 오른쪽(#side)에 있고 지도 자리는 숨겨져 카드가 안 보였음 → 지도 쪽에
    (isWide() ? document.getElementById("side") : root.querySelector(".map-slot"))?.appendChild(layerCard);
    traffic = trafficLayer(() => { if (alive) drawMap(); });
    timers.push(() => { traffic?.destroy(); traffic = null; layerCard?.remove(); layerCard = null; });
    drawList(); drawMap();
    // 저장해 둔 모양이 있으면 바로 그리고, 서버에서 다른 모양이 오면 바꿔 그림.
    // 못 받으면(서버가 도로 길을 아직 못 만듦 → 정류장을 곧게 이음) 30초·1분 30초·3분 뒤 다시
    const gotShape = (s) => {
      if (!alive) return;
      shapeMissing = !(s && s.length >= 2);
      road = shapeMissing ? null : tidyRoad(s, stopPts()); snapped = null; linesOf = null; drawList(); drawMap();
    };
    const loadShape = (tries) => B.shape(r.id, r.city, r.stops, r.no !== "노선" ? r.no : p.no, tries ? {} : { onNewer: gotShape })
      .catch(() => null)
      .then((s) => {
        if (!alive) return;
        if (s && s.length >= 2) return gotShape(s);
        if (!road) gotShape(null);
        if (tries < 3) { const t = setTimeout(() => loadShape(tries + 1), [30000, 90000, 180000][tries]); timers.push(() => clearTimeout(t)); }
      });
    loadShape(0);
    const offIdle = MapView.onIdle(() => { drawMap(); loadNear(); });
    timers.push(() => offIdle());
    MapView.ready.then(loadNear);
    // 지도 빈 곳을 누르면 카드 닫기
    MapView.onTap(() => { if (layerCard) layerCard.style.display = "none"; });
    timers.push(() => MapView.onTap(null));
    // 누가 노선 모양·정류장 위치를 고치면 바로 다시 그림
    const offEdit = Edits.onChange(async () => {
      if (!alive) return;
      const r2 = await B.route(p.id, p.city).catch(() => null);
      if (r2 && alive) r.stops = r2.stops;
      const s2 = await B.shape(r.id, r.city, r.stops, r.no !== "노선" ? r.no : p.no).catch(() => null);
      if (!alive) return;
      road = tidyRoad(s2, stopPts()); snapped = null; linesOf = null; drawList(); drawMap();
    });
    timers.push(() => offEdit());
    // 이 노선엔 버스가 없는데 같은 번호의 다른 갈래로 다니고 있으면 알림 (구례 7-4 등, 1분마다)
    let sibAt = 0;
    const askSiblings = () => {
      if (!pos || pos.state !== "ok" || pos.buses.length) { siblings = []; return; }
      if (Date.now() - sibAt < 60000) return;
      sibAt = Date.now();
      B.siblingBuses(r).then((l) => { if (alive && !pos?.buses?.length) { siblings = l; drawList(); } }).catch(() => {});
    };
    // 버스 위치는 10초마다 받고(livePoll: 다른 앱에서 돌아오면 바로, 못 받으면 2·4·6초 뒤 다시), 새 좌표로 옮기는 동안 1초마다 다시 그림.
    // 다시 묻는 동안은 받은 지 2분이 안 된 위치를 그대로 둠 (예전엔 한 번 실패하면 버스가 다 사라지고 "받지 못했어요")
    async function tick({ lastTry = true } = {}) {
      // 정류장에서 연 노선: 그 정류장 도착 예정도 같이 새로 (머리줄을 정류장 화면과 같은 시간으로)
      const from = p.from && STOP_LIVE.get(B.legacyId(p.from));
      if (from) B.cardArrivals(from.stop).then((g) => { if (g.state === "ok") { STOP_LIVE.set(B.legacyId(p.from), { stop: from.stop, list: g.list, at: Date.now() }); if (alive) drawList(); } }).catch(() => {});
      const got = await B.positions(r, { gps: true });
      if (!alive) return;
      if (got.state === "failed" && !lastTry && fresh(pos)) return false;
      // 끝내 못 받아도 10분 안에 받은 위치가 있으면 비우지 않고 그대로 두고 "n분 전 위치"로 알림 (2026-12-20)
      if (got.state === "failed" && pos && pos.state === "ok" && pos.at && Date.now() - pos.at < 600000) { pos = { ...pos, stale: true }; drawList(); return false; }
      pos = got.state === "ok" ? { ...got, at: Date.now() } : got;
      askSiblings();
      learn(); drawList(); drawMap();
      return got.state !== "failed";
    }
    // 지도가 받아 둔 지역 전체 위치(초정밀 버스, 목포·춘천 등)에 이 노선 버스가 있으면 TAGO 답을 기다리지 않고 먼저 그림
    if (!pos) { const k = await B.klidMemoPositions(r).catch(() => null); if (k && alive && !pos) pos = { ...k, at: Date.now() }; }
    if (pos) { learn(); drawList(); drawMap(); }
    const poll = livePoll(tick, BUS_POS_MS);
    // 버스를 매초 다시 그림 (좌표가 있는 버스가 있고 화면이 보일 때만)
    const moveTimer = setInterval(() => { if (alive && road && !document.hidden && (pos?.buses || []).some((b) => b.lat != null)) drawMap(); }, 1000);
    timers.push(() => clearInterval(moveTimer));
    tickNow = () => poll.now();
    timers.push(() => poll.stop());
  };
  start();
  return () => { alive = false; timers.forEach((f) => f()); offRetry?.(); };
}

// ── 지도 탭 (좁은 화면: 지도 + 아래 카드 / 넓은 화면: 오른쪽 지도) ──
import { stopsMap, nearbyMarks, BUS_STOP_COLOR } from "./app.js";
import { thinDots } from "./mapdiff.js";
import { bottomSheet } from "./sheet.js";
import { stopRowInfo, clockMinutes } from "./routerows.js";
export function mapTab(root, p, ctx) {
  const focus = p.lat ? { id: p.id, lat: +p.lat, lng: +p.lng } : null;
  if (ctx.wide) {
    root.innerHTML = header("지도", "오른쪽 지도에서 정류장을 누르세요", { back: !!focus }) + note("지도를 확대하면 정류장이 보여요. 정류장을 누르면 아래에 카드가 나오고, 카드의 \"도착 정보\"를 누르면 실시간 도착이 보여요.");
  } else {
    root.innerHTML = header("지도", "확대하면 정류장이 보여요", { back: !!focus }) + `<div class="map-slot full"></div>`;
  }
  const slot = root.querySelector(".map-slot");
  ctx.useMap(slot);
  if (focus) MapView.view(focus.lat, focus.lng, 17);
  return stopsMap(ctx.wide ? document.getElementById("side") : slot, focus);
}
