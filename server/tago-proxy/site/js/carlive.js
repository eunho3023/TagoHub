// 자동차 길찾기 시간에 지금 도로 속도를 넣음 (2026-12-22). 앱 data/CarLive.kt 와 같은 방법.
// 찾은 길(carroute.js route 의 parts)의 링크를 시작·끝 노드로 소통 자료 링크(ex_links·road_links·road_links_city)와 맞추고,
// 국가교통정보센터 시속(고속도로는 한국도로공사도)으로 그 구간 시간을 다시 셈. 자료가 없는 구간은 제한속도 어림 그대로.
// 막혀서 늦어지면 avoidJam 이 막힌 구간을 지금 속도로 쳐서 길을 다시 골라 봄. 서버에는 0.5도(약 50km) 칸 번호만 보냄 (출발·도착·경로는 보내지 않음).

/** 같은 길의 앞뒤 몇 m 안에 자료가 있으면 빈 구간도 그 속도로 볼지 [고속국도, 그 밖] */
const FILL_M = [5000, 1000];
/** 소통 속도에는 신호 대기가 들어 있어서 갈림길에서 따로 더한 시간(초)을 이만큼 뺌 */
const WAIT_CUT = 8;
const ROAD_TILES = 10, CITY_TILES = 8;
export const LIVE_TIMEOUT_MS = 6000;

/** 링크 모양 파일 글자에서 [want] ("시작>끝") 에 드는 링크만 → Map("시작>끝" → [링크, 도로공사 검지기|""]) */
export function linkPairs(text, want) {
  const out = new Map(), re = /\["(\d+)",(\d+),(\d+),"(?:[^"\\]|\\.)*",(?:"([^"]*)")?/g;
  for (let m; (m = re.exec(text || ""));) { const k = m[2] + ">" + m[3]; if (want.has(k)) out.set(k, [m[1], m[4] || ""]); }
  return out;
}

/** 소통 상태 (앱 DriveRoad.trafficState 와 같은 번호): 4 원활 · 3 서행 · 1 정체. 기준은 지도 소통 색과 같게 */
export function liveState(v, p) {
  const [a, b] = p.rank <= 2 ? [70, 40] : p.spd <= 30 ? [20, 10] : p.rank === 4 || p.rank === 7 ? [30, 15] : [40, 20];
  return v >= a ? 4 : v >= b ? 3 : 1;
}

/** 길 [r] 의 구간마다 [speeds] (시속, 모르면 0) 를 넣어 시간을 다시 셈. 자료가 하나도 없으면 [r] 그대로 */
export function applyLive(r, speeds) {
  const ps = r.parts || [], n = ps.length;
  if (!speeds.some((v) => v > 0)) return r;
  const same = (i, j) => ps[i].rank === ps[j].rank && ps[i].name === ps[j].name && !ps[j].ramp;
  const near = (i, step) => {
    const max = FILL_M[ps[i].rank === 1 ? 0 : 1];
    for (let j = i + step, d = 0; j >= 0 && j < n && d <= max && same(i, j); d += ps[j].m, j += step) if (speeds[j] > 0) return speeds[j];
    return 0;
  };
  const v = ps.map((p, i) => {
    if (p.ramp) return 0;
    let s = speeds[i];
    if (!(s > 0)) { const q = [near(i, -1), near(i, 1)].filter(Boolean); s = q.length ? q.reduce((a, b) => a + b, 0) / q.length : 0; }
    return s > 0 ? Math.max(3, Math.min(s, p.spd)) : 0;
  });
  let sec = 0, have = 0, all = 0;
  const roads = [];
  ps.forEach((p, i) => {
    const wait = i && v[i - 1] ? Math.max(0, p.wait - WAIT_CUT) : p.wait;
    const t = (v[i] ? p.m / (v[i] / 3.6) : p.sec) + wait, state = v[i] ? liveState(v[i], p) : 0;
    sec += t; all += p.m; if (v[i]) have += p.m;
    const last = roads[roads.length - 1];
    if (last && last.name === p.name && last.state === state) { last.m += p.m; last.sec += t; last.pts.push(...p.pts.slice(1)); }
    else roads.push({ name: p.name, state, m: p.m, sec: t, pts: p.pts.slice() });
  });
  return { ...r, est: r.est ?? r.sec, speeds: new Map(ps.flatMap((p, i) => (v[i] > 0 && p.a != null ? [[p.a + ">" + p.b, v[i]]] : []))), sec: Math.round(sec), roads: roads.map((x) => ({ ...x, m: Math.round(x.m), sec: Math.round(x.sec) })), live: { m: have, all } };
}

/** 구간이 놓인 [T]도 칸 번호 (가운데 점) */
const tileOf = (p, n) => { const c = p.pts[p.pts.length >> 1]; return `${Math.floor(c[1] * n)}_${Math.floor(c[0] * n)}`; };
/** 지나는 거리가 긴 칸부터 [max] 개 */
function topTiles(parts, n, max, min) {
  const m = new Map();
  for (const p of parts) { const k = tileOf(p, n); m.set(k, (m.get(k) || 0) + p.m); }
  return [...m].filter((x) => x[1] >= min).sort((a, b) => b[1] - a[1]).slice(0, max).map((x) => x[0]);
}

