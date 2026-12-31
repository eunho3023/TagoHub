// 버스 도착 예측 점검 (2026-12-22 사용자 "도착 예측 비교 점검 만들어줘").
// 지역마다 정류장 하나를 골라 웹 화면과 같은 도착 정보(site/js/busdata.js arrivals·refineArrivals)를 되풀이해 받고,
// 같은 노선의 버스 위치를 따라가 그 버스가 정말 정류장에 닿은 때와 비교한다.
//
//   node tools/arrival_check.mjs [--base https://tabolkka.pages.dev/] [--minutes 20] [--gap 40] [--only 서울,전주] [--json out.json]
//
// 실제 도착: 버스 위치가 앞 정류장 → 이 정류장(또는 지난 정류장)으로 바뀐 두 번의 확인 사이 가운데 시각.
//   → 확인 간격의 절반(기본 20초)과 위치 자료가 늦게 오는 만큼(10~30초)은 잴 수 없음. 1분 안쪽 차이는 "맞음"으로 봄.
// 끝나기 5분 전까지 온다고 한 예측만 셈: 다 셈하면 늦는 버스가 "아직 안 옴"으로 빠져 실제보다 잘 맞는 것처럼 보임.
// 판정: 통과(끝 코드 0) / 안 맞음(1) / 판단 불가(3: 잰 지역·예측이 모자라거나 자료를 많이 놓쳐 전국 정확도라고 할 수 없음). GitHub Actions 에서는 결과 표를 실행 Summary 에 씀.

// [지역, 위도, 경도] 이 둘레(약 1.5km)에서 노선이 많은 정류장을 고름
export const PLACES = [
  ["서울", 37.5700, 126.9830], ["부산", 35.1578, 129.0592], ["대구", 35.8693, 128.5940], ["인천", 37.4563, 126.7052],
  ["광주", 35.1490, 126.9180], ["대전", 36.3510, 127.3850], ["울산", 35.5390, 129.3380], ["세종", 36.5040, 127.2650],
  ["경기 수원", 37.2657, 127.0000], ["강원 춘천", 37.8800, 127.7280], ["충북 청주", 36.6350, 127.4870], ["충남 천안", 36.8100, 127.1470],
  ["전북 전주", 35.8200, 127.1450], ["전남 목포", 34.7950, 126.3880], ["경북 포항", 36.0330, 129.3650], ["경남 창원", 35.2280, 128.6811],
  ["제주", 33.4996, 126.5312],
];

export const RULES = {
  minSec: 60, maxSec: 15 * 60,  // 이 사이로 남았다고 한 예측만 (1분 안은 재는 오차와 구별 안 됨)
  settleSec: 300,               // 끝나기 이만큼 전까지 온다고 한 예측만 셈
  maxGapSec: 150,               // 위치를 이보다 오래 못 받은 사이에 지나갔으면 도착 시각을 모름
  maxJump: 6,                   // 한 번에 이보다 많이 건너뛰면 다른 운행일 수 있어 버림
  // 판정 기준: 2026-12-22 두 번 잰 값(2분 안 82·80%, 3개 넘게 잰 지역 17곳 중 14곳, 버스 없음 10%, 놓침 11%)에 여유를 둠
  minPlace: 3,                  // 이만큼은 재야 그 지역을 잰 것으로 침
  placePct: 70,                 // 지역 가운데 이만큼(17곳이면 12곳)은 재야 전국이라고 할 수 있음
  minSamples: 50,               // 전국에서 이보다 적게 재면 판단 불가
  maxMissPct: 30,               // 전국에서 위치 못 받음·버스 없음·놓침이 각각 이보다 많으면 판단 불가 (잰 것만 골라 본 셈)
  maxPlaceMissPct: 50,          // 한 지역에서 이보다 많으면 그 지역은 재지 못한 것으로 침
  within2Pct: 70,               // 2분 안으로 맞은 비율(전체, 지역 평균)이 이보다 낮으면 안 맞음
};

