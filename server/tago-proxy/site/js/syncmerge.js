// 즐겨찾기 연동에서 이 브라우저와 계정(폰 앱)의 것을 합치는 규칙 (화면·통신 없이: sync.js 가 쓰고, 테스트도 불러옴)
import { stationNorm, lineKey } from "./stations.js";
import { currentId } from "./busdata.js";

// ── 앱과 같은 저장 글 (Favorites.kt FavoriteCodec, HomeWork.kt SavedPlaceCodec, RecentItems.kt RecentLogic) ──
const codec = (sep, letter) => ({
  esc: (s) => String(s ?? "").replace(/\\/g, "\\\\").split(sep).join("\\" + letter).replace(/\n/g, "\\n"),
  un: (s) => s.replace(/\\(.)/g, (_, c) => (c === letter ? sep : c === "n" ? "\n" : c)),
});
const BAR = codec("|", "p"), TAB = codec("\t", "t");
const num = (s) => { const v = parseFloat(s); return Number.isFinite(v) ? v : null; };

export function decodeFavs(text) {
  return String(text || "").split("\n").filter((l) => l.trim()).map((raw) => {
    const p = raw.split("|");
    if (p.length < 8) return { raw, kind: null };
    return { raw, kind: p[0], id: BAR.un(p[1]), name: BAR.un(p[2]), sub: BAR.un(p[3]), city: BAR.un(p[4]), lat: num(p[5]), lng: num(p[6]), extra: BAR.un(p[7]) };
  });
}
const favLine = (f) => [f.kind, BAR.esc(f.id), BAR.esc(f.name), BAR.esc(f.sub), BAR.esc(f.city), f.lat ?? "", f.lng ?? "", BAR.esc(f.extra)].join("|");
export function decodeRecent(text) {
  return String(text || "").split("\n").filter((l) => l.trim()).map((raw) => {
    const p = raw.split("\t");
    if (p.length < 9) return { raw, kind: null, at: 0 };
    return { raw, kind: p[0], name: TAB.un(p[1]), sub: TAB.un(p[2]), id: TAB.un(p[3]), city: TAB.un(p[4]), lat: num(p[5]), lng: num(p[6]), extra: TAB.un(p[7]), at: +p[8] || 0 };
  });
}
const recLine = (r) => [r.kind, TAB.esc(r.name), TAB.esc(r.sub), TAB.esc(r.id), TAB.esc(r.city), r.lat ?? "", r.lng ?? "", TAB.esc(r.extra), r.at].join("\t");
export const encodeSaved = (p) => (p ? `${BAR.esc(p.name)}|${p.lat}|${p.lng}` : "");
export function decodeSaved(text) {
  const p = String(text || "").split("|");
  if (p.length !== 3) return null;
  const lat = num(p[1]), lng = num(p[2]);
  return lat == null || lng == null ? null : { name: BAR.un(p[0]), lat, lng, address: null };
}

// ── 역 맞추기: 앱은 역 묶음(환승역 하나), 웹은 노선마다 한 역 → 역 목록 파일의 묶음으로 같은 역인지 봄 ──
export function stationKeyer(groups) {
  const byName = new Map();
  for (const g of groups) { if (!byName.has(g.name)) byName.set(g.name, []); byName.get(g.name).push(g); }
  /** 역 → 묶음 (못 찾으면 null). line: "2호선" 이나 "2호선·신분당선" */
  const group = (s) => {
    const list = byName.get(stationNorm(s.name)) || [];
    if (list.length < 2) return list[0] || null;
    if (s.lat != null && s.lng != null) return list.reduce((a, b) => (Math.hypot(b.lat - s.lat, b.lng - s.lng) < Math.hypot(a.lat - s.lat, a.lng - s.lng) ? b : a));
    const want = String(s.line || "").split("·").map(lineKey).filter(Boolean);
    const has = (g, same) => g.lines.some((l) => want.some((w) => same(lineKey(l), w)));
    return list.find((g) => has(g, (l, w) => l === w)) || list.find((g) => has(g, (l, w) => l.endsWith(w) || w.endsWith(l))) || list[0];
  };
  const key = (s) => { const g = group(s); return g ? `${g.name}@${g.lat.toFixed(2)},${g.lng.toFixed(2)}` : stationNorm(s.name) + "/" + String(s.line || "").split("·")[0]; };
  return { group, key };
}

