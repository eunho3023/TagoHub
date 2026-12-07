// 지하철 열차 자리 (화면 없음: subway.js 노선 화면이 쓰고, 테스트도 불러옴)
// 서울 실시간 열차 위치(realtimePosition) 한 행 → 노선 모양(data/files/subway_lines.json) 위 자리

/** 열차 상태 (realtimePosition trainSttus) */
export const TRAIN_STATUS = { 0: "진입", 1: "도착", 2: "출발", 3: "전역 출발" };
/** 역 이름 맞추기 (subway.js stationNorm·앱 StationName.norm 과 같음): 괄호·빈칸 빼고, 3글자 넘는 'OO역' 은 '역' 뺌 */
const norm = (s) => { const t = String(s || "").replace(/\(.*?\)/g, "").replace(/ /g, "").trim(); return t.length >= 3 && t.endsWith("역") ? t.slice(0, -1) : t; };

/** 노선 이음 → 역마다 이웃 역 목록 */
/** 서울 실시간 API 역 이름 ↔ 노선 자료(한국철도공단) 이름이 다른 곳 (2026-11 19개 노선 실제 응답으로 찾음) */
const ALIASES = { 지제: "평택지제", 뚝섬유원지: "자양", 세종왕릉: "세종대왕릉" };
/** API 역·행선지 이름 → 노선 자료 이름: "성수종착"·"신도림지선"·"응암순환(상선)" → 성수·신도림·응암 */
const apiName = (s, dest = false) => {
  const raw = String(s || "").trim();
  const n = norm(dest ? raw.replace(/행$/, "") : raw).replace(/(종착|지선|순환)$/, "");   // '행'은 행선지에서만 (역 이름 '지행')
  return ALIASES[n] || n;
};

export function adjacency(line) {
  const adj = line.stations.map(() => []);
  for (const [i, j] of line.edges) { adj[i].push(j); adj[j].push(i); }
  return adj;
}
/** [from] 역에서 모든 역까지 몇 역 (이어지지 않으면 Infinity) */
function hops(adj, from) {
  const d = adj.map(() => Infinity), q = [from];
  d[from] = 0;
  while (q.length) { const i = q.shift(); for (const j of adj[i]) if (d[j] === Infinity) { d[j] = d[i] + 1; q.push(j); } }
  return d;
}
/**
 * 열차 한 대(realtimePosition 행)를 지도 위 자리로. 서울 API 는 지금 역·상태·행선지만 주므로
 * 행선지 쪽 이웃이 다음 역, 반대쪽 이웃이 앞 역: 도착은 그 역, 출발은 다음 역 쪽 30%, 진입은 앞 역에서 70%, 전역 출발은 앞 역에서 30%.
 * 노선에서 역을 못 찾으면 null → {lat, lng, at(가까운 역), dest, status, express, last, no, upDown}
 */
/** polyline 5자리 → [[위도, 경도]] (pipeline/build_subway_lines.py encode) */
export function decodePath(str) {
  const out = [];
  let i = 0, la = 0, ln = 0;
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let r = 0, sh = 0, b;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32 && i < str.length);
      const v = r & 1 ? ~(r >> 1) : r >> 1;
      if (k) ln += v; else la += v;
    }
    out.push([la / 1e5, ln / 1e5]);
  }
  return out;
}

/** 역 i → 역 j 선로 모양 (subway_lines.json paths, 없으면 두 역 직선) */
export function edgePath(line, i, j) {
  const P = (k) => [line.stations[k][1], line.stations[k][2]];
  const e = line.edges.findIndex(([a, b]) => (a === i && b === j) || (a === j && b === i));
  // 대구·대전·광주·김해 노선(railtrains.js metroLine)은 풀어 둔 모양 [[위도, 경도]…] 을 줌
  const t = e >= 0 && line.tracks ? line.tracks[e] : null;
  if (t) return line.edges[e][0] === i ? t : [...t].reverse();
  const s = e >= 0 && line.paths ? line.paths[e] : "";
  if (!s) return [P(i), P(j)];
  if (!line._dec) line._dec = [];
  const pts = line._dec[e] || (line._dec[e] = decodePath(s));
  return line.edges[e][0] === i ? pts : [...pts].reverse();
}

