// 나의 이동 지도의 셈: 타임라인, 많이 다닌 길, 탄 노선·들른 정류장(도감), 같은 구간 견주기, 재생할 길 (앱 TripStats.kt 와 같은 규칙).
// 이 브라우저에 남긴 기록으로만 셈하고 결과를 저장하거나 보내지 않음 (사용자 요청 2027-01-01)
import { cutStops, findCut, isLoop, decodeLine, dayOf, monthOf } from "./mytrips.js";

const bare = (s) => String(s || "").replace(/\(.*?\)/g, "").trim();
/** 노선·정류장 번호표에서 지역. 경기(GGB)·교통안전공단(TSB)은 여러 시군이 함께 써서 뒤의 세 숫자까지 */
const area = (id) => /^(?:GGB|TSB)\d{3}|^[A-Z]+/.exec(id || "")?.[0] || "";
/** 인천 노선의 옛 번호와 새 번호를 하나로 (busdata legacyId 와 같음) */
export const sameId = (id) => (/^ICB[34]/.test(id || "") ? "ICB" + (id[3] - 2) + id.slice(4) : id);
/** 노선 하나를 가르는 열쇠: 다른 도시의 같은 번호는 노선 번호표 앞 글자(JUB·GGB…)나 도시로 가름. 기차는 편마다 번호가 달라 종류(KTX…)로 */
const routeKey = (r) => (r.k === "TRAIN" ? "TRAIN|" + trainName(r.no) : `${r.k}|${r.no}|${area(r.id)}`);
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

// ── 노선 완주율, 안 타 본 노선 ──
/** 이름이 바뀐 역: 길찾기 자료의 옛 이름 → 노선 자료의 이름 */
const OLD = { 당고개: "불암산", 뚝섬유원지: "자양", 화전: "한국항공대", 서구청: "서해구청", 큰고개: "동구청", 성당못: "서부정류장", 이수: "총신대입구", 총신대입구: "이수" };
const station = (s) => { const t = bare(s).replace(/[\s.·,]/g, ""); return t.length > 2 ? t.replace(/역$/, "") : t; };
const COACH = /^시외·고속/;
const plain = (s) => bare(s).replace(/[\s.·,]/g, "");
const SPOT_M = 500, TRIM = 6;
/** 탄 구간 찾기: 길찾기 자료와 노선 자료의 정류장 이름이 조금 달라도(「합정역」·「합정역1번출구」) 가운데 정류장들로 맞춤 */
export function locate(stops, names) {
  const exact = findCut(stops, names);
  if (exact) return exact;
  const s = stops.map((x) => ({ ...x, name: plain(x.name) })), n = names.map(plain);
  for (let k = 0; k <= Math.min(TRIM, n.length - 2); k++) for (let a = 0; a <= k; a++) {
    const mid = n.slice(a, n.length - (k - a)), c = findCut(s, mid);
    // 덜어 냈을 때는 정류장 수가 맞아야 하고, 덜어 낸 만큼 앞뒤로 늘림
    if (!c || (k && Math.abs(cutStops(s, ...c).length - mid.length) > 1)) continue;
    const i = c[0] - a, j = c[1] + k - a;
    if (i >= 0 && j < stops.length) return [i, j];
  }
  return null;
}
/**
 * 노선마다 지나간 정류장 {rows: [{k, no, from, to, got, all, n}] (많이 지난 차례), unknown: [정류장 차례를 모르는 노선 번호],
 * stops: [{name, n, at: [{id, lat, lng}]}] (자주 타고 내린 차례)}. 예정은 세지 않음.
 * routes: sameId(노선 id) → {start, end, stops}, 자료를 받지 못했으면 false(말없이 뺌), 모르면 없음. lineOf: 지하철 노선 이름 → {name, stations: [[이름, …]]}, 마찬가지
 */