export const FAV = "bus__favorites", REC = "recent_items__items";
const PLACES = { home: "bus__saved_home", work: "bus__saved_work", school: "bus__saved_school" };
const MAX_FAV = 30, MAX_REC = 10, MAX_REC_ALL = 60;
const placeKey = (p) => `${p.name}|${(+p.lat).toFixed(5)},${(+p.lng).toFixed(5)}`;

/**
 * 이 브라우저(local)와 계정(cloud: 칸 이름 → 글)을 합침. base: 지난번 맞춘 모습(처음이면 null).
 * st: stationKeyer, webStation(역) → 웹에서 여는 역 {id, name, line} 또는 null(아직 모름: 이번엔 건너뜀).
 * → {put: 계정에서 바꿀 칸만, local: 이 브라우저의 새 모습, base}
 */
export function merge(local, cloud, base, { st, webStation = () => null, now = Date.now() }) {
  const put = {}, out = {}, nb = { places: {}, rec: {}, front: {} };
  const stopKey = (s) => currentId(String(s.id));

  // 즐겨찾기
  const favs = decodeFavs(cloud[FAV]).map((f) => ({ ...f, key: f.kind === "Stop" ? "Stop:" + stopKey(f) : f.kind === "Station" ? "Station:" + st.key({ ...f, line: f.sub }) : f.kind === "Route" ? "Route:" + f.id : null }));
  const mine = [...local.favStops.map((s) => ({ key: "Stop:" + stopKey(s), v: s })), ...local.favStations.map((s) => ({ key: "Station:" + st.key(s), v: s })), ...(local.favRoutes || []).map((r) => ({ key: "Route:" + r.id, v: r }))];
  const mineKeys = new Set(mine.map((m) => m.key)), was = new Set(base?.favs || []);
  const gone = new Set([...was].filter((k) => !mineKeys.has(k)));
  const have = new Set(favs.map((f) => f.key)), fresh = [];
  for (const m of mine) {
    if (was.has(m.key) || have.has(m.key)) continue;
    have.add(m.key);
    const s = m.v, g = m.key.startsWith("Station:") ? st.group(s) : null;
    fresh.push({ key: m.key, raw: m.key.startsWith("Route:") ? favLine({ kind: "Route", id: s.id, name: s.no, sub: s.start && s.end ? `${s.start} ↔ ${s.end}` : "", city: s.city, extra: s.type }) : m.key.startsWith("Stop:") ? favLine({ kind: "Stop", id: s.id, name: s.name, sub: s.no, city: s.city, lat: s.lat, lng: s.lng, extra: s.no })
      : favLine({ kind: "Station", id: s.id, name: s.name, sub: s.line, city: "", lat: g?.lat, lng: g?.lng, extra: "" }) });
  }
  const favNow = [...fresh, ...favs.filter((f) => !f.key || !gone.has(f.key))];
  if (fresh.length || favNow.length !== favs.length) put[FAV] = favNow.map((f) => f.raw).join("\n");
  const keep = new Set(favNow.map((f) => f.key));
  const favList = (kind, items, conv) => {
    const list = items.filter((m) => m.key.startsWith(kind + ":") && keep.has(m.key)).map((m) => m.v), seen = new Set(items.map((m) => m.key));
    for (const f of favNow) {
      if (f.kind !== kind || seen.has(f.key) || list.length >= MAX_FAV) continue;
      const v = conv(f);
      if (v) { list.push(v); seen.add(f.key); }
    }
    return list;
  };
  out.favStops = favList("Stop", mine, (f) => (f.lat == null || f.lng == null ? null : { id: f.id, name: f.name, lat: f.lat, lng: f.lng, no: f.extra || f.sub || null, city: f.city, routes: [] }));
  out.favStations = favList("Station", mine, (f) => webStation({ ...f, line: f.sub }));
  out.favRoutes = favList("Route", mine, (f) => { const [start, end] = f.sub.split(" ↔ "); return { id: f.id, no: f.name, type: f.extra || null, city: f.city, start: start || null, end: end || null }; });
  nb.favs = [...new Set([...out.favRoutes.map((r) => "Route:" + r.id), ...out.favStops.map((s) => "Stop:" + stopKey(s)), ...out.favStations.map((s) => "Station:" + st.key(s))])];

  // 집·회사·학교
  for (const [k, field] of Object.entries(PLACES)) {
    const a = encodeSaved(local[k]), has = cloud[field] !== undefined, b = has ? encodeSaved(decodeSaved(cloud[field])) : "", o = base ? base.places?.[k] ?? "" : null;
    const useMine = a === b || (o === null ? !b : a !== o);
    out[k] = useMine ? local[k] : decodeSaved(cloud[field]);
    if (useMine && a !== b) put[field] = a;
    nb.places[k] = useMine ? a : b;
  }

  // 최근 기록: 검색어와 노선은 앱에만 있어 그대로 둠
  let recs = decodeRecent(cloud[REC]).map((r) => ({ ...r, key: r.kind === "Stop" ? "Stop:" + stopKey(r) : r.kind === "Station" ? "Station:" + st.key({ ...r, line: r.sub }) : r.kind === "Place" && r.lat != null && r.lng != null ? "Place:" + placeKey(r) : null }));
  let recChanged = false, tick = 0;
  const kinds = {
    Stop: ["recStops", (s) => "Stop:" + stopKey(s), (s) => ({ name: s.name, sub: s.no, id: s.id, city: s.city, lat: s.lat, lng: s.lng, extra: s.no }), (r) => (r.lat == null || r.lng == null ? null : { id: r.id, name: r.name, lat: r.lat, lng: r.lng, no: r.extra || r.sub || null, city: r.city, routes: [] })],
    Station: ["recStations", (s) => "Station:" + st.key(s), (s) => { const g = st.group(s); return { name: s.name, sub: s.line, id: s.id, city: "", lat: g?.lat, lng: g?.lng, extra: "" }; }, (r) => webStation({ ...r, line: r.sub })],
    Place: ["recPlaces", (p) => "Place:" + placeKey(p), (p) => ({ name: p.name, sub: p.address, id: "", city: "", lat: p.lat, lng: p.lng, extra: "" }), (r) => ({ name: r.name, lat: r.lat, lng: r.lng, address: r.sub || null })],
  };
  for (const [kind, [field, keyOf, toCloud]] of Object.entries(kinds)) {
    const list = local[field], old = new Set(base?.rec?.[kind] || []);
    // 이 브라우저에서 「지우기」를 누름 (하나씩 밀려난 것은 지운 것으로 보지 않음)
    if (!list.length && old.size) { const n = recs.length; recs = recs.filter((r) => r.kind !== kind); if (recs.length !== n) recChanged = true; }
    list.forEach((s, i) => {
      const key = keyOf(s), hit = recs.find((r) => r.key === key);
      if (!hit && !old.has(key)) { const r = { kind, ...toCloud(s), key, at: now - tick++ }; recs.push({ ...r, raw: recLine(r) }); recChanged = true; }
      // 다시 열어 맨 앞으로 온 것
      else if (hit && base && i === 0 && base.front?.[kind] !== key && hit.kind) { hit.at = now - tick++; hit.raw = recLine(hit); recChanged = true; }
    });
  }
  if (recChanged) recs = recs.map((r, i) => ({ r, i })).sort((a, b) => b.r.at - a.r.at || a.i - b.i).map((x) => x.r).slice(0, MAX_REC_ALL);
  if (recChanged) put[REC] = recs.map((r) => r.raw).join("\n");
  for (const [kind, [field, keyOf, , conv]] of Object.entries(kinds)) {
    const byKey = new Map(local[field].map((s) => [keyOf(s), s])), list = [], seen = new Set();
    for (const r of recs.filter((x) => x.kind === kind && x.key).sort((a, b) => b.at - a.at)) {
      if (seen.has(r.key) || list.length >= MAX_REC) continue;
      const v = byKey.get(r.key) || conv(r);
      if (v) { list.push(v); seen.add(r.key); }
    }
    out[field] = list;
    nb.rec[kind] = list.map(keyOf);
    nb.front[kind] = nb.rec[kind][0] || null;
  }
  return { put, local: out, base: nb };
}
