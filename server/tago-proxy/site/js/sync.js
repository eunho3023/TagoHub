// 즐겨찾기 연동 (2026-12-22): 로그인한 사람의 것만 (2026-12-31부터 저절로 켜지고 설정에서 끌 수 있음, 그 전에는 직접 켰을 때만), 이 브라우저의 즐겨찾기·집·회사·학교·최근 기록을 폰 앱과 같게 맞춤.
// 자료는 폰 앱이 쓰는 계정 문서(Firestore, 앱 CloudSync.kt)이고 서버 /w/auth/sync 가 로그인 쿠키로 대신 읽고 씀 (src/usersync.js).
// 합치는 방법: 지난번 맞춘 모습(base)과 비교해 이 브라우저에서 더하고 뺀 것만 계정에 반영하고, 계정에서 바뀐 것은 이 브라우저에 반영.
import { cachedText } from "./core.js";
import * as Account from "./account.js";
import { policyOn, autoState } from "./newpolicy.js";
import { reloadStored, Favorites, Recent, SearchLog, HomeWork, onStored } from "./store.js";
import { parseStations, pickSearchRow } from "./stations.js";
import { merge, stationKeyer, decodeFavs, decodeRecent, FAV, REC } from "./syncmerge.js";
import { searchStations } from "./subway.js";

// ── 이 브라우저와 맞추기 ──
const KEY = "tagohub.sync";
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
const write = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { /* 못 씀 */ } };
const listeners = new Set();
/** 맞춘 뒤·상태가 바뀌면 부름 (돌려준 함수로 그만 받기) */
export function onChange(f) { listeners.add(f); return () => listeners.delete(f); }
const notify = () => listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

/** 켜져 있는지 (켠 아이디로 로그인해 있을 때만) */
export const enabled = () => { const s = read(), a = Account.current(); return !!(s && a && s.user === a.username && !s.off && !s.seen && !s.mixed); };
/** 로그인해 있고 직접 끈 적이 없으면 저절로 켬 (2026-12-23 사용자 "안 켜도 자동으로", 처리방침 시행일부터) */
function auto() {
  const a = Account.current(), next = a && autoState(read(), a.username, policyOn());
  if (!next) return false;
  write(next);
  if (next.seen) return false;
  status.auto = true; notify();
  return true;
}
/** 이 브라우저의 즐겨찾기·집이 다른 아이디로 쓰던 것인지 (로그인한 사람이 바뀜): 저절로 합치지 않고 물어봄 */
export const otherOwner = () => { const s = read(), a = Account.current(); return !!(s && a && (s.user !== a.username || s.mixed || (s.off && s.drop))); };
export const status = { busy: false, at: 0, error: "" };
/** 마지막으로 맞춘 때 (화면을 닫았다 열어도 남음, 모르면 0) */
export const lastAt = () => status.at || (enabled() && read()?.at) || 0;

const snapshot = () => ({
  favStops: Favorites.stops.items, favStations: Favorites.stations.items, favRoutes: Favorites.routes.items, home: HomeWork.home, work: HomeWork.work, school: HomeWork.school,
  recStops: Recent.stops.items, recStations: Recent.stations.items, recPlaces: Recent.places.items,
});
let applying = false;
function apply(v) {
  applying = true;
  try {
    Favorites.stops.replace(v.favStops); Favorites.stations.replace(v.favStations); Favorites.routes.replace(v.favRoutes);
    HomeWork.save("home", v.home); HomeWork.save("work", v.work); HomeWork.save("school", v.school);
    Recent.stops.replace(v.recStops); Recent.stations.replace(v.recStations); Recent.places.replace(v.recPlaces);
  } finally { applying = false; }
}

