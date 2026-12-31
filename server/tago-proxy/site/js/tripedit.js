// 나의 이동 지도에 직접 넣기·고치기 (사용자 요청 2026-12-31, 앱 TripEdit.kt 와 같은 차례):
// 날짜 → 교통수단 → 노선 → 승차 정류장 → 하차 정류장 → 지도에 구간 표시. 정류장은 목록이나 지도의 점을 눌러 고름
import { esc, distText, busColor, meters } from "./core.js";
import { act, header, note, sectionHead, bindInput, darkInk } from "./ui.js";
import { go } from "./nav.js";
import { MapView } from "./map.js";
import * as B from "./busdata.js";
import { rideLine } from "./transitwalk.js";
import { rideLines as subwayLines, lineByName, ways, wayPath, lengthOf } from "./ridelines.js";
import { stationNorm } from "./stations.js";
import { tripsOpen } from "./newpolicy.js";
import { isAdmin } from "./edits.js";
import { MyTrips, TRIP_COLORS, KIND_NAMES, encodeLine, decodeLine, thin, dayOf, cutStops, findCut, sameCut, headings, rideLines, withRides, whenOf, spentSec } from "./mytrips.js";

const clock = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(11, 16);
const at = (s) => [s.lat, s.lng];
/** 고르지 않은 구간은 같은 색을 옅게 */
const pale = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? "#" + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * 0.4 + 153).toString(16).padStart(2, "0")).join("") : "#B8C0CC");
const near = (a, b) => !!(a.id && b.id) && B.legacyId(a.id) === B.legacyId(b.id);
/** 같은 구간을 다니는 다른 노선은 이만큼까지 살펴봄 */
const MAX_OTHERS = 12;
/** 길 모양을 이만큼 기다려도 안 오면 정류장 사이를 곧게 이어 넣을 수 있게 함 */
const SHAPE_WAIT_MS = 10_000;

