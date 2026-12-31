// 나의 이동 지도에 직접 넣기: 지하철 노선마다 역 차례와 역 사이 선로 (앱 RideLines.kt 와 같은 규칙).
//  - 수도권 19개 노선 subway_lines.json, 부산·대구·대전·광주·김해·양산 metro_trains.tsv·metro_paths.tsv
//  - 나머지(인천·김포·용인·의정부·대경선·동해선)는 역 목록 subway_stations.tsv 의 자리를 가장 짧게 이어 차례를 정하고, 선로는 transit_sub.json 에서 찾음
import { decodePath, edgePath } from "./trainpos.js";
import { metroData, metroLine } from "./railtrains.js";
import { stationNorm } from "./stations.js";

const m2 = (a, b) => Math.hypot((b[0] - a[0]) * 110540, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
export const lengthOf = (pts) => pts.reduce((s, p, i) => (i ? s + m2(pts[i - 1], p) : 0), 0);

/** 역 목록에만 있는 노선 [자료 이름, 보일 이름, 색] */
const OTHER = [["인천1호선", "인천 1호선", "#7CA8D5"], ["인천2호선", "인천 2호선", "#ED8B00"], ["김포골드라인", "김포골드라인", "#A17800"], ["에버라인", "에버라인", "#509F22"], ["의정부", "의정부경전철", "#FDA600"],
  ["대경선", "대경선", "#0054A6"], ["동해선", "동해선", "#003DA5"]];
/** 자리만으로는 차례를 잘못 잇는 곳: 이 차례로 다님 */
const BETWEEN = { "동해선": ["교대", "동래", "안락"], "의정부": ["경전철의정부", "의정부시청", "흥선", "의정부중앙"] };
/** 이보다 먼 역 사이는 이어지지 않은 것으로 봄 */
const MAX_LINK_M = 40000;

/** 역들을 가장 짧게 잇는 이음 (앱 SubwayMap.tree 와 같음) */
export function tree(st) {
  const n = st.length, done = new Array(n).fill(false), best = new Array(n).fill(Infinity), from = new Array(n).fill(-1), out = [];
  for (let k = 0; k < n; k++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || best[i] < best[u])) u = i;
    done[u] = true;
    if (from[u] >= 0 && best[u] <= MAX_LINK_M) out.push([from[u], u]);
    for (let v = 0; v < n; v++) { if (done[v]) continue; const d = m2([st[u][1], st[u][2]], [st[v][1], st[v][2]]); if (d < best[v]) { best[v] = d; from[v] = u; } }
  }
  return out;
}

/** 자료 글자들 → 노선 [{key, name, color, stations: [[이름, 위도, 경도]…], edges, paths|tracks}] */
export function buildLines({ seoul = "", metro = "", metroPaths = "", stations = "", sub = "" }) {
  const out = [];
  if (seoul) for (const [k, L] of Object.entries(JSON.parse(seoul))) out.push({ key: k, ...L });
  if (metro) { const d = metroData(metro, metroPaths); for (const k of d.lines.keys()) { const L = metroLine(d, k); if (L && L.edges.length) out.push(L); } }
  const rows = stations.split("\n").slice(1).map((l) => l.replace(/\r$/, "").split("\t")).filter((c) => c.length >= 5);
  let ends = null;
  const trackOf = (a, b) => {
    // 선로 양 끝이 두 역에서 400m 안인 것 (이 자료는 역 번호 체계가 달라 자리로 맞춤)
    ends ||= sub ? Object.values(JSON.parse(sub).tracks || {}).map((t) => { const p = decodePath(t); return { p, a: p[0], b: p[p.length - 1] }; }).filter((t) => t.p.length >= 2) : [];
    let best = null, bd = 800;
    for (const t of ends) {
      if (Math.abs(t.a[0] - a[0]) > 0.3) continue;
      const d1 = m2(t.a, a), d2 = m2(t.b, b), e1 = m2(t.a, b), e2 = m2(t.b, a);
      if (Math.max(d1, d2) < 400 && d1 + d2 < bd) { bd = d1 + d2; best = t.p; }
      if (Math.max(e1, e2) < 400 && e1 + e2 < bd) { bd = e1 + e2; best = [...t.p].reverse(); }
    }
    return best || [a, b];
  };
  for (const [raw, name, color] of OTHER) {
    const seen = new Set(), st = [];
    for (const c of rows) {
      const n = stationNorm(c[1]), la = +c[3], ln = +c[4];
      if (c[2] !== raw || !n || seen.has(n) || !Number.isFinite(la) || !Number.isFinite(ln)) continue;
      seen.add(n); st.push([n, la, ln]);
    }
    if (st.length < 2) continue;
    const links = fixed(st, tree(st), BETWEEN[raw]), order = chain(st, links), s2 = order.map((i) => st[i]), at = new Map(order.map((o, i) => [o, i]));
    const edges = links.map(([i, j]) => [at.get(i), at.get(j)]);
    out.push({ key: "x:" + raw, name, color, stations: s2, edges, tracks: edges.map(([i, j]) => trackOf([s2[i][1], s2[i][2]], [s2[j][1], s2[j][2]])) });
  }
  return out;
}
function fixed(st, edges, names) {
  const at = (names || []).map((n) => st.findIndex((s) => s[0] === n));
  if (!at.length || at.includes(-1)) return edges;
  const mid = new Set(at.slice(1, -1)), a = at[0], z = at[at.length - 1];
  return [...edges.filter(([i, j]) => !mid.has(i) && !mid.has(j) && !(i === a && j === z) && !(i === z && j === a)), ...at.slice(1).map((v, k) => [at[k], v])];
}
/** 이음을 따라 한쪽 끝 역부터 늘어놓은 차례 */
function chain(st, edges) {
  const adj = st.map(() => []);
  for (const [i, j] of edges) { adj[i].push(j); adj[j].push(i); }
  const seen = new Set(), out = [];
  const go = (i) => { const todo = [i]; while (todo.length) { const u = todo.pop(); if (seen.has(u)) continue; seen.add(u); out.push(u); todo.push(...adj[u].filter((v) => !seen.has(v))); } };
  adj.forEach((a, i) => { if (a.length === 1 && !seen.has(i)) go(i); });
  adj.forEach((_, i) => { if (!seen.has(i)) go(i); });
  return out;
}

