// 지도 고치기: 사람이 손으로 고친 버스 노선 모양·정류장 위치 (서버 /w/edits, src/edits.js). 폰 앱(MapEdits.kt)과 같은 자료.
// 화면을 열 때 받아 두고, 페이지가 보이는 동안 15초마다 판 번호로 바뀌었는지 확인(안 바뀌면 서버가 204 로 짧게).
// 바뀌면 바로 다시 받아 열린 화면이 다시 그림 (onChange). 노선 모양·정류장 좌표를 그릴 때 고친 것이 있으면 그것을 씀.
import { BASE } from "./core.js";
import * as Account from "./account.js";

let data = null, at = 0, loading = null;

// ── 관리자 키: 고치기는 관리자만 (서버 비밀 값 EDIT_ADMIN_KEY 와 같아야 저장됨). 이 브라우저에만 저장 ──
const ADMIN_KEY = "tagohub.adminKey";
export function adminKey() { try { return localStorage.getItem(ADMIN_KEY) || ""; } catch (e) { return ""; } }
/** 관리자 키를 넣었거나 개발자 아이디로 로그인한 브라우저인지 (고치기 단추를 보일지) */
export const isAdmin = () => adminKey().length >= 16 || Account.isDev();
// 지도 고치기 중: 설정 → 관리자 → "지도 고치기 시작" 으로만 켬 (이 창에서만, 닫으면 꺼짐).
// 켜져 있을 때만 지도 카드·정류장·노선 화면에 고치기 단추가 보이고 지도 위에 "지도 고치기 중" 표시
const EDITING = "tagohub.editing";
export function editing() { try { return isAdmin() && sessionStorage.getItem(EDITING) === "1"; } catch (e) { return false; } }
export function setEditing(on) {
  let was = false;
  try { was = sessionStorage.getItem(EDITING) === "1"; if (on) sessionStorage.setItem(EDITING, "1"); else sessionStorage.removeItem(EDITING); } catch (e) { /* 못 씀 */ }
  notify();
  // 지도 고치기 중엔 카카오 지도(정류장 표시가 있음), 평소엔 브이월드 (map.js editingMap): 바뀌면 지도를 새로 만들려고 페이지를 다시 읽음.
  // 바로 뒤에 화면 이동(go("map"))이 있으면 그 주소로 다시 읽게 한 박자 뒤에
  if (!!on !== was) setTimeout(() => location.reload(), 0);
}
/** 관리자 키를 넣은 브라우저인지 (설정의 관리자 키 칸) */
export const hasAdminKey = () => adminKey().length >= 16;
/** 키 저장 전 서버에 맞는지 물어봄 → true/false (빈 글자면 지우고 false) */
export async function setAdminKey(k) {
  k = String(k || "").trim();
  if (!k) { try { localStorage.removeItem(ADMIN_KEY); } catch (e) { /* 못 씀 */ } return false; }
  const r = await fetch(BASE + "w/edits/check", { headers: { "X-TagoHub-Admin": k } }).catch(() => null);
  if (!r || !r.ok) return false;
  try { localStorage.setItem(ADMIN_KEY, k); } catch (e) { /* 못 씀 */ }
  return true;
}
const EMPTY = { v: 0, bus: {}, rail: {}, stop: {}, station: {}, group: {}, place: {}, train: {}, bustime: {}, late: {} };

const POLL_MS = 15000;
const listeners = new Set();
/** 고친 것이 바뀌면 부름 (돌려준 함수로 그만 받기) */
export function onChange(f) { listeners.add(f); return () => listeners.delete(f); }
// 오늘 열차 지연만 바뀐 것은 따로 알림 (지도·노선 화면이 다시 받지 않게, 열차만 다시 그림: trainlate.js)
const lateListeners = new Set();
export function onLate(f) { lateListeners.add(f); return () => lateListeners.delete(f); }
const lateKey = (d) => JSON.stringify((d && d.late) || {});
const restKey = (d) => JSON.stringify({ ...d, v: 0, late: 0 });
let saves = 0; // 저장한 횟수: 목록을 받는 사이 저장했으면 그 답은 옛것이라 버림
const notify = () => listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