let keyerP = null;
const keyer = () => (keyerP ||= cachedText("data/files/subway_stations.tsv").then((t) => stationKeyer(parseStations(t))).catch((e) => { keyerP = null; throw e; }));
const found = new Map();
/** 앱에서 온 역을 웹에서 여는 역 번호로 (국토교통부 역 찾기). 못 받으면 다음에 다시 */
async function findStations(cloud, st, local) {
  const known = new Set([...local.favStations, ...local.recStations].map(st.key));
  const want = [...decodeFavs(cloud[FAV]), ...decodeRecent(cloud[REC])].filter((x) => x.kind === "Station").map((x) => ({ ...x, line: x.sub }));
  const todo = new Map(want.map((x) => [st.key(x), x]).filter(([k]) => !known.has(k) && !found.has(k)));
  await Promise.all([...todo].slice(0, 20).map(async ([k, s]) => {
    try {
      const g = st.group(s), row = pickSearchRow(await searchStations(s.name), s.name, g?.lines[0] || String(s.line).split("·")[0]);
      if (row) found.set(k, { id: row.id, name: row.name, line: row.line });
    } catch (e) { /* 다음에 */ }
  }));
}

// ── 파일로 내보내기·가져오기 (앱 data/FavoriteFile.kt 와 같은 파일: 계정 문서와 같은 칸) ──
const FILE = "tabolkka-favorites", HOME_FIELDS = ["bus__saved_home", "bus__saved_work", "bus__saved_school"];
const noRecent = { recStops: [], recStations: [], recPlaces: [] };
/** 즐겨찾기·집·회사·학교를 파일 글로 (최근 기록은 넣지 않음) */
export async function exportText() {
  const { put } = merge({ ...snapshot(), ...noRecent }, {}, null, { st: await keyer() });
  return JSON.stringify({ format: FILE, version: 1, fields: put }, null, 1);
}
/** 파일의 즐겨찾기를 더함 (있던 것은 그대로, 집·회사·학교는 비어 있을 때만) → {added, skipped}. 우리 파일이 아니면 오류 "bad" */
export async function importText(text) {
  let j = null;
  try { j = JSON.parse(text); } catch (e) { /* 아래에서 */ }
  if (j?.format !== FILE || !j.fields || typeof j.fields !== "object") throw new Error("bad");
  const local = snapshot(), fields = {};
  if (typeof j.fields[FAV] === "string") fields[FAV] = j.fields[FAV];
  HOME_FIELDS.forEach((f, i) => { if (typeof j.fields[f] === "string" && !local[["home", "work", "school"][i]]) fields[f] = j.fields[f]; });
  const st = await keyer();
  await findStations(fields, st, local);
  const now = snapshot(), m = merge({ ...now, ...noRecent }, fields, null, { st, webStation: (x) => found.get(st.key(x)) || null }).local;
  const count = (v) => v.favStops.length + v.favStations.length + v.favRoutes.length;
  const stopsHave = new Set(now.favStops.map((s) => s.id)), stHave = new Set(now.favStations.map(st.key)), routesHave = new Set(now.favRoutes.map((r) => r.id));
  const want = decodeFavs(fields[FAV]).filter((f) => f.kind === "Stop" ? !stopsHave.has(f.id) : f.kind === "Station" ? !stHave.has(st.key({ ...f, line: f.sub })) : f.kind === "Route" ? !routesHave.has(f.id) : true).length;
  const favAdded = count(m) - count(now), homes = ["home", "work", "school"].filter((k) => !now[k] && m[k]);
  if (favAdded) { Favorites.stops.replace(m.favStops); Favorites.stations.replace(m.favStations); Favorites.routes.replace(m.favRoutes); }
  homes.forEach((k) => HomeWork.save(k, m[k]));
  return { added: favAdded + homes.length, skipped: Math.max(0, want - favAdded) };
}

