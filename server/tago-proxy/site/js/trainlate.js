// 간선 열차 철도망과 오늘 지연 (지도 topis.js · 기차 탭 trainlateui.js 가 같이 씀, 2026-12-23 사용자 "따로 탭 하나 만들어서 모든 기차 지연 수정 가능하게").
// 관리자(개발자 로그인)가 고치면 서버(/w/edits 의 late)에 저장돼 웹·앱 모든 사용자에게 오늘 하루 보임 (2026-12-26 사용자 결정).
// 그 밖의 사람이 고친 값은 이 기기에 오늘 하루만: localStorage tagohub.trainLate = {d: "YYYY-MM-DD", m: {열차번호: {역: 분}}}
import { cachedText, getJson } from "./core.js";
import { avgLabel, clockKST, railNet, applyTrainFixes, withDelays, setLates, matesAt, railPositions } from "./railtrains.js";
import { trainFixes, ready as editsReady, onChange as onEdits, onLate, lates, saveLates, isAdmin } from "./edits.js";

const KEY = "tagohub.trainLate";
const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.d === today() && v.m ? v.m : {}; } catch (e) { return {}; } };
const write = (m) => { try { localStorage.setItem(KEY, JSON.stringify({ d: today(), m })); } catch (e) { /* 못 씀 */ } };

const SEND_MS = 900, MAX_LATE = 600;
// 관리자가 고쳐 아직 서버에 저장 중인 것 {열차번호: {역: 분} | null}
const pending = {};
let timer = 0, sending = false, err = null;
/** 지금 쓸 지연: 운영자가 고친 것 위에 이 기기에서 고친 것, 그 위에 저장 중인 것 */
function all() {
  const m = { ...lates(today()), ...read(), ...pending };
  for (const n of Object.keys(m)) if (!m[n]) delete m[n];
  return m;
}

/** 길찾기에 넘길 오늘 지연 {d, m} 과 관리자가 바로잡은 열차 시간표 fixes (운영자가 고친 것까지 2초만 기다림) */
export async function todayLates() {
  await Promise.race([editsReady().catch(() => null), new Promise((ok) => setTimeout(ok, 2000))]);
  return { d: today(), m: all(), fixes: trainFixes() };
}
const todayListeners = new Set();
/** 오늘 직접 고친 지연이 바뀌었을 수 있을 때 부름 (평균 지연을 받은 것만으로는 부르지 않음) → 그만 받기. 길찾기가 씀 */
export function onTodayLates(f) { todayListeners.add(f); return () => todayListeners.delete(f); }
const tellToday = () => todayListeners.forEach((f) => { try { f(); } catch (x) { console.error(x); } });

let net = null, avg = null, loading = null, day = null, fixKey = "";
const listeners = new Set();
/** 철도망을 받았거나 지연이 바뀌면 부름: f(null | {nos: [바뀐 열차], old: 바뀌기 전 자리}) → 그만 받기 */
export function onRail(f) { listeners.add(f); return () => listeners.delete(f); }
const tell = (e) => listeners.forEach((f) => { try { f(e); } catch (x) { console.error(x); } });

async function build() {
  // 선로 모양 파일이 없으면(예전 자료) 역을 이어 그림
  const [t, s, p] = await Promise.all([cachedText("data/files/train_timetable.tsv"), cachedText("data/files/train_stations.tsv"), cachedText("data/files/rail_paths.tsv").catch(() => "")]);
  const n = railNet(t, s, p);
  await editsReady().catch(() => null);
  fixKey = JSON.stringify(trainFixes());
  applyTrainFixes(n, trainFixes());
  withDelays(n, avg);
  setLates(n, all());
  day = today();
  net = n;
  return n;
}
/** 시간표·역·선로를 한 번 받아 철도망으로 (이미 받았으면 그대로) */
export function loadRail() {
  if (!loading) {
    loading = build().then((n) => { tell(null); return n; }).catch((e) => { loading = null; throw e; });
    // 최근 2주 평균 지연 (없거나 못 받으면 계획 시각 그대로)
    if (!avg) getJson("w/ov/train/delays").then((d) => { avg = d; if (net) { withDelays(net, d); setLates(net, all()); tell(null); } }).catch(() => { /* 계획 시각 그대로 */ });
  }
  return loading;
}
// 운영자가 다른 기기에서 지연을 고치면 바로
onLate(() => { if (net) { setLates(net, all()); tell(null); } tellToday(); });
// 관리자가 시간표를 고치면 다시 만듦
onEdits(() => { if (net && JSON.stringify(trainFixes()) !== fixKey) { loading = null; loadRail().catch(() => { /* 다음에 */ }); } });

