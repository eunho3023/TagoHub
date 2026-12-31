// 지도 하나 (화면 전체에서 같은 지도를 옮겨 씀). 그리는 도구는 Leaflet(타볼까가 직접 줌, site/vendor),
// 지도 그림은 브이월드(국토교통부), 브이월드 키가 없거나 그림이 안 오면 OpenStreetMap.
// 관리자가 "지도 고치기" 중일 때만 카카오 지도 (kakaoImpl). 확대 단계는 웹 지도 기준 z (카카오 레벨 = 20 - z).
// dots: [{id, lat, lng, color, ring, r, label, bus}], lines: [{pts:[[위도,경도]...], color, width}]
// bus: 버스 정류장 아이콘 (둥근 네모 + 흰 버스, color 바탕)
import { ABROAD, follow, inKorea } from "./geo.js";
import { flowCanvas } from "./flowcanvas.js";
import { manyDots } from "./manydots.js";
import { newRoads } from "./newroads.js";
import { offsetRight, flowSide } from "./sideline.js";
import { reconcile, dotKeys, lineKey, glidePath } from "./mapdiff.js";
import { leftCover } from "./nav.js";
import { vehicleEl, vehicleText, vehicleCar, steer, headingOf, pickDir, zoomBand, vehicleScale, phraseTick, TAG_ZOOM } from "./vehicle3d.js";
import { startPhrases } from "./phrases.js";

const el = document.createElement("div");
el.className = "map";
let impl = null;           // { view, fit, lines, dots, bounds, zoom, relayout }
let idleCbs = [], tapCb = null, dotCb = null, carCb = null;
// 지도 오른쪽 클릭(PC)·꾹 누르기(폰·태블릿): 출발·도착·경유 고르기 (app.js 가 한 번 정함, 화면이 바뀌어도 그대로)
let ctxCb = null, ctxAt = 0, soonCb = null;
const fireCtx = (ll) => { if (!ll || !ctxCb || Date.now() - ctxAt < 700) return; ctxAt = Date.now(); ctxCb(ll); };
let pendingView = null;
// 지난번 내 위치 (이 기기 브라우저에만 저장): 지도를 처음부터 그 자리로 열어 바로 보이게
const LAST_KEY = "tagohub.lastPos";
// 저장한 자리가 없으면(처음 열었거나 위치를 막음) 대전 한복판 확대 대신 전국이 보이게 (위치를 받으면 거기로 옮김, 2026-12-20)
let START_ZOOM = 16;
const START = (() => {
  try { const v = JSON.parse(localStorage.getItem(LAST_KEY)); if (Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1])) return v; } catch (e) { /* 없음 */ }
  START_ZOOM = 7;
  return [36.3504, 127.8];
})();
let savedAt = 0;
function saveLast(p) {
  if (Date.now() - savedAt < 30000) return;
  savedAt = Date.now();
  try { localStorage.setItem(LAST_KEY, JSON.stringify([+p[0].toFixed(5), +p[1].toFixed(5)])); } catch (e) { /* 못 씀 */ }
}

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}

const REDUCE = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let popSeq = 0;
/**
 * 새로 그린 길: 사용법 안내 3쪽처럼 출발부터 차례로 그려짐. 점선(걷기)은 살며시 나타남.
 * 다 그린 뒤에는 원래 모양으로 돌려놓음 (지도를 확대하면 길이가 바뀌므로)
 */
function drawIn(polys, delay, dash) {
  if (REDUCE()) return;
  for (const pl of polys) {
    const p = pl._path;
    if (!p || typeof p.getTotalLength !== "function") continue;
    if (dash) {
      p.style.opacity = "0";
      p.style.transition = `opacity .35s ease ${delay}ms`;
      requestAnimationFrame(() => requestAnimationFrame(() => { p.style.opacity = ""; }));
      continue;
    }
    const len = p.getTotalLength();
    if (!(len > 0)) continue;
    // 길이를 1 로 정해 두고 그 비율로 그림: 픽셀 길이로 하면 그리는 사이 지도를 맞추거나 확대했을 때, 화면을 다시 그려 움직임이 취소됐을 때
    // 옛 길이가 남아 선이 토막토막 끊겨 보였음 (사용자 보고 2026-12-22)
    p.setAttribute("pathLength", "1");
    p.style.strokeDasharray = "1 2";
    p.style.strokeDashoffset = "1";
    p.getBoundingClientRect();
    p.style.transition = `stroke-dashoffset ${Math.round(Math.min(900, 300 + len / 2))}ms cubic-bezier(.22,1,.36,1) ${delay}ms`;
    p.style.strokeDashoffset = "0";
    const done = () => { p.style.strokeDasharray = ""; p.style.strokeDashoffset = ""; p.style.transition = ""; p.removeAttribute("pathLength"); };
    for (const ev of ["transitionend", "transitioncancel"]) p.addEventListener(ev, done, { once: true });
  }
}

/** 레이어·주변 점(CCTV·주변 정류장·역·편의시설 등): 지도를 옮길 때 새로 보이는 것이라 튀어나오지 않음 */
const NO_POP = /^(cctv|ost|os|station|st|bd|rest|gas|park|bike|pl|ev|acc|rk|sg|dam|rv|fy|wr|kb|b|t|a|s|tr):/;
/**
 * 달리는 버스·열차: 새 자리로 한 번에 뛰지 않고 미끄러져 감 (사용자 보고 2026-12-20 "버스 움직임 버벅여").
 * 걸리는 시간은 지난번 옮긴 뒤 지난 시간 (화면마다 1초·2초·5초 간격으로 다시 그려서 그 사이를 메움), 너무 멀면(1km) 바로
 */
