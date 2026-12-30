// 시도별 자료 점검 (2026-12-21 사용자 "시도별 점검기 만들어줘"). 웹 설정 → 관리자 "시도별 자료".
//  - 버스 자료(일주일마다): 웹 자료 manifest.json 의 sido (pipeline/build_web_data.py sido_summary)
//    정류장·노선 수, 정류장 순서·첫막차·실제 도로 경로·실시간이 있는 노선 수
//  - 도로 소통(실시간): 예약 작업이 1분에 한 칸씩 국도·지방도 소통 칸(65칸)을 받아 속도가 온 링크 수를 적음 (cov_road).
//    칸·시도별 평소 링크 수(road_links/index.json 의 n, pipeline/build_road_links.py --stops)로 시도별 수신률을 냄

export const ROAD_FRESH_MS = 3 * 3600 * 1000;
const IDX_KEEP_MS = 3600 * 1000;
let idxMemo = null;
let expMemo = null;

async function assetJson(env, path) {
  const r = await env.ASSETS.fetch(new Request("https://assets.local/" + path));
  return r.ok ? r.json() : null;
}

async function roadIndex(env, now) {
  if (idxMemo && now - idxMemo.at < IDX_KEEP_MS) return idxMemo.v;
  const v = await assetJson(env, "data/files/road_links/index.json").catch(() => null);
  if (v) idxMemo = { at: now, v };
  return v;
}
/** 도시고속 본선 링크 (express.json): 중계가 같은 칸으로 함께 주지만 평소 링크 수(n)에는 없어, 받은 수에서도 뺌 */
async function expressIds(env, now) {
  if (expMemo && now - expMemo.at < IDX_KEEP_MS) return expMemo.v;
  const j = await assetJson(env, "data/files/road_links/express.json").catch(() => null);
  const v = new Set((j?.l || []).map((l) => l[0]));
  if (j) expMemo = { at: now, v };
  return v;
}
export function _resetCoverageMemo() { idxMemo = null; expMemo = null; }

async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS cov_road (tile TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS poll_meta (k TEXT PRIMARY KEY, v REAL NOT NULL)").run();
}

/**
 * 예약 작업 한 번에 한 칸: [getTile](칸) → {s: {링크: 시속}, pending} 로 속도 온 링크 수를 적음.
 * 중계가 아직 준비 중(pending)이거나 실패하면 그 칸을 다음 번에 다시
 */
