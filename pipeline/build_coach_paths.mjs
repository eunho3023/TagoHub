// 고속·시외버스 정류장 사이 길 모양 → app/src/main/assets/coach_paths.tsv (웹은 data/files 로 그대로)
// 달리는 버스를 노선을 고르지 않아도 지도에 모두 그리려고 (사용자 요청 2026-12-27 "기차처럼 모든버스 다 표시해줘").
// 미리 만들어 두면 화면은 서버에 묻지 않고 시간표만으로 자리를 셈함 (site/js/coachall.js, 앱 data/CoachAll.kt).
//
//   node pipeline/build_coach_paths.mjs            (작업자 여럿이 나눠 함, 몇 분)
//
// - 정류장과 편: coach_weekday.tsv (build_coach_weekday.py). 정류장번호가 바뀌므로 그 파일을 다시 만들면 이것도 다시.
// - 길: 우리 길찾기(site/js/carroute.js)와 도로 자료(pipeline/cache/car, build_car_tiles.py)를 그대로 씀.
// - 결과 줄: 떠나는 번호-닿는 번호 <탭> 길 모양(polyline 5자리). 길을 못 찾은 구간(섬 등)은 넣지 않고, 화면은 곧은 선으로 감.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const A = path.join(ROOT, "app/src/main/assets"), JS = "../server/tago-proxy/site/js/";
/** 이 안에서 점을 줄임 (m) */
const TOL_M = 40;
/** 찻길이 직선보다 이만큼 길면 자리가 잘못된 것으로 봄 (site/js/coachpos.js FAR_X·FAR_M 과 같게) */
const FAR_X = 2.2, FAR_M = 3000;