/** 선 위 [k] (0~1) 비율 지점 */
export function alongPath(pts, k) {
  const m = (a, b) => Math.hypot((b[0] - a[0]) * 110540, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
  const seg = pts.slice(1).map((p, t) => m(pts[t], p));
  let want = seg.reduce((x, y) => x + y, 0) * k;
  for (let t = 0; t < seg.length; t++) {
    if (want <= seg[t] || t === seg.length - 1) {
      const f = seg[t] ? Math.min(1, want / seg[t]) : 0;
      return [pts[t][0] + (pts[t + 1][0] - pts[t][0]) * f, pts[t][1] + (pts[t + 1][1] - pts[t][1]) * f];
    }
    want -= seg[t];
  }
  return pts[0];
}

/** 역 사이 평균 빠르기 (m/초, 약 40km/h): 받은 자리에서 흐른 시간만큼 앞으로 그릴 때 */
const TRAIN_MPS = 11;
/**
 * 받은 지 [sec] 초 지난 열차 [t](placeTrain 결과)를 달리는 방향으로 옮긴 자리 {lat, lng}. 서울 API 는 역 단위 상태만 주고
 * 다시 묻는 사이(10~30초) 점이 멈춰 있어서, 역 사이를 달리는 중이면 선로를 따라 앞으로 (다음 역 바로 앞까지만: 다음에 받으면 맞춰짐).
 * 역에 서 있으면 그대로
 */
/**
 * [t] 를 가는 쪽 오른쪽으로 [m] 미터 비킨 자리 [위도, 경도] (가는 쪽을 모르면 그대로).
 * 상·하행이 같은 역·같은 선로에 있을 때 점이 겹치지 않게 (사용자 제보 2026-12-08: 지하철이 겹침)
 */
export function sideOf(t, m) {
  if (!t.way || !(m > 0)) return [t.lat, t.lng];
  const [[a0, b0], [a1, b1]] = t.way, c = Math.cos((t.lat * Math.PI) / 180);
  const e = (b1 - b0) * 111320 * c, n = (a1 - a0) * 110540, len = Math.hypot(e, n);
  if (!len) return [t.lat, t.lng];
  // 오른쪽 = (n, -e) 방향 (동, 북)
  return [t.lat + ((-e / len) * m) / 110540, t.lng + ((n / len) * m) / (111320 * c)];
}

export function advanceTrain(line, t, sec) {
  if (!t || !t.seg || !(sec > 0)) return t;
  const [a, b, f0] = t.seg, pts = edgePath(line, a, b);
  let len = 0;
  for (let k = 1; k < pts.length; k++) len += Math.hypot((pts[k][0] - pts[k - 1][0]) * 110540, (pts[k][1] - pts[k - 1][1]) * 111320 * Math.cos((pts[k][0] * Math.PI) / 180));
  const f = Math.max(f0, Math.min(t.status === 0 ? 0.97 : 0.9, f0 + (sec * TRAIN_MPS) / Math.max(1, len)));
  const xy = alongPath(pts, f);
  return { ...t, lat: xy[0], lng: xy[1], f };
}

/**
 * 새로 받은 열차 [t] 가 지난번 그린 자리 [shown](advanceTrain 결과)와 같은 역 사이인데 더 뒤면 지난번 자리부터 (뒤로 튀지 않게).
 * 서울 API 는 'A 출발'과 '다음 역 B 전역 출발'을 둘 다 A→B 30% 로 주어서, 앞으로 그려 둔 점이 다시 받을 때 뒤로 돌아가곤 함
 */
export function carryOver(shown, t) {
  if (!shown || !shown.seg || !t || !t.seg || shown.no !== t.no) return t;
  const [a, b] = shown.seg;
  if (t.seg[0] !== a || t.seg[1] !== b || !(shown.f > t.seg[2])) return t;
  return { ...t, seg: [a, b, shown.f] };
}

/**
 * 역 [at] 에서 행선지 [dest] 까지 지나는 역 차례 [at, …, dest] (가장 적은 역으로). 서울 API 는 출발역·정차역을 주지 않아서
 * 열차 카드에 "앞으로 갈 역"으로 보여 줌. 못 가면 [at]
 */
export function routeAhead(adj, at, dest) {
  if (dest == null || at == null || dest === at || !adj[at] || !adj[dest]) return [at];
  const d = hops(adj, dest);
  if (d[at] === Infinity) return [at];
  const out = [at];
  for (let i = at; i !== dest;) { i = adj[i].find((j) => d[j] === d[i] - 1); out.push(i); }
  return out;
}

export function placeTrain(line, adj, r) {
  const idx = new Map(line.stations.map((s, i) => [s[0], i]));
  const at = idx.get(apiName(r.statnNm));
  if (at == null) return null;
  // 행선지: 2호선은 "성수종착"·"신도림종착"처럼 옴 → "성수"
  const destName = apiName(r.statnTnm, true);
  const dest = idx.get(destName);
  const status = parseInt(r.trainSttus, 10);
  let next = null, prev = null;
  if (dest != null && dest !== at) {
    const d = hops(adj, dest);
    next = adj[at].find((j) => d[j] < d[at]) ?? null;
    prev = adj[at].find((j) => d[j] > d[at]) ?? null;
  }
  const P = (i) => [line.stations[i][1], line.stations[i][2]];
  // 두 역 사이는 선로 모양을 따라 (없으면 직선)
  // seg: 달리는 중인 역 사이 [앞 역, 다음 역, 비율] (advanceTrain 이 받은 뒤 흐른 시간만큼 앞으로 옮김)
  const seg = status === 2 && next != null ? [at, next, 0.3]
    : status === 0 && prev != null ? [prev, at, 0.7]
    : status === 3 && prev != null ? [prev, at, 0.3]
    : null;
  const xy = seg ? alongPath(edgePath(line, seg[0], seg[1]), seg[2]) : P(at);
  // 가는 쪽 (앞 역 → 다음 역): 지도에서 상·하행을 진행 방향 오른쪽으로 조금 비켜 그려 같은 역에 선 두 열차가 겹치지 않게
  const from = seg ? seg[0] : prev ?? at, to = seg ? seg[1] : next ?? at;
  const way = from !== to ? [P(from), P(to)] : null;
  return { lat: xy[0], lng: xy[1], at, seg, way, destIdx: dest, dest: dest != null ? line.stations[dest][0] : destName || null, status,
    express: r.directAt === "1", last: r.lstcarAt === "1", no: String(r.trainNo || ""), upDown: String(r.updnLine || "") };
}