/** via: 지난 자리와 새 자리 사이 노선 선이 꺾이는 점들 → 곧게 가로지르지 않고 선을 따라 (사용자 보고 2026-12-21 "좌회전·우회전 때 선을 안 따라가") */
/** 차 머리를 정할 때 보는 앞뒤 거리(m): 차 길이쯤 떨어진 두 점을 이으면 모퉁이에서 실제 차처럼 조금씩 꺾임 */
const NOSE_M = 14, TAIL_M = 8;
/** maxMs: 가장 오래 걸리는 시간. 15초마다 받는 지도 버스는 15초 동안 이어서 (5초 달리고 10초 서 있었음) */
function glide(m, to, via = null, maxMs = 5000, back = false) {
  const from = m.getLatLng(), now = performance.now();
  const dur = Math.max(250, Math.min(maxMs, m._glideLast ? now - m._glideLast : 1000));
  // 아직 가는 중에 새 자리를 받음: 가던 길의 남은 모퉁이도 지나서 (건물을 가로지르지 않게)
  if (via && m._glide && m._glideAt) via = [...m._glideAt.rest(m._glideK || 0), ...via];
  m._glideLast = now;
  if (m._glide) cancelAnimationFrame(m._glide);
  m._glide = 0;
  const far = Math.abs(from.lat - to[0]) > 0.01 || Math.abs(from.lng - to[1]) > 0.01;
  if (REDUCE() || (far && !(via && via.length)) || document.hidden) { m.setLatLng(to); return; }
  const road = !!via && !back, at = glidePath([from.lat, from.lng], to, via && via.length ? via : null), veh = m._tagoEl && m._tagoEl._veh;
  const ahead = at.m > 0 ? NOSE_M / at.m : 1, behind = at.m > 0 ? TAIL_M / at.m : 1, slow = dur > 5000;
  let last = 0;
  m._glideAt = at; m._glideK = 0;
  const step = (t) => {
    if (m._map && m._map._animatingZoom) { m._glide = requestAnimationFrame(step); return; }
    const k = Math.min(1, Math.max(0, (t - now) / dur));
    // 오래 천천히 가는 차가 많을 때 가벼우라고 1초에 30번쯤만
    if (slow && k < 1 && t - last < 30) { m._glide = requestAnimationFrame(step); return; }
    last = t; m._glideK = k;
    m.setLatLng(at(k));
    if (veh) {
      // 모퉁이에서 차 머리도 길을 따라. 노선 선을 따라가는 중이면 길 방향을 그대로 믿음: 도착할 곳의 방향과 75도 넘게 달라도(사거리) 옆으로 가지 않게
      const h = k < 1 ? headingOf(at(Math.max(0, k - behind)), at(Math.min(1, k + ahead)), road ? 3 : 1) : null;
      steer(veh, k >= 1 ? veh._told : road ? h : pickDir(veh._told, h));
    }
    m._glide = k < 1 ? requestAnimationFrame(step) : 0;
  };
  m._glide = requestAnimationFrame(step);
}

/**
 * 열차: 받은 자리(시간표·실시간으로 "지금 있어야 할 곳")를 모아 두고 TRAIN_LAG_MS 늦게 이어 그림.
 * glide 처럼 "지난번 옮긴 뒤 흐른 시간" 동안 가면, 다른 레이어 때문에 다시 그리는 때가 끼어들 때마다
 * 두 배로 빨리 갔다가 1초쯤 멈췄다 다시 감 (사용자 제보 2026-12-20 "선을 떨면서 가": 30초마다 되풀이).
 * 받은 자리는 모두 같은 달리는 길 위의 점이라, 늦게 따라가면 언제 받았든 고른 빠르기로 감
 */
const TRAIN_LAG_MS = 3000;
/** 열차 자리를 다시 그리는 간격 (topis.js TRAIN_TICK_MS) 과 그보다 조금 긴 "한동안 같았음" */
const TRAIN_STEP_MS = 2000, TRAIN_HOLD_MS = 2500;
/**
 * [calcAt] = 자리를 계산한 시각 (Date.now, topis.js 점의 at). 계산하고 여기 오기까지 다른 점·선을 그리느라
 * 0.3~0.5초씩 들쭉날쭉 걸려서, 받은 순간으로 적으면 그만큼 또 빨라졌다 느려졌다 했음 (2026-12-20)
 */
