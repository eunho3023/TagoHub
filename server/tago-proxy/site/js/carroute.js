// 자동차 길찾기 (공공 자료, 2026-12-18): 국토교통부 표준노드링크를 층·칸으로 나눈 조각(data/car/<층>/<칸>.bin,
// pipeline/build_car_tiles.py)을 필요한 곳만 받아 브라우저에서 가장 빠른 길을 찾음. 앱 CarRouter.kt 와 같은 방법.
// 링크는 한 방향씩이라 일방통행이 그대로 지켜지고, 회전 제한(좌회전·직진·우회전 금지)과 유턴 허용 지점을 따름.
// 시간은 제한속도와 도로 등급으로 어림 (지금 도로 속도는 찾은 뒤 carlive.js 가 넣음).
import { Heap, findRide } from "./walkroute.js";

/** 층마다 칸 크기(°): 0층 고속국도·도시고속·국도, 1층 + 시도·지방도, 2층 모든 길 */
export const LAYER_DEG = [0.5, 0.2, 0.05];
/** 직선거리가 이보다 멀면 찾지 않음 */
export const MAX_M = 700000;
const SNAP_M = 400;              // 출발·도착에서 이만큼 안의 길에 붙임
const TWIN_M = 25;               // 가장 가까운 길보다 이만큼 안이면 같이 후보 (반대 방향 링크)
const NEAR_M = 15000, MID_M = 80000;
/** 제한속도에 곱하는 값 (등급 101 고속국도 … 107 시군도): 신호·교차로·평소 흐름을 어림 */
const FACTOR = { 1: 0.88, 2: 0.78, 3: 0.72, 4: 0.55, 5: 0.68, 6: 0.68, 7: 0.5 };
/** 무료도로 길찾기에서 유료 링크 하나에 더 치는 값(초): 막지 않고 크게 피함 (영종도처럼 유료 다리뿐인 곳도 길은 나오게).
 *  요금소 링크는 수십 m 라 곱하기로는 모자라서 더함 */
const TOLL_ADD = 1800;
const RAMP = 0.65;               // 나들목 연결로
const TOP_MPS = 120 * 0.88 / 3.6;
const KY = 111000;
const kx = (lat) => 111000 * Math.cos((lat * Math.PI) / 180);

export const dist = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * kx((a[0] + b[0]) / 2));
const lineLen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };

/** 칸 파일 → { names, nodes: Map(id → [위도, 경도]), links: [{a, b, spd, rank, ramp, toll, name, pts}], turns: [{a, v, b, kind}] } */
export function decodeTile(buf) {
  const b = new Uint8Array(buf);
  const empty = { nodes: new Map(), links: [], turns: [] };
  if (b.length < 7 || b[0] !== 0x43 || b[1] !== 0x52 || b[2] !== 0x31) return empty;
  let o = 3;
  const u32 = () => { const v = b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] * 0x1000000); o += 4; return v >>> 0; };
  const uv = () => { let v = 0, s = 1, c; do { c = b[o++]; v += (c & 0x7f) * s; s *= 128; } while (c & 0x80); return v; };
  const zz = () => { const v = uv(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const dec = new TextDecoder();
  const names = [];
  for (let k = u32(); k > 0; k--) { const n = uv(); names.push(dec.decode(b.subarray(o, o + n))); o += n; }
  const ids = [], at = [];
  let id = 0, la = 0, ln = 0;
  for (let k = u32(); k > 0; k--) { id += uv(); la += zz(); ln += zz(); ids.push(id); at.push([la, ln]); }
  const nodes = new Map();
  ids.forEach((x, i) => nodes.set(x, [at[i][0] / 1e5, at[i][1] / 1e5]));
  const links = [];
  for (let k = u32(); k > 0; k--) {
    const a = uv(), bb = uv(), spd = b[o++], info = b[o++], nm = uv(), cnt = uv();
    let y = at[a][0], x = at[a][1];
    const pts = [[y / 1e5, x / 1e5]];
    for (let i = 0; i < cnt; i++) { y += zz(); x += zz(); pts.push([y / 1e5, x / 1e5]); }
    pts.push([at[bb][0] / 1e5, at[bb][1] / 1e5]);
    links.push({ a: ids[a], b: ids[bb], spd, rank: info & 7, ramp: !!(info & 8), toll: info & 32 ? !!(info & 16) : null, name: nm ? names[nm - 1] : "", pts });
  }
  const turns = [];
  for (let k = u32(); k > 0; k--) { const a = uv(), v = uv(), c = uv(); turns.push({ a: ids[a], v: ids[v], b: ids[c], kind: b[o++] }); }
  return { nodes, links, turns };
}

/** a·b 를 잇는 띠(양옆 margin m)에 걸치는 [층] 칸 */
function band(layer, a, b, margin) {
  const deg = LAYER_DEG[layer], n = 1 / deg;
  const mlat = margin / KY, mlng = margin / kx((a[0] + b[0]) / 2);
  const y0 = Math.floor((Math.min(a[0], b[0]) - mlat) * n), y1 = Math.floor((Math.max(a[0], b[0]) + mlat) * n);
  const x0 = Math.floor((Math.min(a[1], b[1]) - mlng) * n), x1 = Math.floor((Math.max(a[1], b[1]) + mlng) * n);
  const half = dist([0, 0], [deg / 2, deg / 2]) ;
  const out = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const c = [(ty + 0.5) * deg, (tx + 0.5) * deg];
      if (segDist(c, a, b) <= margin + half) out.push([layer, ty, tx]);
    }
  }
  return out;
}

