// 고속·시외버스 평일 기준 시간표 (국가교통DB 대중교통 GTFS 2025년 3월 평일, pipeline/build_coach_weekday.py 가 만듦)
// 국토교통부 API 가 0편일 때(시외는 당일만, 고속은 3일만 주고, 전주시외 출발편 등은 빠져 있음)만 씀.
//   V  202503
//   M  터미널ID  정류장번호,…
//   T  노선 이름  정류장번호@출발분@도착분;…

export const WEEKDAY_SOURCE = "국가교통DB 2025년 3월 평일";

export function parseWeekday(text) {
  const term = new Map(), trips = [];
  let version = "";
  for (const line of String(text).split(/\r?\n/)) {
    const f = line.split("\t");
    if (f[0] === "V") version = f[1] || "";
    else if (f[0] === "M" && f.length >= 3) term.set(f[1], new Set(f[2].split(",").map(Number)));
    else if (f[0] === "T" && f.length >= 3) trips.push({ name: f[1], legs: f[2] });
  }
  return { version, term, trips };
}

/** 출발 터미널에서 타서 도착 터미널에서 내리는 편 → [{ depMin, arrMin, route }] (0시 기준 분, 출발 순) */
export function weekdayTrips(db, depId, arrId) {
  const A = db.term.get(depId), B = db.term.get(arrId);
  if (!A || !B) return [];
  const out = [], seen = new Set();
  for (const t of db.trips) {
    const legs = t.legs.split(";").map((x) => x.split("@").map(Number));
    const i = legs.findIndex((l) => A.has(l[0]));
    if (i < 0) continue;
    const j = legs.findIndex((l, k) => k > i && B.has(l[0]));
    if (j < 0) continue;
    let d = legs[i][1], a = legs[j][2];
    if (d >= 1440) { d -= 1440; a -= 1440; }
    if (a < d) a = null;
    const key = d + "|" + a;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ depMin: d, arrMin: a, route: t.name });
  }
  return out.sort((x, y) => x.depMin - y.depMin || (x.arrMin ?? 1e9) - (y.arrMin ?? 1e9));
}