// 받은 목록을 이 브라우저에 저장해 두고, 다음에 열 때는 그것으로 바로 그림 (서버 확인은 뒤에서, 바뀌었으면 다시 그림)
const SAVED = "tagohub.edits";
function loadSaved() {
  try { const s = JSON.parse(localStorage.getItem(SAVED) || "null"); return s && typeof s === "object" && s.v != null ? { ...EMPTY, ...s } : null; } catch (e) { return null; }
}
function persist(d) { try { localStorage.setItem(SAVED, JSON.stringify(d)); } catch (e) { /* 저장 공간 없음 */ } }

/** 고친 것 목록 (15초 안에 확인했으면 그대로, 못 받으면 가진 것·빈 목록). 판 번호가 같으면 서버가 204 → 그대로.
 *  처음 부를 때 저장해 둔 목록이 있으면 그것을 바로 주고 서버 확인은 뒤에서 (force 면 기다림) */
export function ready(force = false) {
  if (!data && !force) {
    const s = loadSaved();
    // at 을 지금으로: 다른 곳에서 부르면 저장본을 바로 받고, 서버 확인(뒤에서)을 기다리지 않음
    if (s) { data = s; at = Date.now(); ready(true); return Promise.resolve(data); }
  }
  if (!force && data && Date.now() - at < POLL_MS) return Promise.resolve(data);
  if (loading) return loading;
  const s0 = saves, q = data ? "?v=" + encodeURIComponent(data.v) : "";
  loading = fetch(BASE + "w/edits" + q, { cache: "no-store" })
    .then(async (r) => (r.status === 204 ? data : r.ok ? { ...EMPTY, ...(await r.json()) } : data || EMPTY))
    .catch(() => data || EMPTY)
    .then((d) => {
      if (saves !== s0 && data) d = data;
      const fresh = data != null && d !== data && d.v !== data.v;
      const changed = fresh && restKey(d) !== restKey(data), late = fresh && lateKey(d) !== lateKey(data);
      if (d !== data && d !== EMPTY) persist(d);
      data = d; at = Date.now(); loading = null;
      if (changed) notify();
      if (late) lateListeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
      return d;
    });
  return loading;
}
// 페이지가 보이는 동안 15초마다, 다시 볼 때 바로 확인 (다른 사람·기기가 고친 것도 바로)
setInterval(() => { if (document.visibilityState === "visible" && data) ready(true); }, POLL_MS);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && data) ready(true); });

