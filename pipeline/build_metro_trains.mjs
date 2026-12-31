#!/usr/bin/env node
/**
 * 실시간 위치 API 가 없는 도시철도(대구·대전·광주·부산김해경전철)의 열차별 시각표를 앱 파일
 * app/src/main/assets/metro_trains.tsv 로 만든다. 앱은 이것으로 지도에 열차의 "시간표상 위치"를 그린다.
 *
 * KRIC 도시철도 역별 시각표(trainUseInfo/subwayTimetable)를 노선의 모든 역 × 평일·토·휴일로 받아
 * 열차번호별로 묶는다. 부산교통공사(1~4호선)는 KRIC 에 시각표가 없어서("데이터가 없습니다") 빠진다.
 *
 *   node pipeline/build_metro_trains.mjs            # 받은 응답은 pipeline/cache/kric_trains 에 저장 (다시 돌리면 저장한 것 씀)
 *   node pipeline/build_metro_trains.mjs --refresh  # 모두 새로 받음
 *
 * 호출: 역 수 × 3 (약 470번). 키: KRIC_SUBWAY_KEY (환경변수 또는 local.properties, 앱과 같은 키)
 *
 * 파일 형식 (탭으로 나눔):
 *   P  운영기관코드  노선코드  노선이름  역코드  역이름  위도  경도
 *   T  운영기관코드  노선코드  요일(8 평일·7 토·9 휴일)  열차번호  정차 목록
 *      정차 하나 = 역코드@도착@출발 (운행일 0시부터 초를 36진수로, 새벽 4시 전은 +24시간). 시각순, 세미콜론으로 나눔
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ASSETS = path.join(ROOT, "app", "src", "main", "assets");
const OUT = path.join(ASSETS, "metro_trains.tsv");
const CACHE = path.join(process.env.TAGO_CACHE_DIR || path.join(ROOT, "pipeline", "cache"), "kric_trains");
const BASE = "https://openapi.kric.go.kr/openapi/trainUseInfo/subwayTimetable";
const DAYS = ["8", "7", "9"];
/** 운영기관코드 → subway_stations.tsv 의 운영기관 이름 */
const OPERATORS = { DG: "대구교통공사", DJ: "대전교통공사", GJ: "광주교통공사", BG: "부산김해경전철" };
const SERVICE_START_SEC = 4 * 3600;
const refresh = process.argv.includes("--refresh");

function key() {
  let v = (process.env.KRIC_SUBWAY_KEY || "").trim();
  if (!v) {
    const lp = fs.readFileSync(path.join(ROOT, "local.properties"), "utf8").split(/\r?\n/);
    v = (lp.find((l) => l.startsWith("KRIC_SUBWAY_KEY=")) || "").slice("KRIC_SUBWAY_KEY=".length).trim();
  }
  if (!v) { console.error("KRIC_SUBWAY_KEY 가 없습니다"); process.exit(1); }
  return v.includes("%") ? v : encodeURIComponent(v);
}

