// 홈 (폰 앱 홈과 같은 모양): 로고·"어디로 가시나요?"·지도 바로가기, 실시간 도착 카드, 바로가기(집·회사·즐겨찾기·최근), 최근 검색, 즐겨찾기, 내 주변 정류장, 교통방송 주파수(TBN). 공지는 맨 위 로고 줄 오른쪽.
import { bottomSheet } from "./sheet.js";
import { dataBadge, liveKind } from "./databadge.js";
import { rowLine } from "./stations.js";
import { esc, busColor, subwayColor, meters, distText, livePoll, getText } from "./core.js";
import { act, icon, note, bindInput, sectionHead, rollText, staggerIn, say } from "./ui.js";
import { go, isWide } from "./nav.js";
import { rough, sortPlaces } from "./rough.js";
import { searchSpot, askSpot, baseHtml, baseMode } from "./searchbase.js";
import { Favorites, FavOrder, Recent, SearchLog, HomeWork, Usage, byTime, timeScore } from "./store.js";
import { toKorean, weak, TIP } from "./suggest.js";
import { syncState } from "./favs.js";
import * as B from "./busdata.js";
import * as Sync from "./sync.js";
import { remember } from "./bus.js";
import { searchPlaces, findStations, pickPlace, similarNames } from "./places.js";
import { latestNotice, noticesReady } from "./more.js";
import { locate, geoMessage } from "./geo.js";
import { stopsMap, placeCard, openStation } from "./app.js";
import { searchLines } from "./subway.js";
import { MapView } from "./map.js";
import { ChipResults, SearchPins, chipNote } from "./chips.js";
import { tbnNear, tbnAppUrl, tbnWebUrl, fmText } from "./radio.js";

// 지역 도착(전주·제주·울산·대전·경기)을 기다리는 시간. 넘으면 TAGO 도착부터 (정류장 화면 bus.js 와 같은 값)
const QUICK_LOCAL_MS = 3000;
// 실시간 도착 카드가 한 번에 기다리는 시간. 넘으면 못 받은 것으로 보고 2·4·6초 뒤 다시 (늦게 온 답은 다음 번에 서버 저장분으로 바로 옴)
const LIVE_WAIT_MS = 8000;

const st = {
  q: "",
  near: null,
  nearNote: null,
  first: new Map(),
  // 실시간 도착 카드: idle | loading | ok | noperm | error
  live: { state: "idle", rows: null, at: 0, note: null },
};


/** 홈 정류장: 즐겨찾기 + 최근 본 정류장 중 이 시간대에 자주 연 것(3번 넘게, 2곳까지)을 지금 시간대에 자주 연 순서로 */
function homeStops(now = Date.now()) {
  const u = Usage.load(), fav = Favorites.stops.items, ids = new Set(fav.map((s) => s.id));
  const extra = Recent.stops.items.filter((s) => !ids.has(s.id) && timeScore(u[s.id], now) >= 3)
    .sort((a, b) => timeScore(u[b.id], now) - timeScore(u[a.id], now)).slice(0, 2).map((s) => ({ ...s, often: true }));
  // 순서를 직접 정했으면 그대로 (자주 본 정류장은 뒤에)
  return FavOrder.on ? [...fav, ...extra] : byTime([...fav, ...extra], u, now);
}

/** 아래 「홈」을 누름: 검색어를 지우고 처음 홈으로 (사용자 요청 2026-12-17 "홈 버튼 누르면 홈으로") */
export function reset() { st.q = ""; st.done = false; st.tab = null; ChipResults.close(); }