/** 평균 지연을 부를 이름과 기록 기간 (railtrains.js avgLabel) */
export const avgName = () => avgLabel(avg, today().replace(/-/g, ""));
/** 받아 둔 철도망 (아직이면 null). 날짜가 바뀌면 어제 고친 지연을 지움 */
export function rail() {
  if (net && day !== today()) { day = today(); for (const n of Object.keys(pending)) delete pending[n]; setLates(net, all()); }
  return net;
}
/** 지금 자리 (운행 중이 아니면 null) */
export const railNow = (no) => (rail() && railPositions(net, clockKST()).find((q) => String(q.no) === String(no))) || null;

/** 바꾸기 전 자리를 기억하고 [edit] 로 고친 뒤 다시 그림 */
function change(nos, edit) {
  if (!rail()) return;
  const old = railNow(nos[0]), m = all();
  edit(m);
  const mine = read();
  err = null;
  if (isAdmin()) {
    for (const n of nos) { pending[n] = m[n] || null; delete mine[n]; }
    clearTimeout(timer);
    timer = setTimeout(send, SEND_MS);
  } else for (const n of nos) { if (m[n]) mine[n] = m[n]; else delete mine[n]; }
  write(mine);
  setLates(net, all());
  tell({ nos, old });
  tellToday();
}
/** 관리자가 고친 것을 서버로 (− / + 를 잇달아 누르면 마지막 값만). 실패하면 이유를 보이고 고치기 전으로 */
async function send() {
  clearTimeout(timer);
  if (sending) return;
  const m = { ...pending }, d = day;
  if (!Object.keys(m).length) return;
  sending = true;
  try { await saveLates(d, m); } catch (e) { err = e instanceof TypeError ? "인터넷 연결을 확인해 주세요. 고친 지연을 저장하지 못했어요" : e.message; }
  sending = false;
  // 보내는 사이 또 고친 열차는 남겨 다시 보냄
  for (const [n, p] of Object.entries(m)) if (pending[n] === p) delete pending[n];
  // 실패했어도 그 열차를 모두 다시 보낼 것이면 이유를 보이지 않음 (다시 보내 저장되면 옛 이유가 남지 않게)
  if (err && Object.keys(m).every((n) => n in pending)) err = null;
  if (net) { setLates(net, all()); tell(null); }
  tellToday();
  if (Object.keys(pending).length) timer = setTimeout(send, SEND_MS);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") send(); });

/** 열차 [no] 를 역 [name] 부터 [min] 분 늦게. 그 역을 함께 지나는 중련 열차도 같이 */
export function putLate(no, name, min) {
  const nos = [String(no), ...matesAt(rail(), no, name)];
  change(nos, (m) => { for (const n of nos) m[n] = { ...m[n], [name]: Math.min(MAX_LATE, Math.max(0, Math.round(min))) }; });
}
/** 고친 지연을 지우고 평균 지연(없으면 계획)으로, 함께 달리는 열차도 같이. 관리자가 아니면 이 기기에서 고친 것만 지움 */
export function clearLate(no) {
  const nos = [String(no), ...matesAt(rail(), no)];
  change(nos, (m) => { for (const n of nos) delete m[n]; });
}
/** 오늘 고친 열차를 모두 되돌림 (관리자는 모두에게 보이는 것까지) */
export function clearAllLate() {
  const nos = resettable();
  if (nos.length) change(nos, (m) => { for (const n of nos) delete m[n]; });
}
const resettable = () => Object.keys(isAdmin() ? all() : read());
/** 되돌릴 수 있는 고친 열차 수 */
export const lateCount = () => resettable().length;
/** 이 열차를 되돌릴 수 있는지 (운영자가 고친 것은 관리자만) */
export const canReset = (no) => resettable().includes(String(no));
/** 누가 고친 지연인지: "all" 운영자가 모두에게 | "me" 이 기기에서만 | null */
export function lateFrom(no) {
  const n = String(no);
  if (n in pending) return pending[n] ? "all" : null;
  return read()[n] ? "me" : lates(today())[n] ? "all" : null;
}
/** 고치면 모든 사용자에게 보이는지 (관리자) */
export const lateForAll = () => isAdmin();
/** 저장하지 못한 이유 (없으면 null) */
export const lateError = () => err;
