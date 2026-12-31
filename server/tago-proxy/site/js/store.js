// 이 기기에 남기는 것: 즐겨찾기·최근 본 것·집/회사·화면 모드. 설정에서 연동을 켜면 앞의 셋은 계정에도 맞춤 (sync.js).
// 저장 이름과 모양은 Compose 웹 버전(WebStore.kt)과 같아서 바꾼 뒤에도 그대로 이어짐 (칸은 탭, 줄은 줄바꿈).
import { storeGet, storeSet as put } from "./core.js";
import { MyTrips } from "./mytrips.js";

const storedListeners = new Set();
/** 즐겨찾기·집/회사·최근 본 것이 바뀌면 부름 (연동 sync.js) */
export function onStored(f) { storedListeners.add(f); return () => storedListeners.delete(f); }
function storeSet(k, v) {
  put(k, v);
  if (/^(fav(Stops|Stations|Routes)|recent|home$|work$|school$)/.test(k)) storedListeners.forEach((f) => { try { f(k); } catch (e) { console.error(e); } });
}

const clean = (s) => String(s ?? "").replace(/[\t\n]/g, " ");
const lines = (k) => (storeGet(k) || "").split("\n").filter((l) => l.trim());

// 정류장: id, 이름, 위도, 경도, 번호, 시군
export function encStop(s) { return [s.id, s.name, s.lat, s.lng, s.no || "", s.city].map(clean).join("\t"); }
export function decStop(l) {
  const f = l.split("\t");
  if (f.length < 6) return null;
  const lat = parseFloat(f[2]), lng = parseFloat(f[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { id: f[0], name: f[1], lat, lng, no: f[4] || null, city: f[5], routes: [] };
}
// 지하철역: id, 이름, 노선
export function encStation(s) { return [s.id, s.name, s.line].map(clean).join("\t"); }
export function decStation(l) { const f = l.split("\t"); return f.length < 3 ? null : { id: f[0], name: f[1], line: f[2] }; }
// 버스 노선: id, 번호, 종류, 시군, 기점, 종점 (앱 Favorites.kt 의 Route 와 같은 내용)
export function encRoute(r) { return [r.id, r.no, r.type || "", r.city || "", r.start || "", r.end || ""].map(clean).join("\t"); }
export function decRoute(l) { const f = l.split("\t"); return f.length < 4 || !f[0] ? null : { id: f[0], no: f[1], type: f[2] || null, city: f[3], start: f[4] || null, end: f[5] || null }; }
// 장소: 이름, 위도, 경도, 주소
export function encPlace(p) { return [p.name, p.lat, p.lng, p.address || ""].map(clean).join("\t"); }
export function decPlace(l) {
  const f = l.split("\t");
  if (f.length < 3) return null;
  const lat = parseFloat(f[1]), lng = parseFloat(f[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { name: f[0], lat, lng, address: f[3] || null };
}

function list(key, dec, enc, max, front) {
  let items = lines(key).map(dec).filter(Boolean), raw = storeGet(key);
  const save = () => { storeSet(key, items.map(enc).join("\n")); raw = storeGet(key); };
  // 다른 탭이 바꾼 것을 다시 읽음 (저장된 글이 이 탭이 알던 것과 다를 때만). 바꾸기 전마다 불러 다른 탭의 것을 덮어쓰지 않게
  const reload = () => { const t = storeGet(key); if (t != null && t !== raw) { raw = t; items = lines(key).map(dec).filter(Boolean); } };
  return {
    reload,
    get items() { return items; },
    add(x, same) {
      reload();
      items = items.filter((y) => !same(y, x));
      items = front ? [x, ...items].slice(0, max) : [...items, x].slice(-max);
      save();
    },
    remove(same) { reload(); items = items.filter((y) => !same(y)); save(); },
    clear() { items = []; save(); },
    /** 순서 바꾸기 (from 번째를 to 번째로). 바꿨으면 true */
    move(from, to) {
      if (from === to || !items[from] || !items[to]) return false;
      const next = [...items];
      next.splice(to, 0, ...next.splice(from, 1));
      items = next; save();
      return true;
    },
    /** 통째로 바꾸기 (연동) */
    replace(list) { items = list; save(); },
  };
}

const byId = (a, b) => a.id === b.id;
const samePlace = (a, b) => a.name === b.name && a.lat === b.lat && a.lng === b.lng;

export const Favorites = {
  stops: list("favStops", decStop, encStop, 30, false),
  stations: list("favStations", decStation, encStation, 30, false),
  routes: list("favRoutes", decRoute, encRoute, 30, false),
  hasRoute(id) { return this.routes.items.some((x) => x.id === id); },
  toggleRoute(r) { this.routes.reload(); this.hasRoute(r.id) ? this.routes.remove((x) => x.id === r.id) : this.routes.add(r, byId); },
  hasStop(s) { return this.stops.items.some((x) => x.id === s.id); },
  hasStation(s) { return this.stations.items.some((x) => x.id === s.id); },
  toggleStop(s) { this.stops.reload(); this.hasStop(s) ? this.stops.remove((x) => x.id === s.id) : this.stops.add({ ...s, routes: [] }, byId); },
  toggleStation(s) { this.stations.reload(); this.hasStation(s) ? this.stations.remove((x) => x.id === s.id) : this.stations.add(s, byId); },
};

/**
 * 다른 탭에서 바뀐 즐겨찾기·최근 기록을 이 탭에도 (2026-12-25). 예전엔 탭마다 처음 읽은 것을 들고 있어서,
 * 한 탭에서 「내 계정 것만」으로 바꾼 뒤 다른 탭이 앞사람 것을 다시 계정에 올릴 수 있었음 (sync.js 가 맞추기 직전에 부름)
 */
export function reloadStored() { [Favorites.stops, Favorites.stations, Favorites.routes, Recent.stops, Recent.stations, Recent.places, SearchLog.words].forEach((l) => l.reload()); }

/** 홈에서 즐겨찾기 정류장을 내가 정한 순서 그대로 볼지 (순서를 바꾸면 켜짐). 아니면 이 시간에 자주 보는 순서 */
export const FavOrder = {
  get on() { return storeGet("favOrder") === "1"; },
  set(on) { storeSet("favOrder", on ? "1" : ""); },
};

export const Recent = {
  stops: list("recentStops", decStop, encStop, 10, true),
  stations: list("recentStations", decStation, encStation, 10, true),
  places: list("recentPlaces", decPlace, encPlace, 10, true),
  addStop(s) { this.stops.add(s, byId); },
  addStation(s) { this.stations.add(s, byId); },
  addPlace(p) { this.places.add(p, samePlace); },
  removePlace(p) { this.places.remove((x) => samePlace(x, p)); },
};

/** 최근 검색어 (이 브라우저에만, 연동하지 않음) */
export const SearchLog = {
  words: list("searchLog", (l) => l, (w) => w, 10, true),
  add(q) { const w = clean(q).trim(); if (w.length > 1 && w.length <= 40) this.words.add(w, (a, b) => a === b); },
  remove(q) { this.words.remove((w) => w === q); },
};

export const HomeWork = {
  get home() { return decPlace(storeGet("home") || ""); },
  get work() { return decPlace(storeGet("work") || ""); },
  get school() { return decPlace(storeGet("school") || ""); },
  saveHome(p) { storeSet("home", encPlace(p)); },
  saveWork(p) { storeSet("work", encPlace(p)); },
  saveSchool(p) { storeSet("school", encPlace(p)); },
  save(kind, p) { storeSet(kind, p ? encPlace(p) : ""); },
};

/** 이 브라우저에 남긴 즐겨찾기·집·회사·학교·최근 기록·자주 연 시간·이동 기록을 모두 지움 (내 데이터 삭제, 2026-12-30). 화면 모드·글자 크기는 둠 */
export function forgetAll() {
  [Favorites.stops, Favorites.stations, Favorites.routes, Recent.stops, Recent.stations, Recent.places, SearchLog.words].forEach((l) => l.clear());
  ["home", "work", "school"].forEach((k) => HomeWork.save(k, null));
  FavOrder.set(false); storeSet("usage", ""); MyTrips.clear();
  try { Object.keys(localStorage).filter((k) => k.startsWith("tagohub.recent.")).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* 개인 창 등 */ }
}

/** 화면 모드: auto(기기 설정) · light · dark */
export const Theme = {
  get mode() { const m = storeGet("theme"); return ["auto", "light", "dark"].includes(m) ? m : "auto"; },
  set(m) { storeSet("theme", m); applyTheme(); },
};

/** 글자 크기: normal · big(1.15배) · huge(1.3배). 이 브라우저에만 저장 */
export const TextSize = {
  get mode() { const m = storeGet("textsize"); return ["normal", "big", "huge"].includes(m) ? m : "normal"; },
  set(m) { storeSet("textsize", m); applyTheme(); },
};

export function applyTheme() {
  document.documentElement.dataset.text = TextSize.mode;
  const m = Theme.mode;
  const dark = m === "dark" || (m === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

// ── 시간대별 홈: 정류장을 언제 여는지 (평일·주말 × 시각 24칸, 한국 시각). 이 기기에만 ──
const USAGE_MAX = 80;
/** 칸 번호: 평일 0~23, 주말 24~47 */
export function slotOf(ms) { const d = new Date(ms + 9 * 3600e3), we = d.getUTCDay() === 0 || d.getUTCDay() === 6; return (we ? 24 : 0) + d.getUTCHours(); }
/** 지금 시간대에 얼마나 자주 열었는지 (같은 시각 2배, 앞뒤 한 시간 1배) */
export function timeScore(counts, ms) {
  if (!counts) return 0;
  const s = slotOf(ms), base = s - (s % 24), h = s % 24;
  return 2 * (counts[base + h] || 0) + (counts[base + ((h + 23) % 24)] || 0) + (counts[base + ((h + 1) % 24)] || 0);
}
/** 지금 시간대에 자주 연 것을 앞으로 (점수가 같으면 원래 순서) */
export function byTime(items, usage, ms) {
  return items.map((x, i) => ({ x, i, v: timeScore(usage[x.id], ms) })).sort((a, b) => b.v - a.v || a.i - b.i).map((o) => o.x);
}
export const Usage = {
  load() { try { const u = JSON.parse(storeGet("usage") || "{}"); return u && typeof u === "object" ? u : {}; } catch (e) { return {}; } },
  visit(id, ms = Date.now()) {
    if (!id) return;
    const u = this.load(), c = Array.isArray(u[id]) ? u[id] : new Array(48).fill(0);
    c[slotOf(ms)] = Math.min(999, (c[slotOf(ms)] || 0) + 1);
    u[id] = c;
    const ids = Object.keys(u);
    if (ids.length > USAGE_MAX) {
      const sum = (k) => u[k].reduce((a, b) => a + (b || 0), 0);
      ids.sort((a, b) => sum(a) - sum(b)).slice(0, ids.length - USAGE_MAX).forEach((k) => { if (k !== id) delete u[k]; });
    }
    storeSet("usage", JSON.stringify(u));
  },
};
