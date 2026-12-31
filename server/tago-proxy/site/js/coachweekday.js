// 고속·시외버스 평일 기준 시간표 (국가교통DB 대중교통 GTFS 2025년 3월 평일, pipeline/build_coach_weekday.py 가 만듦)
// 국토교통부 API 가 0편일 때(시외는 당일만, 고속은 3일만 주고, 전주시외 출발편 등은 빠져 있음)만 씀.
//   V  202503
//   M  터미널ID  정류장번호,…
//   T  노선 이름  정류장번호@출발분@도착분;…
//   S  정류장번호  위도,경도  R        (중간에 서는 정류장, R 은 고속도로 휴게소)
//   L  터미널ID  터미널ID,…           (이 표보다 나중에 생긴 노선: 시각은 국토교통부 API 에만 있고 여기엔 이어진다는 것만. 양쪽 방향)

export const WEEKDAY_SOURCE = "국가교통DB 2025년 3월 평일";
/** 평일 기준표를 보여 줄 때 목록 위 안내. day: 보는 날의 요일(1 월 … 7 일·공휴일), later: 오늘이 아닌 날, suburb: 시외, failed: 국토교통부 시간표를 못 받음 */
export function weekdayNote({ day = 1, later = false, suburb = false, failed = false } = {}) {
  const why = failed ? "국토교통부 시간표를 받지 못해" : later && suburb ? "시외버스는 당일 시간표만 공개돼서" : later ? "국토교통부 시간표에서 이 날 편을 찾지 못해" : "국토교통부 시간표에 오늘 편이 없어";
  return `${why} ${WEEKDAY_SOURCE} 시간표를 보여 드려요. 오래된 자료라 지금은 없어지거나 바뀐 편이 있을 수 있어요. ` +
    (day > 5 ? `이 날은 ${day === 6 ? "토요일" : "일요일·공휴일"}이라 평일과 더 많이 다를 수 있어요. ` : "") + "타기 전에 터미널에 꼭 확인하세요.";
}

/**
 * 국토교통부에도 평일 기준표에도 편이 없을 때의 말: "버스가 없어요"라고 하지 않음.
 * ahead: 며칠 뒤인지, suburb: 시외. 국토교통부는 시외는 당일만, 고속은 3일 안팎만 줌 (앱 CoachWeekday.emptyNote 와 같음)
 */
export const emptyNote = (dep, arr, ahead, suburb) => (ahead > (suburb ? 0 : 3)
  ? `${dep} → ${arr} 이 날 시간표는 아직 공개되지 않았어요. 터미널에 확인하세요.`
  : `${dep} → ${arr} 공개된 시간표에서 버스를 찾지 못했어요. 터미널에 확인하세요.`);

export function parseWeekday(text) {
  const term = new Map(), trips = [], spots = new Map(), links = new Map();
  let version = "";
  for (const line of String(text).split(/\r?\n/)) {
    const f = line.split("\t");
    if (f[0] === "V") version = f[1] || "";
    else if (f[0] === "M" && f.length >= 3) term.set(f[1], new Set(f[2].split(",").map(Number)));
    else if (f[0] === "S" && f.length >= 3) { const [lat, lng] = f[2].split(",").map(Number); spots.set(+f[1], { lat, lng, rest: f[3] === "R" }); }
    else if (f[0] === "L" && f.length >= 3) for (const b of f[2].split(",")) for (const [x, y] of [[f[1], b], [b, f[1]]]) (links.get(x) || links.set(x, new Set()).get(x)).add(y);
    else if (f[0] === "T" && f.length >= 3) trips.push({ name: f[1], legs: f[2] });
  }
  return { version, term, trips, spots, links };
}

/** 출발 → 도착 버스가 사이에 서는 곳 [{lat, lng, rest}] 차례로. 편마다 다르면 가장 많은 편이 서는 차례 (전주→센트럴시티는 호남제일문을 거침, 사용자 보고 2026-12-27) */
export function weekdayVias(db, depIds, arrIds) {
  const set = (ids) => new Set(ids.flatMap((id) => [...(db.term.get(id) || [])]));
  const A = set(depIds), B = set(arrIds), count = new Map();
  if (!A.size || !B.size || !db.spots?.size) return [];
  for (const t of db.trips) {
    const s = t.legs.split(";").map((x) => parseInt(x, 10)), i = s.findIndex((n) => A.has(n));
    const j = i < 0 ? -1 : s.findIndex((n, k) => k > i && B.has(n));
    if (j < 0) continue;
    const k = s.slice(i + 1, j).join();
    count.set(k, (count.get(k) || 0) + 1);
  }
  let best = "", most = 0;
  for (const [k, n] of count) if (n > most) { most = n; best = k; }
  return best ? best.split(",").map((n) => db.spots.get(+n)).filter(Boolean) : [];
}

