// 즐겨찾기 연동 (2026-12-22): 로그인한 사람이 설정에서 직접 켰을 때만, 이 브라우저의 즐겨찾기·집·회사·학교·최근 기록을 폰 앱과 같게 맞춤.
// 자료는 폰 앱이 쓰는 계정 문서(Firestore, 앱 CloudSync.kt)이고 서버 /w/auth/sync 가 로그인 쿠키로 대신 읽고 씀 (src/usersync.js).
// 합치는 방법: 지난번 맞춘 모습(base)과 비교해 이 브라우저에서 더하고 뺀 것만 계정에 반영하고, 계정에서 바뀐 것은 이 브라우저에 반영.
import { cachedText } from "./core.js";
import * as Account from "./account.js";
import { Favorites, Recent, HomeWork, onStored } from "./store.js";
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
export const enabled = () => { const s = read(), a = Account.current(); return !!(s && a && s.user === a.username); };
export const status = { busy: false, at: 0, error: "" };

const snapshot = () => ({
  favStops: Favorites.stops.items, favStations: Favorites.stations.items, home: HomeWork.home, work: HomeWork.work, school: HomeWork.school,
  recStops: Recent.stops.items, recStations: Recent.stations.items, recPlaces: Recent.places.items,
});
let applying = false;
function apply(v) {
  applying = true;
  try {
    Favorites.stops.replace(v.favStops); Favorites.stations.replace(v.favStations);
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
      const got = await Account.post("sync", {});
      if (got.status === 401) { await Account.refreshMe(); throw new Error("다시 로그인해 주세요"); }
      if (!got.ok) throw new Error("지금은 맞출 수 없어요. 잠시 뒤 저절로 다시 해요");
      await findStations(got.j.fields, st, snapshot());
      const s = read();
      if (!s || !enabled() || s.user !== user) return;   // 그사이 끄거나 로그아웃함
      const before = JSON.stringify(snapshot());
      const m = merge(snapshot(), got.j.fields, s.base || null, { st, webStation: (x) => found.get(st.key(x)) || null });
      if (Object.keys(m.put).length) {
        const r = await Account.post("sync", { fields: m.put, rev: got.j.rev, at: got.j.at });
        if (r.status === 409 && i < 3) continue;   // 그사이 앱에서 바꿈: 다시 받아 합침
        if (!r.ok) throw new Error("지금은 맞출 수 없어요. 잠시 뒤 저절로 다시 해요");
      }
      if (!enabled() || read()?.user !== user) return;
      // 맞추는 사이 이 브라우저에서 바뀌었으면 덮어쓰지 않고 한 번 더 (base 를 그대로 둬서 바뀐 것이 남음)
      if (JSON.stringify(snapshot()) !== before) { again = true; return; }
      apply(m.local);
      write({ user, base: m.base });
      status.at = Date.now();
      return;
    }
  } catch (e) {
    status.error = e instanceof TypeError ? Account.NET : String(e.message || e);
  } finally { status.busy = false; notify(); }
}

/** 켜기: 이 브라우저의 것과 계정의 것을 합침 */
export function enable() { const a = Account.current(); if (!a) return; if (read()?.user !== a.username) write({ user: a.username, base: null }); run(); }
/** 끄기: 이 브라우저와 계정에 있는 것은 그대로 두고 더는 맞추지 않음 */
export function disable() { write(null); status.at = 0; status.error = ""; notify(); }

let timer = null;
/** 화면을 열 때 한 번 (app.js) */
export function start() {
  run();
  onStored(() => { if (applying || !enabled()) return; clearTimeout(timer); timer = setTimeout(run, 2000); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - status.at > 60000) run(); });
}