export async function coverageStep(env, getTile, now = Date.now()) {
  if (!env.DB || !env.ASSETS) return null;
  const idx = await roadIndex(env, now);
  const tiles = idx && idx.tiles;
  if (!tiles || !tiles.length) return null;
  await ensure(env.DB);
  const cur = (await env.DB.prepare("SELECT v FROM poll_meta WHERE k = 'cov:cur'").first())?.v || 0;
  const tile = tiles[cur % tiles.length];
  const j = await getTile(tile).catch(() => null);
  if (!j || j.pending || !j.s) return { tile, skipped: true };
  const skip = await expressIds(env, now);
  const n = Object.keys(j.s).filter((id) => !skip.has(id)).length;
  await env.DB.prepare("INSERT INTO cov_road (tile, n, at) VALUES (?, ?, ?) ON CONFLICT(tile) DO UPDATE SET n = excluded.n, at = excluded.at").bind(tile, n, now).run();
  await env.DB.prepare("INSERT INTO poll_meta (k, v) VALUES ('cov:cur', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind((cur + 1) % tiles.length).run();
  return { tile, n };
}

/**
 * 칸별 평소 링크 수 {칸: {시도: 수}} 와 칸별 지금 받은 수 {칸: {n, at}} → 시도마다 {pct, tiles: 그 시도가 걸친 칸, checked: 3시간 안에 확인한 칸}.
 * 칸 하나의 수신률(받은 수 / 평소 수)을 그 칸에 있는 시도 링크 수만큼 나눠 줌 (100% 넘으면 100%)
 */
export function roadBySido(counts, got, now = Date.now()) {
  const acc = {};
  for (const [tile, by] of Object.entries(counts || {})) {
    const total = Object.values(by).reduce((a, b) => a + b, 0);
    const g = got[tile];
    const fresh = g && now - g.at < ROAD_FRESH_MS;
    const rate = fresh && total ? Math.min(1, g.n / total) : null;
    for (const [s, n] of Object.entries(by)) {
      if (s === "?") continue;
      const a = (acc[s] ||= { want: 0, recv: 0, tiles: 0, checked: 0 });
      a.tiles += 1;
      if (rate == null) continue;
      a.checked += 1;
      a.want += n;
      a.recv += n * rate;
    }
  }
  const out = {};
  for (const [s, a] of Object.entries(acc)) out[s] = { pct: a.want ? Math.round((a.recv / a.want) * 100) : null, tiles: a.tiles, checked: a.checked };
  return out;
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

/** 시도 하나의 점검 결과에서 눈여겨볼 것 (글 목록) */
export function sidoWarnings(r) {
  const w = [];
  const all = r.routes + (r.gbis || 0);
  if (!r.stops) w.push("정류장 자료 없음");
  if (!all) w.push("노선 자료 없음");
  if (r.routes && r.seq / r.routes < 0.9) w.push(`정류장 순서 없는 노선 ${r.routes - r.seq}개`);
  if (r.routes && r.times / r.routes < 0.5) w.push(`첫차·막차 없는 노선 ${r.routes - r.times}개`);
  if (all && r.shape / all < 0.8) w.push(`실제 경로 없는 노선 ${all - r.shape}개`);
  if (r.road && r.road.pct != null && r.road.pct < 50) w.push(`도로 소통 수신 ${r.road.pct}%`);
  return w;
}

/** /w/coverage */
export async function handleCoverage(env, now = Date.now()) {
  const head = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
  if (!env.ASSETS) return new Response(JSON.stringify({ error: "no assets" }), { status: 503, headers: head });
  const m = (await assetJson(env, "data/manifest.json").catch(() => null)) || {};
  const idx = await roadIndex(env, now);
  let rows = [];
  if (env.DB) {
    try { await ensure(env.DB); rows = (await env.DB.prepare("SELECT tile, n, at FROM cov_road").all()).results || []; } catch { rows = []; }
  }
  const got = Object.fromEntries(rows.map((r) => [r.tile, { n: r.n, at: r.at }]));
  const road = roadBySido(idx && idx.n, got, now);
  const names = [...new Set([...Object.keys(m.sido || {}), ...Object.keys(road)])];
  const sido = names.map((name) => {
    const b = (m.sido || {})[name] || { stops: 0, routes: 0, seq: 0, times: 0, shape: 0, realtime: 0, gbis: 0 };
    const r = { name, ...b, road: road[name] || null };
    const all = b.routes + (b.gbis || 0);
    r.pct = { seq: pct(b.seq, b.routes), times: pct(b.times, b.routes), shape: pct(b.shape, all), realtime: pct(b.realtime, b.routes) };
    r.warn = sidoWarnings(r);
    return r;
  });
  const builtMs = m.built ? m.built * 1000 : null;
  return new Response(JSON.stringify({
    now, built: builtMs, dbVersion: m.dbVersion || null,
    // 버스 자료는 일주일마다 새로 만듦: 열흘 넘으면 갱신이 멈춘 것
    stale: builtMs != null && now - builtMs > 10 * 86400 * 1000,
    hasBus: !!m.sido,
    roadAt: rows.length ? Math.max(...rows.map((r) => r.at)) : null,
    roadTiles: idx && idx.tiles ? idx.tiles.length : 0,
    roadChecked: rows.filter((r) => now - r.at < ROAD_FRESH_MS).length,
    sido,
  }), { headers: head });
}