/** 받아 둔 목록에서 바로 (없으면 null) */
/** 고친 것 목록의 판 번호 (누가 고치면 올라감, 모르면 0) */
export function version() { return (data && data.v) || 0; }
export function stopFix(id) { return (data && id && (data.stop[id] || null)) || null; }
/** 지하철역 고친 위치 (열쇠: 앱 MapEdits.stationKey 와 같은 "노선:역 코드:역 이름" 40자) */
export function stationFix(key) { return (data && key && data.station && data.station[key]) || null; }
/** 그 밖의 지도 점(bike:… park:… pl:…) 고친 위치 */
export function placeFix(id) { return (data && id && data.place && data.place[id]) || null; }
export function busFix(id) { return (data && id && data.bus[id]) || null; }
/** 손으로 묶은 같은 자리 정류장 {정류장 id: [함께 묶을 id...]} (빈 목록 = 따로 떼기) */
export function groupEdits() { return (data && data.group) || {}; }
/** 이 정류장에 손으로 고친 묶음 (없으면 null, 따로 뗀 것이면 []) */
export function groupFix(id) { const g = groupEdits(); return (id && Array.isArray(g[id]) && g[id]) || null; }
/** 승인된 기차 시간표 고침: 열차 번호 → [[역, 도착분|null, 출발분|null], …] (없으면 null) */
export function trainFix(no) { return (data && no != null && data.train && data.train[String(no)]) || null; }
export function trainFixes() { return (data && data.train) || {}; }
/** 운영자가 고친 오늘 열차 지연 {열차 번호: {역: 분}} ([day] = 한국 날짜 YYYY-MM-DD, 지난 날 것은 뺌) */
export function lates(day) { return Object.fromEntries(Object.entries((data && data.late) || {}).filter(([, x]) => x && x.d === day && x.p).map(([no, x]) => [no, x.p])); }
/** 관리자: 오늘 지연을 모두에게 저장. [m] = {열차 번호: {역: 분} | null(지우기)} */
export async function saveLates(day, m) {
  const r = await fetch(BASE + "w/edits", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ kind: "late", id: "today", data: { d: day, m } }) });
  if (!r.ok) throw new Error(r.status === 429 ? "잠시 뒤에 다시 고쳐 주세요" : r.status === 403 ? "개발자만 모두에게 보이게 고칠 수 있어요. 다시 로그인해 주세요" : "저장하지 못했어요 (" + r.status + ")");
  const res = await r.json().catch(() => ({}));
  saves++;
  if (!data) return;
  data.late = { ...data.late };
  for (const [no, p] of Object.entries(m)) { if (p) data.late[no] = { d: day, p }; else delete data.late[no]; }
  // 판 번호는 올리지 않음: 그 사이 다른 기기가 고친 것까지 다음 확인 때 받음
  persist(data);
  return res;
}
/** 승인된 버스 기점 출발 시각 고침: 노선 id → {weekday, sat, holi: [분], exact?} (없으면 null) */
export function busTimeFix(id) { return (data && id && data.bustime && data.bustime[id]) || null; }

// ── 시간표 고치기 제안 (서버 src/timefix.js): 아무나 보내고 관리자가 승인 ──
/** 제안 보내기. kind "train" | "bustime" */
export async function suggestTime(kind, id, payload, noteText) {
  const r = await fetch(BASE + "w/timefix", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id, data: payload, note: noteText || "" }) });
  if (!r.ok) throw new Error(r.status === 429 ? "오늘은 더 보낼 수 없어요. 내일 다시 보내 주세요" : r.status === 400 ? "시각을 확인해 주세요 (앞 역보다 늦어야 해요)" : "보내지 못했어요 (" + r.status + ")");
  return true;
}
/** 관리자: 기다리는 제안 [{seq, kind, id, data, note, at}] */
export async function pendingTimes() {
  const r = await fetch(BASE + "w/timefix", { headers: await authHeaders(), cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 403 ? "관리자만 볼 수 있어요" : "받지 못했어요 (" + r.status + ")");
  return (await r.json()).items || [];
}
/** 관리자: 승인(ok) 또는 거절. 승인하면 고친 목록을 다시 받음 */
export async function reviewTime(seq, ok) {
  const r = await fetch(BASE + "w/timefix/review", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ seq, ok }) });
  if (!r.ok) throw new Error(r.status === 409 ? "이미 처리된 제안이에요" : r.status === 403 ? "관리자만 할 수 있어요" : "처리하지 못했어요 (" + r.status + ")");
  if (ok) await ready(true);
  return true;
}

/** 인천 정류장 id 새·옛 번호(ICB3·4 ↔ ICB1·2)를 같은 것으로 (busdata.js legacyId 와 같음, 순환 import 를 피해 여기 따로) */
const legacyKey = (id) => { const s = String(id || ""); return /^ICB[34]/.test(s) ? "ICB" + (s[3] === "3" ? "1" : "2") + s.slice(4) : s; };
/** 다른 정류장 기록에 [id] 를 함께 묶을 정류장으로 적어 둔 정류장 id 들 */
export function groupListedBy(id) {
  const k = legacyKey(id);
  return Object.entries(groupEdits()).filter(([o, v]) => legacyKey(o) !== k && Array.isArray(v) && v.some((x) => legacyKey(x) === k)).map(([o]) => o);
}

/** 관리자 요청 머리말: 관리자 키, 없으면 빈 것 (개발자 아이디의 로그인 쿠키는 브라우저가 저절로 보냄. 서버 src/edits.js·notices.js 가 둘 다 받음) */
export async function authHeaders() {
  return adminKey() ? { "X-TagoHub-Admin": adminKey() } : {};
}