/**
 * 받을 칸 [[층, ty, tx]…]: 가까우면(15km) 모든 길 띠, 중간(80km)은 양 끝 4km 모든 길 + 큰 길 띠,
 * 멀면 양 끝 4km 모든 길 + 양 끝 30km 큰 길 + 고속국도·국도 띠
 */
export function tilesFor(a, b) {
  const d = dist(a, b);
  if (d <= NEAR_M) return band(2, a, b, Math.max(1500, d * 0.2));
  const ends = [...band(2, a, a, 4000), ...band(2, b, b, 4000)];
  if (d <= MID_M) return [...ends, ...band(1, a, b, Math.max(5000, d * 0.2))];
  return [...ends, ...band(1, a, a, 30000), ...band(1, b, b, 30000), ...band(0, a, b, Math.max(20000, d * 0.12))];
}

function proj(p, a, b) {
  const k = kx(p[0]), ax = a[1] * k, ay = a[0] * KY, dx = b[1] * k - ax, dy = b[0] * KY - ay, px = p[1] * k - ax, py = p[0] * KY - ay;
  const ll = dx * dx + dy * dy, t = ll ? Math.max(0, Math.min(1, (px * dx + py * dy) / ll)) : 0;
  return { d: Math.hypot(px - t * dx, py - t * dy), at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
}
const segDist = (p, a, b) => proj(p, a, b).d;

/** 방향각(도, 북 0 시계 방향) */
const bearing = (p, q) => (Math.atan2((q[1] - p[1]) * kx(p[0]), (q[0] - p[0]) * KY) * 180) / Math.PI;
const turnAngle = (inA, inB, outA, outB) => { let d = bearing(outA, outB) - bearing(inA, inB); while (d > 180) d -= 360; while (d < -180) d += 360; return d; };

/** 길 하나를 지나는 시간(초). opt "shortest" 면 길이 그대로 */
function linkCost(l, len, opt) {
  if (opt === "shortest") return len;
  const v = (l.spd * (FACTOR[l.rank] || 0.5) * (l.ramp ? RAMP : 1)) / 3.6;
  return len / Math.max(2, v);
}

/** 조각들 → 길찾기 그래프 (같은 링크가 여러 층에 있으면 하나만) */
export function buildGraph(tiles) {
  const nodes = new Map(), links = [], seen = new Set(), turns = new Map();
  for (const t of tiles) {
    for (const [id, p] of t.nodes) if (!nodes.has(id)) nodes.set(id, p);
    for (const l of t.links) {
      const key = l.a + ">" + l.b + ">" + Math.round(lineLen(l.pts));
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ ...l, len: lineLen(l.pts) });
    }
    for (const r of t.turns) turns.set(r.a + "," + r.v + "," + r.b, r.kind);
  }
  const out = new Map();
  links.forEach((l, i) => { if (!out.has(l.a)) out.set(l.a, []); out.get(l.a).push(i); });
  return { nodes, links, out, turns };
}

/** p 에서 SNAP_M 안의 후보 링크 [{li, off(링크 시작부터 m), seg, at, d}] (고속도로·연결로는 빼고, 가장 가까운 것 + TWIN_M 안). hw: 고속도로에만 (휴게소 정류장) */
function snap(g, p, hw = false) {
  const c = [];
  g.links.forEach((l, li) => {
    if ((l.rank <= 2) !== hw || l.ramp) return;
    let best = null, off = 0;
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const r = proj(p, l.pts[i], l.pts[i + 1]);
      if (!best || r.d < best.d) best = { d: r.d, seg: i, at: r.at, off: off + dist(l.pts[i], r.at) };
      off += dist(l.pts[i], l.pts[i + 1]);
    }
    if (best && best.d <= SNAP_M) c.push({ li, ...best });
  });
  if (!c.length) return hw ? snap(g, p) : [];
  const m = Math.min(...c.map((x) => x.d));
  return c.filter((x) => x.d <= m + TWIN_M);
}