/**
 * 지금 속도를 받아 넣은 길. [io] = { text(경로) 자료 파일 글자, highway() → {s, v}|null, road(칸, 시내인지) → {링크: 시속}|null (오래된 것은 null) }.
 * [ms] 안에 못 받거나 실패하면 [r] 그대로 (길 안내를 늦추지 않게)
 */
export async function withLive(r, io, ms = LIVE_TIMEOUT_MS) {
  if (!r || r.plain || !r.parts?.length) return r;
  const key = (p) => p.a + ">" + p.b, speed = new Map();
  const none = () => null;
  const take = async (textP, flowP, want) => {
    if (!want.size) return;
    const [text, flow] = await Promise.all([textP.catch(none), flowP.catch(none)]);
    if (!text || !flow) return;
    for (const [k, [id, vds]] of linkPairs(text, want)) { const v = flow(id, vds); if (v > 0) speed.set(k, v); }
  };
  const main = r.parts.filter((p) => !p.ramp), jobs = [];
  const hw = main.filter((p) => p.rank === 1);
  if (hw.length) jobs.push(take(io.text("data/files/ex_links.json"), io.highway().then((x) => x && ((id, vds) => x.s?.[id] || (vds && x.v?.[vds]?.[1]) || 0)), new Set(hw.map(key))));
  const roads = main.filter((p) => p.rank >= 3 && p.rank <= 6), city = main.filter((p) => p.rank === 7);
  const asFn = (s) => s && ((id) => s[id] || 0);
  for (const t of topTiles(roads, 2, ROAD_TILES, 300)) jobs.push(take(io.text(`data/files/road_links/${t}.json`), io.road(t, false).then(asFn), new Set(roads.filter((p) => tileOf(p, 2) === t).map(key))));
  // 도시고속도로(강변북로·올림픽대로·신천대로…): 링크 목록은 한 파일, 속도는 국도와 같은 칸 (2026-12-30. 전에는 막혀도 제한속도로 셌음)
  const express = main.filter((p) => p.rank === 2);
  for (const t of topTiles(express, 2, ROAD_TILES, 100)) jobs.push(take(io.text("data/files/road_links/express.json"), io.road(t, false).then(asFn), new Set(express.filter((p) => tileOf(p, 2) === t).map(key))));
  for (const t of topTiles(city, 10, CITY_TILES, 200)) jobs.push(take(io.text(`data/files/road_links_city/${t}.json`), io.road(t.split("_").map((x) => Math.floor(x / 5)).join("_"), true).then(asFn), new Set(city.filter((p) => tileOf(p, 10) === t).map(key))));
  if (!jobs.length) return r;
  let timer;
  await Promise.race([Promise.all(jobs).catch(none), new Promise((ok) => { timer = setTimeout(ok, ms); })]);
  clearTimeout(timer);
  return applyLive(r, r.parts.map((p) => (p.ramp ? 0 : speed.get(key(p)) || 0)));
}

/** 막힘 피하기: 이만큼(초, 비율) 늦어졌을 때만 다시 찾고, 이만큼 빨라야 바꿈 */
const JAM_S = 120, JAM_PART = 0.05, ROUNDS = 3;
/** 지금 속도를 모르는 구간은 그만큼 더 걸릴 수 있다고 보고 견줌 (자료 없는 길이 빨라 보이기만 하는 것을 막음) */
const cautious = (r) => r.sec * (1 + 0.2 * (1 - (r.live ? r.live.m / Math.max(1, r.live.all) : 0)));
/**
 * 지금 속도를 넣은 길 [r] 이 막혀 늦어졌으면, 아는 속도로 쳐서 다시 찾아(find(속도 Map)) 지금 속도를 넣어(live(길)) 더 빠른 쪽.
 * 바꿨으면 답의 saved 에 빨라진 초. 새 길도 막혔으면 그 속도까지 넣어 ROUNDS 번까지
 */
export async function avoidJam(r, find, live) {
  const need = (sec) => Math.max(JAM_S, sec * JAM_PART);
  if (!r?.speeds?.size || r.sec - r.est < need(r.est)) return r;
  const known = new Map(r.speeds), keyOf = (x) => x.parts.map((p) => p.a + ">" + p.b).join(" "), seen = new Set([keyOf(r)]);
  let best = r;
  for (let i = 0; i < ROUNDS; i++) {
    const found = await find(known).catch(() => null);
    if (!found?.parts?.length || seen.has(keyOf(found))) break;
    seen.add(keyOf(found));
    const x = await live(found);
    for (const [k, v] of x.speeds || []) known.set(k, v);
    if (cautious(x) < cautious(best)) best = x;
  }
  return best !== r && cautious(r) - cautious(best) >= need(best.sec) && best.sec < r.sec ? { ...best, saved: r.sec - best.sec } : r;
}

/** 화면 안내 글: 지금 속도를 얼마나 넣었는지 */
export function liveNote(live, at = null, now = Date.now()) {
  const pct = live && live.all ? Math.round((live.m / live.all) * 100) : 0;
  const min = at == null ? 0 : Math.floor((now - at) / 60000);
  return pct >= 1 ? `길의 ${pct}%는 ${min >= 20 ? min + "분 전" : "지금"} 도로 속도로, 나머지는 제한속도로 어림한 시간이에요` : "시간은 제한속도로 어림해서 지금 막힘은 반영되지 않아요";
}