/** 남은 시간 구간 (한 버스는 구간마다 한 번만 셈: 같은 버스를 수십 번 세면 버스 하나가 결과를 좌우함) */
export const BANDS = [["1~3분 전", 60, 180], ["3~7분 전", 180, 420], ["7~15분 전", 420, 901]];
export const bandOf = (sec) => BANDS.findIndex(([, a, b]) => sec >= a && sec < b);

/**
 * 도착 줄들(한 노선)을 버스와 짝짓기: 남은 정류장 수가 위치로 센 것과 가장 비슷한 버스.
 * 도착 정보가 위치보다 늦는 곳(천안 13정류장 전 → 위치로는 7정류장 전, 포항, 2026-12-22)이 있어 버스가 더 와 있는 쪽은 절반까지 봐줌.
 * 이런 줄을 빼면 안 맞는 예측이 빠져 실제보다 좋아 보임. 버스가 더 뒤에 있는 쪽은 1정류장까지만.
 * buses [{v, idx}], target 정류장 자리. 기점(0)에 선 버스는 언제 떠날지 몰라 뺌.
 * → [{a, bus}] (짝이 없으면 bus null). prevStops 를 모르는 줄은 가까운 순서대로
 */
export function matchBuses(arrs, buses, target) {
  const left = buses.filter((b) => b.idx > 0 && b.idx < target).sort((x, y) => y.idx - x.idx);
  return [...arrs].sort((x, y) => x.arrSeconds - y.arrSeconds).map((a) => {
    let best = -1;
    left.forEach((b, i) => {
      const ahead = a.prevStops == null ? 0 : a.prevStops - (target - b.idx), d = Math.abs(ahead);
      if (ahead < -1 || ahead > Math.max(2, a.prevStops / 2)) return;
      if (best < 0 || (a.prevStops != null && d < Math.abs(target - left[best].idx - a.prevStops))) best = i;
    });
    return { a, bus: best < 0 ? null : left.splice(best, 1)[0] };
  });
}

/**
 * 버스 자취 [[시각 ms, 정류장 자리], …] 에서 from 뒤로 target 에 닿은 때.
 * {at, gap} 닿음 / {lost: true} 지나갔는데 시각을 모름 / {still: 마지막으로 본 때} 아직 앞에 있음
 */
export function passTime(track, target, from, R = RULES) {
  let last = null;
  for (const p of track) {
    if (p[0] < from) continue;
    if (last && last[1] < target && p[1] >= target) {
      const gap = p[0] - last[0], jump = p[1] - last[1];
      if (gap > R.maxGapSec * 1000 || jump > R.maxJump) return { lost: true };
      return { at: last[0] + (gap * (target - last[1] - 0.5)) / jump, gap };
    }
    if (last && p[1] < last[1] - 1) return { lost: true };   // 뒤로 감: 다음 운행으로 바뀜
    last = p;
  }
  return last ? { still: last[0] } : { lost: true };
}

/**
 * 예측 하나 + 자취 → 결과. errSec = 실제 − 예측 (＋면 말한 것보다 늦게 옴).
 * "early": 아직 셈할 수 없음(끝나기 직전 예측), "lost": 버스를 놓침, "ok": 잼 (끝까지 안 온 버스는 적어도 그만큼 늦은 것, atLeast)
 */