/** 저장 (data 가 null 이면 원래대로). 성공하면 목록을 다시 받음 */
export async function save(kind, id, payload) {
  const auth = await authHeaders();
  const r = await fetch(BASE + "w/edits", { method: "POST", headers: { "Content-Type": "application/json", ...auth }, body: JSON.stringify({ kind, id, data: payload }) });
  if (!r.ok) throw new Error(r.status === 429 ? "잠시 뒤에 다시 저장해 주세요" : r.status === 403 ? "관리자만 고칠 수 있어요. 설정에서 관리자 키를 확인해 주세요" : "저장하지 못했어요 (" + r.status + ")");
  // 방금 고친 것을 이 화면에 바로 반영 (서버 판 번호도 맞춰 다시 받지 않게)
  const res = await r.json().catch(() => ({}));
  saves++;
  if (data) {
    if (kind === "bus" || kind === "rail") { if (payload) data[kind][id] = encodePolyline(payload); else delete data[kind][id]; }
    else if (payload) (data[kind] ||= {})[id] = payload; else if (data[kind]) delete data[kind][id];
    if (res.v != null) data.v = res.v;
    persist(data);
  }
  notify();
  return true;
}

// ── 선 고치기 계산 (앱 data/EditPath.kt 와 같음) ──
const mx = (lat) => 111000 * Math.cos((lat * Math.PI) / 180);
/** 두 점 사이 m */
export function dist(a, b) { const dy = (b[0] - a[0]) * 111000, dx = (b[1] - a[1]) * mx(a[0]); return Math.hypot(dx, dy); }
/** 점 p 에서 선분 a-b 까지 m 와 가장 가까운 비율 t */
export function toSeg(p, a, b) {
  const k = mx(p[0]), ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * 111000, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * 111000;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
}
/** 점 줄이기 (더글러스-포커, tol m): 고칠 점이 너무 많지 않게 */
export function simplify(pts, tol = 6) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let best = -1, bd = tol;
    for (let k = i + 1; k < j; k++) { const d = toSeg(pts[k], pts[i], pts[j]).d; if (d > bd) { bd = d; best = k; } }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** 누른 곳에 새 점 넣기: 가장 가까운 선분 사이에 (선에서 maxM 넘게 떨어지면 가까운 끝에 이음) → 넣은 자리 */
export function insertNear(pts, p, maxM = 80) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) { const d = toSeg(p, pts[i], pts[i + 1]).d; if (d < bd) { bd = d; best = i; } }
  if (best >= 0 && bd <= maxM) { pts.splice(best + 1, 0, p); return best + 1; }
  if (!pts.length || dist(p, pts[0]) < dist(p, pts[pts.length - 1])) { pts.unshift(p); return 0; }
  pts.push(p); return pts.length - 1;
}

/** 정류장마다 선 위 자리 [{i, k(구간), t, d}] (maxM 안): 노선 순서를 지키면서 떨어진 거리의 합이 가장 작게. 순서가 어긋난 자료는 그 정류장만 가장 가까운 곳.
 *  예전엔 앞에서부터 하나씩 골라, 길 양쪽 정류장이 먼저 지나는 차로 한 곳에 함께 붙었음 (2026-12-22 임실 201번 병무청) */
