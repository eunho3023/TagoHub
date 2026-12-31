// 시간표로 그리는 열차 (화면 없음: topis.js 지도 레이어·subway.js 노선 화면이 쓰고, 테스트도 불러옴). 폰 앱 RailTrains·MetroTrains 와 같은 계산.
// 실시간이 아니다 (공개된 실시간 위치 API 가 없는 열차): 지연·임시 증편은 반영되지 않음.
//  - KTX·일반열차: data/files/train_timetable.tsv (열차별 종류·"역@분;…") + train_stations.tsv (역 좌표)
//    + rail_paths.tsv (역 사이 선로 모양: pipeline/build_rail_paths.mjs 가 타볼까 지도 그림의 철도 선을 따라 만듦)
//    SR 은 2026-09-01 한국철도공사에 합쳐져 수서발 열차도 KTX
//  - 부산·대구·대전·광주 지하철, 부산김해경전철, 양산선: data/files/metro_trains.tsv (부산 1~4호선과 양산선은 pipeline/build_busan_trains.py, 나머지는 pipeline/build_metro_trains.mjs, KRIC 역별 시각표를 열차별로 묶음)

import { scheduleIso } from "./holidays.js";

/**
 * 한국 시각: {iso: 요일(월 1 … 일 7), ymd: "20261231", sec: 0시부터 초(소수점 아래 밀리초까지), ms} (브라우저 시간대와 상관없이).
 * 초 아래를 버리면 열차 자리가 1초씩 끊겨 계산돼, 다시 그리는 순간이 초 안 어디냐에 따라 KTX 는 최대 80m쯤
 * 앞뒤로 어긋남 → 지도 점이 빨라졌다 느려졌다 떨었음 (사용자 제보 2026-12-20 "새로고침 했는데 아직도 떨림")
 */
export function clockKST(ms = Date.now()) {
  const d = new Date(ms + 9 * 3600 * 1000);
  const dow = d.getUTCDay();
  return { iso: dow === 0 ? 7 : dow, ymd: d.toISOString().slice(0, 10).replace(/-/g, ""), sec: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds() + d.getUTCMilliseconds() / 1000, ms };
}

const R = Math.PI / 180;
export function meters(a, b) {
  return Math.hypot((b[0] - a[0]) * 110540, (b[1] - a[1]) * 111320 * Math.cos(a[0] * R));
}
/** 북쪽 0도, 시계 방향 */
export function bearing(a, b) {
  const y = Math.sin((b[1] - a[1]) * R) * Math.cos(b[0] * R);
  const x = Math.cos(a[0] * R) * Math.sin(b[0] * R) - Math.sin(a[0] * R) * Math.cos(b[0] * R) * Math.cos((b[1] - a[1]) * R);
  return (Math.atan2(y, x) / R + 360) % 360;
}
/** 선 위 [k] (0~1) 비율 지점과 그 자리의 방향 */
export function along(pts, k) {
  const seg = pts.slice(1).map((p, t) => meters(pts[t], p));
  let want = seg.reduce((x, y) => x + y, 0) * Math.min(1, Math.max(0, k));
  for (let t = 0; t < seg.length; t++) {
    if (want <= seg[t] || t === seg.length - 1) {
      const f = seg[t] ? Math.min(1, want / seg[t]) : 0;
      return { at: [pts[t][0] + (pts[t + 1][0] - pts[t][0]) * f, pts[t][1] + (pts[t + 1][1] - pts[t][1]) * f], dir: bearing(pts[t], pts[t + 1]) };
    }
    want -= seg[t];
  }
  return { at: pts[0], dir: null };
}

// ── KTX·SRT·일반열차 ──

/** 역 이름 맞추기 (앱 TrainTable.norm 과 같음). 판교는 경기(경강선)·충남(장항선) 두 곳이라 괄호를 남김 */
export const trainNorm = (n) => {
  const t = n.replace(/\(.*?\)/g, "").replace(/\s+/g, "");
  return t === "여수엑스포" || t === "여수EXPO" ? "여수EXPO" : t === "평택지제" ? "지제" : t === "판교" && n.includes("(") ? n.replace(/\s+/g, "") : t;
};
/** SRT 역은 시간표에 "S수서"처럼 앞에 S */
export const trainDisplay = (n) => (n.length > 1 && n[0] === "S" && !/[A-Z]/.test(n[1]) ? n.slice(1) : n);
const WEEK = "월화수목금토일";
/** 운행요일 표기("실적평일"·"실적토"·"실적일"·"금토일" …)가 이 날에 다니는지 (앱 TrainTable.runsOn 과 같음).
 *  [day]: 요일(월 1 … 일 7) 또는 {iso, ymd}. "날짜20261231,20270101"(임시열차, pipeline/build_extra_trains.mjs)은 그 날짜에만, 날짜를 모르면 안 다니는 것으로 */
export function runsOn(remark, day) {
  const r = remark.replace(/^실적/, ""), iso = day?.iso ?? day;
  if (r.startsWith("날짜")) return !!day?.ymd && r.slice(2).split(",").includes(day.ymd);
  if (r === "평일") return iso < 6;
  if (r === "토") return iso === 6;
  if (r === "일") return iso === 7;
  return !!r && [...r].every((c) => WEEK.includes(c)) && r.includes(WEEK[iso - 1]);
}
/** 정해진 날짜에만 다니는 임시열차 줄인지 (앱 TrainTimetable.isExtra 와 같음) */
export const isExtra = (remark) => String(remark || "").replace(/^실적/, "").startsWith("날짜");
/** 그날([day] = {iso, ymd}) 임시로 다니는 열차 번호들. 같은 번호가 요일 시간표로도 그날 다니면 뺌 (앱 TrainTimetable.extraNos) */
export function extraNos(all, day) {
  const on = all.filter((x) => runsOn(x.remark, day)), plain = new Set(on.filter((x) => !isExtra(x.remark)).map((x) => x.no));
  return new Set(on.filter((x) => isExtra(x.remark) && !plain.has(x.no)).map((x) => x.no));
}
/** 하루 전 (runsOn 의 day 모양 그대로) */
export function dayBefore(day) {
  const iso = day?.iso ?? day, was = iso === 1 ? 7 : iso - 1;
  if (!day?.ymd) return was;
  const t = new Date(Date.UTC(+day.ymd.slice(0, 4), +day.ymd.slice(4, 6) - 1, +day.ymd.slice(6, 8) - 1));
  return { iso: was, ymd: t.toISOString().slice(0, 10).replace(/-/g, "") };
}
/** KTX 만 서는 역 (종류를 모를 때 KTX 로 봄) */
const KTX_STOPS = new Set(["광명", "천안아산", "오송", "김천구미", "신경주", "울산", "공주", "진부", "평창", "둔내", "횡성", "만종"]);
/** 거쳐 가는 길이 직선보다 이만큼 넘게 길면 직선 */
const DETOUR_MAX = 1.3;