/** 갈림길에서 기다리는 시간(초): 좌회전·유턴은 신호를 더 기다림 */
function turnWait(l, m, choices) {
  if (choices < 2 || m.ramp || m.rank < 3) return 0;
  const t = turnAngle(l.pts[l.pts.length - 2], l.pts[l.pts.length - 1], m.pts[0], m.pts[1]);
  return m.b === l.a ? 40 : t < -45 ? 22 : t > 45 ? 8 : 4;
}

/**
 * 그래프에서 a → b 가장 빠른 길 → { pts, m, sec, guides, gaps } 또는 null.
 * 링크 단위로 찾음(들어온 링크에 따라 회전 제한이 다르므로). opt: "recommend"(기본) | "shortest" | "nomotorway"(고속국도 빼기) | "notoll"(유료 구간 피하기).
 * 답의 toll: 유료 구간을 지나면 true, 안 지나면 false, 유료 여부가 없는 옛 조각이면 null.
 * rest: [출발, 도착]이 고속도로 휴게소 정류장인지 (고속도로에 바로 붙임, 시외버스 선)
 */
export function route(g, a, b, opt = "recommend", rest = [false, false]) {
  const sa = snap(g, a, rest[0]), sb = snap(g, b, rest[1]);
  if (!sa.length || !sb.length) return null;
  const L = g.links, N = L.length, GOAL = N;
  const real = L.map((l) => linkCost(l, l.len, opt));
  const cost = opt === "notoll" ? L.map((l, i) => real[i] + (l.toll ? TOLL_ADD : 0)) : real;
  const usable = (l) => !(opt === "nomotorway" && l.rank === 1);
  const goalAt = new Map(sb.map((s) => [s.li, s]));
  const gs = new Float64Array(N + 1).fill(Infinity), prev = new Int32Array(N + 1).fill(-1), done = new Uint8Array(N + 1);
  const startOff = new Map();
  const h = (li) => dist(g.nodes.get(L[li].b) || L[li].pts[L[li].pts.length - 1], b) / TOP_MPS * (opt === "shortest" ? TOP_MPS : 1);
  const heap = new Heap();
  let direct = null;
  for (const s of sa) {
    const l = L[s.li];
    if (!usable(l)) continue;
    const c = cost[s.li] * (1 - s.off / Math.max(1, l.len));
    if (c < gs[s.li]) { gs[s.li] = c; startOff.set(s.li, s); heap.push(c + h(s.li), s.li); }
    const e = goalAt.get(s.li);
    if (e && e.off >= s.off) {
      const dc = cost[s.li] * ((e.off - s.off) / Math.max(1, l.len));
      if (!direct || dc < direct.c) direct = { c: dc, s, e };
    }
  }
  if (direct) { gs[GOAL] = direct.c; heap.push(direct.c, GOAL); }
  let goalFrom = -1, goalSnap = null;
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === GOAL) break;
    const l = L[u], outs = g.out.get(l.b) || [];
    const choices = outs.filter((j) => L[j].b !== l.a).length;
    for (const j of outs) {
      const m = L[j];
      if (!usable(m)) continue;
      const k = g.turns.get(l.a + "," + l.b + "," + m.b);
      if (k === 0) continue;                                            // 회전 금지
      const back = m.b === l.a;
      if (back && k !== 1 && choices > 0) continue;                     // 유턴은 허용 지점이나 막다른 길에서만
      const pen = opt === "shortest" ? 0 : turnWait(l, m, choices);
      const base = gs[u] + pen;
      const e = goalAt.get(j);
      if (e) {
        const gc = base + cost[j] * (e.off / Math.max(1, m.len));
        if (gc < gs[GOAL]) { gs[GOAL] = gc; goalFrom = u; goalSnap = e; heap.push(gc, GOAL); }
      }
      const nc = base + cost[j];
      if (nc < gs[j]) { gs[j] = nc; prev[j] = u; heap.push(nc + h(j), j); }
    }
  }
  if (!done[GOAL]) return null;
  // 길 모양: 시작 링크 일부 → 가운데 링크들 → 끝 링크 일부
  const piece = (l, fromOff, toOff) => {
    const pts = [];
    let acc = 0;
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const s = dist(l.pts[i], l.pts[i + 1]);
      const lo = Math.max(fromOff, acc), hi = Math.min(toOff, acc + s);
      if (hi >= lo && s > 0) {
        const p = (x) => { const t = (x - acc) / s; return [l.pts[i][0] + (l.pts[i + 1][0] - l.pts[i][0]) * t, l.pts[i][1] + (l.pts[i + 1][1] - l.pts[i][1]) * t]; };
        if (!pts.length) pts.push(p(lo));
        pts.push(p(hi));
      }
      acc += s;
    }
    // 끝 거리가 잰 길이보다 소수점만큼 길면 한 점도 안 들어와 안내를 만들다 멈췄음 (홍천·서천군청, 2026-12-22)
    if (!pts.length) pts.push(l.pts[fromOff > 0 ? l.pts.length - 1 : 0]);
    return pts;
  };
  let chain = [], s0, e0;
  if (goalFrom < 0 && direct) {
    s0 = direct.s; e0 = direct.e;
    chain = [{ li: s0.li, from: s0.off, to: e0.off }];
  } else {
    e0 = goalSnap;
    const ids = [];
    for (let u = goalFrom; u >= 0; u = prev[u]) ids.push(u);
    ids.reverse();
    s0 = startOff.get(ids[0]);
    chain = ids.map((li, i) => ({ li, from: i === 0 ? s0.off : 0, to: L[li].len }));
    chain.push({ li: e0.li, from: 0, to: e0.off });
  }
  const pts = [], parts = [];
  for (const c of chain) {
    const pp = piece(L[c.li], c.from, c.to);
    const share = Math.max(0, c.to - c.from) / Math.max(1, L[c.li].len);
    // over: 유료 구간을 피하려고 더 친 만큼 (걸리는 시간에서 뺌)
    parts.push({ l: L[c.li], pts: pp, m: Math.max(0, c.to - c.from), sec: real[c.li] * share, over: (cost[c.li] - real[c.li]) * share });
    for (const p of pp) { const q = pts[pts.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) pts.push(p); }
  }
  if (pts.length < 2) return null;
  const m = parts.reduce((x, p) => x + p.m, 0) + s0.d + e0.d;
  // 최단거리도 시간에는 갈림길 대기를 넣음 (안 넣으면 추천보다 빠르게 보임)
  const wait = (p, i) => (i ? turnWait(parts[i - 1].l, p.l, (g.out.get(parts[i - 1].l.b) || []).filter((j) => L[j].b !== parts[i - 1].l.a).length) : 0);
  const sec = opt === "shortest" ? parts.reduce((x, p, i) => x + linkCost(p.l, p.m, "recommend") + wait(p, i), 0) : gs[GOAL] - parts.reduce((x, p) => x + p.over, 0);
  const toll = parts.some((p) => p.l.toll) ? true : parts.some((p) => p.l.toll == null) ? null : false;
  const gaps = [[a, pts[0]], [pts[pts.length - 1], b]].filter(([p, q]) => dist(p, q) >= 1);
  // 구간마다 노드·제한속도로 어림한 시간 (carlive.js 가 지금 속도로 바꿔 셈)
  const legs = parts.map((p, i) => ({ a: p.l.a, b: p.l.b, rank: p.l.rank, ramp: !!p.l.ramp, spd: p.l.spd, name: p.l.name, m: p.m, sec: opt === "shortest" ? linkCost(p.l, p.m, "recommend") : p.sec, wait: wait(p, i), pts: p.pts }));
  return { pts, m: Math.round(m), sec: Math.round(sec), guides: guidesOf(parts, g), roads: roadsOf(parts), gaps, toll, parts: legs };
}