function stopSpots(line, stops, maxM) {
  const near = [];
  // 살아 있는 갈래: 자리(pos)가 뒤일수록 값(cost)이 작은 것만. 건너뛴 정류장은 maxM 만큼 손해
  let live = [{ pos: -1, cost: 0, spot: null, prev: null }];
  stops.forEach((st, i) => {
    if (st.lat == null) return;
    const s = [st.lat, st.lng], h = [];
    for (let k = 0; k < line.length - 1; k++) h.push({ i, k, ...toSeg(s, line[k], line[k + 1]) });
    // 가까워졌다 멀어지는 자리마다 후보 하나
    const spots = h.filter((x, k) => x.d <= maxM && !(k && h[k - 1].d <= x.d) && !(k + 1 < h.length && h[k + 1].d < x.d));
    if (!spots.length) return;
    near.push(spots);
    const next = live.map((v) => ({ ...v, cost: v.cost + maxM }));
    for (const x of spots) {
      const pos = x.k + x.t;
      let from = null;
      for (const v of live) if (v.pos <= pos + 1e-9 && (!from || v.cost < from.cost)) from = v;
      if (from) next.push({ pos, cost: from.cost + x.d, spot: x, prev: from });
    }
    next.sort((a, b) => a.pos - b.pos || a.cost - b.cost);
    live = [];
    for (const v of next) if (!live.length || v.cost < live[live.length - 1].cost - 1e-9) live.push(v);
  });
  const got = new Map();
  for (let v = live[live.length - 1]; v; v = v.prev) if (v.spot) got.set(v.spot.i, v.spot);
  return near.map((spots) => got.get(spots[0].i) || spots.reduce((a, b) => (b.d < a.d ? b : a)));
}

/**
 * 선이 정류장(노선 순서대로)을 지나게: 정류장마다 선의 가까운 자리(maxM 안, stopSpots)에 점을 넣음 (3m 안에 점이 있으면 그 점을 씀).
 * 새 목록을 돌려줌. at(Map)을 주면 정류장 순번 → 선 위의 그 점(돌려준 목록 안의 같은 배열)을 채움
 */
export function passStops(line, stops, maxM = 80, at = new Map()) {
  at.clear();
  const pts = line.slice();
  if (pts.length < 2) return pts;
  const used = new Set(), add = pts.map(() => []);
  // 원래 있던 점을 정류장 점으로 (이미 다른 정류장 점이면 함께 씀)
  const take = (k, p) => { if (!used.has(k)) { used.add(k); pts[k] = p; } return pts[k]; };
  for (const { i, k, t, d } of stopSpots(line, stops, maxM).sort((x, y) => x.k - y.k || x.t - y.t || x.i - y.i)) {
    // 정류장이 선에서 3m 넘게 떨어져 있으면 정류장 좌표 대신 선 위 가장 가까운 자리를 넣음: 예전엔 길가(또는 길 밖)에 찍힌 정류장 좌표를
    // 그대로 넣어 선이 V자로 꺾였음 (2026-11-26 전주 104번 송천동종점, 동부대로에서 35m 아래로 내려갔다 올라옴). 정류장 점은 그릴 때 선 위로 옮김
    const a = line[k], b = line[k + 1], last = add[k][add[k].length - 1];
    const p = d <= 3 ? [stops[i].lat, stops[i].lng] : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (dist(a, p) <= 3) at.set(i, take(k, p));
    else if (dist(b, p) <= 3) at.set(i, take(k + 1, p));
    else if (last && dist(last, p) <= 3) at.set(i, last);
    else { add[k].push(p); at.set(i, p); }
  }
  return pts.flatMap((q, k) => [q, ...add[k]]);
}

/** 누른 곳에서 maxM 안의 가장 가까운 정류장 자리 [위도,경도] (없으면 null) — 선을 정류장에 딱 붙이기 */
export function nearestStop(stops, p, maxM) {
  let best = null, bd = maxM;
  for (const s of stops) { if (s.lat == null) continue; const d = dist(p, [s.lat, s.lng]); if (d <= bd) { bd = d; best = [s.lat, s.lng]; } }
  return best;
}

/** [[위도,경도]] → 폴리라인 글자 (정밀도 5) */
export function encodePolyline(pts) {
  let out = "", pl = 0, pg = 0;
  const num = (v) => { let n = v < 0 ? -2 * v - 1 : 2 * v, s = ""; while (n >= 0x20) { s += String.fromCharCode((0x20 | (n % 32)) + 63); n = Math.floor(n / 32); } return s + String.fromCharCode(n + 63); };
  for (const [la, lo] of pts) { const a = Math.round(la * 1e5), b = Math.round(lo * 1e5); out += num(a - pl) + num(b - pg); pl = a; pg = b; }
  return out;
}