/** 점 줄이기 (Douglas-Peucker) */
export function simplify(pts, tol = TOL_M) {
  const kx = 111320 * Math.cos((pts[0][0] * Math.PI) / 180), ky = 110540, keep = new Uint8Array(pts.length), todo = [[0, pts.length - 1]];
  keep[0] = keep[pts.length - 1] = 1;
  while (todo.length) {
    const [i, j] = todo.pop(), dx = (pts[j][1] - pts[i][1]) * kx, dy = (pts[j][0] - pts[i][0]) * ky, l2 = dx * dx + dy * dy;
    let far = tol, at = -1;
    for (let k = i + 1; k < j; k++) {
      const x = (pts[k][1] - pts[i][1]) * kx, y = (pts[k][0] - pts[i][0]) * ky, t = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0;
      const d = Math.hypot(x - dx * t, y - dy * t);
      if (d > far) { far = d; at = k; }
    }
    if (at > 0) { keep[at] = 1; todo.push([i, at], [at, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}
/** polyline 5자리 (site/js/trainpos.js decodePath 로 풂) */
export function encode(pts) {
  let out = "", la = 0, ln = 0;
  const put = (v) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const p of pts) { const a = Math.round(p[0] * 1e5), b = Math.round(p[1] * 1e5); put(a - la); put(b - ln); la = a; ln = b; }
  return out;
}

if (!isMainThread && workerData?.legs) {
  globalThis.fetch = async (u) => {
    const f = path.join(ROOT, "pipeline/cache", String(u).replace(/^.*data\//, ""));
    return fs.existsSync(f) ? { ok: true, status: 200, arrayBuffer: async () => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } } : { ok: false, status: 404 };
  };
  const { findDrive } = await import(JS + "carroute.js"), { dist } = await import(JS + "walkroute.js");
  for (const [k, a, b, ra, rb] of workerData.legs) {
    let r = null, why = "";
    const far = dist(a, b), ok = (x) => x && x.pts.length > 1 && x.m <= far * FAR_X + FAR_M;
    const ask = async (p, q) => { try { return await findDrive(p, q, "recommend", "", [ra, rb]); } catch (e) { why = e.message; return null; } };
    r = await ask(a, b);
    // 정류장 자리가 이어지지 않은 길(역 앞 광장·공사 중인 길)에 붙어 못 찾은 곳: 양 끝을 조금씩 옮겨 봄.
    // 곧은 선으로 두면 인천→서산 버스가 바다 위로 감
    if (!ok(r) && far > 1500) {
      const near = (p) => [0.0025, 0.006].flatMap((d) => [[d, 0], [-d, 0], [0, d], [0, -d]].map(([y, x]) => [p[0] + y, p[1] + x]));
      let best = r;
      for (const [p, q] of [...near(a).map((p) => [p, b]), ...near(b).map((q) => [a, q]), ...near(a).flatMap((p) => near(b).slice(0, 4).map((q) => [p, q]))]) {
        const x = await ask(p, q);
        if (x && (!best || x.m < best.m)) best = x;
        if (ok(best)) break;
      }
      r = best;
    }
    // 먼 구간은 많이 돌아도 곧은 선보다 나음 (거제 장목→부산)
    if (r && r.pts.length > 1 && (ok(r) || (far > 20000 && r.m < far * 3))) parentPort.postMessage([k, encode(simplify(r.pts)), r.m]);
    else parentPort.postMessage([k, null, r ? `멀리 돎 ${(r.m / 1000).toFixed(1)}km / 직선 ${(dist(a, b) / 1000).toFixed(1)}km` : why || "길 없음"]);
  }
  process.exit(0);
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const spots = new Map(), legs = new Map();
  for (const line of fs.readFileSync(path.join(A, "coach_weekday.tsv"), "utf8").split(/\r?\n/)) {
    const f = line.split("\t");
    if (f[0] === "S") spots.set(+f[1], { p: f[2].split(",").map(Number), rest: f[3] === "R", name: f[4] });
    if (f[0] !== "T") continue;
    const s = f[2].split(";").map((x) => parseInt(x, 10));
    for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1]) legs.set(`${s[i - 1]}-${s[i]}`, [s[i - 1], s[i]]);
  }
  // 가까운 곳에서 떠나는 구간끼리 모아야 도로 조각을 다시 풀지 않음
  const all = [...legs].map(([k, [a, b]]) => [k, spots.get(a).p, spots.get(b).p, spots.get(a).rest, spots.get(b).rest]).sort((x, y) => Math.round(x[1][0] * 2) - Math.round(y[1][0] * 2) || x[1][1] - y[1][1]);
  const N = Number(process.env.JOBS || 6), out = new Map(), bad = [], t0 = Date.now();
  // REDO=1  지난번 못 찾은 구간만 다시 (나머지는 그대로 둠)
  const again = process.env.REDO ? new Set(fs.readFileSync(path.join(ROOT, "pipeline/cache/coach_paths_rejected.txt"), "utf8").split("\n").map((l) => l.split("\t")[0])) : null;
  if (again) for (const l of fs.readFileSync(path.join(A, "coach_paths.tsv"), "utf8").split("\n")) { const [k, v] = l.split("\t"); if (v && legs.has(k) && !again.has(k)) out.set(k, v); }
  const had = out.size;
  const only = again ? all.filter((x) => again.has(x[0])) : process.env.LIMIT ? all.filter((_, i) => i % Math.ceil(all.length / +process.env.LIMIT) === 0) : all;
  await Promise.all(Array.from({ length: N }, (_, w) => new Promise((ok, no) => {
    const size = Math.ceil(only.length / N), part = only.slice(w * size, (w + 1) * size);
    if (!part.length) return ok();
    const job = new Worker(fileURLToPath(import.meta.url), { workerData: { legs: part } });
    let got = 0;
    job.on("message", ([k, enc, m]) => { got++; if (enc) out.set(k, enc); else bad.push(`${k}\t${k.split("-").map((n) => spots.get(+n).name).join(" → ")}\t${m}`); if ((out.size + bad.length) % 500 === 0) console.log(`${out.size + bad.length}/${only.length} ${Math.round((Date.now() - t0) / 1000)}초`); });
    job.on("error", no);
    job.on("exit", () => (got === part.length ? ok() : no(new Error(`작업자 ${w}: ${got}/${part.length} 만 끝남`))));
  })));
  const file = process.env.OUT || path.join(A, "coach_paths.tsv");
  fs.writeFileSync(file, [...out].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map((x) => x.join("\t")).join("\n") + "\n");
  fs.writeFileSync(path.join(ROOT, "pipeline/cache/coach_paths_rejected.txt"), bad.join("\n") + "\n");
  console.log(`구간 ${only.length + had}곳 중 ${out.size}곳 → ${file} (${(fs.statSync(file).size / 1024).toFixed(0)}KB), 못 찾음 ${bad.length}곳 → pipeline/cache/coach_paths_rejected.txt`);
}