let running = null, again = false;
/** 지금 맞춤 (이미 맞추는 중이면 끝난 뒤 한 번 더) */
export function run() {
  if (running) { again = true; return running; }
  if (!enabled()) return Promise.resolve();
  running = work().finally(() => { running = null; if (again) { again = false; run(); } });
  return running;
}
async function work() {
  status.busy = true; status.error = ""; notify();
  const user = Account.current().username;
  try {
    const st = await keyer();
    for (let i = 0; ; i++) {
      const got = await Account.post("sync", { user });
      // 다른 탭에서 다른 아이디로 바꿔 로그인함: 남의 것과 맞추지 않게 이 탭의 아이디부터 다시 확인
      if (got.status === 403) { await Account.refreshMe(); throw new Error("다른 아이디로 바뀌었어요. 다시 확인해 주세요"); }
      if (got.status === 401) { await Account.refreshMe(); throw new Error("다시 로그인해 주세요"); }
      if (!got.ok) throw new Error("지금은 맞출 수 없어요. 잠시 뒤 저절로 다시 해요");
      await findStations(got.j.fields, st, snapshot());
      const s = read();
      if (!s || !enabled() || s.user !== user) return;   // 그사이 끄거나 로그아웃함
      reloadStored();
      const before = JSON.stringify(snapshot());
      // 「내 계정 것만」: 고를 때 있던 것(drop)을 "지난번 맞춘 모습"으로 보면, 계정에 없는 앞사람 것은 지워지고 고른 뒤에 내가 더한 것은 남음
      const base = s.base || (s.drop ? merge(s.drop, {}, null, { st }).base : null);
      const m = merge(snapshot(), got.j.fields, base, { st, webStation: (x) => found.get(st.key(x)) || null });
      if (Object.keys(m.put).length) {
        const r = await Account.post("sync", { user, fields: m.put, rev: got.j.rev, at: got.j.at });
        if (r.status === 409 && i < 3) continue;   // 그사이 앱에서 바꿈: 다시 받아 합침
        if (!r.ok) throw new Error("지금은 맞출 수 없어요. 잠시 뒤 저절로 다시 해요");
      }
      if (!enabled() || read()?.user !== user) return;
      // 맞추는 사이 이 브라우저에서 바뀌었으면 덮어쓰지 않고 한 번 더 (base 를 그대로 둬서 바뀐 것이 남음)
      reloadStored();
      if (JSON.stringify(snapshot()) !== before) { again = true; return; }
      apply(m.local);
      status.at = Date.now();
      write({ user, base: m.base, at: status.at });
      return;
    }
  } catch (e) {
    status.error = e instanceof TypeError ? Account.NET : /^HTTP/.test(e.message) ? "지금은 맞출 수 없어요. 잠시 뒤 저절로 다시 해요" : String(e.message || e);
  } finally { status.busy = false; notify(); }
}

/** 켜기: 이 브라우저의 것과 계정의 것을 합침. [take] 면 이 브라우저 것은 버리고 계정 것만 가져옴 (앞서 다른 사람이 쓰던 브라우저) */
export function enable(take = false) {
  const a = Account.current();
  if (!a) return;
  const s = read();
  reloadStored();
  if (take) SearchLog.words.clear();   // 최근 검색어는 이 브라우저에만 있어 맞출 것이 없음: 앞사람 것을 남기지 않음
  if (!enabled()) write({ user: a.username, base: null, ...(take ? { drop: (s?.user === a.username && s.drop) || snapshot() } : {}) });
  run();
}
/** 끄기: 이 브라우저와 계정에 있는 것은 그대로 두고 더는 맞추지 않음. 「내 계정 것만」이 끝나기 전이면 drop 을 남겨 다시 켤 때 또 물어봄 */
export function disable() { const a = Account.current(), s = read(); write({ user: a ? a.username : s?.user || "", off: true, ...(s?.drop && s.user === a?.username ? { drop: s.drop } : {}) }); status.at = 0; status.error = ""; notify(); }

let timer = null;
/** 화면을 열 때 한 번 (app.js) */
export function start() {
  auto(); run();
  Account.onChange(() => { if (auto()) run(); });
  onStored(() => {
    if (applying) return;
    // 다른 아이디가 이 브라우저에서 즐겨찾기를 바꿈: 원래 주인이 돌아와도 저절로 맞추지 않고 물어봄
    const s = read(), a = Account.current();
    if (s && a && s.user !== a.username && !s.mixed) write({ ...s, mixed: true });
    if (!enabled()) return; clearTimeout(timer); timer = setTimeout(run, 2000); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - status.at > 60000) run(); });
}
