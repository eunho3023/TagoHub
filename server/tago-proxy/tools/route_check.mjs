// 전국 대중교통 길찾기 점검 (2026-12-21 사용자 "전국 경로 정확도 점검도 해줘").
// 웹이 쓰는 길찾기(site/js/transitroute.js)를 배포된 자료(data/transit/*.json)로 그대로 돌려,
// 시도마다 대표 구간(시청·역·터미널) + 시·군마다 하나씩(route_cases.json, make_route_cases.py 가 고름, 2026-12-21)에서
// 경로가 나오는지, 걸리는 시간·거리·갈아타기가 말이 되는지 본다. --main-only 면 손으로 고른 36개만.
// 정답 시간표가 없으니 "말이 안 되는 것"을 잡는다: 경로 없음, 걷기보다 느림, 너무 빠름, 크게 돌아감, 갈아타기 과다.
//
//   node tools/route_check.mjs [--base https://tabolkka.pages.dev/] [--at 2026-12-16T10:00+09:00] [--json out.json]
// 끝 코드: 문제(FAIL)가 있으면 1 (주의 WARN 은 0). GitHub Actions 에서는 결과 표를 실행 Summary 에 씀.

import { findTransit, meters, DETOUR, WALK_MPS } from "../site/js/transitroute.js";
import { readFileSync } from "node:fs";

/** 시·군마다 자동으로 고른 구간 (tools/make_route_cases.py → route_cases.json, 시청·군청 → 2~15km 떨어진 큰 정류장) */
export function townCases() {
  try { return JSON.parse(readFileSync(new URL("./route_cases.json", import.meta.url), "utf-8")); } catch { return []; }
}

// [시도, 이름, 출발 [위도, 경도], 도착 [위도, 경도]]
export const CASES = [
  ["서울", "서울시청 → 강남역", [37.5663, 126.9779], [37.4979, 127.0276]],
  ["서울", "서울역 → 노원역", [37.5547, 126.9707], [37.6551, 127.0613]],
  ["부산", "부산시청 → 부산역", [35.1798, 129.0750], [35.1151, 129.0414]],
  ["부산", "서면 → 해운대해수욕장", [35.1578, 129.0592], [35.1587, 129.1604]],
  ["대구", "동대구역 → 대구시청", [35.8793, 128.6286], [35.8714, 128.6014]],
  ["대구", "반월당 → 대구대공원(수성못)", [35.8655, 128.5934], [35.8282, 128.6177]],
  ["인천", "인천시청 → 부평역", [37.4563, 126.7052], [37.4895, 126.7245]],
  ["인천", "인천터미널 → 송도 센트럴파크", [37.4426, 126.7010], [37.3925, 126.6390]],
  ["광주", "광주시청 → 광주송정역", [35.1601, 126.8514], [35.1379, 126.7930]],
  ["광주", "광주종합버스터미널 → 전남대", [35.1605, 126.8790], [35.1760, 126.9100]],
  ["대전", "대전시청 → 대전역", [36.3504, 127.3845], [36.3324, 127.4342]],
  ["대전", "유성온천역 → 대전복합터미널", [36.3537, 127.3417], [36.3500, 127.4378]],
  ["울산", "울산시청 → 태화강역", [35.5384, 129.3114], [35.5385, 129.3540]],
  ["울산", "울산시외버스터미널 → 울산대학교", [35.5366, 129.3381], [35.5436, 129.2560]],
  ["세종", "세종시청 → 오송역", [36.4800, 127.2890], [36.6203, 127.3270]],
  ["세종", "정부세종청사 → 조치원역", [36.5040, 127.2650], [36.6011, 127.2960]],
  ["경기", "수원역 → 경기도청(광교)", [37.2657, 127.0000], [37.2886, 127.0530]],
  ["경기", "의정부역 → 고양시청", [37.7386, 127.0458], [37.6584, 126.8320]],
  ["경기", "수원역 → 서울역 (광역)", [37.2657, 127.0000], [37.5547, 126.9707]],
  ["강원", "춘천역 → 춘천시청", [37.8847, 127.7167], [37.8813, 127.7299]],
  ["강원", "원주시청 → 원주터미널", [37.3422, 127.9202], [37.3426, 127.9341]],
  ["충북", "청주시청 → 청주시외버스터미널", [36.6424, 127.4890], [36.6264, 127.4318]],
  ["충북", "충주시청 → 충주터미널", [36.9910, 127.9259], [36.9795, 127.9277]],
  ["충남", "천안아산역 → 천안터미널", [36.7945, 127.1045], [36.8196, 127.1564]],
  ["충남", "아산시청 → 온양온천역", [36.7898, 127.0021], [36.7805, 127.0036]],
  ["전북", "전주역 → 전주시청", [35.8500, 127.1617], [35.8242, 127.1480]],
  ["전북", "군산시청 → 군산터미널", [35.9676, 126.7366], [35.9871, 126.7112]],
  ["전남", "목포역 → 전남도청(남악)", [34.7911, 126.3866], [34.8161, 126.4629]],
  ["전남", "순천역 → 순천시청", [34.9454, 127.5034], [34.9507, 127.4872]],
  ["전남", "곡성터미널 → 옥과터미널 (군내)", [35.2789, 127.2942], [35.2764, 127.1364]],
  ["경북", "포항시청 → 포항역", [36.0190, 129.3435], [36.0716, 129.3416]],
  ["경북", "구미역 → 구미시청", [36.1281, 128.3308], [36.1196, 128.3443]],
  ["경남", "창원시청 → 마산역", [35.2280, 128.6811], [35.2364, 128.5807]],
  ["경남", "김해시청 → 김해국제공항", [35.2285, 128.8894], [35.1731, 128.9469]],
  ["제주", "제주시청 → 제주국제공항", [33.4996, 126.5312], [33.5070, 126.4929]],
  ["제주", "제주시청 → 서귀포시청", [33.4996, 126.5312], [33.2541, 126.5600]],
];