/** 이어지는 같은 이름 길을 묶은 구간 [{name, m, sec, pts}] (앱 DriveRoad 와 같은 꼴) */
function roadsOf(parts) {
  const out = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.name === p.l.name) { last.m += p.m; last.sec += p.sec; last.pts.push(...p.pts.slice(1)); }
    else out.push({ name: p.l.name, m: p.m, sec: p.sec, pts: p.pts.slice() });
  }
  return out.map((r) => ({ ...r, m: Math.round(r.m), sec: Math.round(r.sec) }));
}

/** 안내 문구 (앱 TurnKind 가 읽는 말: 좌회전·우회전·N시 방향·유턴·고속도로 입구·출구) */
export function turnText(t, fromHighway, toHighway) {
  if (!fromHighway && toHighway) return "고속도로 입구";
  if (fromHighway && !toHighway) return "고속도로 출구";
  if (Math.abs(t) > 150) return "유턴";
  if (t <= -60) return "좌회전";
  if (t >= 60) return "우회전";
  if (t <= -25) return "10시 방향";
  if (t >= 25) return "2시 방향";
  return null;
}

/** 회전 안내 [{type, guidance, name, dist(앞 안내부터 m), lat, lng}] — 처음은 출발(100), 끝은 도착(101) */
function guidesOf(parts, g) {
  const out = [{ type: 100, guidance: "출발", name: parts[0]?.l.name || "", dist: 0, lat: parts[0].pts[0][0], lng: parts[0].pts[0][1] }];
  let acc = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    acc += i ? 0 : p.m;
    if (i === 0) continue;
    const q = parts[i - 1], l = q.l, m = p.l;
    const choices = (g.out.get(l.b) || []).filter((j) => g.links[j].b !== l.a).length;
    const hw = (x) => x.rank <= 2 && !x.ramp;
    const t = turnAngle(q.pts[q.pts.length - 2] || q.pts[0], q.pts[q.pts.length - 1], p.pts[0], p.pts[1] || p.pts[0]);
    // 갈림길, 고속도로 드나듦, 유턴, 또는 갈림길이 아니어도 이름이 바뀌며 크게 꺾는 곳
    const text = choices >= 2 || hw(l) !== hw(m) || Math.abs(t) > 150 || (l.name !== m.name && Math.abs(t) >= 60) ? turnText(t, hw(l) || (l.ramp && l.rank <= 2), hw(m)) : null;
    if (text) {
      const pt = p.pts[0];
      out.push({ type: /좌/.test(text) ? 1 : /우/.test(text) ? 2 : /유턴/.test(text) ? 6 : 0, guidance: (m.name ? m.name + " 방면으로 " : "") + text, name: m.name, dist: Math.round(acc), lat: pt[0], lng: pt[1] });
      acc = 0;
    }
    acc += p.m;
  }
  const end = parts[parts.length - 1].pts;
  out.push({ type: 101, guidance: "도착", name: "", dist: Math.round(acc), lat: end[end.length - 1][0], lng: end[end.length - 1][1] });
  return out;
}