/** 한쪽으로만 도는 곳 (6호선 응암순환) */
const ONE_WAY = { "6호선": ["응암", "역촌", "불광", "독바위", "연신내", "구산", "응암"] };
/** 역 a → b 로 가는 역 차례들: 가장 짧은 길, 돌아가는 길이 따로 있으면(2호선 순환) 그것까지. 이어지지 않으면 [] */
export function ways(L, a, b) {
  if (a === b) return [];
  const len = L._len ||= L.edges.map(([i, j]) => lengthOf(edgePath(L, i, j)));
  const adj = L._adj ||= (() => { const t = L.stations.map(() => []); const one = ONE_WAY[L.name] || [], pass = (i, j) => { const x = L.stations[i][0], y = L.stations[j][0]; return !one.some((n, k) => k && n === x && one[k - 1] === y); }; L.edges.forEach(([i, j], e) => { if (pass(i, j)) t[i].push([j, e]); if (pass(j, i)) t[j].push([i, e]); }); return t; })();
  const find = (ban) => {
    const d = L.stations.map(() => Infinity), prev = new Map(), done = new Set();
    d[a] = 0;
    for (;;) {
      let u = -1;
      d.forEach((x, i) => { if (!done.has(i) && x < Infinity && (u < 0 || x < d[u])) u = i; });
      if (u < 0) return null;
      if (u === b) break;
      done.add(u);
      for (const [v, e] of adj[u]) if (!ban.has(e) && d[u] + len[e] < d[v]) { d[v] = d[u] + len[e]; prev.set(v, [u, e]); }
    }
    const idx = [b], es = [];
    for (let x = b; x !== a;) { const [p, e] = prev.get(x); es.push(e); idx.unshift(p); x = p; }
    return { idx, es };
  };
  const one = find(new Set());
  if (!one) return [];
  // 한 구간씩 막아 보며 돌아가는 길을 찾음: 두 길이 지선 일부를 같이 지나도(용답~강남) 나오게
  const cost = (w) => w.es.reduce((s, e) => s + len[e], 0);
  const two = one.es.map((e) => find(new Set([e]))).filter(Boolean).sort((x, y) => cost(x) - cost(y))[0];
  return [one.idx, ...(two ? [two.idx] : [])];
}
/** 역 차례 → 선로를 따라가는 점들 */
/** 길찾기 자료의 노선 이름이 다른 곳 */
const ALIAS = { 우이신설경전철: "우이신설선", 김포도시철도: "김포골드라인", 용인경전철: "에버라인" };
/** 기록에 적힌 노선 이름으로 찾기 ("서울2호선"·"인천1호선"·"서울3호선<하행>"도) */
export function lineByName(all, name) {
  const n = (s) => { const t = String(s).split("<")[0].replace(/ /g, "").replace(/^서울/, ""); return ALIAS[t] || t; };
  return all.find((l) => n(l.name) === n(name));
}
export const wayPath = (L, idx) => idx.slice(1).flatMap((j, k) => { const p = edgePath(L, idx[k], j); return k ? p.slice(1) : p; });

let P = null;
export function rideLines() {
  return (P ||= import("./core.js").then(async ({ cachedText }) => {
    const f = (n) => cachedText("data/files/" + n).catch(() => "");
    const [seoul, metro, metroPaths, stations, sub] = await Promise.all(["subway_lines.json", "metro_trains.tsv", "metro_paths.tsv", "subway_stations.tsv", "transit_sub.json"].map(f));
    const l = buildLines({ seoul, metro, metroPaths, stations, sub });
    if (!l.length) throw new Error("지하철 노선 자료 없음");
    return l;
  }).catch((e) => { P = null; throw e; }));
}