// 판정 기준
export const LIMITS = {
  slowerThanWalk: 1.5, // 앱의 걷기 어림(직선 × 1.25 ÷ 시속 4km)보다 1.5배 넘게 느리면 FAIL (2km 넘는 구간만), 그냥 느리면 WARN
  maxKmh: 70,         // 시내·시외버스로 직선 시속 70km 넘게는 말이 안 됨 → FAIL
  detour: 3,          // 탄 거리(걷기 포함)가 직선거리의 3배 넘으면 WARN
  transfers: 3,       // 갈아타기 3번 넘으면 WARN
  walkM: 600,         // 갈아타며 걷는 한 구간이 600m 넘으면 WARN
};

/** 주의(WARN)도 이 비율을 넘으면 실패로 봐서 메일이 오게 (평소 170구간에 2개, 2026-12-22) */
export const WARN_MAX_PCT = 6;
export const tooManyWarns = (warns, all) => warns * 100 > all * WARN_MAX_PCT;

/** 경로 결과 하나 → {level: OK|WARN|FAIL, notes, …요약} */
export function judge(from, to, res, L = LIMITS) {
  const km = meters(from[0], from[1], to[0], to[1]) / 1000;
  if (!res || res.status !== "OK" || !res.routes?.length) {
    return { level: "FAIL", km, notes: [`경로 없음 (${res?.status || "응답 없음"})`] };
  }
  const r = res.routes[0], min = r.totalTime / 60, kmh = km / (r.totalTime / 3600);
  const notes = [];
  let level = "OK";
  const bad = (lv, msg) => { notes.push(msg); if (lv === "FAIL" || level === "OK") level = lv; };
  const walkMin = (km * 1000 * DETOUR) / WALK_MPS / 60;
  if (km >= 2 && min > walkMin * L.slowerThanWalk) bad("FAIL", `걷기(약 ${Math.round(walkMin)}분)보다 훨씬 느림`);
  else if (min > walkMin) bad("WARN", `걷기(약 ${Math.round(walkMin)}분)가 더 빠름`);
  if (kmh > L.maxKmh) bad("FAIL", `너무 빠름 (직선 시속 ${kmh.toFixed(0)}km)`);
  if (r.totalDistance > km * 1000 * L.detour) bad("WARN", `크게 돌아감 (직선의 ${(r.totalDistance / km / 1000).toFixed(1)}배)`);
  if (r.transfers > L.transfers) bad("WARN", `갈아타기 ${r.transfers}번`);
  const longWalk = r.steps.filter((s) => s.type === "WALKING" && s.distance > L.walkM);
  if (longWalk.length) bad("WARN", `갈아타며 ${Math.max(...longWalk.map((s) => s.distance))}m 걷기`);
  const rides = r.steps.filter((s) => s.type !== "WALKING").map((s) => s.vehicles[0]).join(" → ");
  return { level, km, min, kmh, transfers: r.transfers, rides, notes };
}

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : def;
}

export async function main() {
  const base = arg("--base", "https://tabolkka.pages.dev/");
  // 기본: 다음 평일 오전 10시(한국 시간) — 첫차 전·막차 뒤로 빠지는 노선 없이 보게
  const at = arg("--at", null);
  let nowMs;
  if (at) nowMs = Date.parse(at);
  else {
    const d = new Date(Date.now() + 9 * 3600e3);
    do d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()));
    nowMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 1, 0);   // 10:00 KST
  }
  const out = [];
  const all = process.argv.includes("--main-only") ? CASES : [...CASES, ...townCases()];
  for (const [sido, name, from, to] of all) {
    let res;
    try {
      res = await findTransit({ lat: from[0], lng: from[1] }, { lat: to[0], lng: to[1] }, base, nowMs);
    } catch (e) {
      res = { status: "ERROR " + (e.message || e) };
    }
    out.push({ sido, name, ...judge(from, to, res) });
  }
  const fails = out.filter((x) => x.level === "FAIL"), warns = out.filter((x) => x.level === "WARN");
  const mark = { OK: "✅", WARN: "⚠️", FAIL: "❌" };
  const lines = [
    "## 전국 대중교통 길찾기 점검",
    "",
    `기준 시각 ${new Date(nowMs + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} (한국), 자료 ${base}`,
    "",
    `구간 ${out.length}개: 정상 ${out.length - fails.length - warns.length}, 주의 ${warns.length}, 문제 ${fails.length}`,
    "",
    "| | 시도 | 구간 | 직선 | 걸림 | 갈아타기 | 탈것 | 비고 |",
    "|---|---|---|---|---|---|---|---|",
    ...out.map((x) => `| ${mark[x.level]} | ${x.sido} | ${x.name} | ${x.km.toFixed(1)}km | ${x.min != null ? Math.round(x.min) + "분" : "-"} | ${x.transfers ?? "-"} | ${x.rides || "-"} | ${x.notes.join(", ")} |`),
  ];
  const text = lines.join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import("node:fs");
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
  }
  const json = arg("--json", null);
  if (json) (await import("node:fs")).writeFileSync(json, JSON.stringify({ at: nowMs, results: out }, null, 1));
  if (tooManyWarns(warns.length, out.length)) { console.log(`\n주의가 ${warns.length}개로 너무 많음 (한도 ${WARN_MAX_PCT}%) → 실패로 알림`); return 1; }
  return fails.length ? 1 : 0;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/route_check.mjs")) {
  main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