let lost = 0;              // 인터넷이 끊기거나 서버 오류로 못 받은 칸 수
const cache = new Map();   // "층/ty_tx" → Promise<조각>
function loadTile(layer, ty, tx, base) {
  const key = `${layer}/${ty}_${tx}`;
  if (!cache.has(key)) {
    cache.set(key, fetch(`${base}data/car/${key}.bin`).then((r) => { if (r.status >= 500) throw new Error("HTTP " + r.status); return r.ok ? r.arrayBuffer() : null; })
      .then((buf) => (buf ? decodeTile(buf) : decodeTile(new ArrayBuffer(0))))
      .catch(() => { cache.delete(key); lost++; return decodeTile(new ArrayBuffer(0)); }));
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

const PLAIN_MAX_M = 50000, PLAIN_MPS = 30 / 3.6;
/**
 * a, b [위도, 경도] → { pts, m, sec, guides, roads, gaps } 또는 null (멀거나 길을 못 찾음). 도로망을 못 받아 못 찾은 것이면 오류.
 * 표준노드링크에 도로가 없는 곳(울릉도를 뺀 섬·일부 시골길)은 국토지리정보원 도로중심선으로 (plain: 일방통행·회전 금지를 모름, 시속 30km 로 어림)
 */
export async function findDrive(a, b, opt = "recommend", base = "", rest = undefined) {
  if (dist(a, b) > MAX_M) return null;
  const before = lost;
  const tiles = await Promise.all(tilesFor(a, b).map(([l, ty, tx]) => loadTile(l, ty, tx, base)));
  const g = buildGraph(tiles);
  const r = g.links.length ? route(g, a, b, opt, rest) : null;
  if (r) return r;
  if (lost > before) throw new Error("도로망을 받지 못함");
  return dist(a, b) <= PLAIN_MAX_M ? plainDrive(await findRide(a, b, "car", base)) : null;
}
/** 도로중심선 길(walkroute.js) → 자동차 경로 꼴 */
export function plainDrive(r) {
  if (!r) return null;
  const p = r.pts[0], q = r.pts[r.pts.length - 1], sec = Math.round(r.m / PLAIN_MPS);
  return { pts: r.pts, m: r.m, sec, gaps: r.gaps, toll: false, plain: true, roads: [{ name: "", m: r.m, sec, pts: r.pts }],
    guides: [{ type: 100, guidance: "출발", name: "", dist: 0, lat: p[0], lng: p[1] }, { type: 101, guidance: "도착", name: "", dist: r.m, lat: q[0], lng: q[1] }] };
}
