// 간선 열차 철도망과 오늘 지연 (지도 topis.js · 기차 탭 trainlateui.js 가 같이 씀, 2026-12-23 사용자 "따로 탭 하나 만들어서 모든 기차 지연 수정 가능하게").
// 고친 값은 이 기기에 오늘 하루만: localStorage tagohub.trainLate = {d: "YYYY-MM-DD", m: {열차번호: {역: 분}}}
import { cachedText, getJson } from "./core.js";
import { clockKST, railNet, applyTrainFixes, withDelays, setLates, matesAt, railPositions } from "./railtrains.js";
import { trainFixes, ready as editsReady, onChange as onEdits } from "./edits.js";

const KEY = "tagohub.trainLate";
const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.d === today() && v.m ? v.m : {}; } catch (e) { return {}; } };
const write = (m) => { try { localStorage.setItem(KEY, JSON.stringify({ d: today(), m })); } catch (e) { /* 못 씀 */ } };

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
  setLates(n, read());
  day = today();
  net = n;
  return n;
}
/** 시간표·역·선로를 한 번 받아 철도망으로 (이미 받았으면 그대로) */
export function loadRail() {
  if (!loading) {
    loading = build().then((n) => { tell(null); return n; }).catch((e) => { loading = null; throw e; });
    // 최근 2주 평균 지연 (없거나 못 받으면 계획 시각 그대로)
    if (!avg) getJson("w/ov/train/delays").then((d) => { avg = d; if (net) { withDelays(net, d); setLates(net, read()); tell(null); } }).catch(() => { /* 계획 시각 그대로 */ });
  }
  return loading;
}
// 관리자가 시간표를 고치면 다시 만듦
onEdits(() => { if (net && JSON.stringify(trainFixes()) !== fixKey) { loading = null; loadRail().catch(() => { /* 다음에 */ }); } });

/** 받아 둔 철도망 (아직이면 null). 날짜가 바뀌면 어제 고친 지연을 지움 */
export function rail() {
  if (net && day !== today()) { day = today(); setLates(net, read()); }
  return net;
}
/** 지금 자리 (운행 중이 아니면 null) */
export const railNow = (no) => (rail() && railPositions(net, clockKST()).find((q) => String(q.no) === String(no))) || null;

function change(nos, edit) {
  if (!rail()) return;
  const old = railNow(nos[0]), m = read();
  edit(m);
  write(m);
  setLates(net, m);
  tell({ nos, old });
}
/** 열차 [no] 를 역 [name] 부터 [min] 분 늦게. 그 역을 함께 지나는 중련 열차도 같이 */
export function putLate(no, name, min) {
  const nos = [String(no), ...matesAt(rail(), no, name)];
  change(nos, (m) => { for (const n of nos) m[n] = { ...(typeof m[n] === "object" ? m[n] : {}), [name]: Math.max(0, Math.round(min)) }; });
}
/** 고친 지연을 지우고 평균 지연(없으면 계획)으로, 함께 달리는 열차도 같이 */
export function clearLate(no) {
  const nos = [String(no), ...matesAt(rail(), no)];
  change(nos, (m) => { for (const n of nos) delete m[n]; });
}
/** 오늘 고친 열차를 모두 되돌림 */
export function clearAllLate() {
  const nos = Object.keys(read());
  if (nos.length) change(nos, (m) => { for (const n of nos) delete m[n]; });
}
/** 오늘 직접 고친 열차 수 */
export const lateCount = () => Object.keys(read()).length;