export function settle(sample, track, endMs, R = RULES) {
  const due = sample.at + sample.sec * 1000;
  if (due + R.settleSec * 1000 > endMs) return { state: "early" };
  const p = passTime(track, sample.target, sample.at, R);
  if (p.lost) return { state: "lost" };
  if (p.at != null) return { state: "ok", errSec: Math.round((p.at - due) / 1000), took: Math.round((p.at - sample.at) / 1000) };
  // 끝 무렵까지 보였고 아직 앞에 있을 때만 늦은 것. 중간에 사라졌으면 모름
  if (endMs - p.still > R.maxGapSec * 1000) return { state: "lost" };
  return { state: "ok", errSec: Math.round((p.still - due) / 1000), took: null, atLeast: true };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return !n ? null : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

/** 오차(초) 목록 → {n, med: 오차 크기의 가운데 값, bias: 치우침, in1·in2·in3: 그 분 안으로 맞은 %, late·early: 2분 넘게 늦게·일찍 온 %} */
export function stats(errs) {
  const n = errs.length, pct = (f) => (n ? Math.round((errs.filter(f).length * 100) / n) : null);
  return { n, med: median(errs.map(Math.abs)), bias: median(errs), in1: pct((e) => Math.abs(e) <= 60), in2: pct((e) => Math.abs(e) <= 120), in3: pct((e) => Math.abs(e) <= 180),
    late: pct((e) => e > 120), early: pct((e) => e < -120) };
}

const share = (a, b) => (b ? (a * 100) / b : 0);
const MISSES = [["위치를 못 받음", "posFail", (p) => p.posAsk], ["버스 없음", "noBus", (p) => p.asked], ["버스를 놓침", "lost", (p) => p.n + p.lost]];

/** 지역 하나를 잰 것으로 칠 수 없는 까닭 (잰 것이면 null). p {why?, n, lost, noBus, asked, posFail, posAsk} */
export function placeGap(p, R = RULES) {
  if (p.why) return p.why;
  for (const [name, k, of] of MISSES) if (share(p[k], of(p)) > R.maxPlaceMissPct) return `${name} ${Math.round(share(p[k], of(p)))}%`;
  return p.n < R.minPlace ? `잰 수 ${p.n}개` : null;
}

/**
 * 전체 판정. places [{name, why?, n, in2, lost, noBus, asked, posFail, posAsk}] (고르지 못한 지역도 넣음), all = stats(전체)
 * → {state: "ok" | "bad" | "unknown", why: [글], done: 잰 지역 수, need, avg: 잰 지역 평균 2분 안 %}
 * 자료가 모자라면 맞은 비율이 높든 낮든 "unknown": 몇 지역만 잰 값을 전국 정확도로 읽지 않게
 */
export function judge(places, all, R = RULES) {
  const good = places.filter((p) => !placeGap(p, R)), need = Math.ceil((places.length * R.placePct) / 100), why = [];
  const avg = good.length ? Math.round(good.reduce((t, p) => t + p.in2, 0) / good.length) : null;
  const got = { done: good.length, need, avg };
  if (good.length < need) why.push(`제대로 잰 지역이 ${places.length}곳 중 ${good.length}곳뿐 (적어도 ${need}곳)`);
  if (all.n < R.minSamples) why.push(`잰 예측이 ${all.n}개뿐 (적어도 ${R.minSamples}개)`);
  const live = places.filter((p) => !p.why), sum = (f) => live.reduce((t, p) => t + f(p), 0);
  for (const [name, k, of] of MISSES) {
    const v = share(sum((p) => p[k]), sum(of));
    if (v > R.maxMissPct) why.push(`${name} ${Math.round(v)}% (${R.maxMissPct}%까지)`);
  }
  if (why.length) return { state: "unknown", why, ...got };
  if (all.in2 < R.within2Pct) why.push(`2분 안으로 맞은 예측이 ${all.in2}%뿐 (기준 ${R.within2Pct}%)`);
  if (avg < R.within2Pct) why.push(`지역 평균으로 2분 안이 ${avg}%뿐 (기준 ${R.within2Pct}%)`);
  return { state: why.length ? "bad" : "ok", why, ...got };
}

/** 브라우저의 DOMParser 중 웹 코드가 쓰는 만큼만 (getElementsByTagName · querySelector(태그) · children · textContent) */
export class MiniDom {
  parseFromString(text) {
    const un = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    const node = (tagName) => ({
      tagName, children: [], text: "",
      get textContent() { return this.text + this.children.map((c) => c.textContent).join(""); },
      getElementsByTagName(t) { return this.children.flatMap((c) => [...(c.tagName === t ? [c] : []), ...c.getElementsByTagName(t)]); },
      querySelector(t) { return this.getElementsByTagName(t)[0] || null; },
    });
    const root = node("#document"), stack = [root];
    const re = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([\w:.-]+)[^>]*?(\/?)>|[^<]+/g;
    let bad = false;
    for (const m of String(text ?? "").matchAll(re)) {
      const top = stack[stack.length - 1];
      if (!m[2]) { if (!m[0].startsWith("<?") && !m[0].startsWith("<!--")) top.text += un(m[0]); continue; }
      if (m[1]) { if (top.tagName === m[2]) stack.pop(); else bad = true; continue; }
      const el = node(m[2]);
      top.children.push(el);
      if (!m[3]) stack.push(el);
    }
    if (bad || stack.length > 1 || !root.children.length) root.children.push(node("parsererror"));
    return root;
  }
}

/** 웹 코드를 브라우저 밖에서 부르려고 최소한만 흉내 (서버 주소는 window.TAGOHUB_SERVER) */
async function loadWeb(base) {
  const noop = { addEventListener() {}, removeEventListener() {} };
  globalThis.location = { search: "", href: base, origin: new URL(base).origin };
  globalThis.document = { hidden: false, ...noop };
  globalThis.window = { TAGOHUB_SERVER: base, ...noop };
  globalThis.DOMParser = MiniDom;
  // 서버가 이 점검의 버스 위치를 운행 기록에 쌓지 않게 (저장소 하루 쓰기 한도, src/d1count.js)
  const ask = globalThis.fetch;
  globalThis.fetch = (u, o = {}) => ask(u, { ...o, headers: { ...(o.headers || {}), "X-TagoHub-Check": "1" } });
  const real = globalThis.setInterval;
  globalThis.setInterval = (...a) => { const t = real(...a); t.unref?.(); return t; };
  return import("../site/js/busdata.js");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usable = (a, B) => a.routeId && a.arrSeconds != null && !a.waiting && !a.departing && !B.implausibleTime(a) && a.arrSeconds >= RULES.minSec && a.arrSeconds <= RULES.maxSec;
const shown = async (B, stop) => { const g = await B.arrivals(stop); if (g.state !== "ok") return null; const at = g.at; return { at, list: await B.refineArrivals(stop, g.list) }; };

/** 지역 하나: 노선이 많은 정류장 몇 곳에 물어 오는 버스가 가장 많은 곳과 그 노선 셋까지 */
async function pick(B, [name, lat, lng]) {
  const near = (await B.stopsIn(lat - 0.013, lng - 0.016, lat + 0.013, lng + 0.016)).filter((s) => !s.name.includes("미정차")).sort((a, b) => b.routes.length - a.routes.length).slice(0, 4);
  let best = null, why = near.length ? "오는 버스 없음" : "정류장 없음";
  for (const stop of near) {
    const got = await shown(B, stop).catch(() => null);
    if (!got) { why = "도착 정보를 못 받음"; continue; }
    const ids = [...new Set(got.list.filter((a) => usable(a, B)).map((a) => a.routeId))];
    if (!best || ids.length > best.ids.length) best = { stop, ids, city: new Map(got.list.map((a) => [a.routeId, a.city])), nos: new Map(got.list.map((a) => [a.routeId, a.routeNo])) };
    if (ids.length >= 6) break;
  }
  if (!best || !best.ids.length) return { name, why };
  const same = new Set([best.stop, ...(await B.sameSpot(best.stop))].flatMap((s) => [s.id, B.currentId(s.id), B.legacyId(s.id)]));
  const routes = [];
  for (const id of best.ids) {
    if (routes.length >= 3) break;
    const r = await B.route(id, best.city.get(id) || null).catch(() => null);
    if (!r?.stops?.length) continue;
    const at = r.stops.flatMap((s, i) => (same.has(s.id) ? [i] : []));
    if (at.length !== 1 || at[0] < 3 || at[0] >= r.stops.length - 2) continue;   // 두 번 서거나 기점 바로 뒤면 어느 버스인지 헷갈림, 종점에 닿은 버스는 자료에서 바로 사라짐 (목포 삼학도차고지)
    await B.withSegs(r, id);
    routes.push({ id, no: best.nos.get(id) || r.no, r, target: at[0], tracks: new Map() });
  }
  return routes.length ? { name, stop: best.stop, routes, samples: [], alone: [], noBus: 0, asked: 0, posFail: 0, posAsk: 0 } : { name, why: "맞춰 볼 노선 없음" };
}

/** 한 번 확인: 도착 예측을 적고 버스 위치를 자취에 붙임 */
async function round(B, p) {
  const [got, ...pos] = await Promise.all([shown(B, p.stop).catch(() => null), ...p.routes.map((x) => B.positions({ ...x.r, id: x.id }).catch(() => null))]);
  const now = Date.now();
  p.routes.forEach((x, k) => {
    p.posAsk++;
    if (pos[k]?.state !== "ok") { p.posFail++; return; }
    const buses = [];
    for (const [idx, list] of B.busAtStops(x.r.stops, pos[k].buses)) for (const b of list) if (b.vehicleNo) buses.push({ v: b.vehicleNo, idx });
    for (const b of buses) { if (!x.tracks.has(b.v)) x.tracks.set(b.v, []); x.tracks.get(b.v).push([now, b.idx]); }
    if (!got || !buses.length) return;
    // 짝은 이 노선의 모든 줄로 짓고(곧 오는 버스를 다음 줄이 가져가지 않게) 셈은 쓸 줄만
    const arrs = got.list.filter((a) => a.routeId === x.id && a.arrSeconds != null && !a.waiting && !a.departing);
    for (const { a, bus } of matchBuses(arrs, buses, x.target)) {
      if (!usable(a, B)) continue;
      p.asked++;
      if (!bus) { p.noBus++; p.alone.push({ at: now, id: x.id, sec: a.arrSeconds, prev: a.prevStops, target: x.target, buses: buses.map((b) => b.idx) }); continue; }
      // 비교용 우리 어림: 지난 운행 기록으로 잰 정류장 사이 시간의 합 − 지금 정류장에 처음 보인 뒤 지난 시간 (앱 RouteLive.approachAt 과 같은 생각)
      const tr = x.tracks.get(bus.v);
      let since = now;
      for (let i = tr.length - 1; i >= 0 && tr[i][1] === bus.idx; i--) since = tr[i][0];
      let own = 0;
      for (let i = bus.idx; i < x.target; i++) own += B.segMinutes(x.r.stops, i) * 60;
      own -= Math.min((now - since) / 1000, B.segMinutes(x.r.stops, bus.idx) * 60);
      p.samples.push({ at: now, sec: Math.max(0, a.arrSeconds - (now - got.at) / 1000), own, target: x.target, no: a.routeNo, id: x.id, v: bus.v, prev: x.target - bus.idx, told: a.prevStops });
    }
  });
}

/** 적어 둔 예측 → 버스·구간마다 하나씩 잰 결과 */
export function results(p, endMs) {
  const out = [], seen = new Set(), count = { lost: 0, early: 0 };
  for (const s of p.samples) {
    const band = bandOf(s.sec), key = [s.id, s.v, band].join("|");
    if (band < 0 || seen.has(key)) continue;
    seen.add(key);
    const x = p.routes.find((r) => r.id === s.id), res = settle(s, x.tracks.get(s.v), endMs);
    if (res.state !== "ok") { count[res.state]++; continue; }
    out.push({ place: p.name, no: s.no, at: s.at, band, sec: Math.round(s.sec), prev: s.prev, err: res.errSec, ownErr: Math.round(res.errSec + s.sec - s.own), atLeast: !!res.atLeast });
  }
  return { out, count };
}

/**
 * 노선마다·시간대마다 나눈 결과 → {routes: [[이름, stats]…], hours: [[이름, stats]…]}. 노선은 잰 수가 [min]개 이상인 것만 2분 안이 낮은 순,
 * 시간대는 예측을 받은 한국 시각("08시")의 차례. 잰 수가 적은 줄은 한두 대에 좌우되므로 표에 잰 수도 함께 (2026-12-31)
 */
export function breakdown(all, min = RULES.minPlace) {
  const by = (key) => { const m = new Map(); for (const x of all) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x.err); } return [...m].map(([k, v]) => [k, stats(v)]); };
  return {
    routes: by((x) => `${x.place} ${x.no}`).filter(([, s]) => s.n >= min).sort((a, b) => a[1].in2 - b[1].in2 || b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)),
    hours: by((x) => new Date(x.at + 9 * 3600e3).toISOString().slice(11, 13) + "시").sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  };
}

