// 전국 자동차·도보·자전거 길찾기, 장소 검색, 지하철 시간표, 자료 나이 점검 (2026-12-30, 대중교통은 route_check.mjs).
// 배포된 자료를 웹 화면과 같은 코드로 읽어, 시도마다 대표 구간에서 길이 나오고 거리·빠르기가 말이 되는지 봄.
//
//   node tools/web_check.mjs [--base https://tabolkka.pages.dev/]
// 끝 코드: 문제(FAIL)가 있으면 1. GitHub Actions 에서는 결과를 실행 Summary 에도 씀 (.github/workflows/route-check.yml)
import { findRide, MAX_M } from "../site/js/walkroute.js";
import { findDrive } from "../site/js/carroute.js";
import { meters } from "../site/js/transitroute.js";
import { CASES } from "./route_check.mjs";

/** 수단마다 [직선의 몇 배까지, 가장 느린 시속, 가장 빠른 시속] */
export const LIMITS = { car: [3, 8, 110], walk: [2.5, 2.5, 6], bicycle: [2.5, 6, 25] };
/** 자료를 매주 새로 만드므로 이보다 오래되면 갱신이 멈춘 것 */
export const MAX_DAYS = 10;
/** 시간표가 꼭 있어야 하는 도시철도 (metro_trains.tsv 운영기관) */
export const METROS = { BS: "부산", DG: "대구", DJ: "대전", GJ: "광주" };
/** 시도마다 이름으로 찾아야 하는 곳과 그 자리 [위도, 경도] */
export const PLACES = [["서울역", 37.5547, 126.9707], ["해운대해수욕장", 35.1587, 129.1604], ["동대구역", 35.8793, 128.6286], ["부평역", 37.4895, 126.7245], ["광주송정역", 35.1379, 126.793],
  ["대전역", 36.3324, 127.4342], ["태화강역", 35.5385, 129.354], ["수원역", 37.2657, 127], ["춘천역", 37.8847, 127.7167], ["전주역", 35.85, 127.1617], ["포항역", 36.0716, 129.3416], ["제주국제공항", 33.507, 126.4929]];

/** 길 하나 {sec, m} 이 말이 되는지 → 문제 글 (괜찮으면 null) */
export function judgeWay(mode, straight, r, L = LIMITS[mode]) {
  if (!r || !(r.m > 0) || !(r.sec > 0)) return "길을 찾지 못함";
  const kmh = r.m / r.sec * 3.6;
  if (r.m > straight * L[0] + 500) return `크게 돌아감 (직선 ${(straight / 1000).toFixed(1)}km, 길 ${(r.m / 1000).toFixed(1)}km)`;
  if (r.m < straight * 0.9) return `직선보다 짧음 (직선 ${Math.round(straight)}m, 길 ${Math.round(r.m)}m)`;
  if (kmh < L[1] || kmh > L[2]) return `빠르기가 이상함 (시속 ${kmh.toFixed(1)}km)`;
  return null;
}
/** 자료 버전 "202612272139" → 며칠 지났는지 (읽지 못하면 null) */
export function ageDays(version, now) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)?(\d\d)?/.exec(version || "");
  return m ? (now - Date.UTC(+m[1], m[2] - 1, +m[3], (m[4] || 0) - 9, m[5] || 0)) / 86400e3 : null;
}
/** metro_trains.tsv → 운영기관마다 평일 열차 수 */
export function metroCounts(tsv) {
  const n = {};
  for (const l of tsv.split("\n")) { const f = l.split("\t"); if (f[0] === "T" && f[3] === "8") n[f[1]] = (n[f[1]] || 0) + 1; }
  return n;
}

async function main() {
  const i = process.argv.indexOf("--base"), base = i > 0 ? process.argv[i + 1] : "https://tabolkka.pages.dev/";
  const bad = [], count = {};
  const check = (what, msg) => { count[what] = (count[what] || 0) + 1; if (msg) bad.push(`${what}: ${msg}`); };
  const get = async (p, kind = "text") => { const r = await fetch(base + p, { headers: { "X-TagoHub-Check": "1" } }); if (!r.ok) throw new Error("HTTP " + r.status); return r[kind](); };
  const tried = async (what, f) => { try { check(what, await f()); } catch (e) { check(what, String(e.message || e)); } };

  await tried("자료 나이", async () => {
    const d = ageDays((await get("data/manifest.json", "json")).dbVersion, Date.now());
    return d == null ? "버전을 읽지 못함" : d > MAX_DAYS ? `${Math.floor(d)}일 지남 (매주 새로 만들어야 함)` : null;
  });
  await tried("도시철도 시간표", async () => {
    const n = metroCounts(await get("data/files/metro_trains.tsv")), none = Object.keys(METROS).filter((k) => !(n[k] > 100));
    return none.length ? none.map((k) => METROS[k]).join(", ") + " 열차가 없음" : null;
  });
  for (const [name, lat, lng] of PLACES) await tried("장소 검색", async () => {
    const t = await get("w/pub/place?q=" + encodeURIComponent(name)), rows = JSON.parse(t), list = Array.isArray(rows) ? rows : rows.places || rows.items || rows.list || [];
    return list.slice(0, 5).some((p) => meters(+(p.lat ?? p.y), +(p.lng ?? p.x), lat, lng) < 1500) ? null : `${name}: 앞 5곳에 없음 (${list.length}곳)`;
  });
  // 수단 셋을 함께 (받는 것을 기다리는 시간이 대부분)
  await Promise.all([["car", "자동차"], ["bicycle", "자전거"], ["walk", "도보"]].map(async ([mode, label]) => { for (const [, name, a, b] of CASES) {
    const m = meters(...a, ...b);
    if (mode !== "car" && m > MAX_M[mode]) continue;
    await tried(label, async () => { const x = judgeWay(mode, m, mode === "car" ? await findDrive(a, b, "recommend", base) : await findRide(a, b, mode, base)); return x && `${name} ${x}`; });
  } }));
  const text = ["## 자동차·도보·자전거·검색·자료 점검", "", ...Object.entries(count).map(([k, n]) => `- ${k} ${n}건`), "", bad.length ? `문제 ${bad.length}건` : "문제 없음", ...bad.map((x) => "- ❌ " + x)].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) (await import("node:fs")).appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
  process.exitCode = bad.length ? 1 : 0;
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/web_check.mjs")) await main();
