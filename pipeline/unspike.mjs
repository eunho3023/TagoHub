// 선로 모양에서 "갔다가 같은 길로 되돌아오는" 부분 잘라 내기
// 선로 망에서 가장 짧은 길을 찾으면, 역을 반대쪽 선로(상·하행이 따로 그려진 곳)나 곁가지에 붙인 구간은
// 건넘선·갈림목까지 갔다가 되돌아옴. 열차 점이 그 길을 따라가서 앞으로 갔다 뒤로 갔다 했음
// (사용자 제보 2026-12-20 "기차나 지하철이 일자로 가면 되는데 왜 와리가리 하면서 움직여?":
//  대구→신동 860m, 경주→울산 1.1km, 강경→함열 650m 등 기차 구간 198곳, 수도권 지하철 30~130m 50곳).
// 뾰족하게(SPIKE_DEG 넘게) 꺾인 점이 있으면, 그 앞 점 중 되돌아오는 길이 BACK_M 안으로 지나가는 가장 앞 점을 찾아
// 그 사이를 건너뜀 (양 끝 점은 그대로: 앞뒤 구간과 같은 점에 서야 해서).
// 실행: node pipeline/unspike.mjs   (app/src/main/assets 의 rail_paths.tsv·metro_paths.tsv·subway_lines.json 을 고쳐 씀, 여러 번 돌려도 같음)
//       build_rail_paths.mjs·build_metro_paths.mjs 는 만들 때 이것을 씀, build_subway_lines.py 는 끝에 이것을 돌림
import fs from "node:fs";
import path from "node:path";

/** 이만큼(도) 넘게 꺾이면 되돌아가는 것으로 봄 */
export const SPIKE_DEG = 120;
/** 되돌아오는 길이 이 안(m)으로 지나가면 같은 곳으로 봄: 상·하행 선로·역 구내 선로 사이보다 넓게 */
export const BACK_M = 60;
/** 맨 앞(역) 점은 되돌아오는 길이 이 안(m)이면: 역을 지나쳤다 돌아오는 것은 언제나 틀림 (대구 2호선 0224→0225 390m) */
export const END_M = 200;

const xyOf = (pts) => {
  const c = Math.cos((pts[0][0] * Math.PI) / 180);
  return pts.map(([la, ln]) => [ln * 111320 * c, la * 110540]);
};

/** [[위도, 경도]…] → 되돌아오는 부분을 뺀 새 배열 (없으면 그대로). 끝 쪽에서 지나쳤다 돌아오는 곳도 잡게 거꾸로 한 번 더 */
export function unspike(pts, near = BACK_M) {
  const a = oneWay(pts, near), r = [...a].reverse(), b = oneWay(r, near);
  return a === pts && b === r ? pts : b.reverse();
}