/** 이 터미널(묶인 번호들)에 서는 편이 표에 하나도 없는지. 국토교통부에도 0편이면 다니는지 알 수 없는 곳이라 "버스가 없어요"라고 하지 않음 (김포·송도·동두천 등, 2026-12-27) */
export function noTimetable(db, ids) {
  if (ids.some((id) => db.links?.has(id))) return false;
  const set = new Set(ids.flatMap((id) => [...(db.term.get(id) || [])]));
  return !set.size || !db.trips.some((t) => t.legs.split(";").some((x) => set.has(parseInt(x, 10))));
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

/**
 * 터미널 표 줄들 → 같은 이름·같은 시·도는 하나로 묶은 목록 [{id(첫 코드), ids, name, region, lat, lng}].
 * 국토교통부 고속버스는 한 터미널이 노선마다 다른 코드를 써서(전주 NAEK600~604, 센트럴시티 NAEK020·021) 고르는 목록에 같은 이름이 5개씩 보였고,
 * 엉뚱한 코드를 고르면 0편이라 요금·도착 시각이 없는 평일 기준표로 넘어갔음 (사용자 보고 2026-12-10: 센트럴시티→전주는 NAEK021→NAEK602 에만 110편)
 */
export function groupTerminals(rows) {
  const by = new Map(), out = [];
  for (const x of rows) {
    const k = x.name + "|" + x.region + "|" + (x.id || "").slice(0, 4);   // 고속(NAEK)과 시외는 섞지 않음
    const g = by.get(k);
    if (g) { if (!g.ids.includes(x.id)) g.ids.push(x.id); continue; }
    const n = { ...x, ids: [x.id] };
    by.set(k, n);
    out.push(n);
  }
  return out;
}
/** 묶인 터미널 코드들 (예전에 저장한 최근 조회처럼 ids 가 없으면 그 코드가 든 묶음, 없으면 그 코드 하나) */
export function idsOf(x, groups = []) {
  if (x && Array.isArray(x.ids) && x.ids.length) return x.ids;
  const g = groups.find((v) => v.ids.includes(x.id));
  return g ? g.ids : [x.id];
}
/** 출발·도착 코드 조합 (너무 많으면 앞에서부터 max 개) */
export function codePairs(depIds, arrIds, max = 30) {
  const out = [];
  for (const d of depIds) for (const a of arrIds) if (d !== a && out.length < max) out.push([d, a]);
  return out;
}
/** 국토교통부에 물을 수 있는 번호인지. NAG… 는 국토교통부 터미널 목록에 없는 정류소라 평일 기준표에만 있음 (pipeline/build_coach_stops.py) */
export const inTago = (id) => !String(id).startsWith("NAG");
/** 조합마다 받은 편들을 합침: 같은 출발 시각·등급은 하나 (요금·도착 시각이 있는 것을 남김), 출발 시각 차례 */
export function mergeTrips(lists) {
  const by = new Map();
  for (const x of lists.flat()) {
    const k = x.depMin + "|" + x.grade, have = by.get(k);
    if (!have || (have.fare == null && x.fare != null) || (have.arrMin == null && x.arrMin != null)) by.set(k, x);
  }
  return [...by.values()].sort((a, b) => a.depMin - b.depMin);
}

/**
 * 고른 터미널과 이어지는 터미널 코드들 (평일 기준표의 노선으로): forward 면 [ids] 에서 타고 갈 수 있는 곳, 아니면 [ids] 로 올 수 있는 곳.
 * 고른 터미널이 표에 없으면 null (거르지 않음). 사용자 요청 2026-12-10: 출발을 고르면 거기서 못 가는 도착은 안 보이게, 거꾸로도
 */
export function reachable(db, ids, forward = true) {
  const mine = new Set(), linked = ids.flatMap((id) => [...(db.links?.get(id) || [])]);
  for (const id of ids) for (const s of db.term.get(id) || []) mine.add(s);
  if (!mine.size) return linked.length ? new Set(linked) : null;
  if (!db.legs) db.legs = db.trips.map((t) => t.legs.split(";").map((x) => +x.split("@")[0]));
  if (!db.stopTerms) {
    db.stopTerms = new Map();
    for (const [id, stops] of db.term) for (const s of stops) (db.stopTerms.get(s) || db.stopTerms.set(s, []).get(s)).push(id);
  }
  const stops = new Set();
  for (const legs of db.legs) {
    if (forward) {
      const i = legs.findIndex((s) => mine.has(s));
      if (i >= 0) for (let k = i + 1; k < legs.length; k++) stops.add(legs[k]);
    } else {
      let j = -1;
      for (let k = legs.length - 1; k >= 0; k--) if (mine.has(legs[k])) { j = k; break; }
      for (let k = 0; k < j; k++) stops.add(legs[k]);
    }
  }
  const out = new Set(linked);
  for (const s of stops) for (const id of db.stopTerms.get(s) || []) out.add(id);
  for (const id of ids) out.delete(id);
  return out;
}
