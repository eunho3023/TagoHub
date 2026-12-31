// 나의 이동 지도의 셈: 타임라인, 많이 다닌 길, 탄 노선·들른 정류장(도감), 같은 구간 견주기, 재생할 길 (앱 TripStats.kt 와 같은 규칙).
// 이 브라우저에 남긴 기록으로만 셈하고 결과를 저장하거나 보내지 않음 (사용자 요청 2027-01-01)
import { decodeLine, dayOf, monthOf } from "./mytrips.js";

const bare = (s) => String(s || "").replace(/\(.*?\)/g, "").trim();
/** 노선 하나를 가르는 열쇠: 다른 도시의 같은 번호는 노선 번호표 앞 글자(JUB·GGB…)나 도시로 가름. 기차는 편마다 번호가 달라 종류(KTX…)로 */
const routeKey = (r) => (r.k === "TRAIN" ? "TRAIN|" + trainName(r.no) : `${r.k}|${r.no}|${/^[A-Z]+/.exec(r.id || "")?.[0] || ""}`);
const trainName = (no) => String(no || "").replace(/\d.*$/, "").trim() || "기차";

/** 시간 차례: [{at(모르면 null), what: go|on|off|end, name, no?, k?, sure}]. sure 는 직접 적은 때(출발, 적은 도착), 아니면 예상 */
export function timeline(t) {
  const end = t.sec ? t.at + t.sec * 1000 : null;
  // 고친 기록이나 앞뒤가 맞지 않는 때는 쓰지 않음
  const ok = !t.edited && t.rides.every((r, i) => r.t && r.t[0] >= t.at - 60e3 && r.t[1] >= r.t[0] && (!i || r.t[0] >= t.rides[i - 1].t[1]) && (end == null || r.t[1] <= end + 60e3));
  return [
    { at: t.at, what: "go", name: t.from, sure: true },
    ...t.rides.flatMap((r) => [{ at: ok ? r.t[0] : null, what: "on", name: r.a, no: r.no, k: r.k }, { at: ok ? r.t[1] : null, what: "off", name: r.b, no: r.no, k: r.k }]),
    { at: end, what: "end", name: t.to, sure: !!t.real },
  ];
}

const top = (m) => [...m.values()].sort((a, b) => b.n - a.n || b.last - a.last);
/** 다닌 날·환승, 탄 노선과 타고 내린 곳 (많은 차례), 가장 많이 다닌 달. 예정은 세지 않음 */
export function usage(list, now = Date.now()) {
  const went = list.filter((t) => t.at <= now), routes = new Map(), stops = new Map(), months = new Map();
  let transfers = 0;
  const put = (m, key, x, at) => { const v = m.get(key) || m.set(key, { ...x, n: 0, m: 0, last: 0 }).get(key); v.n++; v.m += x.m || 0; v.last = Math.max(v.last, at); };
  for (const t of went) {
    transfers += Math.max(0, t.rides.length - 1);
    put(months, monthOf(t.at), { name: monthOf(t.at), m: t.m }, t.at);
    const here = new Map();
    for (const r of t.rides) {
      put(routes, routeKey(r), { k: r.k, no: r.k === "TRAIN" ? trainName(r.no) : r.no, m: r.m }, t.at);
      // 같은 정류장에서 갈아탄 것은 한 번 들른 것
      for (const s of [r.a, r.b]) if (bare(s)) here.set((r.k === "BUS" ? "B|" : r.k === "TRAIN" ? "T|" : "S|") + bare(s), { k: r.k, name: bare(s) });
    }
    for (const [key, s] of here) put(stops, key, s, t.at);
  }
  return { n: went.length, days: new Set(went.map((t) => dayOf(t.at))).size, transfers, routes: top(routes), stops: top(stops), month: top(months)[0] || null };
}

/** 같은 곳에서 같은 곳으로 간 이동을 탄 것마다 견줌: {n, ways: [{nos, n, avg, best}]}. 두 번이 안 되면 null. 걸린 시간을 모르는 것은 뺌 */
export function sameWay(list, t, now = Date.now()) {
  const l = list.filter((x) => x.from === t.from && x.to === t.to && x.at <= now && x.sec > 0);
  if (l.length < 2) return null;
  const by = new Map();
  for (const x of l) {
    const key = x.rides.map(routeKey).join(">"), v = by.get(key) || by.set(key, { nos: x.rides.map((r) => ({ k: r.k, no: r.k === "TRAIN" ? trainName(r.no) : r.no })), n: 0, sum: 0, best: Infinity, mine: false }).get(key);
    v.n++; v.sum += x.sec; v.best = Math.min(v.best, x.sec); if (x.id === t.id) v.mine = true;
  }
  return { n: l.length, real: l.filter((x) => x.real).length, ways: [...by.values()].map((v) => ({ nos: v.nos, n: v.n, avg: Math.round(v.sum / v.n), best: v.best, mine: v.mine })).sort((a, b) => a.avg - b.avg) };
}

