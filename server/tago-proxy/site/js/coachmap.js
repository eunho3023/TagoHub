// 고속·시외버스가 지금 어디쯤인지 지도에 (#/coachmap/<출발 코드>~<도착 코드>, 사용자 요청 2026-12-26).
// 자리 셈은 coachpos.js. 두 터미널 자리와 길은 이 브라우저에서만 쓰고, 서버에는 터미널 번호만 보냄.
import { esc, getText, xmlRows, cachedText, livePoll, onReturn, seoulNow, addDays, scheduleDay, pad2, ymd, tryLater, BASE } from "./core.js";
import { act, header, note } from "./ui.js";
import { MapView } from "./map.js";
import { routeEngine } from "./places.js";
import { coachToday } from "./trips.js";
import { WEEKDAY_SOURCE } from "./coachweekday.js";
import { measure, parsePlaces, readLive, otherWay, wayStops, coachBuses, joinLive, kstMin, roadVia, nearestOn, ON_LINE_M } from "./coachpos.js";
import { dist } from "./walkroute.js";

const LIVE = "#D7262E", PLAN = "#8A94A6", ROAD = "#2F7CF6";
/** 한 번에 물어볼 터미널 번호 짝 (한 터미널이 노선마다 다른 번호를 씀: 센트럴시티 2 × 전주 5) */
const MAX_PAIRS = 12;
/** 시간표가 없어 어느 짝이 맞는지 모를 때: 버스가 있던 짝만 이어 묻고, 이 번째마다 모두 다시 */
const ALL_EVERY = 10;
/** 못 받은 짝은 지난 자료를 이만큼(분) 이어 씀 */
const KEEP_MIN = 90;
/** 자동차 길이 직선보다 이만큼 길면 (배로만 가는 곳 등) 길로 보지 않음 */
const FAR_X = 2.2;
const clock = (m) => { const v = ((Math.round(m) % 1440) + 1440) % 1440; return pad2(Math.floor(v / 60)) + ":" + pad2(v % 60); };
const span = (m) => (m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? " " + (m % 60) + "분" : ""}` : `${m}분`);

/** 버스 한 대가 어디쯤인지 한 줄 */
export function whereText(b, snap) {
  if (b.how === "place") return `${b.place} 근처`;
  if (b.how === "moved") return `${clock(snap)}에 ${b.place} · 지금 자리는 어림`;
  if (b.how === "time") return `${b.place ? `${clock(snap)}에 ${b.place} · ` : ""}시각으로 어림한 자리`;
  return "시간표로 어림한 자리";
}

export function coachMap(root, p, ctx) {
  let alive = true, info = null, lines = null, road = false, driveMin = 0, live = null, liveFail = false, places = new Map(), sel = null, poll = null, tried = false, fitted = false, day = "", loading = false, round = 0;
  const got = new Map();
  const [depId, arrId] = String(p.id || "").split("~");
  root.innerHTML = header("버스 위치", "", { back: true }) + `<div class="map-slot"></div><div class="cm-body">${note("시간표와 길을 불러오는 중...")}</div>`;
  ctx.useMap(root.querySelector(".map-slot"));
  const body = root.querySelector(".cm-body");

  /** 시간표를 댈 날(어제·오늘): 평일 기준표뿐이면 평일에만 (쉬는 날에는 다니지 않는 편이 많음) */
  const planDays = () => (info.trips[0]?.weekday ? [-1, 0].filter((k) => scheduleDay(addDays(seoulNow(), k)) <= 5) : [-1, 0]);
  const draw = () => {
    if (!alive || !info || !lines) return;
    const list = coachBuses({ live, trips: info.trips, days: planDays(), lines, places, nowMs: Date.now(), driveMin });
    const seen = new Map();
    list.forEach((b) => { const k = `${b.dep}|${b.grade}|${b.corp}`, n = seen.get(k) || 0; seen.set(k, n + 1); b.id = `co:${k}|${n}`; });
    if (sel && !list.some((b) => b.id === sel)) sel = null;
    // 둘째 길은 그 길로 간 버스가 지금 있을 때만 (까닭 없이 길이 둘로 보이지 않게)
    const both = list.some((b) => b.way === 1);
    MapView.lines(lines.slice(0, both ? 2 : 1).map((l, i) => ({ pts: l.pts, color: i ? "#7FAEF9" : ROAD, width: i ? 3 : both ? 5 : 4, dash: !road })).reverse());   // 겹치는 곳은 기본 길이 위 (굵기가 바뀌면 새로 그려져 위로 옴)
    MapView.dots([
      { id: "co-a", lat: info.dep.lat, lng: info.dep.lng, color: "#16A34A", ring: "#fff", r: 7, label: info.dep.name },
      { id: "co-b", lat: info.arr.lat, lng: info.arr.lng, color: "#111827", ring: "#fff", r: 7, label: info.arr.name },
      ...list.map((b) => ({ id: b.id, lat: b.at[0], lng: b.at[1], color: b.how === "plan" ? PLAN : LIVE, ring: "#fff", r: 8, bus3d: { no: clock(b.dep), dir: b.dir, caption: b.id === sel ? whereText(b, live?.snap) : null } })),
    ], (d) => { if (String(d.id).startsWith("co:")) { sel = sel === d.id ? null : d.id; draw(); body.querySelector(".row.on")?.scrollIntoView({ block: "nearest" }); } });
    if (!fitted) { fitted = true; MapView.fit(lines[0].pts); }

    const wk = info.trips[0]?.weekday, now = kstMin(Date.now());
    let h = "";
    if (info.express) {
      if (live && live.snap != null) {
        const old = Math.max(0, Math.round(now - live.snap));
        h += note(`국토교통부 자료 ${clock(live.snap)} 기준${old > 3 ? ` (${span(old)} 전)` : ""}이에요. GPS 가 아니라 지나간 나들목·다리 이름과 도착 예정 시각으로 어림한 자리라 몇 km 다를 수 있어요.`);
      } else if (liveFail) h += note("실시간 위치를 받지 못해 시간표로 어림한 자리를 보여 드려요.");
      else if (live) h += note("지금 이 노선의 실시간 자료가 없어 시간표로 어림한 자리를 보여 드려요.");
      else h += note("실시간 위치를 받는 중...");
    } else h += note("시외버스는 실시간 위치가 공개되지 않아, 시간표의 출발·도착 시각으로 어림한 자리예요. 막히면 실제와 많이 다를 수 있어요.");
    if (info.failed) h += note("오늘 시간표를 받지 못했어요. " + tryLater());
    else if (wk) h += note(planDays().includes(0) ? `${info.trips.failed ? "오늘 시간표를 받지 못해" : "오늘 시간표가 없어"} ${WEEKDAY_SOURCE} 시간표로 그렸어요. 지금은 없어지거나 바뀐 편일 수 있어요.` : `${info.trips.failed ? "오늘 시간표를 받지 못했고" : "오늘 시간표가 없고"} 가진 것은 ${WEEKDAY_SOURCE} 시간표뿐이라, 쉬는 날에는 그리지 않아요.`);
    if (!road) h += note("찻길을 찾지 못해 곧은 선 위에 그렸어요.");
    if (both) h += note("옅은 선은 다른 길로 간 버스가 달리는 길이에요.");
    // 쉬는 날이라 안 그린 것은 "없다"고 하지 않음
    const hidden = wk && !planDays().includes(0);
    if (!list.length) h += hidden || (info.express && !tried) ? "" : note("지금 달리고 있는 버스가 없어요.");
    else h += `<p class="note">${list.every((b) => b.how === "plan") ? `지금 다닐 것으로 보이는 버스 ${list.length}대 (예상)` : `지금 ${list.length}대`}</p><div class="list">${list.map((b) => `<button class="row ${b.id === sel ? "on" : ""}" ${act(() => { sel = sel === b.id ? null : b.id; if (sel) MapView.view(b.at[0], b.at[1], Math.max(11, MapView.zoom())); draw(); })}><span class="grow"><b>${clock(b.dep)} 출발${b.grade ? " · " + esc(b.grade) : ""}</b><small>${esc(whereText(b, live?.snap))}</small></span><span class="right"><b class="sm">${clock(b.arr)} 도착${b.how === "plan" ? "" : " 예정"}</b><small>약 ${span(b.left)} 남음</small></span></button>`).join("")}</div>`;
    body.innerHTML = h;
  };

  /** 우리가 찾은 길 밖으로 다니는 버스가 있으면 그쪽 길도 하나 더 */
  let asked = false;
  const second = async () => {
    if (asked || !road || !live) return;
    const via = otherWay(live.buses, places, lines[0]);
    if (!via) return;
    asked = true;
    const { findDrive } = await routeEngine(), first = lines[0];
    const r = await roadVia([info.dep.lat, info.dep.lng], [info.arr.lat, info.arr.lng], wayStops(info.vias, via, first), (p, q, rest) => findDrive(p, q, "recommend", BASE, rest)), l = r && measure(r.pts);
    // 그 지점까지 가는 길을 못 찾아 건너뛰었으면 그리지 않음
    if (!alive || !l || lines[0] !== first || l.len > first.len * 1.5 || nearestOn(l, via).d > ON_LINE_M) return;
    lines = [first, l];
    draw();
  };
  const loadLive = async () => {
    const own = new Map(info.trips.filter((t) => t.pair).map((t) => [t.pair.join(), t.pair]));
    const all = (own.size ? [...own.values()] : info.pairs).slice(0, MAX_PAIRS), hit = all.filter((x) => got.get(x.join())?.snap != null);
    const pairs = own.size || !hit.length || round++ % ALL_EVERY === 0 ? all : hit;
    const res = await Promise.allSettled(pairs.map(([d, a]) => getText("w/dg/1613000/ExpBusArrInfo/GetExpBusArrPrdtInfo", { depTmnCd: d.slice(-3), arrTmnCd: a.slice(-3) }).then((t) => readLive(xmlRows(t)))));
    if (!alive) return true;
    tried = true;
    // 못 받은 짝은 지난 것을 이어 씀 (그 짝의 버스만 사라졌다 나타나지 않게)
    res.forEach((r, i) => { if (r.status === "fulfilled") got.set(pairs[i].join(), r.value); });
    for (const [k, l] of got) if (l.snap != null && kstMin(Date.now()) - l.snap > KEEP_MIN) got.delete(k);
    const failed = res.filter((r) => r.status !== "fulfilled").length;
    liveFail = failed === res.length;
    live = got.size ? joinLive(got) : null;
    draw();
    second().catch(() => {});
    return failed === 0;
  };
  /** 시간표와 길 (못 받았거나 날짜가 바뀌면 다시) */
  const load = async () => {
    const today = ymd();
    let next;
    try { next = await coachToday(depId, arrId); } catch (e) { if (alive && !info) body.innerHTML = note("터미널 자료를 받지 못했어요. " + tryLater()); return; }
    if (!alive) return;
    // 다시 받기에 실패하면 가진 것을 그대로
    if (next && (next.failed || next.trips.failed) && info && !info.failed && !info.trips.failed && day === today) return;
    info = next; day = today;
    if (!info) { body.innerHTML = note("이 터미널의 자리를 몰라 지도에 그릴 수 없어요."); return; }
    const small = root.querySelector(".bar-title");
    if (small) small.innerHTML = `<b>버스 위치</b><small>${esc(info.dep.name)} → ${esc(info.arr.name)}</small>`;
    if (road && (places.size || !info.express)) { draw(); return; }
    const a = [info.dep.lat, info.dep.lng], b = [info.arr.lat, info.arr.lng];
    const [r, t] = await Promise.all([
      // 버스가 실제로 서는 곳을 차례로 거치는 길. 승용차에 빠른 길로만 그리면 전주→센트럴시티가 호남제일문을 비켜 갔음 (사용자 보고 2026-12-27)
      routeEngine().then(async (e) => {
        const drive = (p, q, rest) => e.findDrive(p, q, "recommend", BASE, rest), v = info.vias.length ? await roadVia(a, b, info.vias, drive) : null;
        if (v) return v;
        const r = await drive(a, b);
        return r && r.m <= dist(a, b) * FAR_X ? r : null;
      }).catch(() => null),
      info.express ? cachedText("data/files/coach_places.tsv").then(parsePlaces).catch(() => new Map()) : new Map(),
    ]);
    if (!alive) return;
    places = t;
    road = !!r && r.pts.length > 1;
    lines = [measure(road ? r.pts : [a, b])];
    driveMin = road ? r.sec / 60 : 0;
    draw();
    if (info.express && !poll) poll = livePoll(loadLive, 60000, { minGapMs: 30000 });
  };
  const again = async () => {
    if (!alive || loading) return;
    loading = true;
    try { await load(); } catch (e) { console.error(e); if (alive && !lines) body.innerHTML = note("버스 위치를 그리지 못했어요"); }
    loading = false;
  };
  const stale = () => day !== ymd() || info?.failed || info?.trips?.failed;   // 처음부터 못 받음(day "") · 시간표 실패 · 자정이 지남
  again();
  let beat = 0;
  const timer = setInterval(() => { if (document.hidden) return; if (stale() && ++beat % 3 === 0) again(); draw(); }, 20000);
  const off = onReturn(() => { if (stale()) again(); });
  return () => { alive = false; clearInterval(timer); off(); poll?.stop(); };
}