export function progress(list, routes, lineOf, now = Date.now()) {
  const by = new Map(), unknown = new Set(), stops = [];
  for (const t of list) {
    if (t.at > now) continue;
    const here = new Map();
    for (const r of t.rides) {
      const names = r.s?.length > 1 ? r.s : [r.a, r.b];
      if (r.k === "SUBWAY") {
        const L = lineOf(r.no);
        if (L === false) continue;
        if (!L) { unknown.add(r.no || "지하철"); continue; }
        const v = by.get("S|" + L.name) || by.set("S|" + L.name, { k: r.k, no: L.name, all: new Set(L.stations.map((s) => station(s[0]))), got: new Set(), n: 0 }).get("S|" + L.name);
        v.n++;
        for (const x of names) { const s = [station(x), OLD[station(x)]].find((y) => v.all.has(y)); if (s) v.got.add(s); }
      // 고속·시외버스는 정류장이 두어 곳뿐이라 세지 않음
      } else if (r.k === "BUS" && !COACH.test(r.no)) {
        const id = sameId(r.id), R = id && routes.get(id), cut = R && locate(R.stops, names);
        if (R === false) continue;
        // 노선이 바뀌어 탔던 정류장이 없으면 셀 수 없음
        if (!cut) { unknown.add(r.no || "버스"); continue; }
        const v = by.get(id) || by.set(id, { k: r.k, no: r.no, from: R.start || R.stops[0].name, to: R.end || R.stops.at(-1).name, all: new Set(R.stops), got: new Set(), n: 0 }).get(id);
        v.n++;
        for (const s of cutStops(R.stops, ...cut)) v.got.add(s);
        // 순환 노선의 기점과 종점은 같은 곳
        if (isLoop(R.stops) && (v.got.has(R.stops[0]) || v.got.has(R.stops.at(-1)))) { v.got.add(R.stops[0]); v.got.add(R.stops.at(-1)); }
        for (const i of cut) { const s = R.stops[i]; if (s.id && s.lat != null) here.set(s.id, s); }
      }
    }
    const seen = new Set();
    for (const s of here.values()) {
      // 길 건너편은 한 곳으로, 이름만 같은 먼 정류장은 따로
      let v = stops.find((x) => x.name === bare(s.name) && lengthOf([[x.lat, x.lng], [s.lat, s.lng]]) < SPOT_M);
      if (!v) stops.push(v = { name: bare(s.name), lat: s.lat, lng: s.lng, n: 0, at: new Map() });
      if (!seen.has(v)) { seen.add(v); v.n++; }
      v.at.set(s.id, { id: s.id, lat: s.lat, lng: s.lng });
    }
  }
  const rows = [...by.values()].filter((v) => v.got.size).map((v) => ({ k: v.k, no: v.no, from: v.from, to: v.to, got: v.got.size, all: v.all.size, n: v.n }));
  return { rows: rows.sort((a, b) => b.got / b.all - a.got / a.all || b.n - a.n), unknown: [...unknown],
    stops: stops.map((s) => ({ name: s.name, n: s.n, at: [...s.at.values()] })).sort((a, b) => b.n - a.n) };
}
/** 다 지났을 때만 100 */
export const percent = (x) => Math.floor((100 * x.got) / x.all);
/** 정류장에 서는 노선 [{id, no}] 가운데 안 타 본 번호 {all, left}. 같은 번호의 갈래는 하나로, 하나라도 타 봤으면 타 본 것. 번호를 모르는 것은 뺌 */
export function untried(list, at, now = Date.now()) {
  const ids = new Set(), nos = new Set();
  for (const t of list) if (t.at <= now) for (const r of t.rides) if (r.k === "BUS") { if (r.id) ids.add(sameId(r.id)); nos.add(area(r.id) + "|" + bare(r.no)); }
  const by = new Map();
  for (const r of at) if (r.no) { const no = bare(r.no); by.set(no, by.get(no) || ids.has(sameId(r.id)) || nos.has(area(r.id) + "|" + no)); }
  return { all: by.size, left: [...by].filter(([, did]) => !did).map(([no]) => no).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })) };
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