export function render(root, _p, ctx) {
  let alive = true;
  root.innerHTML = `<div class="homecard">
      <div class="brand">${logo()}<div class="grow"><b>타볼까</b><small>원하는 곳 어디든지! 모두가 함께 만들어가는 지도!</small></div></div>
      <button class="notipill newsbar" id="notice" title="뉴스 · 제보"><b>뉴스</b><span>${esc(latestNotice()?.title || "소식을 불러오는 중...")}</span></button>
      <label class="bigsearch">${icon("pin", 20)}<input id="q" type="search" placeholder=" " aria-label="장소, 정류장 이름·번호, 버스·지하철 노선 검색" value="${esc(st.q)}" autocomplete="off">
        <span class="phroll" aria-hidden="true"><span>정류장 이름이나 번호</span><span>버스 번호 (예: 102)</span><span>지하철역·장소·주소</span></span></label>
    </div>${ctx && !ctx.wide ? `<div class="map-slot home-map"></div><div class="hsheet"><div class="hgrab" aria-label="목록 크기 바꾸기"><i></i></div><div id="body"></div></div>` : `<div id="body"></div>`}`;
  const body = root.querySelector("#body");
  // 좁은 화면: 지도 앱처럼 지도가 화면 가득, 검색창은 지도 위에 떠 있고, 홈 내용은 아래에서 끌어올리는 시트 (sheet.js, 2026-12-19 디자인 개편)
  const sheetEl = root.querySelector(".hsheet");
  let sheet = null;
  if (sheetEl) {
    root.classList.add("homemap");
    // 로고 줄은 시트 머리로 (지도 위에는 뉴스 줄과 검색창)
    const brand = root.querySelector(".brand");
    sheetEl.insertBefore(brand, body);
    sheet = bottomSheet({ sheet: sheetEl, host: root, body, grab: [sheetEl.querySelector(".hgrab"), brand],
      topOf: () => root.querySelector(".homecard").getBoundingClientRect().bottom - root.getBoundingClientRect().top + 8, start: st.sheet || "half",
      onChange: (s) => { st.sheet = s; } });
  }
  /** 시트를 그 자리로 (좁은 화면만) */
  const sheetTo = (s) => { if (sheet && sheet.state !== s) sheet.set(s); };
  // 뉴스(공지사항): 검색창 바로 위 한 줄 (사용자 요청 2026-12-21 "공지 말고 뉴스로, 검색창 위로". 전에는 로고 줄 오른쪽)
  root.querySelector("#notice").addEventListener("click", () => go("notices"));
  // 처음 열 때는 공지를 아직 못 받았을 수 있음 → 받은 뒤 제목 채움 (전에는 "공지사항"으로 남았음)
  noticesReady().then(() => { const s = alive && root.querySelector("#notice span"); if (s) s.textContent = latestNotice()?.title || "새 소식이 없어요"; });
  const mapSlot = root.querySelector(".home-map");
  let stopMap = null;
  if (mapSlot) { ctx.useMap(mapSlot); stopMap = stopsMap(mapSlot, null); }
  // 지도에서 장소·정류장을 눌러 카드가 뜨면 시트를 조금(peek)으로 내려 카드와 지도가 보이게 (전에는 시트가 카드를 덮었음, 2026-12-21)
  let cardOpen = false;
  const cardObs = mapSlot && new MutationObserver(() => {
    const open = [...mapSlot.querySelectorAll(".side-card")].some((c) => c.style.display && c.style.display !== "none" && c.childElementCount);
    if (open && !cardOpen) sheetTo("peek");
    cardOpen = open;
  });
  cardObs?.observe(mapSlot, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
  let seq = 0;

  // 지도 위 분류 단추(음식점·카페…)를 켜면 홈 자리에 그 결과 목록 (카카오·네이버 지도처럼, 2026-12-17 사용자). 검색어가 있으면 검색 결과가 먼저
  const drawChip = (c) => {
    const rows = c.items.map((x, i) => `<button class="row" data-ci="${i}">${icon("pin", 20)}<span class="grow"><b>${esc(x.name)}</b><small>${esc([x.sub, distText(x.dist)].filter(Boolean).join(" · "))}</small></span></button>`).join("");
    body.innerHTML = `<div class="chiphead"><b class="grow">${esc(c.name)}</b><button class="link" id="chipx">닫기</button></div>` +
      `<p class="muted chipnote">${chipNote(c)}${c.state === "fail" && !c.far ? ` · <button class="link" id="chipre">다시 시도</button>` : ""}</p>` +
      (rows ? `<div class="list">${rows}</div>` : "");
    body.querySelector("#chipx").addEventListener("click", () => ChipResults.close());
    body.querySelector("#chipre")?.addEventListener("click", () => ChipResults.retry());
    body.querySelectorAll("button[data-ci]").forEach((b) => b.addEventListener("click", () => {
      const x = c.items[+b.dataset.ci];
      if (!x) return;
      ChipResults.open(x);
      sheetTo("peek");   // 좁은 화면: 카드가 뜨는 지도가 보이게 시트를 내림
    }));
  };
  const offChip = ChipResults.on(() => { if (alive && !st.q.trim()) draw(); });
  // 교통방송 칸: 지도가 준비되거나 옮겨지면 (위치를 모를 때 지도 가운데 기준) 그 칸만 다시
  const paintRadio = () => { const el = alive && body.querySelector("#radio"); if (el) el.innerHTML = radioSection(); return !!el?.innerHTML; };
  const offRadio = MapView.onIdle(paintRadio);
  // 처음 그릴 때는 지도가 아직 없어 가운데를 모름: 생길 때까지 잠깐씩 다시 (최대 약 10초)
  let radioTries = 0;
  const radioRetry = () => { if (alive && !paintRadio() && ++radioTries < 14) setTimeout(radioRetry, 700); };
  setTimeout(radioRetry, 300);

  let wasTyping = false;
  // 좁은 화면에서 찾는 중이면 지도를 접어 결과를 검색창 바로 밑에 (사용자 요청 2026-12-17: 결과가 지도 밑이라 키보드에 가려짐)
  const foldMap = () => {
    if (!mapSlot) return;
    // 시트가 있으면 지도를 접지 않고 시트를 올림: 치는 중이면 전체(키보드 위로 결과), 결과를 보면 절반(지도의 핀이 보이게)
    if (sheet) {
      if (st.q.trim()) sheetTo(st.done ? "half" : "full");
      else if (sheet.state === "full" && wasTyping) sheetTo("half");
      wasTyping = !!st.q.trim();
      return;
    }
    const hide = !!st.q.trim() && !st.done, was = mapSlot.style.display === "none";
    if (hide === was) return;
    mapSlot.style.display = hide ? "none" : "";
    if (!hide) MapView.relayout();   // 다시 펼치면 지도 크기를 바로 맞춤 (그다음 결과에 맞춰 옮김)
  };
  // ── 검색 (카카오·네이버 지도처럼, 2026-12-17 사용자) ──
  // 치는 중: 지도를 접고 검색창 바로 밑에 미리 보기(장소·정류장·노선 몇 개, 가까운 순, 거리).
  // 검색(엔터·「결과 보기」): 지도를 펴고 장소·노선·정류장 탭, 지도에 핀, 「현 지도에서 검색」
  let found = null, fitKey = "", rebtn = null, keepFit = false;
  const PIN = "#E5483F";
  // 거리는 내 위치에서 (모르면 순서를 세운 자리인 지도 가운데에서)
  const km = (f, p) => {
    const me = MapView.me() || (f.at && [f.at.lat, f.at.lng]);
    return me && p && Number.isFinite(p.lat) ? distText(meters(me[0], me[1], p.lat, p.lng)) : null;
  };
  const orderText = (f) => (f.at.mine ? "내 위치에서 가까운 순" : (baseMode() === "me" ? "내 위치를 아직 몰라 " : "") + "지도 가운데에서 가까운 순" + (MapView.me() ? " · 거리는 내 위치에서" : ""));
  // 줄 오른쪽 「출발」·「도착」: 화면을 옮겨 다시 찾지 않고 바로 길찾기로
  const ends = (k, i, name) => `<button class="mini" data-end="from:${k}:${i}" aria-label="${esc(name)} 출발로">출발</button><button class="mini" data-end="to:${k}:${i}" aria-label="${esc(name)} 도착으로">도착</button>`;
  const placeRow = (f, pl, i) => `<div class="row srow"><button class="grow plain" data-pi="${i}">${icon("pin", 20)}<span class="grow"><b>${esc(pl.name)}</b><small>${esc([km(f, pl), pl.category, pl.address].filter(Boolean).join(" · "))}</small></span></button>${ends("p", i, pl.name)}</div>`;
  const stopRow = (f, s, i) => { remember(s); return `<div class="row srow"><button class="grow plain" data-si="${i}">${icon("bus", 20)}<span class="grow"><b>${esc(s.name)}</b><small data-sinfo="${i}">${esc([km(f, s), s.no ? "정류장 번호 " + s.no : null].filter(Boolean).join(" · "))}</small></span></button>${ends("s", i, s.name)}</div>`; };
  const stationRow = (f, g, i) => `<div class="row srow"><button class="grow plain" data-gi="${i}">${icon("subway", 20)}<span class="grow"><b>${esc(stName(g))}</b><small>${esc([km(f, g), (g.lines || []).join(" · ")].filter(Boolean).join(" · "))}</small></span></button>${ends("g", i, stName(g))}</div>`;
  const lineRow = (L, i) => `<button class="row" data-li="${i}">${icon("subway", 20)}<span class="badge" style="background:${L.color}">${esc(L.name.slice(0, 8))}</span><b class="grow">${esc(L.name)}</b></button>`;
  const routeRow = (x, i) => `<button class="row" data-ri="${i}">${icon("bus", 20)}<span class="badge" style="background:${busColor(x.type)}">${esc(x.no)}</span><span class="grow"><small>${esc([x.cityName, x.start && x.end ? `${x.start} ↔ ${x.end}` : x.start || x.end].filter(Boolean).join(" · "))}</small></span></button>`;
  const stName = (g) => (/역$/.test(g.name) ? g.name : g.name + "역");
  const leave = () => { SearchLog.add(st.q); st.q = ""; st.done = false; st.tab = null; SearchPins.set([]); };
  // 장소를 누르면 지도에서 그 자리와 장소 카드 (주소·입주 시설·가까운 역 + 출발·경유·도착). 전에는 바로 길찾기로 넘어가 어디인지 볼 수 없었음 (2026-12-30)
  const openPlace = (pl) => {
    SearchLog.add(st.q);
    // 결과 모두가 보이게 맞추는 것은 건너뜀 (누른 곳으로 바로)
    st.done = true; st.tab = "place"; keepFit = true; draw(); keepFit = false;
    MapView.view(pl.lat, pl.lng, 17);
    placeCard([pl.lat, pl.lng], pl);
    sheetTo("peek");
  };
  // 역 번호를 받아야 열 수 있음: 받을 때까지(못 받으면 계속) 결과를 그대로 둠
  const openGroup = async (g) => { SearchLog.add(st.q); if (await openStation(g, g.lines[0], () => alive)) { st.q = ""; st.done = false; st.tab = null; } };
  const openStop = (s) => { leave(); go("stop", s.id, { lat: s.lat, lng: s.lng }); };
  /** 목록 단추에 할 일 붙이기 + 정류장은 서는 노선 번호와 방면(다음 정류장)을 늦게 채움 */
  const bindRows = (f, places, stops, my) => {
    body.querySelectorAll("button[data-pi]").forEach((b) => b.addEventListener("click", () => openPlace(places[+b.dataset.pi])));
    body.querySelectorAll("button[data-si]").forEach((b) => b.addEventListener("click", () => openStop(stops[+b.dataset.si])));
    body.querySelectorAll("button[data-gi]").forEach((b) => b.addEventListener("click", () => openGroup(f.stations[+b.dataset.gi])));
    body.querySelectorAll("button[data-li]").forEach((b) => b.addEventListener("click", () => { const L = f.lines[+b.dataset.li]; leave(); go("subwayline", L.id, { line: L.name }); }));
    body.querySelectorAll("button[data-ri]").forEach((b) => b.addEventListener("click", () => { const x = f.routes[+b.dataset.ri]; leave(); go("route", x.id, { city: x.city, no: x.no, type: x.type }); }));
    body.querySelectorAll("button[data-end]").forEach((b) => b.addEventListener("click", () => {
      const [end, k, i] = b.dataset.end.split(":"), x = (k === "p" ? places : k === "g" ? f.stations : stops)[+i];
      if (!x) return;
      leave();
      pickPlace(end, { name: k === "g" ? stName(x) : x.name, lat: x.lat, lng: x.lng, address: x.address || null });
    }));
    body.querySelectorAll("button[data-say]").forEach((b) => b.addEventListener("click", () => {
      st.q = b.dataset.say; st.done = false; st.tab = null;
      const inp = root.querySelector("#q");
      if (inp) inp.value = st.q;
      draw();
    }));
    const info = stops.map(() => ({ n: null, t: null }));
    const fill = (i) => {
      const el = body.querySelector(`[data-sinfo="${i}"]`);
      if (el && my === seq) el.textContent = [km(f, stops[i]), stops[i].no ? "정류장 번호 " + stops[i].no : null, info[i].n, info[i].t ? info[i].t + " 방면" : null].filter(Boolean).join(" · ");
    };
    B.routeNoLabels(stops.slice(0, 12)).then((ls) => ls.forEach((l, i) => { if (l) { info[i].n = l; fill(i); } })).catch(() => {});
    stops.slice(0, 15).forEach((s, i) => {
      if (!s.routes || !s.routes.length) return;
      B.towardOf(s, s.routes.slice(0, 4).map((id) => ({ id, city: s.city }))).then((t) => { if (t) { info[i].t = t; fill(i); } }).catch(() => {});
    });
  };
  /** 비슷한 이름 단추 줄 (f.say: 추천 말들). 처음 부르면 찾기 시작하고, 찾으면 다시 그림 */
  const sayRow = (f) => {
    const none = f.places != null && weak(f.q, f.places.map((p) => p.name), f.stations.length + f.stops.length + f.lines.length + f.routes.length);
    if (f.say === undefined && (none || f.ko)) {
      f.say = f.ko ? [f.ko] : [];
      if (none) similarNames(f.ko || f.q).then((l) => {
        f.say = [...new Set([...f.say, ...l])].slice(0, 5);
        if (f.say.length && found === f && alive && st.q.trim() === f.q) draw();
      }).catch(() => {});
    }
    return f.say?.length ? `<div class="didyou">혹시 ${f.say.map((w) => `<button class="pillbtn" data-say="${esc(w)}">${esc(w)}</button>`).join("")} 을(를) 찾으세요?</div>` : "";
  };
  const dropRebtn = () => { rebtn?.remove(); rebtn = null; };
  let enterKey = null;
  function paintSearch(f) {
    const my = seq, q = f.q, places = f.places || [];
    if (f.places != null) say(`${q} 검색 결과: 장소 ${places.length}곳, 역 ${f.stations.length}곳, 정류장 ${f.stops.length}곳, 노선 ${f.lines.length + f.routes.length}개`);
    if (!st.done) {
      // 치는 중: 미리 보기
      SearchPins.set([]); dropRebtn();
      const ps = places.slice(0, 4), ss = f.stops.slice(0, 6), ls = f.lines.slice(0, 2), rs = f.routes.slice(0, 4);
      const lineList = ls.length || rs.length ? sectionHead("노선") + `<div class="list">${ls.map(lineRow).join("")}${rs.map(routeRow).join("")}</div>` : "";
      body.innerHTML = baseHtml(() => { found = null; draw(); }) + `<div class="list"><button class="row" id="seeall">${icon("search", 20)}<b class="grow">「${esc(q)}」 검색 결과 보기</b></button></div>` + sayRow(f) + (f.routes.sure ? lineList : "") +   // 적은 번호의 노선이 있으면 노선부터
        (f.stations.length ? sectionHead("지하철역") + `<div class="list">${f.stations.map((g, i) => stationRow(f, g, i)).join("")}</div>` : "") +
        (f.places == null ? note("장소 찾는 중...") : ps.length ? sectionHead("장소") + `<div class="list">${ps.map((pl, i) => placeRow(f, pl, i)).join("")}</div>` : "") +
        (ss.length ? sectionHead("정류장") + `<div class="list">${ss.map((s, i) => stopRow(f, s, i)).join("")}</div>` : "") +
        (f.routes.sure ? "" : lineList) +
        (f.places != null && !ps.length && !f.stations.length && !ss.length && !ls.length && !rs.length ? note(f.placesFailed ? "장소 검색이 지금 잘 안 돼요. 잠시 뒤에 다시 해 주세요" : "찾는 장소·정류장·노선이 없어요. " + TIP) + (f.placesFailed ? `<div class="list"><button class="row" id="placeretry"><b class="grow">↻ 다시 찾기</b></button></div>` : "")
          : f.placesFailed ? note("장소는 지금 찾지 못했어요. 역·정류장·노선만 보여요") + `<div class="list"><button class="row" id="placeretry"><b class="grow">↻ 장소 다시 찾기</b></button></div>` : "") +
        `<div class="list"><button class="row" id="aibtn">${icon("pin", 20)}<span class="grow"><b>AI로 장소 찾기</b><small>「${esc(q)}」에 맞는 곳을 AI가 찾아요</small></span></button></div><div id="aiplaces"></div>`;
      body.querySelector("#seeall").addEventListener("click", () => { SearchLog.add(st.q); st.done = true; draw(); });
      body.querySelector("#aibtn")?.addEventListener("click", () => aiPlaces(q, my));
      body.querySelector("#placeretry")?.addEventListener("click", () => { found = null; draw(); });
      bindRows(f, ps, ss, my);
      return;
    }
    // 검색 결과: 탭 (장소를 먼저, 없으면 정류장, 그다음 노선)
    const nRoute = f.lines.length + f.routes.length;
    if (!st.tab) st.tab = f.routes.sure ? "route" : f.places == null || places.length ? "place" : f.stops.length || f.stations.length ? "stop" : "route";
    const tab = (k, label, n) => `<button class="stab${st.tab === k ? " on" : ""}" data-tab="${k}">${label}${n != null ? ` <small>${n}</small>` : ""}</button>`;
    let list = "", pins = [];
    if (st.tab === "place") {
      const ps = places.slice(0, 15);
      list = f.places == null ? note("장소 찾는 중...") : ps.length ? `<div class="list">${ps.map((pl, i) => placeRow(f, pl, i)).join("")}</div>`
        : f.placesFailed ? note("장소 검색이 지금 잘 안 돼요. 서버가 잠깐 답하지 못했어요. 잠시 뒤에 다시 눌러 주세요") + `<div class="list"><button class="row" id="placeretry"><b class="grow">↻ 다시 찾기</b></button></div>`
        : note("찾은 장소가 없어요. 지도를 옮겨 「현 지도에서 검색」을 눌러 보세요");
      pins = ps.map((pl, i) => ({ id: "sp:p:" + i, lat: pl.lat, lng: pl.lng, color: PIN, ring: "#fff", r: 9, label: i < 10 ? pl.name : null, labelColor: PIN }));
    } else if (st.tab === "stop") {
      const ss = f.stops.slice(0, 60);
      list = ss.length || f.stations.length ? `<div class="list">${f.stations.map((g, i) => stationRow(f, g, i)).join("")}${ss.map((s, i) => stopRow(f, s, i)).join("")}</div>` : note("찾은 정류장이 없어요. 정류장 안내판의 번호로도 찾을 수 있어요");
      pins = ss.slice(0, 30).map((s, i) => ({ id: "sp:s:" + i, lat: s.lat, lng: s.lng, color: PIN, ring: "#fff", r: 10, bus: true, label: i < 10 ? s.name : null, labelColor: PIN }));
      pins = [...f.stations.map((g, i) => ({ id: "sp:g:" + i, lat: g.lat, lng: g.lng, color: PIN, ring: "#fff", r: 10, label: stName(g), labelColor: PIN })), ...pins];
    } else {
      list = nRoute ? `<div class="list">${f.lines.map(lineRow).join("")}${f.routes.map(routeRow).join("")}</div>` + (f.routes.more ? note(B.moreRoutes(f.routes)) : "") : note("찾은 노선이 없어요. 버스 번호나 「2호선」처럼 찾아보세요");
    }
    body.innerHTML = `<div class="stabs">${tab("place", "장소", f.places == null ? null : places.length)}${tab("route", "노선", nRoute)}${tab("stop", "정류장·역", f.stops.length + f.stations.length)}</div>` +
      baseHtml(() => { found = null; draw(); }) + (f.at ? `<p class="muted chipnote">${orderText(f)}</p>` : "") + sayRow(f) + list;
    body.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { st.tab = b.dataset.tab; draw(); }));
    body.querySelector("#placeretry")?.addEventListener("click", () => { found = null; draw(); });
    // 결과가 처음 나올 때(검색어·탭이 바뀔 때)만 줄이 차례로 떠오름 (사용법 안내 2쪽처럼). 장소가 늦게 와서 다시 그릴 때는 그대로
    const ek = q + "|" + st.tab + "|" + (st.tab === "place" ? f.places != null : 1);
    if (ek !== enterKey) { enterKey = ek; staggerIn(body.querySelector(".list")); }
    bindRows(f, st.tab === "place" ? places.slice(0, 15) : [], st.tab === "stop" ? f.stops.slice(0, 60) : [], my);
    SearchPins.set(pins, (d) => { const [, k, i] = d.id.split(":"); if (k === "p") openPlace(places[+i]); else if (k === "g") openGroup(f.stations[+i]); else openStop(f.stops[+i]); });
    // 결과가 보이게 지도를 맞춤 (탭·결과가 바뀔 때 한 번). 지도 가운데 15km 안 결과가 있으면 그것만 (멀리 같은 이름까지 넣으면 나라 전체로 멀어짐)
    const key = st.tab + "|" + pins.map((p) => p.id + p.lat).join(",");
    if (pins.length && key !== fitKey) {
      fitKey = key;
      const near = f.at ? pins.filter((p) => meters(f.at.lat, f.at.lng, p.lat, p.lng) < 15000) : [];
      const use = (near.length ? near : pins).slice(0, 15);
      if (keepFit) { /* 누른 곳으로 openPlace 가 옮김 */ } else if (use.length === 1) MapView.view(use[0].lat, use[0].lng, 16); else MapView.fit(use.map((p) => [p.lat, p.lng]));
    }
    // 「현 지도에서 검색」: 지금 보는 지도 안에서 장소를 다시 찾음 (브이월드 bbox)
    if (st.tab === "place" && !rebtn) {
      rebtn = document.createElement("button");
      rebtn.className = "rebtn";
      rebtn.textContent = "↻ 현 지도에서 검색";
      for (const ev of ["pointerdown", "mousedown", "touchstart", "dblclick"]) rebtn.addEventListener(ev, (e) => e.stopPropagation());
      rebtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const b = MapView.bounds(), c = MapView.center();
        if (!b || !c || !found) return;
        const r = Math.min(20, Math.max(0.5, meters(b.s, b.w, b.n, b.e) / 2000));
        const f1 = found;
        rebtn.textContent = "찾는 중...";
        const ps = await searchPlaces(f1.q, { lat: c[0], lng: c[1] }, r.toFixed(1)).catch(() => { const e = []; e.failed = true; return e; });
        if (rebtn) rebtn.textContent = "↻ 현 지도에서 검색";
        if (found !== f1 || !alive) return;
        f1.at = { lat: c[0], lng: c[1], mine: false };
        f1.dist = (p) => meters(c[0], c[1], p.lat, p.lng);
        f1.places = ps.filter((pl) => !/정류장|승강장/.test(pl.category || "")).sort((a, z) => f1.dist(a) - f1.dist(z));
        f1.placesFailed = !!ps.failed && !f1.places.length;
        fitKey = "keep|" + Date.now();   // 지도는 그대로
        draw();
      });
      MapView.el.appendChild(rebtn);
    } else if (st.tab !== "place") dropRebtn();
  }

  let chipShown = false;
  const draw = async () => {
    if (!alive) return;
    foldMap();
    if (!st.q.trim()) { SearchPins.set([]); dropRebtn(); }
    if (!st.q.trim() && ChipResults.now) { if (sheet && sheet.state === "peek" && !chipShown) sheetTo("half"); chipShown = true; drawChip(ChipResults.now); return; }
    chipShown = false;
    if (st.q.trim()) {
      const my = ++seq;
      if (st.q.trim().length < 2) { SearchPins.set([]); body.innerHTML = note("두 글자 이상 입력해 주세요"); return; }
      // 같은 검색어면 받아 둔 결과로 (탭을 바꾸거나 결과 보기로 넘어갈 때 다시 묻지 않게)
      if (!found || found.q !== st.q.trim()) {
        body.innerHTML = note("찾는 중...");
        const mid = askSpot(), at = searchSpot();
        // 정류장 이름 찾기는 기기 안에서 (이름 목록 파일만 받음, 검색어·위치는 보내지 않음). 정류장 번호·버스 노선 번호·지하철 노선으로도 (2026-12-07)
        // 이름 목록 파일은 검색어로 "시작"하는 이름만 있어서, 가까운 순의 기준 자리 둘레(약 8km) 정류장 중 이름에 검색어가 든 것도 ("전북교육청 동암고")
        const key = st.q.trim().replace(/ /g, ""), d = 0.07;
        let [named, byNo, routes, lines, stations, around] = await Promise.all([
          B.searchStops(st.q, 60).catch(() => null), B.searchStopsByNo(st.q).catch(() => []), B.searchRoutes(st.q, 30, at).catch(() => []), searchLines(st.q).catch(() => []), findStations(st.q, at).catch(() => []),
          at ? B.stopsIn(at.lat - d, at.lng - d * 1.2, at.lat + d, at.lng + d * 1.2, 100000).then((ss) => ss.filter((s) => s.name.replace(/ /g, "").includes(key))).catch(() => []) : [],
        ]);
        if (my !== seq || !alive) return;
        const seen = new Set(byNo.map((s) => s.id));
        for (const s of around) if (!seen.has(s.id) && !(named || []).some((x) => x.id === s.id)) (named = named || []).push(s);
        // 정류장은 가까운 순: 내 위치나 지도 가운데 가운데 고른 쪽 (searchbase.js, 2026-12-23 사용자). 번호로 찾은 것은 맨 앞
        const dist = (p) => (at ? meters(at.lat, at.lng, p.lat, p.lng) : 0);
        const stops = [...byNo, ...(named || []).filter((s) => !seen.has(s.id)).sort((a, b) => dist(a) - dist(b))];
        found = { q: st.q.trim(), at, stops, routes, lines, stations, places: null, dist, ko: toKorean(st.q) };
        // 장소 (공공 장소 검색 /w/pub/place): 받는 대로 채움. 버스 정류장·승강장은 「정류장」에 있으니 뺌
        const f0 = found;
        // 서버에는 약 1km 로 뭉뚱그린 자리만 보내고 (askSpot), 정확한 자리는 받은 뒤 순서에만 씀
        searchPlaces(st.q, mid).catch(() => { const e = []; e.failed = true; return e; }).then((ps) => {
          f0.places = ps.filter((pl) => !/정류장|승강장/.test(pl.category || ""));
          if (at) f0.places = sortPlaces(f0.places, f0.q, at);
          f0.placesFailed = !!ps.failed && !f0.places.length;
          if (found === f0 && alive && st.q.trim() === f0.q) draw();
        });
      }
      paintSearch(found);
      return;
    }
    const favStops = homeStops(), favSt = Favorites.stations.items, favR = Favorites.routes.items, anyFav = favStops.length || favSt.length || favR.length, rec = Recent.places.items, words = SearchLog.words.items;
    const home = HomeWork.home, work = HomeWork.work, school = HomeWork.school;
    const tile = (label, ic, run) => `<button class="tile" ${act(run)}><span class="tile-ic">${icon(ic, 26)}</span><span>${label}</span></button>`;
    body.innerHTML = `${liveSection()}
      <div class="tiles">
        ${tile("집", "home", () => (home ? startDirections(home) : go("navi")))}
        ${tile("회사", "work", () => (work ? startDirections(work) : go("navi")))}
        ${tile("학교", "school", () => (school ? startDirections(school) : go("navi")))}
        ${tile("즐겨찾기", "star", () => body.querySelector("#fav")?.scrollIntoView({ behavior: "smooth" }))}
        ${tile("최근", "clock", () => body.querySelector("#rec")?.scrollIntoView({ behavior: "smooth" }))}
      </div>
      ${words.length ? `<section class="sec"><h3 class="flex"><span class="grow">최근 검색</span><button class="link" aria-label="최근 검색 ${st.wordEdit ? "지우기 끝내기" : "지우기"}" ${act(() => { st.wordEdit = !st.wordEdit; draw(); })}>${st.wordEdit ? "끝내기" : "지우기"}</button></h3><div class="pills">${words.slice(0, st.wordEdit ? 10 : 6).map((w) => st.wordEdit
        ? `<button class="pillbtn" aria-label="${esc(w)} 지우기" ${act(() => { SearchLog.remove(w); if (!SearchLog.words.items.length) st.wordEdit = false; draw(); })}>${esc(w)} ✕</button>`
        : `<button class="pillbtn" ${act(() => searchWord(w))}>${esc(w)}</button>`).join("")}</div></section>` : ""}
      <section id="rec" class="sec"><h3 class="flex"><span class="grow">최근 목적지</span>${rec.length ? `<button class="link" ${act(() => { st.recEdit = !st.recEdit; draw(); })}>${st.recEdit ? "끝내기" : "지우기"}</button>` : ""}</h3>${rec.length ? `<div class="pills">${rec.slice(0, st.recEdit ? 10 : 6).map((p) => st.recEdit
        ? `<button class="pillbtn" aria-label="${esc(p.name)} 지우기" ${act(() => { Recent.removePlace(p); if (!Recent.places.items.length) st.recEdit = false; draw(); })}>${esc(p.name)} ✕</button>`
        : `<button class="pillbtn" ${act(() => startDirections(p))}>${esc(p.name)}</button>`).join("")}</div>` : `<p class="muted">길찾기한 곳이 여기에 남아요.</p>`}</section>
      <section id="fav" class="sec"><h3 class="flex"><span class="grow">즐겨찾기${anyFav ? favSync() : ""}</span>${anyFav ? `<button class="link" ${act(() => go("favs"))}>관리</button>` : ""}</h3>${anyFav ? `<div class="card">${[
        ...favStops.map((s) => {
          remember(s);
          const got = st.first.get(s.id), a = got?.a;
          // 못 받은 것·실시간이 없는 곳을 "오는 버스 없음"과 다르게
          const right = !got ? "..." : got.no === "failed" ? "받지 못했어요" : got.no === "unsupported" ? "실시간 없음" : !a ? got.rest || "오는 버스 없음" : B.homeEta(a, Math.floor((Date.now() - got.at) / 1000));
          return `<button class="crow" ${act(() => go("stop", s.id, { lat: s.lat, lng: s.lng }))}>
            <span class="badge" style="background:${a ? busColor(a.routeType) : "#2563EB"}">${a ? esc(a.routeNo) : icon("bus", 16)}</span>
            <b class="grow">${esc(s.name)}${s.often ? ` <small class="muted">이 시간 자주</small>` : ""}</b><span class="eta-s ${a && (a.arrSeconds ?? 999) <= 180 ? "soon" : ""}">${esc(right)}</span></button>`;
        }),
        ...favSt.map((s) => `<button class="crow" ${act(() => go("subway", s.id, { name: s.name, line: s.line }))}>
            <span class="badge" style="background:${subwayColor(rowLine(s))}">${icon("subway", 16)}</span><b class="grow">${esc(s.name)}</b><span class="muted">${esc(rowLine(s))}</span></button>`),
        ...favR.map((r) => `<button class="crow" ${act(() => go("route", r.id, { city: r.city, no: r.no, type: r.type || "" }))}>
            <span class="badge" style="background:${busColor(r.type)}">${esc(r.no)}</span><b class="grow">${esc([r.start, r.end].filter(Boolean).join(" ↔ ") || "버스 노선")}</b></button>`),
      ].join("")}</div>` : `<p class="muted">정류장·역·노선 화면의 ☆ 를 누르면 여기에 모여요.</p>`}</section>
      <section class="sec"><h3 class="flex"><span class="grow">내 주변 정류장</span>${"geolocation" in navigator ? `<button class="link" ${act(findNear)}>${st.near ? "다시 찾기" : "찾기"}</button>` : ""}</h3>
        ${st.nearNote ? `<p class="muted">${esc(st.nearNote)}</p>` : !st.near ? `<p class="muted">"찾기"를 누르면 지금 있는 곳 근처 정류장이 보여요.</p>` : ""}
        ${st.near && st.near.length ? `<div class="card">${st.near.map((s) => { remember(s); return `<button class="crow" ${act(() => go("stop", s.id, { lat: s.lat, lng: s.lng }))}>
            <span class="badge" style="background:var(--primary)">${icon("bus", 16)}</span><b class="grow">${esc(s.name)}</b><span class="muted">${s.no ? "정류장 번호 " + esc(s.no) : ""}</span></button>`; }).join("")}</div>` : ""}
      </section>
      <div id="radio">${radioSection()}</div>`;
  };

  /** 즐겨찾기 제목 옆 연동 상태: 켜 둔 사람에게만 짧게 */
  function favSync() {
    const s = syncState();
    return s.on ? ` <small class="muted${s.bad ? " warnline" : ""}">${esc(s.bad ? s.title : s.text)}</small>` : "";
  }

  /** 교통방송 TBN: 지금 위치(모르면 지도 가운데)에서 잡히는 주파수 + TBN 앱·누리집 (2026-12-18 사용자) */
  function radioSection() {
    const c = st.here || MapView.center();
    const r = c && tbnNear(c[0], c[1]);
    if (!r) return "";
    const relay = r.mhz !== r.main ? ` · 이 근처 중계 (대표 ${fmText(r.main)})` : "";
    return `<section class="sec"><h3>교통방송</h3><div class="card"><div class="crow radio">
        <span class="badge" style="background:#0E7C66">FM</span>
        <span class="grow"><b>TBN ${esc(r.name)}교통방송 <span class="blue">${fmText(r.mhz)}</span></b><small class="muted">${st.here ? "지금 위치" : "지도 가운데"} 기준${relay}</small></span></div>
        <div class="flexrow radio-btns"><a class="mini" href="${esc(tbnAppUrl())}">TBN 앱 열기</a><a class="mini" href="${esc(tbnWebUrl(r.areaCode))}" target="_blank" rel="noopener">누리집에서 듣기</a></div></div></section>`;
  }

  /* ───────── 실시간 도착 카드 ───────── */
  let liveSeq = 0;
  // 정류장 id → 방면 (다음 정류장 이름, 모르면 ""). 한 번 구하면 기억
  const liveToward = new Map();
  // 도착을 정말 받았는지: 빈 목록인데 일부 자료(TAGO 등)를 못 받았으면 "버스 없음"이 아니라 못 받은 것
  // (지역 도착이 늦어 TAGO 로 물었는데 TAGO 도 막혔을 때 "700m 안에 없어요"·"도착 정보 없음"으로 보였음)
  const received = (x) => x.state === "ok" && (x.list.length > 0 || !x.partial);
  function liveSection() {
    const L = st.live;
    let rows = "";
    if (L.state === "loading" || L.state === "idle") {
      rows = `<div class="live-skel shimmer"><i></i><i></i></div>`;
    } else if (L.state === "noperm" || L.state === "error") {
      // 위치를 못 쓰면(거절·꺼짐) 위 검색칸으로 바로 이어 줌: 처음 온 사람이 "위치를 찾지 못했어요"에서 멈추지 않게 (2026-11-22 점검)
      rows = `<p class="live-note">${esc(L.note || "위치를 확인하지 못했어요.")}</p>
        ${L.state === "noperm" ? `<button class="live-more" ${act(searchByName)}>정류장 이름으로 찾기</button>` : ""}
        <button class="live-more" ${act(paintLive)}>다시 시도</button>`;
    } else if (!L.rows || !L.rows.length) {
      rows = `<p class="live-note">${esc(L.rest ? `가까운 정류장: ${L.rest}` : "700m 안에 도착 정보가 있는 정류장이 없어요.")}</p>
        <button class="live-more" ${act(findNear)}>내 주변 정류장 보기</button>`;
    } else {
      rows = L.rows.map(({ stop, a, m }, i) => {
        const text = B.homeEta(a, Math.floor((Date.now() - L.at) / 1000));
        const soon = (a.arrSeconds ?? 999) <= 30;
        // 정류장 방면 (다음 정류장 이름): 길 건너 같은 이름 정류장을 구별 (사용자 요청 2026-12-17)
        const toward = liveToward.get(stop.id);
        const meta = [toward ? toward + " 방면" : null, distText(m), a.prevStops != null ? a.prevStops + "정류장 전" : null].filter(Boolean).join(" · ");
        return `<button class="live-row" ${act(() => go("stop", stop.id, { lat: stop.lat, lng: stop.lng }))}>
          <span class="badge" style="background:${busColor(a.routeType)}">${esc(a.routeNo)}</span>
          <span class="grow"><b>${esc(stop.name)}</b><small>${esc(meta)}</small></span>
          <span class="live-eta${soon ? " soon" : ""}" data-live="${i}">${esc(text)}</span></button>`;
      }).join("") + `<button class="live-more" ${act(findNear)}>내 주변 정류장 모두 보기</button>`;
    }
    const at = L.at ? `<span class="live-at">${new Date(L.at).toTimeString().slice(0, 5)} 기준</span>` + (liveKind(L.at) !== "live" ? dataBadge(liveKind(L.at), L.at) : "") : "";
    return `<div class="livesec"><div class="livecard">
      <div class="live-head"><span class="live-dot${L.at && liveKind(L.at) !== "live" ? " off" : ""}"></span><b>실시간 도착</b>${at}<span class="grow"></span>
        <button class="link" ${act(paintLive)}>새로고침</button></div>
      ${rows}</div></div>`;
  }

  // 실패(못 받음)면 false: livePoll 이 2·4·6초 뒤 다시 물음. 그동안은 받아 둔 카드(2분 안)나 불러오는 모양을 두고,
  // 마지막 시도(lastTry)에서만 "받지 못했어요". 단추로 부르면(인자 없음) 바로 결과를 보여 줌
  async function paintLive(opt) {
    const lastTry = opt?.lastTry ?? true;
    if (!alive || st.q.trim()) return;
    if (!("geolocation" in navigator)) {
      st.live = { state: "noperm", rows: null, at: 0, note: "이 브라우저는 위치를 지원하지 않아요." };
      draw();
      return;
    }
    // 주기 실행 중 "늦어요" 안내가 떠 있으면 그대로 둠 (불러오는 모양과 번갈아 깜빡이지 않게). 단추로 부르면 불러오는 모양부터
    const byButton = opt?.lastTry === undefined;
    if (st.live.state !== "ok" && (byButton || st.live.state !== "error")) { st.live = { ...st.live, state: "loading" }; draw(); }
    let here;
    try {
      here = await locate();
    } catch (e) {
      st.live = { state: "noperm", rows: null, at: 0, note: await geoMessage(e).catch(() => "위치 권한이 꺼져 있어요.") };
      draw();
      return;
    }
    const [la, lo] = here;
    st.here = [la, lo];   // 교통방송 주파수도 이 위치로
    const fail = () => {
      if (!alive) return false;
      const fresh = st.live.state === "ok" && Date.now() - st.live.at < 120000;
      // 받아 둔 것(2분 안)이 없으면 계속 불러오는 모양 대신 늦다고 알림 (공공데이터 서버가 20초 넘게 답이 없을 때가 있음)
      if (!lastTry) { if (!fresh) { st.live = { state: "error", rows: null, at: 0, note: "도착 정보가 늦게 와요. 다시 받는 중..." }; draw(); } return false; }
      st.live = { state: "error", rows: null, at: 0, note: "도착 정보를 받지 못했어요. 버스 자료 서버가 바쁠 때 그래요. 잠시 뒤 저절로 다시 받아요." };
      draw();
      return false;
    };
    try {
      const near = (await B.stopsIn(la - 0.005, lo - 0.006, la + 0.005, lo + 0.006))
        .map((s) => ({ s, m: meters(la, lo, s.lat, s.lng) }))
        .filter((x) => x.m <= 700)
        .sort((a, b) => a.m - b.m)
        .slice(0, 2);
      for (const { s } of near) {
        if (liveToward.has(s.id) || !s.routes || !s.routes.length) continue;
        liveToward.set(s.id, "");
        B.towardOf(s, s.routes.slice(0, 4).map((id) => ({ id, city: s.city }))).then((t) => { if (t) { liveToward.set(s.id, t); if (alive && st.live.state === "ok") draw(); } }).catch(() => {});
      }
      // 지역 도착(전주 등)이 3초 안에 안 오면 TAGO 도착을 먼저 보여 주고, 지역 도착은 오는 대로 바꿈 (정류장 화면과 같음).
      // 전주시 서버가 20~40초 답이 없을 때 이 카드가 그동안 계속 불러오는 모양이었음
      const seq = ++liveSeq;
      const lists = await Promise.all(near.map(({ s }) => Promise.race([B.cardArrivals(s, { quickMs: QUICK_LOCAL_MS }), new Promise((r) => setTimeout(() => r({ state: "failed", list: [] }), LIVE_WAIT_MS))]).catch(() => ({ state: "failed", list: [] }))));
      const show = (got) => {
        const rows = [];
        near.forEach(({ s, m }, i) => {
          if (!received(got[i])) return;
          (got[i].list || []).slice(0, 2).forEach((a) => rows.push({ stop: s, a, m }));
        });
        st.live = { state: "ok", rows: rows.slice(0, 4), at: Date.now(), note: null, rest: near.length ? st.live.rest : null };
        if (rows.length) st.live.rest = null;
        // 가까운 정류장에 오는 버스가 없으면 운행이 끝났는지·첫차 전인지 (모두 쉬는 때일 때만)
        else if (near.length) Promise.all(near.map(({ s }) => B.restOf(s))).then((ts) => {
          const t = ts.every(Boolean) ? ts[0] : null;
          if (alive && st.live.state === "ok" && !st.live.rows.length && st.live.rest !== t) { st.live.rest = t; if (!st.q.trim()) draw(); }
        }).catch(() => {});
      };
      if (lists.some((x) => x.later)) {
        Promise.all(lists.map((x) => (x.later ? x.later.catch(() => x) : x))).then((full) => {
          if (!alive || seq !== liveSeq || st.q.trim()) return;
          const best = full.map((x, i) => (received(x) ? x : lists[i]));
          if (best.some(received)) { show(best); draw(); }
        });
      }
      // 근처 정류장 도착을 하나도 못 받았으면 실패 ("700m 안에 없어요"로 보이던 것)
      if (near.length && !lists.some(received)) return fail();
      if (!alive) return;
      show(lists);
    } catch (e) {
      return fail();
    }
    draw();
  }

  // 받아 둔 도착 시각으로 1초마다 남은 시간만 다시 계산한다 (서버 요청 없음).
  // 20초·10초 주기 사이에도 "3분"이 "2분"으로 줄어 실제처럼 보이게.
  function tickEta() {
    const L = st.live;
    if (L.state !== "ok" || !L.rows || !L.rows.length) return;
    const nodes = body.querySelectorAll("[data-live]");
    if (!nodes.length) return;
    const el = Math.floor((Date.now() - L.at) / 1000);
    nodes.forEach((n) => {
      const r = L.rows[+n.dataset.live];
      if (!r) return;
      const text = B.homeEta(r.a, el);
      rollText(n, text);   // 바뀐 숫자만 굴러 올라옴
      n.classList.toggle("soon", (r.a.arrSeconds ?? 1e9) - el <= 30);
    });
  }

  /** 위 검색칸으로 올려 글자를 넣게 함 (위치를 못 쓸 때) */
  async function aiPlaces(q, my) {
    const out = body.querySelector("#aiplaces");
    if (!out) return;
    out.innerHTML = note("AI가 찾는 중...");
    // 서버에는 검색 기준 자리(askSpot: 지도 가운데, 새 방침 시행 뒤 「내 위치 중심」이면 내 위치)를 약 1km 로 뭉뚱그려 보내고,
    // 정확한 내 위치(GPS)는 받은 뒤 거리와 차례에만 씀 (앱 MapViewModel.aiPlaces 와 같게)
    const me = await locate().catch(() => null);
    const c = MapView.center(), spot = askSpot(), at = spot ? rough({ lat: spot.lat, lng: spot.lng }) : null;
    let res;
    try { res = JSON.parse(await getText("w/ai/place", { q, x: at?.lng, y: at?.lat })); }
    catch (e) {
      const m = String(e?.message || "");
      res = { error: /429/.test(m) ? "busy" : "fail" };
    }
    if (my !== seq || !alive) return;
    if (res.error) {
      out.innerHTML = note(res.error === "busy" ? "AI 검색을 많이 썼어요. 잠시 뒤 다시 해 주세요" : "AI 검색이 지금 안 돼요. 잠시 뒤 다시 해 주세요");
      return;
    }
    const ps = res.places || [];
    // 가까운 곳을 찾는 말이면 정확한 자리에서 다시 가까운 순 (내가 지도 근처에 없으면 지도 가운데에서)
    const from = me && (!c || meters(me[0], me[1], c[0], c[1]) < 20000) ? me : c;
    if (res.near && from) ps.sort((a, z) => meters(from[0], from[1], a.lat, a.lng) - meters(from[0], from[1], z.lat, z.lng));
    const said = res.ai === false ? "지금은 AI를 쓸 수 없어 AI 없이 찾았어요" : res.explain;
    const head = said || res.queries?.length ? `<p class="muted" style="margin:8px 4px">${esc([said, res.queries?.length ? "찾은 말: " + res.queries.join(", ") : null].filter(Boolean).join(" · "))}</p>` : "";
    out.innerHTML = head + (ps.length ? `<div class="list">${ps.map((pl, i) => `<button class="row" data-i="${i}"><span class="grow"><b>${esc(pl.name)}</b><small>${esc([pl.category, me ? distText(meters(me[0], me[1], pl.lat, pl.lng)) : null, pl.address].filter(Boolean).join(" · "))}</small></span></button>`).join("")}</div>` : note("맞는 장소를 못 찾았어요"));
    out.querySelectorAll("button[data-i]").forEach((b) => b.addEventListener("click", () => { st.q = ""; startDirections(ps[+b.dataset.i]); }));
  }

  /** 최근 검색어를 다시 찾음 (바로 결과 화면) */
  function searchWord(w) {
    st.q = w; st.done = true; st.tab = null; SearchLog.add(w);
    const inp = root.querySelector("#q");
    if (inp) inp.value = w;
    draw();
  }

  function searchByName() {
    const q = root.querySelector("#q");
    if (!q) return;
    if (!sheet) q.scrollIntoView({ block: "center", behavior: "smooth" });
    q.focus({ preventScroll: true });
  }

  async function findNear() {
    st.nearNote = "위치를 받는 중..."; draw();
    let here;
    try { here = await locate(); } catch (e) { st.nearNote = e.message + " 위 검색칸에 정류장 이름을 넣어 찾을 수도 있어요."; draw(); return; }
    const [la, lo] = here;
    const got = (await B.stopsIn(la - 0.004, lo - 0.005, la + 0.004, lo + 0.005).catch(() => [])).sort((a, b) => meters(la, lo, a.lat, a.lng) - meters(la, lo, b.lat, b.lng)).slice(0, 6);
    st.near = got; st.nearNote = got.length ? null : "근처 400m 안에 정류장이 없어요";
    draw();
  }

  // 즐겨찾기 정류장(모두)의 가장 먼저 오는 버스 (정류장 화면과 같은 15초마다, 다른 앱에서 돌아오면 바로). 못 받은 정류장은 전에 받은 것을 그대로 두고 몇 초 뒤 다시.
  // 예전엔 한도를 아끼려고 4곳·30초마다
  /** 오는 버스가 없으면 운행이 끝났는지·첫차 전인지 (정류장마다 5분에 한 번 셈) */
  const restAt = new Map();
  const noteRest = (s) => {
    const x = st.first.get(s.id);
    if (!x || x.a) { if (x) x.rest = null; return; }
    if (Date.now() - (restAt.get(s.id) || 0) < 300000) return;
    restAt.set(s.id, Date.now());
    B.restOf(s).then((t) => { const y = st.first.get(s.id); if (y && !y.a) { y.rest = t; if (alive && t && !st.q.trim()) draw(); } }).catch(() => restAt.delete(s.id));
  };
  const refresh = async () => {
    const got = await Promise.all(homeStops().map(async (s) => {
      const a = await B.cardArrivals(s, { quickMs: QUICK_LOCAL_MS });
      if (received(a)) { st.first.set(s.id, { a: a.list[0] || null, at: a.at, rest: st.first.get(s.id)?.rest }); noteRest(s); }
      else if (a.state === "unsupported") st.first.set(s.id, { a: null, at: a.at, no: "unsupported" });
      // 처음부터 못 받았거나 받은 지 2분이 넘었으면 못 받았다고 (그 안이면 전에 받은 것을 그대로)
      else if (!st.first.has(s.id) || Date.now() - st.first.get(s.id).at > 120000) st.first.set(s.id, { a: null, at: 0, no: "failed" });
      a.later?.then((b) => { if (alive && received(b)) { st.first.set(s.id, { a: b.list[0] || null, at: b.at, rest: st.first.get(s.id)?.rest }); noteRest(s); if (!st.q.trim()) draw(); } });
      if (alive && !st.q.trim()) draw();
      return received(a) || a.state === "unsupported";
    }));
    return got.every(Boolean);
  };
  const favPoll = livePoll(refresh, 15000);
  // 실시간 도착 카드: 첫 화면에서 바로 채우고, 남은 시간은 1초마다 줄인다.
  // 서버 저장(5초)이 짧아 10초 주기면 사실상 최신이다. 탭이 가려지면 요청을 멈춘다.
  // livePoll: 가려지면 멈추고, 돌아오거나 인터넷이 다시 켜지면 바로, 못 받으면 2·4·6초 뒤 다시
  const POLL_MS = 10000;
  const livePollH = livePoll(paintLive, POLL_MS);
  const tk = setInterval(() => { if (!document.hidden) tickEta(); }, 1000);
  // 치면 미리 보기, 엔터(폰 키보드의 검색)면 결과 화면 + 키보드 내림
  const qInput = bindInput(root, "#q", (v) => { if (v === st.q) return; st.q = v; st.done = false; st.tab = null; draw(); }, 400);
  qInput?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !qInput.value.trim()) return;
    e.preventDefault();
    st.q = qInput.value; st.done = true; st.tab = null;
    SearchLog.add(st.q);
    qInput.blur();
    draw();
  });
  draw();
  // 연동으로 다른 기기에서 바꾼 즐겨찾기·집을 받으면 바로 다시 그림 (검색어를 치는 중이면 그대로)
  let syncAt = Sync.status.at;
  const offSync = Sync.onChange(() => { if (Sync.status.at === syncAt || Sync.status.busy) return; syncAt = Sync.status.at; if (!st.q) draw(); });
  return () => {
    alive = false;
    offSync();
    cardObs?.disconnect();
    root.classList.remove("homemap");
    sheet?.destroy();
    offChip(); offRadio(); SearchPins.set([]); dropRebtn();
    if (stopMap) stopMap();
    favPoll.stop(); clearInterval(tk);
    livePollH.stop();
  };
}