/** rail_paths.tsv 글자 → Map("역A\t역B" → [[위도, 경도]…]) (A→B 차례) */
export function railTracks(text) {
  const out = new Map();
  for (const l of (text || "").split("\n")) {
    const f = l.replace(/\r$/, "").split("\t");
    if (f.length < 3) continue;
    const pts = f[2].split(";").map((p) => p.split(",").map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
    if (pts.length >= 2) out.set(f[0] + "\t" + f[1], pts);
  }
  return out;
}

/**
 * 열차 시간표·역 파일 글자 → 철도망. 정차역 사이는 선로 모양([pathsText], rail_paths.tsv)이 있으면 그 길로,
 * 없으면 모든 열차가 잇는 역(완행이 서는 역 포함)을 거쳐 가는 길로 그린다 (구간 길이 제곱이 가장 작은 길).
 */
export function railNet(timetableText, stationsText, pathsText = "") {
  const coords = new Map();
  for (const l of stationsText.split("\n")) {
    const f = l.replace(/\r$/, "").split("\t");
    const lat = parseFloat(f[3]), lng = parseFloat(f[4]);
    if (f.length >= 5 && Number.isFinite(lat) && Number.isFinite(lng)) coords.set(trainNorm(f[1]), [lat, lng]);
  }
  const runs = [];
  for (const l of timetableText.split("\n")) {
    const f = l.replace(/\r$/, "").split("\t");
    if (f.length < 4 || !f[0].trim()) continue;
    // 다섯째 칸: 역마다 도착 분 (pipeline/plan_train_times.mjs, 없으면 도착 = 출발)
    const arrs = (f[4] || "").split(";").map((x) => parseInt(x, 10));
    const raw = f[3].split(";").map((s, j) => { const i = s.lastIndexOf("@"); const m = parseInt(s.slice(i + 1), 10); return i > 0 && Number.isFinite(m) ? [s.slice(0, i).trim(), m, Number.isFinite(arrs[j]) && arrs[j] <= m ? arrs[j] : m] : null; }).filter(Boolean);
    const stops = raw.map(([n, m, a]) => [trainNorm(trainDisplay(n)), m, a]).filter(([k]) => coords.has(k));
    if (stops.length < 2) continue;
    const kind = f[1].trim() || (raw.some(([n]) => n !== trainDisplay(n)) ? "KTX" : raw.some(([n]) => KTX_STOPS.has(trainNorm(trainDisplay(n)))) ? "KTX" : "열차");
    runs.push({ no: f[0].trim(), kind, remark: f[2].trim(), stops, dest: trainDisplay(raw[raw.length - 1][0]) });
  }
  const graph = new Map();
  const link = (a, b, d) => { if (!graph.has(a)) graph.set(a, new Map()); graph.get(a).set(b, d); };
  for (const r of runs) for (let i = 0; i + 1 < r.stops.length; i++) {
    const a = r.stops[i][0], b = r.stops[i + 1][0];
    if (a === b) continue;
    const d = meters(coords.get(a), coords.get(b));
    link(a, b, d); link(b, a, d);
  }
  return { coords, runs, graph, hops: new Map(), tracks: railTracks(pathsText) };
}

/** 구간 길이 제곱의 합이 가장 작은 길 (짧은 구간 여럿 = 선로를 따라감). 못 가면 null */
function shortest(net, a, b) {
  const cost = new Map([[a, 0]]), prev = new Map(), done = new Set();
  // 역 수가 350개 남짓이라 단순한 방식으로 충분
  while (true) {
    let u = null, c = Infinity;
    for (const [k, v] of cost) if (!done.has(k) && v < c) { u = k; c = v; }
    if (u == null || u === b) break;
    done.add(u);
    for (const [v, d] of net.graph.get(u) || []) {
      const nc = c + (d / 1000) ** 2;
      if (nc < (cost.get(v) ?? Infinity)) { cost.set(v, nc); prev.set(v, u); }
    }
  }
  if (!cost.has(b)) return null;
  const path = [b];
  while (path[path.length - 1] !== a) path.push(prev.get(path[path.length - 1]));
  return path.reverse();
}

/** 이웃한 두 역 사이 선로 모양 (없으면 null). KTX 는 "KTX:역" 모양(고속선에 붙인 길)이 있으면 그것 */
function track(net, a, b, kind = "") {
  if (kind.startsWith("KTX") && (net.tracks?.has("KTX:" + a + "\tKTX:" + b) || net.tracks?.has("KTX:" + b + "\tKTX:" + a))) return track(net, "KTX:" + a, "KTX:" + b);
  const t = net.tracks?.get(a + "\t" + b);
  if (t) return t;
  const r = net.tracks?.get(b + "\t" + a);
  return r ? [...r].reverse() : null;
}

/** [a] → [b] 정차역 사이 길 [[위도, 경도]…] ([kind]: 열차 종류, KTX 는 고속선 모양을 먼저) */
export function hopPath(net, a, b, kind = "") {
  const k = kind.startsWith("KTX") ? "KTX" : "";
  const key = k + a + ">" + b;
  if (net.hops.has(key)) return net.hops.get(key);
  const straight = [net.coords.get(a), net.coords.get(b)];
  let out = track(net, a, b, k);
  if (!out) {
    out = straight;
    const via = shortest(net, a, b);
    if (via && via.length > 2) {
      let len = 0;
      for (let i = 0; i + 1 < via.length; i++) len += meters(net.coords.get(via[i]), net.coords.get(via[i + 1]));
      if (len <= meters(straight[0], straight[1]) * DETOUR_MAX) {
        // 거쳐 가는 역 사이도 선로 모양이 있으면 그 길로
        // 첫 점도 선로 모양의 첫 점 (역 좌표는 역 건물이라 선로 밖, 2026-12-08)
        out = [(track(net, via[0], via[1], k) || [net.coords.get(via[0])])[0]];
        for (let i = 0; i + 1 < via.length; i++) out.push(...(track(net, via[i], via[i + 1], k) || [null, net.coords.get(via[i + 1])]).slice(1));
      }
    }
  }
  net.hops.set(key, out);
  return out;
}

/** 운행일 [m] 분에 [r] 이 있는 곳. 정차역 [역, 출발분, 도착분]: 도착~출발 사이는 그 역에 서 있음 (stopped), 끝 역은 도착까지 */
function railAt(net, r, m) {
  const s = r.stops;
  if (m < s[0][1] || m >= s[s.length - 1][2]) return null;
  for (let i = 0; i + 1 < s.length; i++) {
    const [a, ta] = s[i], [b, , tb] = s[i + 1];
    // stops·next: 눌렀을 때 카드에 출발역 → 종착역과 정차역 목록 (next = 다음에 설 역 차례), nextMin = 다음 역 도착
    if (m >= ta && m < tb) {
      const { at, dir } = along(hopPath(net, a, b, r.kind), (m - ta) / Math.max(0.01, tb - ta));
      return { no: r.no, kind: r.kind, dest: r.dest, lat: at[0], lng: at[1], dir, next: b, nextMin: tb % 1440, sec: Math.round((tb - m) * 60), stops: s, nextIdx: i + 1, stopped: false, plan: r.plan || s, late: r.late || null, lateSrc: r.lateSrc || null, avgLate: r.avgLate || null, latePts: r.latePts || null, run: r };
    }
    // 다음 역에 서 있음 (도착 ~ 출발)
    if (i + 2 < s.length && m >= tb && m < s[i + 1][1]) {
      const { at, dir } = along(hopPath(net, b, s[i + 2][0], r.kind), 0);
      return { no: r.no, kind: r.kind, dest: r.dest, lat: at[0], lng: at[1], dir, next: b, nextMin: s[i + 1][1] % 1440, sec: Math.round((s[i + 1][1] - m) * 60), stops: s, nextIdx: i + 1, stopped: true, plan: r.plan || s, late: r.late || null, lateSrc: r.lateSrc || null, avgLate: r.avgLate || null, latePts: r.latePts || null, run: r };
    }
  }
  return null;
}

/**
 * 사람이 고친 기차 시간표 (edits.js trainFix, 관리자가 승인한 제안): {열차 번호: [[역, 도착|null, 출발|null], …]} 를 그 번호 열차 계획에 씌움.
 * 지연(withDelays)보다 먼저 불러야 함. 고친 열차 수를 돌려줌
 */
export function applyTrainFixes(net, fixes) {
  let n = 0;
  for (const r of (net && net.runs) || []) {
    const f = fixes && fixes[r.no];
    if (!Array.isArray(f)) continue;
    const stops = f.map(([nm, a, d]) => [trainNorm(trainDisplay(nm)), d ?? a, a ?? d]).filter(([k]) => net.coords.has(k));
    if (stops.length < 2) continue;
    r.stops = stops; r.plan = stops; r.dest = trainDisplay(f[f.length - 1][0]); r.fixed = true;
    n++;
  }
  return n;
}

/**
 * 평균 지연 파일을 부를 이름과 기록 기간 → { name: "최근 2주 평균", span: "12.17~12.30 운행 기록" | null }.
 * 파일이 멈춰 마지막 기록이 7일보다 오래됐으면 "최근 2주"라고 하지 않고 "12.3~12.16 평균". [today]: "20261231" (앱 RailTrains.avgLabel 과 같음)
 */
export function avgLabel(d, today) {
  const ok = (v) => /^\d{8}$/.test(String(v || "")), md = (v) => +String(v).slice(4, 6) + "." + +String(v).slice(6, 8);
  if (!d || !ok(d.from) || !ok(d.to)) return { name: "최근 2주 평균", span: null };
  const ms = (v) => Date.UTC(+String(v).slice(0, 4), +String(v).slice(4, 6) - 1, +String(v).slice(6, 8)), span = `${md(d.from)}~${md(d.to)}`;
  return (ms(today) - ms(d.to)) / 86400e3 > 7 ? { name: `${span} 평균`, span: null } : { name: "최근 2주 평균", span: `${span} 운행 기록` };
}

/**
 * 이미 지연까지 더해 둔 철도망에 고친 시간표([fixes], applyTrainFixes 와 같은 꼴)를 다시 씌움. 고친 것이 없어진 열차는 원래 시간표로 (길찾기는 철도망을 한 번 만들어 계속 씀).
 * 바뀌었으면 더해 둔 지연을 모두 지우고 true: 이어서 withDelays·setLates 를 다시 부름
 */
export function setTrainFixes(net, fixes) {
  const key = JSON.stringify(fixes || {});
  if (!net || key === (net.fixKey || "{}")) return false;
  for (const r of net.runs) {
    if (r.was) { r.stops = r.was.stops; r.dest = r.was.dest; delete r.was; delete r.fixed; } else r.stops = r.plan || r.stops;
    for (const k of ["plan", "avgLate", "late", "lateSrc", "latePts", "today", "mates", "pairs"]) delete r[k];
    if (fixes?.[r.no]) r.was = { stops: r.stops, dest: r.dest };
  }
  net.coupleDone = false;   // 시각이 바뀌면 붙어 가는 짝도 다시
  net.fixKey = key;
  applyTrainFixes(net, fixes);
  return true;
}

/** 계획 정차역에 역마다 늦은 분을 더함 (늦춘 뒤에도 도착 ≤ 출발, 앞 역 출발 ≤ 뒤 역 도착) */
function shifted(plan, late) {
  let prev = -Infinity;
  return plan.map(([n, dep, arr], i) => {
    const a = Math.max(arr + late[i], prev), dd = Math.max(dep + late[i], a);
    prev = dd;
    return [n, dd, a];
  });
}
/** r.late·r.lateSrc 대로 r.stops 를 계획(r.plan)에서 다시 계산 */
function applyLate(r) {
  r.stops = r.late && r.late.some((x) => x > 0) ? shifted(r.plan, r.late) : r.plan;
}

/**
 * 최근 2주 평균 지연(서버 /w/ov/train/delays, pipeline/build_train_delays.py: {trains: {번호: {역: 분}}})을 계획 시각에 더한다.
 * 실시간 지연이 아니라 평소 늦는 만큼 미루는 것. 기록이 없는 역은 앞 역의 지연을 이어 씀.
 * r.plan = 원래 계획 정차역, r.avgLate·r.late = 역마다 더한 분, r.lateSrc = "avg". 한 번만 더함 (다시 불러도 그대로).
 * 사용자가 오늘 지연을 직접 고친 열차(setTrainLate)는 그 값을 그대로 둠
 */
export function withDelays(net, delays) {
  const T = delays && delays.trains;
  if (!net || !T) return net;
  for (const r of net.runs) {
    const d = T[r.no];
    if (!d || r.avgLate) continue;
    let last = 0;
    r.plan = r.plan || r.stops;
    r.avgLate = r.plan.map(([n]) => (last = Number.isFinite(d[n]) ? Math.max(0, d[n]) : last));
    if (r.lateSrc === "user") continue;
    r.late = r.avgLate;
    r.lateSrc = "avg";
    applyLate(r);
  }
  syncCoupled(net);
  return net;
}
/**
 * 사용자가 고친 오늘 지연 (사용자 요청 2026-12-10 "지연이 없을 때도 있다", "고른 역부터 정시일 수도").
 * [pts] = {역: 분}: 그 역부터 다음 고친 역 전까지 그 분만큼 늦게 (0 = 정시), 처음 고친 역 앞은 평균 지연(없으면 0) 그대로.
 * 숫자면 모든 역을 그 분으로, null 이면 고친 것을 지우고 평균 지연으로. 고친 열차 수를 돌려줌
 */
export function setTrainLate(net, no, pts) {
  let n = 0;
  for (const r of (net && net.runs) || []) {
    if (String(r.no) !== String(no)) continue;
    lateRun(r, pts);
    n++;
  }
  if (n) syncCoupled(net);
  return n;
}
function lateRun(r, pts) {
  r.plan = r.plan || r.stops;
  r.today = pts != null;   // 오늘 직접 고친 값인지 (붙어 가는 짝에서 옮겨 온 것도, syncCoupled). 길찾기가 씀
  if (pts == null) { r.late = r.avgLate || null; r.lateSrc = r.avgLate ? "avg" : null; r.latePts = null; }
  else {
    const P = typeof pts === "number" ? { [r.plan[0][0]]: pts } : pts;
    let cur = null;
    r.late = r.plan.map(([n], i) => { if (Number.isFinite(P[n])) cur = Math.max(0, Math.round(P[n])); return cur != null ? cur : r.avgLate ? r.avgLate[i] : 0; });
    r.lateSrc = "user";
    r.latePts = P;
  }
  applyLate(r);
}

/** 지난 운행 기록에만 있고 다음 3주 시간표에 없는 열차 (pipeline/fill_train_kinds.mjs): 지도에 그리지 않음 */
export const IRREGULAR_KIND = "임시열차";
/** 지금([clock] = clockKST()) 달리는 열차. 어제 출발해 자정을 넘긴 열차도 셈 */
export function railPositions(net, clock) {
  const m = clock.sec / 60, yday = dayBefore(clock), out = new Map();
  for (const r of net.runs) {
    if (r.kind === IRREGULAR_KIND) continue;
    const p = (runsOn(r.remark, clock) && railAt(net, r, m)) || (runsOn(r.remark, yday) && railAt(net, r, m + 1440));
    if (p && !out.has(p.no)) out.set(p.no, p);
  }
  return [...out.values()];
}

/**
 * 지연을 고쳐 자리가 바뀔 때 지도에서 따라갈 선로 위 점들: [from] = {lat, lng} 고치기 전 자리 → 지금 자리 (둘 다 뺌).
 * 고친 시간표로 몇 분 앞이나 뒤가 예전 자리였는지 찾아 그 사이를 이음. 찾지 못하면 [] (2026-12-23 "정시로 바꾸면 기차가 사라졌다가 다시 나오는데")
 */
export function slidePath(net, no, from, clock, n = 24) {
  const m0 = clock.sec / 60, yday = dayBefore(clock);
  for (const r of (net && net.runs) || []) {
    if (String(r.no) !== String(no)) continue;
    const base = runsOn(r.remark, clock) && railAt(net, r, m0) ? m0 : runsOn(r.remark, yday) && railAt(net, r, m0 + 1440) ? m0 + 1440 : null;
    if (base == null) continue;
    let best = null;
    for (let d = 0; d <= 180; d += 0.25) for (const s of d ? [d, -d] : [0]) {
      const p = railAt(net, r, base + s), off = p ? meters([p.lat, p.lng], [from.lat, from.lng]) : Infinity;
      if (off < (best ? best.off - 1 : 3000)) best = { off, s };
    }
    if (!best || !best.s) return [];
    const out = [];
    for (let i = 1; i < n; i++) { const p = railAt(net, r, base + best.s * (1 - i / n)); if (p) out.push([p.lat, p.lng]); }
    return out;
  }
  return [];
}

/**
 * 붙어 가는 열차 (중련·병결, 사용자 요청 2026-12-10). 시간표에 따로 적혀 있지 않고, 열차 번호 둘이 같은 구간을
 * 같은 시각에 달리는 것으로 나타남 (예: KTX-산천 23 부산행 + 209 진주행이 행신~동대구 함께).
 * 함께 다니는 요일이 있고 [역, 계획 출발] → [다음 역, 계획 도착] 이 같은 열차를 짝으로 (요일 글자가 똑같을 때만 묶어 매일 366 + 평일 390 이 따로 갔음, 2026-12-24): r.mates = Map(구간 i → [다른 열차 번호…]). 한 번만 계산
 */
const datesOf = (r) => (r.startsWith("날짜") ? r.slice(2).split(",") : []).map((ymd) => ({ ymd, iso: new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay() || 7 }));
const shareDay = (a, b) => a === b || [1, 2, 3, 4, 5, 6, 7, ...datesOf(a), ...datesOf(b)].some((d) => runsOn(a, d) && runsOn(b, d));
/** 20량 KTX 끼리는 붙일 수 없음 (번호 56·58 은 한 구간 시각만 우연히 같음). 한쪽이라도 산천·청룡 등이면 됨 */
// 종류가 다른 열차끼리도 안 붙음 (ITX-마음 1018 과 무궁화호 1286 은 천안~평택 시각만 같음)
const joinKind = (k) => (/^(KTX|SRT)/.test(k) ? "KTX" : k);
const canJoin = (a, b) => joinKind(a) === joinKind(b) && (a !== "KTX" || b !== "KTX");
function coupleIndex(net) {
  if (net.coupleDone) return;
  const seg = new Map();
  for (const r of net.runs) {
    const s = r.plan || r.stops;
    for (let i = 0; i + 1 < s.length; i++) {
      const k = `${s[i][0]}|${s[i][1]}|${s[i + 1][0]}|${s[i + 1][2]}`;
      (seg.get(k) || seg.set(k, []).get(k)).push([r, i]);
    }
  }
  for (const list of seg.values()) {
    if (list.length < 2) continue;
    for (const [r, i] of list) {
      const with_ = list.filter(([q]) => q.no !== r.no && shareDay(r.remark, q.remark) && canJoin(r.kind, q.kind));
      if (!with_.length) continue;
      (r.mates || (r.mates = new Map())).set(i, [...new Set(with_.map(([q]) => q.no))]);
      for (const [q, j] of with_) (r.pairs || (r.pairs = [])).push([i, q, j]);
    }
  }
  net.coupleDone = true;
}

/** r.late 의 [k] 번째를 v 로 (평균 지연 배열을 함께 쓰고 있으면 복사해서) */
function setLateAt(r, k, v) {
  r.plan = r.plan || r.stops;
  if (!r.late || r.late === r.avgLate) r.late = r.late ? [...r.late] : r.plan.map(() => 0);
  r.late[k] = v;
  if (!r.lateSrc) r.lateSrc = "avg";
}
/**
 * 붙어 가는 구간에서는 두 열차 지연을 하나로 (사용자 보고 2026-12-10 "중련인데 따로 간다": 438·530 평균 지연이 1분 달라
 * 고속선에서 5km 벌어져 따로 그려졌음). 짝 구간 양 끝 역에서 직접 고친 쪽 값을, 둘 다 같은 종류면 큰 값을 씀
 */
function syncCoupled(net) {
  coupleIndex(net);
  const touched = new Set();
  for (let pass = 0; pass < 2; pass++) for (const r of net.runs) {
    if (!r.pairs) continue;
    for (const [i, q, j] of r.pairs) for (const d of [0, 1]) {
      const a = r.late ? r.late[i + d] : 0, b = q.late ? q.late[j + d] : 0;
      const ur = r.lateSrc === "user", uq = q.lateSrc === "user";
      const v = ur && !uq ? a : uq && !ur ? b : Math.max(a, b);
      if (r.today !== q.today && (ur || uq)) r.today = q.today = true;
      if (a !== v) { setLateAt(r, i + d, v); touched.add(r); }
      if (b !== v) { setLateAt(q, j + d, v); touched.add(q); }
    }
  }
  for (const r of touched) applyLate(r);
}

/**
 * railPositions 결과에서 지금 붙어 가는 열차를 하나로 (번호가 작은 열차 자리에, coupled: [{no, kind, dest, from}]).
 * 지금 달리는 구간(서 있으면 들어온·나갈 구간)이 짝 구간이고 실제 자리가 [nearM] 안일 때만 (지연을 따로 고쳐 떨어지면 따로).
 * from = 함께 달리기 시작하는 역 (처음부터 함께면 null)
 */
export function coupleTrains(net, ps, nearM = 1500) {
  coupleIndex(net);
  const byNo = new Map(ps.map((p) => [String(p.no), p])), used = new Set(), out = [];
  const num = (p) => parseInt(p.no, 10) || 0;
  for (const p of ps) {
    if (used.has(p)) continue;
    const m = p.run && p.run.mates, group = [p];
    if (m) for (const i of p.stopped ? [p.nextIdx - 1, p.nextIdx] : [p.nextIdx - 1]) for (const no of m.get(i) || []) {
      const q = byNo.get(String(no));
      if (q && !used.has(q) && !group.includes(q) && p.run.pairs.some(([k, x]) => k === i && x === q.run) && meters([p.lat, p.lng], [q.lat, q.lng]) < nearM) group.push(q);
    }
    if (group.length === 1) { out.push(p); continue; }
    for (const q of group) used.add(q);
    group.sort((a, b) => num(a) - num(b));
    const from = (q) => {
      const mm = q.run && q.run.mates;
      const idx = mm ? [...mm].filter(([, nos]) => group.some((g) => g !== q && nos.includes(g.no))).map(([i]) => i) : [];
      const i0 = idx.length ? Math.min(...idx) : 0;
      return i0 > 0 ? q.plan[i0][0] : null;
    };
    out.push({ ...group[0], coupled: group.slice(1).map((q) => ({ no: q.no, kind: q.kind, dest: q.dest, from: from(q), run: q.run, plan: q.plan, late: q.late, lateSrc: q.lateSrc, avgLate: q.avgLate, nextIdx: q.nextIdx })), coupledFrom: from(group[0]) });
  }
  return out;
}

/**
 * 중련 열차 카드 글: 종점이 방면 (사용자 요청 "갈라짐 말고 방면, 종점이 방면").
 * 종점이 다르면 "23 부산 방면 + 209 진주 방면", 같으면 "8·292 서울 방면" (중간 역부터 함께면 "(동대구부터 함께)")
 */
export function coupledText(p) {
  if (!p.coupled || !p.coupled.length) return null;
  const all = [{ no: p.no, kind: p.kind, dest: p.dest, from: p.coupledFrom }, ...p.coupled];
  const dests = [...new Set(all.map((x) => x.dest))];
  const kinds = new Set(all.map((x) => x.kind));
  const nos = kinds.size === 1 ? `${p.kind} ${all.map((x) => x.no).join("·")}` : all.map((x) => `${x.kind} ${x.no}`).join("·");
  const froms = [...new Set(all.map((x) => x.from).filter(Boolean))];
  return {
    title: `${nos} 중련 · ${dests.join("·")} 방면`,
    line: dests.length > 1 ? "중련 운행 · " + all.map((x) => `${x.no} ${x.dest} 방면`).join(" + ")
      : `중련 운행 · ${all.map((x) => x.no).join("·")} ${dests[0]} 방면` + (froms.length === 1 ? ` (${froms[0]}부터 함께)` : ""),
    label: kinds.size === 1 ? `${p.kind} ${all.map((x) => x.no).join("+")}` : all.map((x) => `${x.kind} ${x.no}`).join("+"),
    nos: all.map((x) => String(x.no)),
  };
}

/** 열차 [no] 가 역 [name](없으면 어디든)을 지날 때 붙어 가는 열차 번호들 */
export function matesAt(net, no, name = null) {
  if (!net) return [];
  coupleIndex(net);
  const out = new Set();
  for (const r of net.runs) {
    if (String(r.no) !== String(no) || !r.pairs) continue;
    const plan = r.plan || r.stops;
    for (const [i, q] of r.pairs) if (name == null || plan[i][0] === name || plan[i + 1][0] === name) out.add(String(q.no));
  }
  return [...out];
}
/** 고친 지연 전부 {번호: {역: 분} | 분} 를 처음부터 다시 적용 (하나를 되돌리면 짝 열차에 옮겨 간 값도 함께 없어지게) */
export function setLates(net, map) {
  for (const r of (net && net.runs) || []) if (r.lateSrc) lateRun(r, null);
  for (const r of (net && net.runs) || []) if (map && map[r.no] != null) lateRun(r, map[r.no]);
  if (net) syncCoupled(net);
  return net;
}
/** 그날([day] = runsOn 의 day)에 다니는 열차 (다니는 날을 모르는 임시열차 빼고) */
export const dayRuns = (net, day) => { coupleIndex(net); return net.runs.filter((r) => r.kind !== IRREGULAR_KIND && runsOn(r.remark, day)); };
const flat = (s) => String(s || "").replace(/\s/g, "").toLowerCase();
/** 「열차 지연 고치기」 화면(trainlateui.js)에 보일 열차 [{r, pos, state, at}] (출발 순). state: run | before | end, at = 기본으로 고칠 역 차례 */
export function lateRows(net, clock, { q = "", all = false } = {}) {
  const pos = new Map(railPositions(net, clock).map((p) => [p.run, p])), now = clock.sec / 60, key = flat(q).replace(/역$/, "");
  const runs = new Set([...pos.keys(), ...dayRuns(net, clock)]);
  return [...runs].map((r) => {
    const p = pos.get(r), s = r.stops, state = p ? "run" : now < s[0][1] ? "before" : "end";
    return { r, pos: p || null, state, at: p ? Math.min(p.nextIdx, s.length - 1) : 0 };
  }).filter((x) => (all || key || x.state === "run") && (!key || flat(x.r.kind + x.r.no).includes(key) || (x.r.plan || x.r.stops).some(([n]) => flat(n).startsWith(key))))
    .sort((a, b) => a.r.stops[0][1] - b.r.stops[0][1] || parseInt(a.r.no, 10) - parseInt(b.r.no, 10));
}

/** 함께 달리는 구간 [처음 역 차례, 끝 역 차례] ([nos] 와), 없으면 null */
function sharedSpan(r, nos) {
  const at = (r.pairs || []).filter(([, q]) => nos.includes(String(q.no))).map(([i]) => i);
  return at.length ? [Math.min(...at), Math.max(...at) + 1] : null;
}
/** 다른 열차와 붙어 가는 구간 글: "익산부터 530(진주 출발)과 함께" (없으면 null) */
export function joinText(r, day = 0) { // day: 이 날(runsOn 의 day)에 다니는 짝만 (0 이면 모두)
  const plan = r.plan || r.stops, by = new Map();
  for (const [, q] of r.pairs || []) if (!day || runsOn(q.remark, day)) by.set(String(q.no), q);
  return [...by].map(([no, q]) => {
    const [s, e] = sharedSpan(r, [no]), qp = q.plan || q.stops;
    return `중련 · ${plan[s][0]}~${plan[e][0]} ${no}(${qp[0][0]}→${qp[qp.length - 1][0]})와 함께`;
  }).join(", ") || null;
}
/**
 * 중련 열차의 시간표를 구간마다 (2026-12-23 사용자 "두 열차가 출발지가 어디인지 알려주고 시간을 두개 다, 중련된 역부터는 하나로"):
 * [{no, title, rows: [{i, name, time: "dep"|"arr"|"both"}]}] — 붙기 전은 열차마다, 함께 가는 구간은 하나, 갈라진 뒤는 다시 열차마다
 */
export function coupledGroups(p) {
  const all = [p, ...(p.coupled || [])], out = [], span = (t) => sharedSpan(t.run, all.filter((x) => x !== t).map((x) => String(x.no)));
  const spans = all.map(span);
  if (all.length < 2 || spans.some((s) => !s)) return null;
  const rows = (t, from, to, first, last) => t.plan.slice(from, to + 1).map(([name], k) => ({ i: from + k, name, time: k === 0 && first ? "dep" : from + k === to && last ? "arr" : "both" }));
  all.forEach((t, k) => { const s = spans[k][0]; if (s > 0) out.push({ no: t.no, title: `${t.no} · ${t.plan[0][0]} 출발 → ${t.plan[s][0]}에서 연결`, rows: rows(t, 0, s, true, true) }); });
  const [s, e] = spans[0], alone = all.filter((_, k) => spans[k][0] === 0), nos = all.map((t) => t.no).join("·");
  // 함께 가는 구간의 끝은 가장 멀리 함께 가는 쪽까지, 두 열차의 끝 역이 다르면 갈라짐
  const split = all.some((t, k) => spans[k][1] < t.plan.length - 1);
  out.push({ no: p.no, title: alone.length === all.length ? `${nos} · ${p.plan[s][0]}에서 함께 출발` : `${nos} · ${p.plan[s][0]}부터 함께`, shared: true, rows: rows(p, s, e, s === 0, e === p.plan.length - 1 || split) });
  all.forEach((t, k) => { const x = spans[k][1], n = t.plan.length - 1; if (x < n) out.push({ no: t.no, title: `${t.no} · ${t.plan[x][0]}에서 갈라져 ${t.plan[n][0]}행`, rows: rows(t, x, n, true, true) }); });
  return out;
}

/** 열차 종류 색 (앱과 같음) */
export function railColor(kind) {
  if (kind.startsWith("SRT")) return "#5B2C83";
  if (kind.startsWith("KTX")) return "#0B3C8C";
  if (kind.includes("새마을")) return "#D32F2F";
  if (kind.includes("청춘")) return "#2E7D32";
  if (kind.includes("마음")) return "#00838F";
  if (kind.includes("무궁화") || kind.includes("누리로")) return "#EF6C00";
  return "#546E7A";
}

// ── 부산·대구·대전·광주 지하철, 부산김해경전철 ──

/** 운행일 기준 새벽 4시 전은 전날 운행 (자정 넘은 막차) */
const SERVICE_START_SEC = 4 * 3600;
const CITY = { BS: "부산", DG: "대구", DJ: "대전", GJ: "광주" };
/** 노선 색 (subway.js CITY_LINE_COLOR 와 같음, 김해경전철은 앱 색) */
export const METRO_COLOR = { "BS:1": "#F06A00", "BS:2": "#81BF48", "BS:3": "#BB8C00", "BS:4": "#217DCB", "DG:1": "#D93F5C", "DG:2": "#00AA80", "DG:3": "#FFB100", "DJ:1": "#007448", "GJ:1": "#009088", "BG:B1": "#8652A1", "YS:Y1": "#59C3B8" };

/**
 * metro_trains.tsv 글자 → {stations: Map("운영기관:노선:역코드" → 역), lines: Map("운영기관:노선" → {key, name, color, stations: [역…]}), trains: {요일코드: [열차…]}, tracks}.
 * [pathsText] (metro_paths.tsv: 노선 \t 역코드A \t 역코드B \t 위도,경도;…) 가 있으면 역 사이를 그 선로 모양으로 (없는 구간은 직선)
 */
export function metroData(text, pathsText = "") {
  const stations = new Map(), lines = new Map(), trains = {}, tracks = new Map(), made = new Map();
  for (const l of (pathsText || "").split("\n")) {
    const f = l.replace(/\r$/, "").split("\t");
    if (f.length < 4) continue;
    const pts = f[3].split(";").map((p) => p.split(",").map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
    if (pts.length >= 2) tracks.set(f[0] + ":" + f[1] + "\t" + f[2], pts);
  }
  for (const l of text.split("\n")) {
    const p = l.replace(/\r$/, "").split("\t");
    if (p[0] === "V" && /^\d{6}/.test(p[2] || "")) made.set(p[1], p[2]);   // 시간표를 받은 날
    else if (p[0] === "P" && p.length >= 8) {
      const lat = parseFloat(p[6]), lng = parseFloat(p[7]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const key = p[1] + ":" + p[2], s = { code: p[4], name: p[5], lat, lng };
      stations.set(key + ":" + p[4], s);
      if (!lines.has(key)) lines.set(key, { key, op: p[1], name: CITY[p[1]] && !p[3].includes(CITY[p[1]]) ? `${CITY[p[1]]} ${p[3]}` : p[3], lineName: p[3], color: METRO_COLOR[key] || "#4B5563", stations: [] });
      lines.get(key).stations.push(s);
    } else if (p[0] === "T" && p.length >= 6) {
      const stops = p[5].split(";").map((s) => { const q = s.split("@"); return q.length >= 3 ? { code: q[0], arr: parseInt(q[1], 36), dep: parseInt(q[2], 36) } : null; })
        .filter((s) => s && Number.isFinite(s.arr) && Number.isFinite(s.dep));
      if (stops.length >= 2) (trains[p[3]] ||= []).push({ key: p[1] + ":" + p[2], no: p[4], stops });
    }
  }
  // 토요일 시각표가 따로 없는 노선(대전 1호선·부산김해경전철)은 휴일 시각표로: 토요일마다 지도에서 열차가 사라졌음 (2026-12-31, 역 시간표 화면과 같음)
  const sat = new Set((trains["7"] || []).map((t) => t.key));
  const rest = (trains["9"] || []).filter((t) => !sat.has(t.key));
  if (rest.length) trains["7"] = [...(trains["7"] || []), ...rest];
  return { stations, lines, trains, tracks, made };
}
/** 노선 [key] 의 시간표를 언제 받았는지: "2026년 12월에 받은 시간표예요" (모르면 "") */
export function madeText(data, key) {
  const m = /^(\d{4})(\d{2})/.exec(data?.made?.get(String(key).split(":")[0]) || "");
  return m ? `${m[1]}년 ${+m[2]}월에 받은 시간표예요` : "";
}

/** 노선 [key] 역 [a] → [b] 선로 모양 (없으면 두 역 직선) */
export function metroTrack(data, key, a, b) {
  const t = data.tracks?.get(key + ":" + a.code + "\t" + b.code);
  if (t) return t;
  const r = data.tracks?.get(key + ":" + b.code + "\t" + a.code);
  return r ? [...r].reverse() : [[a.lat, a.lng], [b.lat, b.lng]];
}

/** (요일 코드 8 평일·7 토·9 휴일, 운행일 0시부터 초). 공휴일은 휴일 (holidays.js, 앱과 같음) */
export function metroClock(clock) {
  let { iso, sec } = clock;
  let back = 0;
  if (sec < SERVICE_START_SEC) { iso = iso === 1 ? 7 : iso - 1; sec += 86400; back = 1; }
  if (clock.ms != null) {
    const d = new Date(clock.ms + 9 * 3600 * 1000 - back * 86400 * 1000);
    iso = scheduleIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), iso);
  }
  return { day: iso === 6 ? "7" : iso === 7 ? "9" : "8", sec };
}

/**
 * 지금 달리는 열차 ([keys] 가 있으면 그 노선만). 역에 서 있으면 stopped.
 * → {key, no, lat, lng, dir, from(역), to(역), stopped, dest(역 이름), sec(다음 역까지 초), stops(시간표 정차 [{code, arr, dep}…]), nextIdx(다음에 설(서 있는) 역 차례)}
 */
export function metroPositions(data, clock, keys = null) {
  const { day, sec } = metroClock(clock), out = [];
  for (const t of data.trains[day] || []) {
    if (keys && !keys.has(t.key)) continue;
    const s = t.stops, first = s[0], last = s[s.length - 1];
    if (sec < first.arr || sec > last.dep) continue;
    const st = (x) => data.stations.get(t.key + ":" + x.code);
    const dest = st(last);
    if (!dest) continue;
    for (let i = 0; i < s.length; i++) {
      if (sec >= s[i].arr && sec <= s[i].dep) {
        const here = st(s[i]);
        const ahead = st(s[i + 1] || s[i]) || here;
        if (here) out.push({ key: t.key, no: t.no, lat: here.lat, lng: here.lng, dir: ahead === here ? null : along(metroTrack(data, t.key, here, ahead), 0).dir, from: here, to: here, stopped: true, dest: dest.name, sec: 0, stops: s, nextIdx: i });
        break;
      }
      const n = s[i + 1];
      if (n && sec > s[i].dep && sec < n.arr) {
        const a = st(s[i]), b = st(n);
        if (!a || !b) break;
        // 역 사이는 선로 모양을 따라 (지도에 노선 색으로 그려진 선 위)
        const { at, dir } = along(metroTrack(data, t.key, a, b), (sec - s[i].dep) / Math.max(1, n.arr - s[i].dep));
        out.push({ key: t.key, no: t.no, lat: at[0], lng: at[1], dir, from: a, to: b, stopped: false, dest: dest.name, sec: Math.round(n.arr - sec), stops: s, nextIdx: i + 1 });
        break;
      }
    }
  }
  return out;
}

/** 이 범위 안에 역이 있는 노선 열쇠 */
export function metroLinesIn(data, b) {
  const out = new Set();
  for (const [k, L] of data.lines) if (L.stations.some((s) => s.lat >= b.s && s.lat <= b.n && s.lng >= b.w && s.lng <= b.e)) out.add(k);
  return out;
}

/** 지하철 역 화면의 역(TAGO id "MTRDG1…", 노선 이름) → 시간표 노선 열쇠 (없으면 null) */
export function metroLineOf(data, s) {
  const op = String(s.id || "").slice(3, 5);
  const bare = (x) => String(x || "").replace(/\s+/g, "").replace(/선$/, ""), ln = bare(s.line);   // 역 목록에는 "양산", 시간표에는 "양산선"
  for (const [k, L] of data.lines) if (L.op === op && ln.endsWith(bare(L.lineName))) return k;
  return null;
}

/**
 * 노선 화면용: 노선 열쇠 → subway.js 노선 모양 {name, color, stations: [[이름, 위도, 경도]…], edges: [[i, j]…]}.
 * 역 차례는 그 노선에서 가장 많은 역을 지나는 열차의 정차 차례 (KRIC 역 코드 차례는 연장 구간이 뒤에 붙음)
 */
export function metroLine(data, key) {
  const L = data.lines.get(key);
  if (!L) return null;
  let best = null;
  for (const t of Object.values(data.trains).flat()) if (t.key === key && (!best || t.stops.length > best.stops.length)) best = t;
  const order = best ? best.stops.map((s) => data.stations.get(key + ":" + s.code)).filter(Boolean) : L.stations;
  const rest = L.stations.filter((s) => !order.includes(s));   // 그 열차가 안 서는 역 (짧은 구간) 은 뒤에
  const all = [...order, ...rest];
  const edges = order.slice(1).map((_, i) => [i, i + 1]);
  // 역 사이 선로 모양 (metro_paths.tsv, trainpos.js edgePath 가 씀): 노선 선과 열차가 같은 선 위에
  return { key, name: L.name, color: L.color, stations: all.map((s) => [s.name, s.lat, s.lng, s.code]), edges, tracks: edges.map(([i, j]) => metroTrack(data, key, all[i], all[j])) };
}