function arg(name, def) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; }
const mmss = (s) => (s == null ? "-" : Math.abs(s) < 60 ? `${Math.round(Math.abs(s))}초` : `${Math.floor(Math.abs(s) / 60)}분 ${String(Math.round(Math.abs(s) % 60)).padStart(2, "0")}초`);
const lean = (b) => (b == null ? "-" : Math.abs(b) < 20 ? "거의 없음" : `${mmss(b)} ${b > 0 ? "늦게 옴" : "일찍 옴"}`);

export async function main() {
  const base = arg("--base", "https://tabolkka.pages.dev/"), minutes = +arg("--minutes", 20), gapMs = +arg("--gap", 40) * 1000;
  const only = arg("--only", "").split(",").filter(Boolean);
  const B = await loadWeb(base);
  const places = await Promise.all(PLACES.filter(([n]) => !only.length || only.some((o) => n.includes(o))).map((p) => pick(B, p).catch((e) => ({ name: p[0], why: String(e.message || e) }))));
  const live = places.filter((p) => p.routes);
  for (const p of places) console.error(p.routes ? `${p.name}: ${p.stop.name} (${p.routes.map((x) => x.no).join(", ")})` : `${p.name}: 건너뜀 (${p.why})`);
  const start = Date.now(), end = start + minutes * 60000;
  while (Date.now() < end) {
    const t = Date.now();
    // 지역마다 시간을 나눠 물음: 한꺼번에 물으면 TAGO 초당 요청 제한에 걸려 실제 이용자도 못 받을 수 있음 (2026-12-22)
    await Promise.all(live.map((p, i) => sleep((i * gapMs * 0.7) / live.length).then(() => round(B, p)).catch(() => null)));
    await sleep(Math.max(1000, gapMs - (Date.now() - t)));
  }
  const endMs = Date.now(), all = [], rows = [], sums = [];
  let lost = 0, noBus = 0, asked = 0;
  for (const p of live) {
    const { out, count } = results(p, endMs);
    all.push(...out); lost += count.lost; noBus += p.noBus; asked += p.asked;
    const s = stats(out.map((x) => x.err)), sum = { name: p.name, n: s.n, in2: s.in2, lost: count.lost, noBus: p.noBus, asked: p.asked, posFail: p.posFail, posAsk: p.posAsk };
    sums.push(sum);
    rows.push(`| ${p.name} | ${p.stop.name} | ${p.routes.map((x) => x.no).join(", ")} | ${s.n} | ${mmss(s.med)} | ${s.in2 ?? "-"}% | ${lean(s.bias)} | ${stats(out.map((x) => x.ownErr)).in2 ?? "-"}% | ${count.lost} | ${p.asked ? Math.round((p.noBus * 100) / p.asked) : "-"}% | ${p.posAsk ? Math.round((p.posFail * 100) / p.posAsk) : "-"}% | ${placeGap(sum) ? "못 잼: " + placeGap(sum) : "잼"} |`);
  }
  const s = stats(all.map((x) => x.err)), own = stats(all.map((x) => x.ownErr)), skipped = places.filter((p) => !p.routes).map((p) => ({ name: p.name, why: p.why }));
  const v = judge([...sums, ...skipped], s);
  const line = (name, x) => `| ${name} | ${x.n} | ${mmss(x.med)} | ${x.in1 ?? "-"}% | ${x.in2 ?? "-"}% | ${x.in3 ?? "-"}% | ${x.late ?? "-"}% | ${x.early ?? "-"}% |`;
  const head = "| 구분 | 잰 수 | 오차 가운데 값 | 1분 안 | 2분 안 | 3분 안 | 2분 넘게 늦게 옴 | 2분 넘게 일찍 옴 |\n|---|---|---|---|---|---|---|---|";
  const parts = breakdown(all);
  const kst = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const text = [
    "## 버스 도착 예측 점검", "",
    `${kst(start)} ~ ${kst(endMs).slice(11)} (한국), 자료 ${base}`, "",
    `### ${{ ok: "✅ 통과", bad: "❌ 안 맞음", unknown: "⚠️ 판단 불가" }[v.state]}${v.why.length ? ": " + v.why.join(" / ") : ""}`, "",
    `제대로 잰 지역 ${v.done}/${places.length}곳 (적어도 ${v.need}곳), 그 지역들의 평균 2분 안 ${v.avg ?? "-"}%`,
    ...(v.state === "unknown" ? ["아래 비율은 잰 것만의 값이라 전국 정확도로 보면 안 됨"] : []), "",
    head, line("화면에 보이는 예측", s), ...BANDS.map(([n], i) => line("- " + n, stats(all.filter((x) => x.band === i).map((x) => x.err)))), ...parts.hours.map(([n, x]) => line("- " + n + " (예측을 받은 때)", x)), line("우리 어림 (위치 + 지난 기록)", own), "",
    `버스를 놓쳐 재지 못함 ${lost}, 예측과 맞는 버스가 위치 자료에 없던 비율 ${asked ? Math.round((noBus * 100) / asked) : "-"}% (${noBus}/${asked})`, "",
    "| 지역 | 정류장 | 노선 | 잰 수 | 오차 가운데 값 | 2분 안 | 치우침 | 우리 어림 2분 안 | 놓침 | 버스 없음 | 위치 못 받음 | 판정에 |", "|---|---|---|---|---|---|---|---|---|---|---|---|", ...rows,
    ...skipped.map((p) => `| ${p.name} | - | - | 0 | - | - | - | - | - | - | - | 못 잼: ${p.why} |`), "",
    `노선마다 (잰 수 ${RULES.minPlace}개 이상, 2분 안이 낮은 순)`, "", head, ...parts.routes.map(([n, x]) => line(n, x)),
  ].join("\n");
  console.log(text);
  const fs = await import("node:fs");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
  const json = arg("--json", null);
  if (json) fs.writeFileSync(json, JSON.stringify({ start, end: endMs, verdict: v, places: [...sums, ...skipped], all: s, own, results: all, raw: live.map((p) => ({ name: p.name, samples: p.samples, alone: p.alone, routes: p.routes.map((x) => ({ id: x.id, no: x.no, target: x.target, tracks: [...x.tracks] })) })) }));
  if (process.env.GITHUB_ACTIONS && v.state !== "ok") console.log(`::${v.state === "bad" ? "error" : "warning"} title=도착 예측 ${v.state === "bad" ? "안 맞음" : "판단 불가"}::${v.why.join(" / ")}`);
  return { ok: 0, bad: 1, unknown: 3 }[v.state];
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/arrival_check.mjs")) {
  main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