function logo() {
  // 타볼까: 버스·전철로 보이는 탈것 정면, 앞유리에 지도(길·위치 핀)
  return `<svg width="34" height="34" viewBox="10 10 88 88"><path fill="#2563EB" d="M32 10h44a22 22 0 0 1 22 22v44a22 22 0 0 1-22 22H32a22 22 0 0 1-22-22V32a22 22 0 0 1 22-22z"/><g transform="translate(54 54) scale(.86) translate(-54 -54)"><path fill="#fff" d="M36 20h36a12 12 0 0 1 12 12v40a8 8 0 0 1-8 8H32a8 8 0 0 1-8-8V32a12 12 0 0 1 12-12z"/><clipPath id="tbw"><path d="M38 27h32a7 7 0 0 1 7 7v22H31V34a7 7 0 0 1 7-7z"/></clipPath><g clip-path="url(#tbw)"><path fill="#DDF6EF" d="M30 26h48v31H30z"/><path d="M44 26v32M64 26v32" stroke="#fff" stroke-width="2"/><path d="M28 50c12-6 18 2 28-6s14-10 24-8" fill="none" stroke="#2FC4A3" stroke-width="4"/></g><path fill="#FF5A6E" d="M58 44c-3.5-4.5-6-7-6-11a6 6 0 1 1 12 0c0 4-2.5 6.5-6 11z"/><circle cx="58" cy="33" r="2.4" fill="#fff"/><circle cx="40" cy="68" r="4.2" fill="#FFC43D"/><circle cx="68" cy="68" r="4.2" fill="#FFC43D"/><rect x="31" y="80" width="10" height="8" rx="2.5" fill="#0B2A7A"/><rect x="67" y="80" width="10" height="8" rx="2.5" fill="#0B2A7A"/></g></svg>`;
}
