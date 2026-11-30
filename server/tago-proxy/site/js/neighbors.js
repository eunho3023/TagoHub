// 지하철 역의 이전 역 · 다음 역 계산 (화면 없이, subway.js 역 화면과 시험이 같이 씀)
const PAREN = /\(.*?\)/g;
const stationNorm = (s) => { const t = s.replace(PAREN, "").replace(/ /g, "").trim(); return t.length >= 3 && t.endsWith("역") ? t.slice(0, -1) : t; };
const lineNorm = (s) => s.replace(/ /g, "").replace(/선$/, "");
export const NEIGHBOR_GAP_M = 5000;
/** 철도공단 역 코드 표 + 역 좌표 표 → [{op, line, code, name, lat, lng}] */
export function parseKric(a, b) {
  const pos = new Map();   // "역코드|노선" → [{name, lat, lng}]
  b.split("\n").slice(1).map((l) => l.split("\t")).filter((f) => f.length >= 5).forEach((f) => {
    const k = f[0] + "|" + lineNorm(f[2]);
    if (!pos.has(k)) pos.set(k, []);
    pos.get(k).push({ name: stationNorm(f[1]), lat: +f[3], lng: +f[4] });
  });
  return a.split("\n").slice(1).map((l) => l.split("\t")).filter((f) => f.length >= 6).map((f) => {
    const name = f[5].trim(), cand = pos.get(f[4] + "|" + lineNorm(f[3])) || [];
    const p = cand.find((c) => c.name === stationNorm(name)) || cand.find((c) => c.name.slice(0, 2) === stationNorm(name).slice(0, 2)) || (cand.length === 1 ? cand[0] : null);
    return { op: f[0], line: lineNorm(f[3]), code: f[4], name, lat: p ? p.lat : null, lng: p ? p.lng : null };
  });
}
const gapM = (a, b) => (a.lat == null || b.lat == null ? 0 : Math.hypot((b.lat - a.lat) * 111000, (b.lng - a.lng) * 111000 * Math.cos((a.lat * Math.PI) / 180)));
const codeKey = (c) => { const m = /^(\D*)(\d*)(.*)$/.exec(c); return [m[1], m[2] ? +m[2] : -1, m[3]]; };
/** 철도공단 표에서 [s] 역의 앞뒤 역 이름 {prev, next} (모르면 null) */
export function kricNeighbors(rows, s) {
  const op = s.id.slice(3, 5), rest = s.id.slice(5), ln = lineNorm(s.line || "");
  const mine = rows.filter((r) => r.op === op && (!ln || r.line === ln));
  const cur = mine.filter((r) => rest.endsWith(r.code)).sort((a, b) => b.code.length - a.code.length)[0] ||
    mine.find((r) => stationNorm(r.name) === stationNorm(s.name));
  if (!cur) return null;
  const group = mine.filter((r) => r.line === cur.line).sort((a, b) => {
    const x = codeKey(a.code), y = codeKey(b.code);
    return x[0].localeCompare(y[0]) || x[1] - y[1] || x[2].localeCompare(y[2]);
  });
  const i = group.indexOf(cur), key = codeKey(cur.code)[0];
  const near = (r) => r && codeKey(r.code)[0] === key && stationNorm(r.name) !== stationNorm(cur.name) && gapM(cur, r) <= NEIGHBOR_GAP_M ? r : null;
  let prev = near(group[i - 1]), next = near(group[i + 1]);
  // 끊긴 쪽: 같은 노선에서 가장 가까운 역 (지선의 갈라지는 곳, 번호가 뒤에 붙은 연장 구간)
  if ((!prev || !next) && cur.lat != null) {
    const used = new Set([cur, prev, next].filter(Boolean).map((r) => stationNorm(r.name)));
    const best = group.filter((r) => r.lat != null && !used.has(stationNorm(r.name)) && gapM(cur, r) <= NEIGHBOR_GAP_M).sort((a, b) => gapM(cur, a) - gapM(cur, b))[0];
    if (best) { if (!prev) prev = best; else next = best; }
  }
  // 괄호 속 부역명은 빼고 (부전(부산시민공원.송상현광장) → 부전): 띠에 보이고 역 찾기에도 씀
  const short = (r) => (r ? r.name.replace(PAREN, "").trim() : null);
  return prev || next ? { prev: short(prev), next: short(next) } : null;
}
/** 수도권 노선 자료(subway_lines.json 한 노선)에서 앞뒤 역 이름 {prev, next} */
export function lineNeighbors(L, name) {
  const i = L.stations.findIndex((x) => stationNorm(x[0]) === stationNorm(name));
  if (i < 0) return null;
  const nb = L.edges.flatMap(([a, b]) => (a === i ? [b] : b === i ? [a] : []));
  const lo = nb.filter((j) => j < i).sort((a, b) => b - a)[0], hi = nb.filter((j) => j > i).sort((a, b) => a - b)[0];
  // 순환선 끝 (2호선 마지막 역 ↔ 첫 역): 한쪽만 있으면 남은 이웃을 다른 쪽에
  const rest = nb.filter((j) => j !== lo && j !== hi);
  const prev = lo ?? (hi != null ? rest[0] : undefined), next = hi ?? (lo != null ? rest[0] : undefined);
  return prev != null || next != null ? { prev: prev != null ? L.stations[prev][0].replace(PAREN, "").trim() : null, next: next != null ? L.stations[next][0].replace(PAREN, "").trim() : null } : null;
}