function oneWay(pts, near) {
  let p = pts;
  for (let guard = 0; guard < 100 && p.length >= 3; guard++) {
    const P = xyOf(p), n = P.length;
    const s = [0];
    for (let k = 1; k < n; k++) s.push(s[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
    let cut = null;
    for (let i = 1; i + 1 < n && !cut; i++) {
      // 나가는 쪽은 [near] 넘게 떨어진 첫 점으로 (옆 선로로 건너는 짧은 마디를 사이에 두고 90도씩 두 번 꺾는 것도 되돌아감)
      let o = i + 1;
      while (o + 1 < n && Math.hypot(P[o][0] - P[i][0], P[o][1] - P[i][1]) < near) o++;
      const ax = P[i][0] - P[i - 1][0], ay = P[i][1] - P[i - 1][1], bx = P[o][0] - P[i][0], by = P[o][1] - P[i][1];
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (!la || !lb) continue;
      const deg = (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / la / lb))) * 180) / Math.PI;
      if (deg <= SPIKE_DEG) continue;
      for (let j = 0; j < i && !cut; j++) {
        const reach = j === 0 ? Math.max(near, END_M) : near;
        // 꺾인 뒤 길이 [j] 점에 처음으로 [near] 안에 드는 곳부터 다시 멀어질 때까지 중 가장 가까운 곳
        let best = null;
        for (let k = i; k + 1 < n; k++) {
          const dx = P[k + 1][0] - P[k][0], dy = P[k + 1][1] - P[k][1], L = dx * dx + dy * dy;
          const t = L ? Math.max(0, Math.min(1, ((P[j][0] - P[k][0]) * dx + (P[j][1] - P[k][1]) * dy) / L)) : 0;
          const d = Math.hypot(P[k][0] + dx * t - P[j][0], P[k][1] + dy * t - P[j][1]);
          if (d > reach) { if (best) break; continue; }
          if (!best || d < best.d) best = { d, k, t, back: s[k] + Math.sqrt(L) * t - s[i] };
        }
        if (!best) continue;
        const out = s[i] - s[j];
        // 간 만큼 돌아온 곳일 때만 (한참 돌아 우연히 가까워진 곳은 아님)
        if (best.back > 1 && best.back <= out * 1.5 + 2 * reach && out <= best.back * 1.5 + 2 * reach) {
          const { k, t } = best;
          cut = [j, [p[k][0] + (p[k + 1][0] - p[k][0]) * t, p[k][1] + (p[k + 1][1] - p[k][1]) * t], k];
        }
      }
    }
    if (!cut) return p;
    const [j, q, k] = cut, same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
    const next = [...p.slice(0, j + 1)];
    if (!same(q, next[next.length - 1]) && !same(q, p[k + 1])) next.push(q);
    p = next.concat(p.slice(k + 1));
  }
  return p;
}

// ── 자료 파일 고치기 ──
const f5 = (p) => p.map(([la, ln]) => la.toFixed(5) + "," + ln.toFixed(5)).join(";");
const parsePts = (s) => s.split(";").map((x) => x.split(",").map(Number));

/** polyline 5자리 (pipeline/build_subway_lines.py encode, site/js/trainpos.js decodePath 와 같음) */
function decode(str) {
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
function encode(pts) {
  let out = "", pla = 0, pln = 0;
  for (const [la, ln] of pts) {
    const a = Math.round(la * 1e5), b = Math.round(ln * 1e5);
    for (let v of [a - pla, b - pln]) {
      v = v < 0 ? ~(v << 1) : v << 1;
      while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
      out += String.fromCharCode(v + 63);
    }
    pla = a; pln = b;
  }
  return out;
}

/** tsv 줄마다 마지막 칸(점들)을 고침 → [새 글자, 고친 줄 수] */
export function fixTsv(text) {
  let fixed = 0;
  const lines = text.split("\n").map((l) => {
    const f = l.replace(/\r$/, "").split("\t");
    if (f.length < 3 || !f[f.length - 1].includes(";")) return l;
    const pts = parsePts(f[f.length - 1]), u = unspike(pts);
    if (u === pts) return l;
    fixed++;
    f[f.length - 1] = f5(u);
    return f.join("\t");
  });
  return [lines.join("\n"), fixed];
}

/** subway_lines.json 글자 → [새 글자, 고친 이음 수] */
export function fixSubway(text) {
  const j = JSON.parse(text);
  let fixed = 0;
  for (const l of Object.values(j)) {
    if (!Array.isArray(l.paths)) continue;
    l.paths = l.paths.map((s) => {
      if (!s) return s;
      const pts = decode(s), u = unspike(pts);
      if (u === pts) return s;
      fixed++;
      return encode(u);
    });
  }
  return [JSON.stringify(j), fixed];
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  const A = path.resolve(path.dirname(process.argv[1]), "../app/src/main/assets");
  const only = process.argv[2];
  for (const [name, fix] of [["rail_paths.tsv", fixTsv], ["metro_paths.tsv", fixTsv], ["subway_lines.json", fixSubway]]) {
    if (only && !name.startsWith(only)) continue;
    const file = path.join(A, name);
    if (!fs.existsSync(file)) continue;
    const [text, n] = fix(fs.readFileSync(file, "utf8"));
    if (n) fs.writeFileSync(file, text);
    console.log(`${name}: 되돌아오는 곳 고친 구간 ${n}곳`);
  }
}