const norm = (name) => {
  const s = name.replace(/\(.*?\)/g, "").replace(/ /g, "");
  return s.endsWith("역") && s.length > 2 ? s.slice(0, -1) : s;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchRows(k, op, line, day, stn) {
  const file = path.join(CACHE, `${op}_${line}_${day}_${stn}.json`);
  if (!refresh && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const q = new URLSearchParams({ format: "json", railOprIsttCd: op, dayCd: day, lnCd: line, stinCd: stn });
  const url = `${BASE}?serviceKey=${k}&${q}`;
  for (const wait of [0, 2000, 6000, 15000]) {
    await sleep(wait);
    try {
      const r = await fetch(url, { headers: { "User-Agent": "TagoHub-pipeline" }, signal: AbortSignal.timeout(30000) });
      const j = await r.json();
      const code = j?.header?.resultCode;
      if (code === "00" || code === "03") {   // 03 = 데이터 없음 (그 요일 운행 없음)
        const rows = j.body || [];
        fs.mkdirSync(CACHE, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(rows));
        return rows;
      }
    } catch { /* 다시 */ }
  }
  console.error(`  못 받음: ${op} ${line} ${day} ${stn}`);
  return null;
}

function sec(hhmmss) {
  if (!hhmmss || !/^\d{6}$/.test(hhmmss)) return null;
  const s = +hhmmss.slice(0, 2) * 3600 + +hhmmss.slice(2, 4) * 60 + +hhmmss.slice(4);
  return s < SERVICE_START_SEC ? s + 86400 : s;
}

async function main() {
  const k = key();
  const codes = fs.readFileSync(path.join(ASSETS, "kric_subway_station_codes.tsv"), "utf8").split(/\r?\n/).slice(1)
    .map((l) => l.split("\t")).filter((p) => p.length >= 6 && OPERATORS[p[0]]);
  const coords = new Map();
  for (const l of fs.readFileSync(path.join(ASSETS, "subway_stations.tsv"), "utf8").split(/\r?\n/).slice(1)) {
    const p = l.split("\t");
    if (p.length < 6) continue;
    for (const nm of p[1].split("|")) {
      for (const lk of [`${p[5]}|${p[2]}|${norm(nm)}`, `${p[5]}||${norm(nm)}`]) if (!coords.has(lk)) coords.set(lk, [p[3], p[4]]);
    }
  }
  const where = (op, lineName, name) => coords.get(`${OPERATORS[op]}|${lineName}|${norm(name)}`) || coords.get(`${OPERATORS[op]}||${norm(name)}`);

  const jobs = codes.flatMap((c) => DAYS.map((d) => [c, d]));
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < jobs.length) {
      const i = next++;
      const [c, d] = jobs[i];
      results[i] = await fetchRows(k, c[0], c[2], d, c[4]);
    }
  }));

  const out = [];
  const missing = [];
  const pos = new Map();   // "운영기관:노선:역코드" → [위도, 경도]
  for (const c of codes) {
    const ll = where(c[0], c[3], c[5]);
    if (!ll) { missing.push(`${c[0]} ${c[3]} ${c[5]}`); continue; }
    pos.set(`${c[0]}:${c[2]}:${c[4]}`, [+ll[0], +ll[1]]);
  }
  const trains = new Map();
  jobs.forEach(([c, day], i) => {
    for (const r of results[i] || []) {
      const a = sec(r.arvTm), d = sec(r.dptTm);
      if ((a == null && d == null) || !r.trnNo) continue;
      const id = [c[0], c[2], day, r.trnNo].join("\t");
      if (!trains.has(id)) trains.set(id, new Map());
      trains.get(id).set(c[4], [a ?? d, d ?? a]);
    }
  });
  // 좌표가 엉뚱한 역 고치기: 역 좌표 파일(subway_stations.tsv)에 다른 곳 좌표가 들어간 역이 있음
  // (대구 1호선 현충로가 40km 떨어진 35.50,128.35). 노선에서 가장 많은 역을 지나는 열차의 정차 차례로 앞뒤 역을 보고,
  // 앞뒤 역 둘 다와 OUTLIER_M 넘게 떨어졌는데 앞뒤 역끼리는 가까우면 앞뒤 역 가운데로 둔다
  const OUTLIER_M = 5000;
  const meters = (a, b) => Math.hypot((b[0] - a[0]) * 110540, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
  const longest = new Map();
  for (const [id, st] of trains) {
    const [op, line] = id.split("\t");
    const k = `${op}:${line}`;
    if (!longest.has(k) || st.size > longest.get(k).size) longest.set(k, st);
  }
  for (const [k, st] of longest) {
    const seq = [...st].sort((x, y) => x[1][1] - y[1][1]).map(([s]) => `${k}:${s}`).filter((s) => pos.has(s));
    for (let i = 1; i + 1 < seq.length; i++) {
      const a = pos.get(seq[i - 1]), m = pos.get(seq[i]), b = pos.get(seq[i + 1]);
      if (meters(a, m) > OUTLIER_M && meters(m, b) > OUTLIER_M && meters(a, b) < OUTLIER_M) {
        const fixed = [+((a[0] + b[0]) / 2).toFixed(6), +((a[1] + b[1]) / 2).toFixed(6)];
        console.error(`좌표 고침: ${seq[i]} ${m} → 앞뒤 역 가운데 ${fixed}`);
        pos.set(seq[i], fixed);
      }
    }
  }
  // 시간표를 받은 날 (화면에 "○○년 ○월에 받은 시간표"): 저장해 둔 응답의 날짜
  for (const op of new Set(codes.map((c) => c[0]))) {
    const at = fs.readdirSync(CACHE).filter((f) => f.startsWith(op + "_")).map((f) => fs.statSync(path.join(CACHE, f)).mtimeMs);
    if (at.length) out.push(`V\t${op}\t${new Date(Math.min(...at) + 9 * 3600000).toISOString().slice(0, 10).replaceAll("-", "")}`);
  }
  for (const c of codes) {
    const ll = pos.get(`${c[0]}:${c[2]}:${c[4]}`);
    if (ll) out.push(["P", c[0], c[2], c[3], c[4], c[5], ll[0], ll[1]].join("\t"));
  }
  let n = 0;
  for (const id of [...trains.keys()].sort()) {
    const seq = [...trains.get(id)].sort((x, y) => x[1][1] - y[1][1]);
    if (seq.length < 2) continue;
    out.push(`T\t${id}\t${seq.map(([s, [a, d]]) => `${s}@${a.toString(36)}@${d.toString(36)}`).join(";")}`);
    n++;
  }
  fs.writeFileSync(OUT, out.join("\n") + "\n");
  console.log(`역 ${codes.length - missing.length}개, 열차 ${n}편 → ${OUT} (${Math.round(fs.statSync(OUT).size / 1024)}KB)`);
  if (missing.length) console.error("좌표 없는 역:", missing.join(", "));
}

main();