export function tripEditScreen(root, p, ctx) {
  let alive = true, seq = 0, routeSeq = 0;
  const was = p.id ? MyTrips.all().find((t) => String(t.id) === String(p.id)) || null : null;
  const now = Date.now(), start = was ? was.at : now;
  /** 적는 중인 것 */
  const d = { day: dayOf(start), time: clock(start), arrive: was?.real && was.sec ? clock(was.at + was.sec * 1000) : "", rides: [], changed: false };
  if (was) { const ps = rideLines(was); d.rides = was.rides.map((r, i) => ({ ...r, p: ps[i] })); }
  /** 탈것을 고르는 중이면 { i: 몇 번째를 바꾸는지(-1 이면 더하기), kind, q, bus: {r, line}, sub: 노선, a, b, way } */
  let pick = null, error = "", fitted = "";

  if (!tripsOpen(isAdmin())) {
    root.innerHTML = header("직접 넣기", "", { back: true }) + note("나의 이동 지도는 2027년 1월 8일부터 쓸 수 있어요.");
    return () => {};
  }
  if (p.id && !was) {
    root.innerHTML = header("기록 고치기", "", { back: true }) + note("이미 지운 기록이에요.");
    return () => {};
  }

  // ── 첫 화면: 날짜·시각과 탄 것들 ──
  function drawForm() {
    stepTo(0);
    const rideRow = (r, i) => `<div class="row triprow"><span class="grow"><em style="--c:${TRIP_COLORS[r.k] || TRIP_COLORS.BUS}">${esc(r.no || KIND_NAMES[r.k])}</em> <b>${esc(r.a)} → ${esc(r.b)}</b><small>${[r.s?.length > 1 ? `${r.s.length - 1}정거장` : "", r.m ? distText(r.m) : ""].filter(Boolean).join(" · ")}</small></span>` +
      (r.k === "BUS" || r.k === "SUBWAY" ? `<button class="mini" aria-label="${esc(r.no)} 다시 고르기" ${act(() => openPick(i))}>고치기</button>` : "") +
      `<button class="mini" aria-label="${esc(r.no)} 빼기" ${act(() => { d.rides.splice(i, 1); d.changed = true; draw(); })}>빼기</button></div>`;
    root.innerHTML = header(was ? "기록 고치기" : "직접 넣기", "이 브라우저에만 저장돼요", { back: true }) +
      `<div class="tripform"><label>날짜<input id="tday" type="date" value="${d.day}"></label><label>출발<input id="ttime" type="time" value="${d.time}"></label><label>도착 (몰라도 돼요)<input id="tarr" type="time" value="${d.arrive}"></label></div>` +
      sectionHead("탄 것") + (d.rides.length ? `<div class="list">${d.rides.map(rideRow).join("")}</div>` : note("버스나 지하철을 골라 탄 곳과 내린 곳을 정해 주세요.")) +
      `<button class="pillbtn tripadd" ${act(() => openPick(-1))}>＋ ${d.rides.length ? "갈아탄 것 더 넣기" : "버스·지하철 고르기"}</button>` +
      `<div class="map-slot"></div>` + (error ? `<p class="warnline pad" role="alert">${esc(error)}</p>` : "") +
      `<button class="btn searchgo" ${act(save)}>${was ? "고친 대로 저장" : "나의 이동 지도에 남기기"}</button>` +
      note(was && !was.hand && !was.edited ? "탄 것을 바꾸면 길찾기가 그린 걷는 길은 빠지고, 고른 정류장 사이만 남아요." : "기록은 이 브라우저에만 있고 서버로 보내지 않아요. 노선과 정류장 목록만 받아 와요.");
    for (const [id, k] of [["#tday", "day"], ["#ttime", "time"], ["#tarr", "arrive"]]) root.querySelector(id).addEventListener("input", (e) => { d[k] = e.target.value; });
    ctx.useMap(root.querySelector(".map-slot"));
    const ls = d.rides.filter((r) => r.p).map((r) => ({ pts: decodeLine(r.p), color: TRIP_COLORS[r.k] || TRIP_COLORS.BUS, width: 6 })).filter((l) => l.pts.length > 1);
    MapView.lines(ls);
    MapView.dots(ls.length ? [["from", ls[0].pts[0], "#2E9E5B", "승차"], ["to", ls[ls.length - 1].pts.at(-1), "#D7262E", "하차"]].map(([id, x, color, label]) => ({ id, lat: x[0], lng: x[1], color, ring: "#fff", r: 7, label })) : []);
    fit("form" + JSON.stringify(d.rides.map((r) => [r.no, r.a, r.b])), ls.flatMap((l) => l.pts));
  }
  const fit = (key, pts) => { if (pts.length && key !== fitted) MapView.fit(pts); fitted = key; };

  function save() {
    const when = whenOf(d.day, d.time);
    error = !d.rides.length ? "탄 버스나 지하철을 하나 이상 넣어 주세요" : when == null ? "날짜와 출발 시각을 적어 주세요" : when > Date.now() + 60_000 && !(was && was.at === when) ? "아직 오지 않은 시각이에요. 다녀온 이동만 넣을 수 있어요" : "";
    if (error) { draw(); return; }
    const base = was || { id: when, hand: 1, from: "", to: "", m: 0, sec: 0, rides: [], lines: [] };
    let t = d.changed ? withRides(base, d.rides) : { ...base };
    // 시각을 안 고쳤으면 초까지 그대로
    if (!was || d.day !== dayOf(was.at) || d.time !== clock(was.at)) t.at = when;
    if (d.arrive) { t.sec = spentSec(t.at - (t.at % 60_000), d.day, d.arrive); t.real = 1; }
    else if (d.changed || t.real) { t.sec = 0; delete t.real; }
    if (was) t.edited = 1;
    const id = MyTrips.put(t, !was);
    if (id == null || id === "full") { error = id ? "기록이 꽉 차서 이보다 오래된 이동은 남길 수 없어요. 안 쓰는 기록을 지우고 다시 해 주세요" : "이 브라우저의 저장 공간이 없어 남기지 못했어요"; draw(); return; }
    location.replace("#/mytrips/" + id);
  }

  // ── 고르기 ──
  /** 고르기 단계(0 첫 화면, 1 노선 찾기, 2 정류장)를 뒤로 가기 기록에도 쌓음: 휴대폰 뒤로 가기가 적던 것을 버리고 나가지 않게 */
  let step = 0;
  function stepTo(n) {
    if (n > step) for (; step < n; step++) history.pushState({ tripStep: step + 1 }, "");
    else if (n < step) { const back = n - step; step = n; history.go(back); }
  }
  function onPop() {
    const n = history.state?.tripStep || 0;
    // 화면에서 먼저 돌아간 것은 이미 step 을 맞춰 둠
    if (!alive || n >= step) { step = Math.min(step, n); return; }
    step = n;
    if (!pick) return;
    if (n) closeRoute(); else pick = null;
    fitted = ""; routeSeq++;
    draw();
  }
  addEventListener("popstate", onPop);
  function closeRoute() { pick.bus = pick.sub = null; pick.a = pick.b = null; pick.msg = ""; }
  function openPick(i) {
    const r = d.rides[i];
    pick = { i, kind: r?.k === "SUBWAY" ? "SUBWAY" : "BUS", q: r?.k === "BUS" ? r.no : "", bus: null, sub: null, a: null, b: null, way: 0, others: null, msg: "" };
    fitted = "";
    draw();
    if (r) reopen(r);
  }
  /** 고치기: 전에 고른 노선과 정류장을 그대로 펴 둠 */
  async function reopen(r) {
    const my = pick, n = routeSeq, still = () => alive && pick === my && n === routeSeq && !my.bus && !my.sub;
    if (r.k === "SUBWAY") {
      const L = lineByName(await subwayLines().catch(() => []), r.no);
      if (!still() || !L) return;
      const f = (n) => { const i = L.stations.findIndex((s) => stationNorm(s[0]) === stationNorm(n)); return i < 0 ? null : i; };
      const a = f(r.a), b = f(r.b), w = a != null && b != null ? ways(L, a, b) : [];
      // 순환선은 전에 고른 쪽 그대로
      const way = Math.max(0, w.findIndex((idx) => idx.length === r.s?.length && idx.every((i, n) => stationNorm(L.stations[i][0]) === stationNorm(r.s[n]))));
      Object.assign(pick, { sub: L, a, b: w.length ? b : null, way });
      return draw();
    }
    if (!r.id) return;
    const hit = r.city != null ? { id: r.id, city: r.city, no: r.no } : (await B.searchRoutes(r.no).catch(() => [])).find((x) => B.legacyId(x.id) === B.legacyId(r.id));
    if (still() && hit) await openRoute(hit, { names: r.s?.length > 1 ? r.s : [r.a, r.b] });
  }

  /** names: 전에 고른 정류장 이름들, ab: 고른 두 자리, stop: 탄 정류장 */
  async function openRoute(x, { names = null, ab = null, stop = null } = {}) {
    const my = pick, n = ++routeSeq;
    pick.msg = "노선을 받는 중...";
    draw();
    const r = await B.route(x.id, x.city).catch(() => null);
    if (!alive || pick !== my || n !== routeSeq) return;
    if (!r || (r.stops || []).filter((s) => s.lat != null).length < 2) { pick.msg = "이 노선의 정류장 목록을 받지 못했어요"; draw(); return; }
    r.stops = r.stops.filter((s) => s.lat != null);
    Object.assign(pick, { bus: { ...x, r, line: null, wait: true, color: busColor(x.type || r.type || r.sum?.type), head: headings(r.stops) }, a: null, b: null, others: null, msg: "" });
    const cut = ab || (names && findCut(r.stops, names));
    if (cut) [pick.a, pick.b] = cut;
    else if (stop) { let a = r.stops.findIndex((s) => near(s, stop)); if (a < 0) a = r.stops.findIndex((s) => meters(s.lat, s.lng, stop.lat, stop.lng) < 60); if (a >= 0) pick.a = a; }
    draw();
    setTimeout(() => { if (alive && pick === my && my.bus?.r === r && my.bus.wait) { my.bus.wait = false; draw(); } }, SHAPE_WAIT_MS);
    const line = await B.shape(x.id, x.city, r.stops, x.no || r.no).catch(() => null);
    if (!alive || pick !== my || pick.bus?.r !== r) return;
    pick.bus.line = line && line.length > 1 ? line : null;
    pick.bus.wait = false;
    draw();
  }

  /** 정류장·역 하나를 누름: 처음은 승차, 다음은 하차 */
  function choose(i) {
    const k = pick;
    k.msg = "";
    k.others = null;
    k.way = 0;
    if (k.a == null || k.b != null || i === k.a) { k.a = i === k.a && k.b == null ? null : i; k.b = null; } else if (k.kind === "SUBWAY") {
      if (ways(k.sub, k.a, i).length) k.b = i; else k.msg = "이 두 역은 이어서 갈 수 없어요. 갈아탔으면 따로 넣어 주세요";
    } else if (cutStops(k.bus.r.stops, k.a, i)) k.b = i;
    else { k.a = i; k.msg = "앞 정류장이라 승차 정류장을 바꿨어요. 반대 방향으로 탔다면 「방면」을 보고 골라 주세요"; }
    draw();
  }

  /** 고른 구간 { names, pts, m } (아직 덜 골랐으면 null) */
  function section() {
    const k = pick;
    if (k.a == null || k.b == null) return null;
    if (k.kind === "SUBWAY") {
      const w = ways(k.sub, k.a, k.b), idx = w[k.way] || w[0];
      if (!idx) return null;
      const pts = wayPath(k.sub, idx);
      return { names: idx.map((i) => k.sub.stations[i][0]), pts, m: Math.round(lengthOf(pts)), stops: idx.map((i) => k.sub.stations[i].slice(1, 3)), w };
    }
    const stops = k.bus.r.stops, cut = cutStops(stops, k.a, k.b);
    if (!cut) return null;
    // 순환 노선이 종점을 지나가면 종점에서 나눠 자름 (선은 기점에서 종점까지 하나)
    const parts = k.b > k.a ? [cut] : [stops.slice(k.a), stops.slice(0, k.b + 1)].filter((x) => x.length > 1);
    const pts = parts.flatMap((x) => (k.bus.line && rideLine(k.bus.line, x.map(at))) || x.map(at));
    return { names: cut.map((s) => s.name), pts, m: Math.round(lengthOf(pts)), stops: cut.map(at) };
  }

  function take() {
    const s = section(), k = pick;
    if (!s || k.bus?.wait) return;
    const r = { k: k.kind, no: k.kind === "SUBWAY" ? k.sub.name : String(k.bus.no || k.bus.r.no), a: s.names[0], b: s.names[s.names.length - 1], m: s.m, s: s.names, p: encodeLine(thin(s.pts)), ...(k.kind === "BUS" ? { id: k.bus.id, city: k.bus.city ?? null } : {}) };
    if (k.i >= 0) d.rides[k.i] = r; else d.rides.push(r);
    d.changed = true;
    pick = null; error = ""; fitted = "";
    draw();
    root.scrollTop = 0;
  }

  /** 같은 정류장에서 타고 내릴 수 있는 다른 노선 */
  async function findOthers() {
    const my = pick, { r, city, id } = my.bus, ia = my.a, ib = my.b, a = r.stops[ia], b = r.stops[ib];
    // 찾는 사이 다른 구간·노선을 골랐으면 앞 구간의 답은 버림
    const gone = () => !alive || pick !== my || my.bus?.r !== r || my.a !== ia || my.b !== ib;
    my.others = "찾는 중...";
    draw();
    const full = async (s) => (await B.stopAt(s.id, s.lat, s.lng).catch(() => null)) || { id: s.id, name: s.name, lat: s.lat, lng: s.lng, city, routes: [] };
    const lists = await Promise.all([a, b].map(async (s) => (s.id ? B.stopRoutes(await full(s)) : []))).catch(() => null);
    if (gone()) return;
    if (!lists) { my.others = "다른 노선을 받지 못했어요"; return draw(); }
    const second = new Set(lists[1].map((x) => B.legacyId(x.id)));
    const names = new Set();
    const both = lists[0].filter((x) => { const n = [x.no, x.start, x.end].join("|"); return second.has(B.legacyId(x.id)) && B.legacyId(x.id) !== B.legacyId(id) && !names.has(n) && names.add(n); });
    const out = (await Promise.all(both.slice(0, MAX_OTHERS).map(async (x) => {
      const o = await B.route(x.id, x.city || city).catch(() => null), l = (o?.stops || []).filter((s) => s.lat != null), ab = sameCut(l, a, b, near);
      if (!ab) return null;
      const cut = cutStops(l, ...ab);
      return { ...x, city: x.city || city, n: cut.length - 1, m: lengthOf(cut.map(at)), ab };
    }))).filter(Boolean).sort((x, y) => x.n - y.n);
    if (gone()) return;
    my.others = out.length ? out : "이 구간을 바로 가는 다른 노선이 없어요";
    my.more = both.length > MAX_OTHERS;
    draw();
  }

  const badge = (no, color) => { const m = /^#(..)(..)(..)$/.exec(color || ""); return `<span class="badge big" style="background:${color}${m && darkInk(m.slice(1).map((x) => parseInt(x, 16))) ? ";color:#111827" : ""}">${esc(no)}</span>`; };

  function drawPick() {
    stepTo(pick.bus || pick.sub ? 2 : 1);
    const k = pick, open = k.kind === "BUS" ? k.bus : k.sub;
    const top = header(k.i >= 0 ? "탄 것 고치기" : "탄 것 고르기", "교통수단 → 노선 → 승차 → 하차", {}) + `<button class="link pad" ${act(() => { if (open) closeRoute(); else pick = null; fitted = ""; routeSeq++; draw(); })}>← ${open ? "다른 노선 고르기" : "돌아가기"}</button>`;
    if (!open) {
      root.innerHTML = top + `<div class="seg">${["BUS", "SUBWAY"].map((x) => `<button class="${k.kind === x ? "on" : ""}" ${act(() => { k.kind = x; k.q = ""; k.msg = ""; routeSeq++; draw(); })}>${KIND_NAMES[x]}</button>`).join("")}</div>` +
        `<div class="searchbox"><input id="tq" type="search" autocomplete="off" aria-label="노선이나 정류장 찾기" placeholder="${k.kind === "BUS" ? "노선 번호나 정류장 이름" : "역 이름이나 노선 이름"}" value="${esc(k.q)}"></div>` + (k.msg ? note(k.msg) : "") + `<div id="tout"></div><div class="map-slot"></div>`;
      MapView.lines([]); MapView.dots([]);
      bindInput(root, "#tq", (v) => { k.q = v; k.msg = ""; routeSeq++; results(); });
      results();
      return;
    }
    const s = section(), sub = k.kind === "SUBWAY", list = sub ? k.sub.stations.map((x) => ({ name: x[0], lat: x[1], lng: x[2] })) : k.bus.r.stops;
    const color = sub ? k.sub.color : k.bus.color, name = (i) => (i == null ? "아직 안 골랐어요" : list[i].name), sum = k.bus?.r.sum || k.bus?.r || {};
    const slot = (label, i, c) => `<div class="tripslot" style="--c:${c}"><i></i><span class="grow"><small>${label} ${sub ? "역" : "정류장"}</small><b>${esc(name(i))}</b></span>${!sub && i != null && k.bus.head[i] ? `<small>${esc(k.bus.head[i])} 방면</small>` : ""}</div>`;
    const inside = new Set(!s ? [] : sub ? s.names : cutIdx(k.a, k.b, list.length));
    let html = top + `<div class="triphead">${badge(sub ? k.sub.name : k.bus.no || k.bus.r.no, color)}<span>${sub ? "" : esc([k.bus.start || sum.start, k.bus.end || sum.end].filter(Boolean).join(" ↔ "))}</span></div>` +
      slot("승차", k.a, "#2E9E5B") + slot("하차", k.b, "#D7262E") + (k.msg ? `<p class="warnline pad" role="status">${esc(k.msg)}</p>` : "");
    if (s) {
      if (sub && s.w.length > 1) html += `<div class="seg">${s.w.map((w, i) => `<button class="${(k.way || 0) === i ? "on" : ""}" ${act(() => { k.way = i; draw(); })}>${esc(k.sub.stations[w[1]][0])} 쪽으로 · ${w.length - 1}정거장</button>`).join("")}</div>`;
      html += `<div class="tripgo"><span class="grow"><b>${s.names.length - 1}정거장 · ${distText(s.m)}</b><small>${sub || k.bus.line ? "고른 구간을 지도에 굵게 그렸어요" : k.bus.wait ? "길 모양을 받는 중이에요" : "노선 길 모양이 없어 정류장 사이를 곧게 이었어요"}</small></span><button class="btn" ${k.bus?.wait ? "disabled" : ""} ${act(take)}>이 구간 넣기</button></div>`;
      if (!sub) {
        if (!k.others) html += `<button class="link pad" ${act(findOthers)}>같은 구간을 다니는 다른 노선 보기</button>`;
        else if (typeof k.others === "string") html += note(k.others);
        else html += sectionHead("같은 구간을 다니는 다른 노선") + `<div class="list">${k.others.map((o) => `<button class="row" ${act(() => openRoute(o, { ab: o.ab }))}><span class="grow">${badge(o.no, busColor(o.type))}<small>${esc([[o.start, o.end].filter(Boolean).join(" ↔ "), `${o.n}정거장`, `정류장 사이 ${distText(o.m)}`, o.interval ? `배차 ${o.interval}분` : ""].filter(Boolean).join(" · "))}</small></span><small>이 노선으로 바꾸기</small></button>`).join("")}</div>` + (k.more ? note(`먼저 찾은 ${MAX_OTHERS}개 노선만 살펴봤어요.`) : "");
      }
    } else html += note(k.a == null ? `탄 ${sub ? "역" : "정류장"}을 목록이나 지도에서 눌러 주세요.` : `이제 내린 ${sub ? "역" : "정류장"}을 눌러 주세요.`);
    html += `<div class="map-slot"></div><div class="list">`;
    let head = null;
    list.forEach((st, i) => {
      const h = sub ? null : k.bus.head[i];
      if (h && h !== head) { html += `<div class="turn">${esc(h)} 방면</div>`; head = h; }
      const on = i === k.a ? "승차" : i === k.b ? "하차" : "", c = i === k.a ? "#2E9E5B" : i === k.b ? "#D7262E" : color;
      html += `<button class="rstop tripstop${inside.has(sub ? st.name : i) ? " in" : ""}" aria-pressed="${!!on}" data-i="${i}" ${act(() => choose(i))}><span class="rdot ${on ? "bus" : ""}" style="--c:${c}"></span><span class="grow rname">${esc(st.name)}</span>${on ? `<span class="badge" style="background:${c}">${on}</span>` : ""}</button>`;
    });
    // 다시 그려도 보던 자리에 그대로
    const y = root.scrollTop;
    root.innerHTML = html + "</div>";
    root.scrollTop = y;
    ctx.useMap(root.querySelector(".map-slot"));
    const whole = sub ? k.sub.edges.map(([i, j]) => wayPath(k.sub, [i, j])) : [k.bus.line || list.map(at)];
    MapView.lines([...whole.map((pts) => ({ pts, color: s ? pale(color) : color, width: 4 })), ...(s ? [{ pts: s.pts, color, width: 7 }] : [])]);
    MapView.dots(list.map((st, i) => { const a = i === k.a, b = i === k.b; return { id: "s" + i, lat: st.lat, lng: st.lng, color: a ? "#2E9E5B" : b ? "#D7262E" : "#fff", ring: a || b ? "#fff" : color, r: a || b ? 8 : inside.has(sub ? st.name : i) ? 5 : 4, ...(a || b ? { label: `${a ? "승차" : "하차"} · ${st.name}` } : {}) }; }),
      (dot) => { const i = +String(dot.id).slice(1); if (Number.isInteger(i) && list[i]) choose(i); });
    fit(`${sub ? k.sub.key : k.bus.id}|${s ? `${k.a}|${k.b}|${k.way}|${!!k.bus?.line}` : ""}`, s ? s.pts : list.map(at));
  }
  const cutIdx = (a, b, n) => (b > a ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [...Array.from({ length: n - a }, (_, i) => a + i), ...Array.from({ length: b + 1 }, (_, i) => i)]);

  async function results() {
    const k = pick, out = root.querySelector("#tout"), n = ++seq, q = k.q.trim();
    const still = () => alive && pick === k && n === seq && out.isConnected;
    if (k.kind === "SUBWAY") {
      out.innerHTML = note("노선을 받는 중...");
      const all = await subwayLines().catch(() => null);
      if (!still()) return;
      if (!all) { out.innerHTML = note("지하철 노선을 받지 못했어요. 인터넷을 확인하고 다시 열어 주세요"); return; }
      const key = stationNorm(q), hits = all.map((L) => ({ L, at: key ? L.stations.findIndex((s) => stationNorm(s[0]).startsWith(key)) : -1 })).filter((x) => !q || x.at >= 0 || x.L.name.replace(/ /g, "").includes(q.replace(/ /g, "")));
      out.innerHTML = hits.length ? `<div class="list">${hits.map(({ L, at: i }) => `<button class="row" ${act(() => { routeSeq++; Object.assign(k, { sub: L, a: i >= 0 ? i : null, b: null }); draw(); })}><span class="grow">${badge(L.name, L.color)}<small>${i >= 0 ? `${esc(L.stations[i][0])}역에서 탐` : `${esc(L.stations[0][0])} ~ ${esc(L.stations.at(-1)[0])}`}</small></span></button>`).join("")}</div>` : note("찾는 역이나 노선이 없어요");
      return;
    }
    if (!q) { out.innerHTML = note("탄 버스의 노선 번호나 정류장 이름을 적어 주세요."); return; }
    out.innerHTML = note("찾는 중...");
    const [routes, stops] = await Promise.all([B.searchRoutes(q).catch(() => null), B.searchStops(q, 20).catch(() => null)]);
    if (!still()) return;
    if (!routes && !stops) { out.innerHTML = note("노선 목록을 받지 못했어요. 인터넷을 확인해 주세요"); return; }
    const row = (x, stop) => `<button class="row" ${act(() => openRoute(x, { stop }))}><span class="grow">${badge(x.no, busColor(x.type))}<small>${esc([x.cityName, [x.start, x.end].filter(Boolean).join(" ↔ ")].filter(Boolean).join(" · "))}</small></span></button>`;
    out.innerHTML = (routes?.length ? sectionHead("노선") + `<div class="list">${routes.map((x) => row(x)).join("")}</div>` : "") +
      (stops?.length ? sectionHead("정류장") + `<div class="list" id="tstops">${stops.map((s) => `<button class="row" ${act(async () => {
        const m = ++seq;
        out.innerHTML = note("서는 노선을 받는 중...");
        const l = await B.stopRoutes(s).catch(() => null);
        if (!alive || pick !== k || m !== seq || !out.isConnected) return;
        out.innerHTML = l?.length ? sectionHead(`${s.name}에 서는 노선`) + `<div class="list">${l.map((x) => row({ ...x, city: x.city || (/^\d+$/.test(s.city) ? s.city : null) }, s)).join("")}</div>` : note("서는 노선을 찾지 못했어요");
      })}><span class="grow"><b>${esc(s.name)}</b><small>${esc(s.no ? "정류장 번호 " + s.no : "")}</small></span></button>`).join("")}</div>` : "") || note("찾는 노선이나 정류장이 없어요");
    // 이름이 같은 정류장을 가리게 시군과 방면
    const small = out.querySelectorAll("#tstops small");
    stops?.slice(0, 12).forEach(async (s, i) => {
      const [c, t] = await Promise.all([B.cityName(s.city), s.routes.length ? B.towardOf(s, s.routes.slice(0, 3).map((id) => ({ id, city: s.city }))).catch(() => null) : null]);
      if (still() && small[i]) small[i].textContent = [c, s.no ? "정류장 번호 " + s.no : null, t ? t + " 방면" : null].filter(Boolean).join(" · ");
    });
  }

  function draw() { if (pick) drawPick(); else drawForm(); }
  draw();
  return () => { alive = false; removeEventListener("popstate", onPop); };
}