// ── 많이 다닌 길 ──
export const HEAT = [[1, "#7DB8F0", "1번"], [2, "#2F6FD6", "2번"], [3, "#7C3AED", "3~5번"], [6, "#D6277A", "6~10번"], [11, "#A61B1B", "11번 이상"]];
const heatColor = (n) => HEAT.reduce((c, [m, x]) => (n >= m ? x : c), HEAT[0][1]);
const KY = 110540;
/** 횟수를 세는 칸(m). 짧은 길과 긴 길이 같은 도로를 지나도 함께 세게 모두 같은 크기 */
const CELL = 60;
function walkAlong(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], d = Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180)), n = Math.max(1, Math.ceil(d / step));
    for (let j = 1; j <= n; j++) out.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]);
  }
  return out;
}
const lengthOf = (pts) => { let m = 0; for (let i = 1; i < pts.length; i++) m += Math.hypot((pts[i][0] - pts[i - 1][0]) * KY, (pts[i][1] - pts[i - 1][1]) * 111320 * Math.cos((pts[i][0] * Math.PI) / 180)); return m; };
/** 지나간 횟수로 색을 나눈 선 [{pts, color, n}]. 같은 길을 오간 것은 합침 (한 칸 옆까지 같은 길로 봄: 오가는 차로). 걷기는 뺌 */
export function heat(list) {
  // 똑같은 길로 다닌 이동은 묶어서 한 번만 셈
  const same = new Map(), ways = new Map(), cells = new Map();
  for (const t of list) { const ps = [...new Set(t.lines.filter((l) => l.k !== "WALKING").map((l) => l.p))].sort(), key = ps.join("\n"); const v = same.get(key) || same.set(key, { ps, n: 0 }).get(key); v.n++; }
  const dy = CELL / KY, dx = CELL / (111320 * Math.cos((36 * Math.PI) / 180)), W = 1e6;
  for (const { ps, n } of same.values()) {
    // 이동마다 한 칸은 한 번: 갈아탄 곳이 두 번 다닌 것으로 세어지지 않게
    const mine = new Set();
    for (const p of ps) {
      if (!ways.has(p)) { const pts = decodeLine(p), way = pts.length < 2 ? [] : walkAlong(pts, CELL); ways.set(p, { way, keys: way.map(([a, b]) => Math.floor(a / dy) * W + Math.floor(b / dx)) }); }
      for (const k of ways.get(p).keys) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) mine.add(k + i * W + j);
    }
    for (const c of mine) cells.set(c, (cells.get(c) || 0) + n);
  }
  const out = [];
  for (const { way, keys } of ways.values()) {
    if (!way.length) continue;
    let run = [way[0]], n0 = null;
    for (let i = 1; i < way.length; i++) {
      const n = Math.max(cells.get(keys[i - 1]) || 1, cells.get(keys[i]) || 1), c = heatColor(n);
      if (n0 && heatColor(n0) !== c) { out.push({ pts: run, color: heatColor(n0), n: n0 }); run = [way[i - 1]]; n0 = null; }
      run.push(way[i]); n0 = Math.max(n0 || 0, n);
    }
    if (run.length > 1) out.push({ pts: run, color: heatColor(n0), n: n0 });
  }
  // 많이 다닌 길이 위에
  return out.sort((a, b) => a.n - b.n);
}

// ── 재생 ──
/** 지나는 차례로 이은 길과, 0~1 에서 [위도, 경도]. 선이 없으면 null */
export function replayPath(t) {
  const pts = t.lines.flatMap((l) => decodeLine(l.p));
  if (pts.length < 2) return null;
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + lengthOf([pts[i - 1], pts[i]]));
  const all = at[at.length - 1];
  if (!all) return null;
  return (f) => {
    const m = Math.min(1, Math.max(0, f)) * all;
    let a = 0, b = at.length - 1;
    while (b - a > 1) { const c = (a + b) >> 1; if (at[c] <= m) a = c; else b = c; }
    const s = at[b] > at[a] ? (m - at[a]) / (at[b] - at[a]) : 0;
    return [pts[a][0] + (pts[b][0] - pts[a][0]) * s, pts[a][1] + (pts[b][1] - pts[a][1]) * s];
  };
}
/** 이동 하나를 보이는 시간(ms): 하루치가 40초를 넘지 않게 */
export const replayMs = (n) => Math.min(6000, 40_000 / n);