function trainTrail(m, to, calcAt) {
  const now = performance.now() - (calcAt ? Math.max(0, Math.min(5000, Date.now() - calcAt)) : 0), at = m.getLatLng();
  const last = m._trail ? m._trail[m._trail.length - 1] : [0, at.lat, at.lng];
  const far = Math.abs(last[1] - to[0]) > 0.01 || Math.abs(last[2] - to[1]) > 0.01;
  if (REDUCE() || far || document.hidden) {
    if (m._follow) cancelAnimationFrame(m._follow);
    m._follow = 0;
    m._trail = [[now, to[0], to[1]]];
    m.setLatLng(to);
    return;
  }
  if (!m._trail) m._trail = [[now - TRAIN_LAG_MS, at.lat, at.lng]];
  // 역에 서 있느라 한동안 자리가 같았으면, 그 자리에 2초 전까지 서 있던 것으로 (떠나자마자 앞으로 튀지 않게)
  const prev = m._trail[m._trail.length - 1];
  if (now - prev[0] > TRAIN_HOLD_MS) m._trail.push([now - TRAIN_STEP_MS, prev[1], prev[2]]);
  m._trail.push([now, to[0], to[1]]);
  const step = () => {
    // 확대·축소가 움직이는 동안에는 자리를 옮기지 않음: 지도가 점을 새 축척 자리로 옮기는 중에 또 옮기면 튀었다 돌아왔음 (2026-12-23)
    if (m._map && m._map._animatingZoom) { m._follow = requestAnimationFrame(step); return; }
    const t = performance.now() - TRAIN_LAG_MS, tr = m._trail;
    while (tr.length > 1 && tr[1][0] <= t) tr.shift();
    const a = tr[0], b = tr[1];
    if (!b) { m.setLatLng([a[1], a[2]]); m._follow = 0; return; }
    const k = Math.max(0, Math.min(1, (t - a[0]) / Math.max(1, b[0] - a[0])));
    m.setLatLng([a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
    const veh = m._tagoEl && m._tagoEl._veh;
    if (veh) steer(veh, pickDir(veh._told, headingOf([a[1], a[2]], [b[1], b[2]], 6)));
    m._follow = requestAnimationFrame(step);
  };
  if (!m._follow) m._follow = requestAnimationFrame(step);
}

/** 지연을 고쳐 자리가 바뀐 열차 (topis.js followTrain): 한 번에 뛰지 않고 선로(d.slide.pts)를 따라 1.2초에 옮김 */
function trainSlide(m, d) {
  if (m._follow) cancelAnimationFrame(m._follow);
  m._follow = 0;
  const from = m.getLatLng(), at = glidePath([from.lat, from.lng], [d.lat, d.lng], d.slide.pts.length ? d.slide.pts : null), t0 = performance.now();
  m._sliding = true;
  const step = (t) => {
    const k = Math.min(1, Math.max(0, (t - t0) / 1200));
    m.setLatLng(at(k * k * (3 - 2 * k)));
    m._follow = k < 1 ? requestAnimationFrame(step) : 0;
    if (k >= 1) { m._sliding = false; m._trail = [[performance.now(), d.lat, d.lng]]; }
  };
  m._follow = requestAnimationFrame(step);
}

const esc3d = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function dotEl(d) {
  // 노선 선 위 진행 방향 화살표 (d.chevron: 북쪽 0도, 시계 방향). 눌러지지 않음
  if (d.chevron != null) {
    const a = document.createElement("div");
    a.className = "mline-arrow";
    a.innerHTML = `<svg width="12" height="12" viewBox="0 0 10 10" style="transform:rotate(${Math.round(d.chevron)}deg)"><path d="M2 7 L5 3 L8 7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return a;
  }
  const size = d.r * 2;
  const wrap = document.createElement("div");
  wrap.className = "mdot-wrap";
  wrap._d0 = d;
  // 달리는 버스·열차 (d.bus3d = {no, caption, state, dir, train, rail}): 위에서 비스듬히 본 입체 차량, 진행 방향으로 돎 (vehicle3d.js, 앱 VehicleArt 와 같은 모양)
  if (d.bus3d) {
    const v = vehicleEl(d);
    if (!REDUCE()) v.classList.add("in");
    wrap._veh = v;
    wrap.appendChild(v);
  } else {
  const dot = document.createElement("div");
  dot.className = "mdot";
  dot.style.cssText = `width:${size}px;height:${size}px;background:${d.color};border-color:${d.ring || "#fff"}`;
  if (d.station) {
    // 지하철역 (d.station): 동그라미 대신 노선색 둥근 네모 + 열차 그림 (버스 정류장의 버스 그림처럼)
    dot.className = "mdot mstation";
    dot.innerHTML = `<svg width="${Math.round(size * 0.74)}" height="${Math.round(size * 0.74)}" viewBox="0 0 24 24"><path fill="#fff" d="M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2.23l2-2H14l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-7H6V6h5v4zm2 0V6h5v4h-5zm3.5 7c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg>`;
  } else if (d.bus) {
    dot.className = "mdot mbus";
    dot.innerHTML = `<svg width="${Math.round(size * 0.78)}" height="${Math.round(size * 0.78)}" viewBox="0 0 24 24"><path fill="#fff" d="M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z"/></svg>`;
  }
  // 진행 방향 화살표 (d.dir: 북쪽 0도, 시계 방향)
  if (d.dir != null && Number.isFinite(d.dir)) {
    dot.style.display = "flex"; dot.style.alignItems = "center"; dot.style.justifyContent = "center";
    dot.innerHTML = `<svg width="${size - 4}" height="${size - 4}" viewBox="0 0 10 10" style="transform:rotate(${Math.round(d.dir)}deg)"><path d="M2 7 L5 2.5 L8 7" fill="none" stroke="${d.arrow || "#fff"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  wrap.appendChild(dot);
  }
  if (d.label) {
    // 이름표 달린 점(고른 정류장·검색 결과·출발·도착): 사용법 안내 1쪽처럼 톡 튀어나옴 (한 번에 여럿이면 차례로)
    if (!REDUCE() && !NO_POP.test(String(d.id || ""))) { wrap.classList.add("pop"); wrap.style.setProperty("--i", Math.min(popSeq++, 10)); }
    const t = document.createElement("div");
    t.className = d.labelUp ? "mdot-label up" : "mdot-label";
    t.textContent = d.label;
    t.style.cssText = d.labelUp ? `bottom:${d.r + 8}px;background:${d.labelColor || d.color}` : `left:${d.r + 6}px;background:${d.labelColor || d.color}`;
    // d.labelPass: 이름표는 누르기를 받지 않고 밑의 지도로 넘김 (지도 고치기에서 "→ 방면" 이름표가 옆 정류장 자리를 덮어,
    // 새 위치를 누르면 그 이름표의 정류장이 골라지던 것. 2026-12-21)
    if (d.labelPass) t.style.pointerEvents = "none";
    wrap.appendChild(t);
  }
  // 지도가 마우스 누름을 지도 끌기로 가져가지 않게, 점을 누른 것은 직접 받음 (끌다가 놓은 것은 무시)
  let down = null;
  wrap.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; e.stopPropagation(); });
  wrap.addEventListener("pointerup", (e) => {
    if (!down) return;
    const moved = Math.abs(e.clientX - down[0]) + Math.abs(e.clientY - down[1]);
    down = null;
    e.stopPropagation();
    if (moved >= 8) return;
    // 관리자가 문구를 붙일 차를 고르는 중: 그 차의 화면을 여는 대신 고름 (phraseui.js)
    if (carCb && d.bus3d) { carCb((wrap._d || d).car || null); return; }
    if (!dotCb) return;
    // 차 밑에 정류장·주차장·CCTV 점이 있으면 그 점을 누른 것으로: 차가 정류장 위에 서 있어도 정류장이 눌리게 (2026-11-30 제보)
    const under = d.bus3d ? document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest(".mdot-wrap")).find((x) => x && !x._veh && x._d0) : null;
    const w = under || wrap;
    dotCb(w._d || (w === wrap ? d : w._d0));   // 옮겨 쓴 점은 지금 내용 (_d)
  });
  wrap.addEventListener("click", (e) => e.stopPropagation());
  return wrap;
}

/** 옮겨 쓰는 점(mapdiff dotShapeKey)의 지금 내용: 누를 때 쓸 내용, 말풍선, 진행 방향 */
function turnDot(el, d, gliding = false) {
  if (!el || typeof el !== "object") return;
  el._d = d;
  // 움직이는 동안의 방향은 glide·trainTrail 이 길을 따라 돌림
  if (d.bus3d) { if (el._veh) { vehicleText(el._veh, d.bus3d); vehicleCar(el._veh, d.car); el._veh._told = d.bus3d.dir; if (!gliding) steer(el._veh, d.bus3d.dir); } return; }
  const a = el.querySelector(".mdot > svg");
  if (a && d.dir != null && Number.isFinite(d.dir)) a.style.transform = `rotate(${Math.round(d.dir)}deg)`;
}

/** 내 위치 점 (파란 점 + 퍼지는 테두리) */
function meEl() {
  const d = document.createElement("div");
  d.className = "me-dot";
  return d;
}

// 카카오 지도: 11월 22일까지 모두가 쓰던 것. 지금은 관리자가 "지도 고치기" 중일 때만 (브이월드 그림에는 버스 정류장 표시가 없어
// 정류장 자리를 맞춰 볼 수 없음). 관리자 자신의 브라우저에서만 카카오로 지도 화면을 받음
async function kakaoImpl() {
  const key = window.TAGOHUB_KAKAO_JS_KEY || "";
  if (!key) throw new Error("키 없음");
  await Promise.race([
    loadScript("https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=" + encodeURIComponent(key)).then(() => new Promise((r) => kakao.maps.load(r))),
    new Promise((_, rej) => setTimeout(() => rej(new Error("시간 초과")), 10000)),
  ]);
  const K = kakao.maps;
  const map = new K.Map(el, { center: new K.LatLng(START[0], START[1]), level: 4 });
  // 도메인이 등록되지 않으면 지도 그림이 안 나옴: 타일이 하나라도 그려지는지 잠깐 봄
  await new Promise((res, rej) => {
    let ok = false;
    K.event.addListener(map, "tilesloaded", () => { ok = true; res(); });
    setTimeout(() => (ok ? res() : rej(new Error("지도 그림 없음"))), 6000);
  });
  map.addControl(new K.ZoomControl(), K.ControlPosition.RIGHT);
  K.event.addListener(map, "idle", () => idleCbs.forEach((f) => f()));
  K.event.addListener(map, "click", (e) => tapCb && tapCb(e && e.latLng ? [e.latLng.getLat(), e.latLng.getLng()] : null));
  K.event.addListener(map, "rightclick", (e) => fireCtx(e && e.latLng ? [e.latLng.getLat(), e.latLng.getLng()] : null));
  let lineObjs = new Map(), dotObjs = new Map(), meObj = null, meRing = null;
  const lv = (z) => Math.min(14, Math.max(1, 20 - z));
  return {
    view(lat, lng, z) { map.setLevel(lv(z)); map.setCenter(new K.LatLng(lat, lng)); },
    fit(pts) { if (!pts.length) return; const b = new K.LatLngBounds(); pts.forEach((p) => b.extend(new K.LatLng(p[0], p[1]))); map.setBounds(b, 40, 40, 40, 40); },
    lines(ls) {
      lineObjs = reconcile(lineObjs, ls, lineKey, (l) => {
        const path = l.pts.map((p) => new K.LatLng(p[0], p[1]));
        // 흰 테두리는 l.casing === false 면 빼고 하나만 (서울 소통 선 수백 개: 그리는 수를 반으로)
        return [...(l.casing === false ? [] : [new K.Polyline({ map, path, strokeWeight: l.width + 4, strokeColor: "#ffffff", strokeOpacity: 0.9 })]),
          new K.Polyline({ map, path, strokeWeight: l.width, strokeColor: l.color, strokeOpacity: 1, strokeStyle: l.dash ? "shortdash" : "solid" })];
      }, (o) => o.forEach((x) => x.setMap(null)));
    },
    dots(ds) {
      dotObjs = reconcile(dotObjs, ds, dotKeys(),
        (d) => new K.CustomOverlay({ map, position: new K.LatLng(d.lat, d.lng), content: dotEl(d), xAnchor: 0.5, yAnchor: 0.5, zIndex: d.chevron != null ? 1 : d.label ? 3 : 2, clickable: d.chevron == null }),
        (o) => o.setMap(null),
        (o, d) => { const p = o.getPosition(); if (p.getLat() !== d.lat || p.getLng() !== d.lng) o.setPosition(new K.LatLng(d.lat, d.lng)); turnDot(o.getContent(), d); });
    },
    bounds() { const b = map.getBounds(), sw = b.getSouthWest(), ne = b.getNorthEast(); return { s: sw.getLat(), w: sw.getLng(), n: ne.getLat(), e: ne.getLng() }; },
    zoom() { return 20 - map.getLevel(); },
    center() { const c = map.getCenter(); return [c.getLat(), c.getLng()]; },
    relayout() { map.relayout(); },
    /** 지도 종류: normal 일반 · sky 위성(도로명·지명 함께) */
    setType(t) { map.setMapTypeId(t === "sky" ? K.MapTypeId.HYBRID : K.MapTypeId.ROADMAP); },
    /** 내 위치 점 (null 이면 지움) + 정확도 원 */
    me(p) {
      if (!p) { meObj?.setMap(null); meRing?.setMap(null); meObj = meRing = null; return; }
      const at = new K.LatLng(p[0], p[1]);
      if (!meObj) {
        meObj = new K.CustomOverlay({ map, position: at, content: meEl(), xAnchor: 0.5, yAnchor: 0.5, zIndex: 5 });
        meRing = new K.Circle({ map, center: at, radius: p[2] || 0, strokeWeight: 1, strokeColor: "#2563eb", strokeOpacity: 0.4, fillColor: "#2563eb", fillOpacity: 0.12 });
      } else { meObj.setPosition(at); meRing.setPosition(at); meRing.setRadius(p[2] || 0); }
    },
  };
}

const LEAFLET = "vendor/leaflet-1.9.4/";
const dark = () => document.documentElement.dataset.theme === "dark";

/**
 * OpenStreetMap 그림 (브이월드 키가 없거나 브이월드가 안 될 때). 위성 그림은 없음: 키 없이 쓰던 Esri 위성은
 * 광고 수익이 있는 서비스에서 쓸 수 있는지 불분명해 뺌 (2026-12-09). 위성은 브이월드로만
 */
function osmSet(L) {
  const day = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" });
  return { vworld: false, day, night: day, sky: day };
}

/**
 * 브이월드(국토교통부 공간정보 오픈플랫폼) WMTS 그림: 일반(Base)·야간(midnight)·위성(Satellite)+글자(Hybrid).
 * 우리나라만 그려져 있어 6단계보다 멀리는 못 봄. 키는 웹 페이지에 들어가는 공개 키(config.js, deploy.ps1)
 */
function tileSet(L) {
  const key = (window.TAGOHUB_VWORLD_KEY || "").replace(/[^A-Za-z0-9-]/g, "");
  if (!key) return osmSet(L);
  // PC판(tools/pc/Tabolkka.cs)은 지도 그림을 이 컴퓨터에 저장해 두고 인터넷 없이도 보이게 /vw/ 로 받음
  const host = window.TABOLKKA_LOCAL ? "/vw" : "https://api.vworld.kr";
  const url = (layer, ext) => `${host}/req/wmts/1.0.0/${key}/${layer}/{z}/{y}/{x}.${ext}`;
  const opt = { minZoom: 6, maxZoom: 19, attribution: "© 브이월드(국토교통부)" };
  return {
    vworld: true,
    day: L.tileLayer(url("Base", "png"), opt),
    night: L.tileLayer(url("midnight", "png"), opt),
    sky: L.layerGroup([L.tileLayer(url("Satellite", "jpeg"), opt), L.tileLayer(url("Hybrid", "png"), opt)]),
  };
}

async function leafletImpl() {
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = LEAFLET + "leaflet.css";
  document.head.appendChild(css);
  await loadScript(LEAFLET + "leaflet.js");
  const L = window.L;
  // renderer padding 1: 선(노선·길찾기)을 화면 둘레 한 화면씩 더 그려 둠. 기본(0.1)은 지도를 끄는 동안 화면 밖에 있던 부분이 비어 있다가
  // 손을 떼야 다시 그려져서, 노선 화면에서 지도를 누르고 움직이면 선이 사라졌다 나오는 것처럼 보였음 (2026-11-24)
  // tapHold: 폰·태블릿에서 꾹 누르면 contextmenu (출발·도착·경유 고르기). 안드로이드 크롬은 브라우저도 contextmenu 를 내서 fireCtx 가 한 번만 받음
  const map = L.map(el, { zoomControl: true, renderer: L.svg({ padding: 1 }), tapHold: true }).setView([START[0], START[1]], START_ZOOM);
  // 넓은 화면에서 처음 열면 전국의 왼쪽 절반이 목록(440px) 뒤에 있었음 → 보이는 자리 가운데로 (2026-12-23)
  if (START_ZOOM === 7 && el.closest("#side") && leftCover()) map.panBy([-leftCover() / 2, 0], { animate: false });
  const tiles = tileSet(L);
  let base = null, type = "normal", paintNew = null;
  /** 지금 지도 종류·밝기에 맞는 그림 층 (브이월드 그림이 안 오면 OpenStreetMap 으로 바꿈) */
  const paint = () => {
    const want = type === "sky" ? tiles.sky : dark() ? tiles.night : tiles.day;
    if (want === base) return;
    if (base) map.removeLayer(base);
    base = want.addTo(map);
    paintNew?.();
  };
  // 처음 8초 동안 브이월드 그림이 하나도 안 오고 실패만 있으면(키·서비스 주소 문제, 브이월드 고장) OpenStreetMap 으로.
  // 바다·나라 밖 칸은 원래 그림이 없어 실패하므로 하나라도 오면 그대로 둠
  if (tiles.vworld) {
    let loaded = 0, failed = 0;
    const watch = (layer) => (layer.eachLayer ? layer.eachLayer(watch) : layer.on({ tileload: () => { loaded++; }, tileerror: () => { failed++; } }));
    [tiles.day, tiles.night, tiles.sky].forEach(watch);
    setTimeout(() => {
      if (loaded || !failed) return;
      if (base) map.removeLayer(base);
      base = null; Object.assign(tiles, osmSet(L)); paint();
    }, 8000);
  }
  // 웹 설정에서 밝게·어둡게를 바꾸면 지도 그림도 (브이월드 야간 지도)
  new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  // 확대 정도에 맞춰 차량 크기를 바꿈: 두 손가락으로 벌리는 동안(zoom)과 단계가 바뀌는 움직임(zoomanim: 갈 단계)에 맞춰 같이
  let vk = "", vz = "", tag = null;
  const size = (z) => {
    const k = vehicleScale(z).toFixed(2), b = zoomBand(z);
    if (k !== vk) el.style.setProperty("--vk", (vk = k));
    if (b !== vz) el.dataset.vz = vz = b;
    if ((z < TAG_ZOOM) !== tag) { tag = z < TAG_ZOOM; el.toggleAttribute("data-tag", tag); }
  };
  size(map.getZoom());
  phraseTick(el);
  startPhrases();
  // 잠든 휴대폰·숨은 탭은 예약한 시각에 못 깰 수 있어 다시 볼 때도 확인
  document.addEventListener("visibilitychange", () => { if (!document.hidden) phraseTick(el); });
  map.on("zoomanim", (e) => size(e.zoom));
  map.on("zoom zoomend", () => size(map.getZoom()));
  map.on("moveend", () => idleCbs.forEach((f) => f()));
  const many = manyDots(L, map);
  map.on("click", (e) => {
    // 그림 한 장에 그린 점(전국 버스)을 눌렀으면 그 점
    const d = e && e.latlng && dotCb ? many.hit(e.latlng) : null;
    if (d) dotCb(d); else if (tapCb) tapCb(e && e.latlng ? [e.latlng.lat, e.latlng.lng] : null);
  });
  // 누르는 순간(꾹 누르기는 0.2초 뒤) 미리 알림 → 카드가 뜨기 전에 주소를 묻기 시작 (2026-12-23 "웹은 느려 빠르게")
  let soonT = null, soonAt = null;
  const soon = (e) => { if (soonCb) { const p = map.mouseEventToLatLng(e); soonCb([p.lat, p.lng]); } };
  el.addEventListener("pointerdown", (e) => {
    clearTimeout(soonT);
    if (!e.target.closest(".leaflet-container") || e.target.closest(".side-card, .leaflet-control")) return;
    if (e.pointerType === "mouse") { if (e.button === 2) soon(e); return; }
    if (!e.isPrimary) return;
    soonAt = [e.clientX, e.clientY];
    soonT = setTimeout(() => soon(e), 200);
  });
  el.addEventListener("pointermove", (e) => { if (soonAt && Math.hypot(e.clientX - soonAt[0], e.clientY - soonAt[1]) > 8) clearTimeout(soonT); });
  for (const ev of ["pointerup", "pointercancel"]) el.addEventListener(ev, () => clearTimeout(soonT));
  map.on("contextmenu", (e) => fireCtx(e && e.latlng ? [e.latlng.lat, e.latlng.lng] : null));
  const lineLayer = L.layerGroup().addTo(map), dotLayer = L.layerGroup().addTo(map), meLayer = L.layerGroup().addTo(map);
  paint();
  const flow = flowCanvas(L, map);
  // 브이월드 배경 그림에 아직 없는 새 도로 (OpenStreetMap 그림에는 있을 수 있어 브이월드일 때만)
  if (tiles.vworld) paintNew = newRoads(L, map, () => type !== "sky" && dark());
  let meMark = null, meCircle = null, lineObjs = new Map(), dotObjs = new Map();
  return {
    view(lat, lng, z) {
      // 폰 노선 화면은 아래 절반을 시트가 덮음 → 그 점이 보이는 위쪽 가운데(높이 1/4)에 오게
      const off = el.closest(".routemap") ? Math.round(el.clientHeight * 0.25) : 0;
      if (!off) return map.setView([lat, lng], z);
      map.setView(map.unproject(map.project([lat, lng], z).add([0, off]), z), z);
    },
    // 위는 분류 단추 줄·「현 지도에서 검색」, 오른쪽은 점 이름표 자리만큼 더 비움
    // 넓은 화면은 왼쪽 칸(420px, 접으면 0)이 지도를 덮고 있어 그만큼 더
    fit(pts) {
      if (!pts.length) return;
      const covered = el.closest("#side") ? leftCover() : 0;
      // 폰 노선 화면은 아래 절반을 시트가 덮음 → 그만큼 위쪽에 맞춤
      const sheet = el.closest(".routemap") ? Math.round(el.clientHeight * 0.5) : 0;
      map.fitBounds(pts, { paddingTopLeft: [40 + covered, 100], paddingBottomRight: [110, 30 + sheet] });
    },
    lines(ls) {
      let n = 0;
      // 이미 같은 모양(색·굵기·점선)의 선이 있었으면 확대·축소로 다시 계산한 선이라 그려지는 움직임 없이 바로
      // (노선 선은 축척마다 차로 쪽으로 비키는 거리가 달라 새로 만듦: 확대할 때마다 선이 사라졌다 다시 그려졌음, 2026-12-20)
      const had = new Set([...lineObjs.keys()].map((k) => k.split("|").slice(0, 4).join("|")));
      lineObjs = reconcile(lineObjs, ls, lineKey, (l) => {
        const o = [
          ...(l.casing === false ? [] : [L.polyline(l.pts, { color: "#fff", weight: l.width + 4, opacity: 0.9 }).addTo(lineLayer)]),
          L.polyline(l.pts, { color: l.color, weight: l.width, dashArray: l.dash ? "6 6" : null }).addTo(lineLayer),
        ];
        if (!had.has(lineKey({ ...l, pts: [] }).split("|").slice(0, 4).join("|"))) drawIn(o, Math.min(n++, 6) * 260, !!l.dash);
        return o;
      }, (o) => o.forEach((x) => lineLayer.removeLayer(x)));
    },
    dots(ds) {
      popSeq = 0;
      dotObjs = reconcile(dotObjs, ds, dotKeys(),
        (d) => { const el = dotEl(d), m = L.marker([d.lat, d.lng], { icon: L.divIcon({ html: el, className: "", iconSize: [0, 0] }), zIndexOffset: d.label ? 1000 : d.bus3d ? (d.bus3d.train || d.bus3d.rail ? -1000 : 500) : 0 }).addTo(dotLayer); m._tagoEl = el; if (el._veh) el._veh._told = d.bus3d.dir; m._slideKey = d.slide && d.slide.key; return m; },
        (o) => { if (o._glide) cancelAnimationFrame(o._glide); if (o._follow) cancelAnimationFrame(o._follow); dotLayer.removeLayer(o); },
        // 달리는 열차·버스: 같은 그림을 옮김 (누르는 사이 새로 만들어져 누름이 사라지지 않게). 버스·열차는 미끄러지게
        (o, d) => {
          const t = o._glideTo || o.getLatLng(), same = Array.isArray(t) ? t[0] === d.lat && t[1] === d.lng : t.lat === d.lat && t.lng === d.lng;
          if (!same) {
            o._glideTo = [d.lat, d.lng];
            if (d.slide && o._slideKey !== d.slide.key && !REDUCE() && !document.hidden) { o._slideKey = d.slide.key; trainSlide(o, d); }
            else if (o._sliding) { /* 옮기는 중: 다음 갱신 때 이어 감 */ }
            else if (String(d.id).startsWith("tr:")) trainTrail(o, o._glideTo, d.at);
            else if (d.bus3d) glide(o, o._glideTo, d.via, d.slow ? 15000 : 5000, d.back); else o.setLatLng(o._glideTo);
          }
          turnDot(o._tagoEl, d, !!o._glide);
        });
    },
    flow,
    many: many.set,
    bounds() { const b = map.getBounds(); return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }; },
    zoom() { return map.getZoom(); },
    center() { const c = map.getCenter(); return [c.lat, c.lng]; },
    relayout() { map.invalidateSize(); },
    /** 지도 종류: normal 일반(어두운 화면이면 야간) · sky 위성(도로명·지명 함께) */
    setType(t) { type = t === "sky" ? "sky" : "normal"; paint(); },
    me(p) {
      if (!p) { meLayer.clearLayers(); meMark = meCircle = null; return; }
      if (!meMark) {
        meCircle = L.circle([p[0], p[1]], { radius: p[2] || 0, weight: 1, color: "#2563eb", opacity: 0.4, fillOpacity: 0.12 }).addTo(meLayer);
        meMark = L.marker([p[0], p[1]], { icon: L.divIcon({ html: meEl(), className: "", iconSize: [0, 0] }), zIndexOffset: 2000, interactive: false }).addTo(meLayer);
      } else { meMark.setLatLng([p[0], p[1]]); meCircle.setLatLng([p[0], p[1]]); meCircle.setRadius(p[2] || 0); }
    },
  };
}

let pendLines = null, pendDots = null, pendFlow = null, lastLines = [], lastFlow = [], paintAsked = false;
/** 소통 묶음 → 선 목록 (소통 그림 층이 없는 카카오 지도) */
const flowLines = (gs, z) => gs.flatMap((g) => g.lines.map((l) => ({ pts: offsetRight(l.pts, flowSide(z, g.have)), color: l.color, width: g.width, casing: false })));
function paintSoon() {
  if (paintAsked) return;
  paintAsked = true;
  ready.then((m) => {
    const run = () => {
      paintAsked = false;
      const ls = pendLines, ds = pendDots, fs = pendFlow;
      pendLines = pendDots = pendFlow = null;
      if (ls) lastLines = ls;
      if (fs) lastFlow = fs;
      if (m.flow) { if (fs) m.flow(fs); if (ls) m.lines(ls); }
      else if (ls || fs) m.lines([...flowLines(lastFlow, m.zoom()), ...lastLines]);
      if (ds) m.dots(ds);
    };
    // 화면이 숨겨져 있으면 requestAnimationFrame 이 멈춰서 바로 그림
    if (document.hidden || typeof requestAnimationFrame !== "function") run(); else requestAnimationFrame(run);
  });
}

// 지도 종류 (normal 일반 · sky 위성): 이 브라우저에 기억
const MAPTYPE = "tagohub.mapType";
let mapType = "normal";
try { mapType = localStorage.getItem(MAPTYPE) === "sky" ? "sky" : "normal"; } catch (e) { /* 못 읽음 */ }

/** 지도 고치기 중인지 (edits.js editing 과 같은 저장 칸, 관리자만 켤 수 있음). 켜고 끌 때 edits.js 가 페이지를 다시 읽어 지도를 바꿈 */
const editingMap = () => { try { return sessionStorage.getItem("tagohub.editing") === "1"; } catch (e) { return false; } };
/** 지도 고치기 때 쓸 지도 (kakao 카카오: 정류장 표시가 있음 · vworld 브이월드: 평소 화면과 같음). 이 브라우저에 기억 (2026-12-21 사용자 요청) */
const EDIT_MAP = "tagohub.editMap";
const editMapPref = () => { try { return localStorage.getItem(EDIT_MAP) === "vworld" ? "vworld" : "kakao"; } catch (e) { return "kakao"; } };
let engine = "leaflet";   // 지금 그리는 지도: leaflet(브이월드·OSM) · kakao

const ready = (async () => {
  // 크기가 생긴 뒤에 지도를 만듦
  while (!el.isConnected || el.clientWidth === 0) await new Promise((r) => setTimeout(r, 100));
  if (!editingMap() || editMapPref() === "vworld") impl = await leafletImpl();
  else try { impl = await kakaoImpl(); engine = "kakao"; } catch (e) { el.innerHTML = ""; impl = await leafletImpl(); }
  new ResizeObserver(() => impl.relayout()).observe(el);
  el.append(clock, locBtn);
  if (mapType !== "normal") impl.setType(mapType);
  if (myPos) impl.me(myPos);
  if (pendingView) { const v = pendingView; pendingView = null; v(); }
  // 지도보다 먼저 만든 층은 확대 정도를 몰라 아무것도 안 받음 → 지도가 생기면 한 번 알림
  // (켜 둔 도로 소통이 새로 열면 지도를 옮길 때까지 안 나왔음, 2026-12-23)
  idleCbs.forEach((f) => f());
  return impl;
})();

// ── 내 위치 (브라우저 GPS, 켜 두면 계속 따라 움직임) ──
let watchId = null, myPos = null, firstFix = false;
// 내 위치 단추 옆 지금 시각, 한국 시각 (2027-01-01 사용자 "현 위치 옆에 현재시간도 나오게")
const clock = document.createElement("time");
clock.className = "mapclock";
clock.title = "지금 시각";
let clockT = 0;
function tickClock() {
  clearTimeout(clockT);
  const now = Date.now();
  clock.textContent = new Date(now + 9 * 3600000).toISOString().slice(11, 16);
  clockT = setTimeout(tickClock, 60000 - (now % 60000) + 20);
}
tickClock();
// 잠든 휴대폰·숨은 탭에서는 늦게 깨므로 다시 볼 때 바로
document.addEventListener("visibilitychange", () => { if (!document.hidden) tickClock(); });
const locBtn = document.createElement("button");
locBtn.className = "locbtn";
locBtn.title = "내 위치";
locBtn.setAttribute("aria-label", "내 위치");
locBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8"/></svg>';
// 지도 끌기로 넘어가지 않게
for (const ev of ["pointerdown", "mousedown", "touchstart", "dblclick"]) locBtn.addEventListener(ev, (e) => e.stopPropagation());
locBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  if (watchId == null) return startMe();
  // 켜져 있으면: 지도가 내 위치에서 벗어나 있으면 다시 가운데로, 이미 가운데면 끄기
  const c = impl?.center?.();
  if (myPos && c && Math.hypot((c[0] - myPos[0]) * 111000, (c[1] - myPos[1]) * 88000) > 30) impl.view(myPos[0], myPos[1], Math.max(16, impl.zoom()));
  else stopMe();
});
function showMe(p) {
  myPos = [p[0], p[1], Math.min(p[2], 2000)];
  locBtn.classList.remove("wait");
  if (impl) impl.me(myPos); else ready.then((m) => myPos && m.me(myPos));
  if (firstFix) { firstFix = false; MapView.view(myPos[0], myPos[1], 16); }
  saveLast(myPos);
}
/** 내 위치 켜기. center: 처음 받은 위치로 지도를 옮김, quiet: 못 받아도 알림창 없이 끔 (앱을 열 때 저절로 켤 때) */
function startMe(center = true, quiet = false) {
  firstFix = center;
  locBtn.classList.add("on", "wait");
  watchId = follow(
    (p) => {
      if (inKorea(p[0], p[1])) return showMe(p);
      stopMe();
      if (!quiet) alert(ABROAD);
    },
    (msg) => { stopMe(); if (!quiet) alert(msg); },
  );
}
function stopMe() {
  if (watchId != null) watchId();
  watchId = null; myPos = null;
  locBtn.classList.remove("on", "wait");
  impl?.me(null);
}

export const MapView = {
  el,
  ready,
  /** 앱을 열 때: 위치를 막아 두지 않았으면 내 위치를 켬 (center 면 지도도 내 위치로). 못 받으면 조용히 */
  async autoLocate(center) {
    if (watchId != null || !("geolocation" in navigator)) return;
    try { if ((await navigator.permissions.query({ name: "geolocation" })).state === "denied") return; } catch (e) { /* 모르면 물어봄 */ }
    startMe(center, true);
    // 휴대폰이 이미 알고 있는 위치(10분 안)를 바로 받아 먼저 보여 줌. 정확한 GPS 는 따라가기로 이어서
    navigator.geolocation.getCurrentPosition(
      (p) => { if (watchId != null && !myPos && inKorea(p.coords.latitude, p.coords.longitude)) showMe([p.coords.latitude, p.coords.longitude, p.coords.accuracy || 0]); },
      () => {}, { enableHighAccuracy: false, maximumAge: 600000, timeout: 4000 },
    );
  },
  /** 지도를 이 칸 안으로 옮김 */
  mount(container) { if (el.parentElement !== container) { container.appendChild(el); impl?.relayout(); } },
  /** 지도 칸 크기가 바뀐 뒤 바로 맞춤 (접었던 홈 지도를 펼치고 결과에 맞출 때: ResizeObserver 는 한 박자 늦음) */
  relayout() { impl?.relayout(); },
  view(lat, lng, z) { if (impl) impl.view(lat, lng, z); else pendingView = () => impl.view(lat, lng, z); },
  /** 지금 보는 지도 가운데 [위도, 경도] (지도가 아직 없으면 null) */
  /** 지금 내 위치 [위도, 경도] (꺼져 있거나 아직 못 받았으면 null) */
  me() { return myPos ? [myPos[0], myPos[1]] : null; },
  center() { try { return impl?.center?.() || null; } catch (_) { return null; } },
  fit(pts) { if (impl) impl.fit(pts); else pendingView = () => impl.fit(pts); },
  // 그리기는 다음 화면 갱신 때 한 번만 (자료가 잇달아 오면 마지막 것만 그림: 정류장·소통 속도·자전거·주차장·편의시설이 따로 옴)
  lines(ls) { pendLines = ls; paintSoon(); },
  /** 도로 소통 선 묶음 (topis.js flows): 노선 선 아래에 그림으로 (flowcanvas.js) */
  flow(gs) { pendFlow = gs; paintSoon(); },
  dots(ds, onDot) { dotCb = onDot || null; pendDots = ds; paintSoon(); },
  /** 아주 많은 작은 점 [{id, lat, lng, color, r}] 을 그림 한 장으로 (manydots.js). 누르면 dots 의 onDot 으로. 카카오 지도(지도 고치기)에는 없음 */
  many(ds) { impl?.many?.(ds); },
  clear() { dotCb = null; tapCb = null; pendLines = []; pendDots = []; pendFlow = []; impl?.many?.([]); paintSoon(); },
  onTap(f) { tapCb = f; },
  /** 지도의 차를 누르면 그 차(vehicle3d.js busCar 등, 모르면 null)를 f 로. null 이면 그만 */
  onCar(f) { carCb = f; },
  /** 지금 그리는 지도 (kakao · leaflet) */
  engine() { return engine; },
  /** 지도 고치기 때 쓸 지도 고르기 (kakao · vworld): 지도를 새로 만들려고 페이지를 다시 읽음 (지금 보던 자리는 back 주소로) */
  setEditMap(v, back, reload = true) {
    try { localStorage.setItem(EDIT_MAP, v === "vworld" ? "vworld" : "kakao"); } catch (e) { /* 못 씀 */ }
    if (!reload) return;
    if (back) location.hash = back;
    setTimeout(() => location.reload(), 0);
  },
  editMap: editMapPref,
  /** 오른쪽 클릭·꾹 누르기 [위도, 경도] (앱 전체에서 하나, clear 로 지워지지 않음) */
  onContext(f, soon = null) { ctxCb = f; soonCb = soon; },
  /** 지도를 옮기거나 확대할 때마다 (돌려준 함수로 그만 받기) */
  onIdle(f) { idleCbs.push(f); return () => { idleCbs = idleCbs.filter((x) => x !== f); }; },
  /** 지도를 옮기지 않고 그림을 다시 (고친 정류장 위치를 바로 보이게) */
  redraw() { idleCbs.forEach((f) => f()); },
  bounds() { return impl ? impl.bounds() : null; },
  /** 지금 화면에서 1px 이 몇 m 인지 (모르면 null) */
  metersPerPx() {
    const b = impl ? impl.bounds() : null;
    if (!b || !el.clientWidth) return null;
    return ((b.e - b.w) * 111000 * Math.cos((((b.s + b.n) / 2) * Math.PI) / 180)) / el.clientWidth;
  },
  zoom() { return impl ? impl.zoom() : 0; },
  /** 지도 종류 normal · sky */
  mapType() { return mapType; },
  setMapType(t) {
    mapType = t === "sky" ? "sky" : "normal";
    try { localStorage.setItem(MAPTYPE, mapType); } catch (e) { /* 못 씀 */ }
    if (impl) impl.setType(mapType);
  },
};
