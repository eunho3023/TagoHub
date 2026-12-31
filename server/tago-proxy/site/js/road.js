// 도로 자료: 한국도로공사 돌발·정체·휴게소 주유 가격(서버 /w/ex/), 실시간 신호등(서울·울산, /w/signal/). 지도 층(topis.js)과 휴게소 카드(roadlayers.js)가 씀
import { getText, esc, cachedText } from "./core.js";
import { flowFresh } from "./flowage.js";
import { joinLists } from "./parking.js";

const RED = "#D7262E";
const dist = (m) => (m >= 1000 ? `${Math.floor(m / 1000)}.${Math.floor((m % 1000) / 100)}km` : m + "m");

// ── 자료 ──
function parse(body) {
  const root = JSON.parse(body);
  if (root.code && String(root.code).toUpperCase() !== "SUCCESS") throw new Error(root.message || root.code);
  const rows = Object.values(root).find((v) => Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object")) || [];
  return [rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? null : String(v).trim()]).filter(([, v]) => v && v !== "null"))), parseInt(root.count, 10) || null];
}
async function allRows(path) {
  const [first, total] = parse(await getText("w/ex/" + path, { pageNo: 1 }));
  if (!total || first.length < 99 || first.length >= total) return first;
  const pages = Math.min(20, Math.ceil(total / 99));
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => getText("w/ex/" + path, { pageNo: i + 2 }).then((b) => parse(b)[0]).catch(() => [])));
  return first.concat(...rest);
}
const inKr = (la, lo) => la >= 30 && la <= 40 && lo >= 123 && lo <= 133;
export async function incidents() {
  const seen = new Set();
  return (await allRows("burstInfo/realTimeSms")).filter((r) => r.accType !== "이벤트/홍보" && !/종료|완료|해제/.test(r.accProcessNM || "")).map((r) => {
    const text = (r.smsText || "").replace(/\*/g, "").trim(), la = parseFloat(r.latitude), lo = parseFloat(r.altitude);
    const ok = inKr(la, lo);
    return { id: [r.nosunNM, r.seriesNM, r.accDate, r.accHour, text.slice(0, 20)].join("|"), kind: r.accType || "돌발", road: r.roadNM, text, place: r.accPointNM,
      dir: r.startEndTypeCode, status: r.accProcessNM, time: [r.accDate, (r.accHour || "").slice(0, 5)].filter(Boolean).join(" ") || null,
      jam: parseInt(r.lateLength, 10) > 0 ? parseInt(r.lateLength, 10) : null, lat: ok ? la : null, lng: ok ? lo : null };
  }).filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((a, b) => (b.time || "").localeCompare(a.time || ""));
}
let vdsP = null;
/** 측정한 지 오래됐거나 측정 시각을 모르는 정체는 뺌. 모두 오래됐으면(도로공사 자료가 멈춤, 2026-12-24 두 시간 전 정체가 지금 것처럼 남아 있었음) 못 받은 것으로 */
export function freshJams(rows, now = Date.now()) {
  const ok = rows.filter((r) => flowFresh((r.stdDate || "") + (r.stdHour || "") || "없음", now, now));
  if (rows.length && !ok.length) throw new Error("old");
  return ok;
}
export async function jams() {
  if (!vdsP) vdsP = cachedText("data/files/ex_vds.json").then(JSON.parse).catch(() => ({}));
  const [rows, vds] = await Promise.all([allRows("odtraffic/trafficAmountByCongest").then((v) => freshJams(v)), vdsP]);
  const groups = new Map();
  for (const r of rows) { const k = (r.conzoneId || r.vdsId) + ":" + (r.updownTypeCode || ""); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  return [...groups].map(([k, g]) => {
    const r = g.reduce((a, b) => ((parseFloat(b.speed) ?? 1e9) < (parseFloat(a.speed) ?? 1e9) ? b : a));
    const pos = vds[r.vdsId] || g.map((x) => vds[x.vdsId]).find(Boolean);
    return { id: k, route: r.routeName || "", zone: r.conzoneName || "", speed: r.speed != null ? Math.trunc(parseFloat(r.speed)) : null,
      dir: { S: "기점 방향", E: "종점 방향" }[r.updownTypeCode] || null, time: r.stdHour && r.stdHour.length >= 4 ? r.stdHour.slice(0, 2) + ":" + r.stdHour.slice(2, 4) : null,
      lat: pos ? +pos[0] : null, lng: pos ? +pos[1] : null };
  }).sort((a, b) => (a.speed ?? 1e9) - (b.speed ?? 1e9));
}
export async function gasPrices() {
  const w = (v) => { const n = parseInt((v || "").replace(/\D/g, ""), 10); return n > 0 ? n : null; };
  const seen = new Set();
  return (await allRows("business/curStateStation")).filter((r) => r.serviceAreaName).map((r) => ({
    name: r.serviceAreaName, route: r.routeName, dir: r.direction, company: r.oilCompany, gasoline: w(r.gasolinePrice), diesel: w(r.diselPrice), lpg: r.lpgYn !== "N" ? w(r.lpgPrice) : null,
  })).filter((g) => !seen.has(g.name + "|" + g.dir) && seen.add(g.name + "|" + g.dir)).sort((a, b) => (a.gasoline ?? 1e9) - (b.gasoline ?? 1e9) || a.name.localeCompare(b.name));
}

// 신호등
const DIRS = { nt: "북쪽", ne: "북동쪽", et: "동쪽", se: "남동쪽", st: "남쪽", sw: "남서쪽", wt: "서쪽", nw: "북서쪽" };
const KINDS = { St: "직진", Lt: "좌회전", Pd: "보행자", Ut: "유턴", Bs: "버스", Bc: "자전거" };
const lamp = (s) => ({ "stop-and-remain": "red", "pre-movement": "red", "stop-then-proceed": "redBlink", "stop-then-processed": "redBlink", "protected-movement-allowed": "green",
  "permissive-movement-allowed": "green", "protected-clearance": "yellow", "permissive-clearance": "yellow", "caution-conflicting-traffic": "yellowBlink" })[s.trim().toLowerCase()] || "off";
const lampColor = (c) => (c.startsWith("red") ? RED : c.startsWith("yellow") ? "#F2B600" : c === "green" ? "#2E9E5B" : "#9E9E9E");
const lampLabel = (c) => ({ red: "적색", redBlink: "적색 점멸", yellow: "황색", yellowBlink: "황색 점멸", green: "녹색" })[c] || "정보 없음";
function sortSig(states, remains) {
  const d = Object.keys(DIRS), k = Object.keys(KINDS);
  return [...states.keys()].sort((a, b) => d.indexOf(a.split("|")[0]) - d.indexOf(b.split("|")[0]) || k.indexOf(a.split("|")[1]) - k.indexOf(b.split("|")[1]))
    .map((key) => ({ dir: key.split("|")[0], kind: key.split("|")[1], color: lamp(states.get(key)), remainMs: remains.get(key) ?? null }));
}
function ulsanItems(j) { const b = j.body || j.response?.body; const it = b?.items?.item ?? b?.items; return Array.isArray(it) ? it : it ? [it] : []; }
let spotsP = null;
/** 실시간 신호 교차로 (서울·울산). 한쪽이라도 못 받았으면 목록에 failed 를 붙이고 1분 뒤부터 다시 물음 */
export function spots() {
  if (!spotsP) spotsP = Promise.all([
    cachedText("data/files/seoul_signals.tsv").then((t) => t.split("\n").map((l) => l.split("\t")).filter((f) => f.length >= 4 && f[0].trim() && Number.isFinite(+f[2]))
      .map((f) => ({ id: "seoul:" + f[0].trim(), name: f[1].trim() || "교차로", lat: +f[2], lng: +f[3] }))).catch(() => null),
    getText("w/signal/ulsan/map").then((t) => ulsanItems(JSON.parse(t)).filter((m) => m.crsrdId && Number.isFinite(+m.mapCtptIntLat))
      .map((m) => ({ id: "ulsan:" + m.crsrdId, name: m.crsrdNm || "교차로", lat: +m.mapCtptIntLat, lng: +m.mapCtptIntLot }))).catch(() => null),
  ]).then((lists) => {
    const out = joinLists(lists);
    if (out.failed) setTimeout(() => { spotsP = null; }, 60000);
    return out;
  });
  return spotsP;
}
async function signalNow(spot) {
  const states = new Map(), remains = new Map();
  if (spot.id.startsWith("seoul:")) {
    const rows = [JSON.parse(await getText("w/signal/seoul/" + spot.id.slice(6)))].flat(3).filter((x) => x && x.itstId);
    const r = rows.sort((a, b) => (+b.trsmUtcTime || 0) - (+a.trsmUtcTime || 0))[0];
    if (!r) return [];
    for (const [k, v] of Object.entries(r)) {
      const m = /^(nt|et|st|wt|ne|se|sw|nw)(Bs|Bc|Lt|Pd|St|Ut)sg(StatNm|RmdrCs)$/.exec(k);
      if (!m || v == null || v === "" || v === "null") continue;
      const key = m[1] + "|" + m[2];
      if (m[3] === "StatNm") states.set(key, String(v)); else if (+v < 36000) remains.set(key, Math.round(+v * 100));
    }
  } else {
    const m0 = ulsanItems(JSON.parse(await getText("w/signal/ulsan/now"))).find((m) => String(m.crsrdId) === spot.id.slice(6));
    if (!m0) return [];
    for (const [k, v] of Object.entries(m0)) {
      const m = /^(nt|et|st|wt|ne|se|sw|nw)(St|Lt|Pd|Ut)sg(SttsNm|RmndCs)$/.exec(k);
      if (!m || v == null || v === "" || v === "null") continue;
      const key = m[1] + "|" + m[2];
      if (m[3] === "SttsNm") states.set(key, String(v)); else if (Number.isFinite(+v)) remains.set(key, Math.trunc(+v));
    }
  }
  return sortSig(states, remains);
}

// ── 지도 층의 카드 (2026-12-22 사용자: 대중교통 탭 "도로" 화면을 없애고 모두 레이어로). 켜기·그리기는 topis.js ──
/** 고속도로 돌발·정체 점은 이 확대부터 (전국을 볼 때부터) */
export const EXROAD_ZOOM = 7;
/** 고속도로 돌발 카드 줄: [제목, 줄…] */
export function burstLines(x) {
  return [[x.kind, x.road, x.dir].filter(Boolean).join(" · "), x.text, [x.place, x.jam && "정체 " + dist(x.jam), x.status].filter(Boolean).join(" · "),
    [x.time, "한국도로공사"].filter(Boolean).join(" · ")].filter(Boolean);
}
/** 고속도로 정체 구간 카드 줄: [제목, 줄…] */
export function jamLines(x) {
  return [[x.route, x.zone].filter(Boolean).join(" ") || "정체 구간", [x.speed != null && `지금 ${x.speed}km/h`, x.dir].filter(Boolean).join(" · "),
    [x.time && x.time + " 기준", "한국도로공사"].filter(Boolean).join(" · ")].filter(Boolean);
}
/** 새로 못 받은 채 이만큼(ms) 지난 신호는 보이지 않음: 남은 초가 0에 멈춘 옛 신호를 지금 것으로 볼 수 있음 */
const SIGNAL_KEEP_MS = 10000;
/** 실시간 신호 카드 내용. passed: 받은 뒤 지난 ms, failed: 마지막에 물은 것을 받지 못했는지 */
export function signalHtml(name, now, passed, failed = false) {
  if (failed && now && passed > SIGNAL_KEEP_MS) now = null;
  const body = now == null && failed ? "<small>지금 신호를 받지 못했어요 · 다시 받는 중이에요</small>" : now == null ? "<small>지금 신호를 불러오는 중...</small>" : !now.length ? "<small>이 교차로는 지금 신호 정보가 없어요</small>" :
    now.map((s) => `<small class="sigrow"><span class="lamp" style="background:${lampColor(s.color)}"></span>${esc((DIRS[s.dir] || s.dir) + " " + (KINDS[s.kind] || s.kind))} · ${lampLabel(s.color)}${s.remainMs != null ? ` <b style="color:${lampColor(s.color)}">${Math.max(0, Math.floor((s.remainMs - passed) / 1000))}초</b>` : ""}</small>`).join("");
  return `<b>${esc(name)}</b>${body}<small>실시간 신호 · 몇 초 늦을 수 있어요. 실제 신호를 꼭 확인하세요</small>`;
}
let stopLive = null;
/** 실시간 신호 카드: 카드가 보이는 동안 2초마다 받고 남은 초를 셈. 카드가 닫히거나 다른 점을 누르면 멈춤 */
export function signalCard(spot) {
  stopLive?.();
  let now = null, got = 0, failed = false, busy = false, missed = 0, asked = 0;
  const box = () => [...document.querySelectorAll("[data-sig]")].find((e) => e.dataset.sig === spot.id && e.getClientRects().length);
  const timer = setInterval(() => {
    const el = box();
    if (!el) { if (++missed > 8) stop(); return; }
    missed = 0;
    el.innerHTML = signalHtml(spot.name, now, Date.now() - got, failed);
    if (busy || document.hidden || Date.now() - asked < 2000) return;
    busy = true; asked = Date.now();
    signalNow(spot).then((v) => { now = v; got = Date.now(); failed = false; }).catch(() => { failed = true; }).finally(() => { busy = false; });
  }, 250);
  const stop = () => { clearInterval(timer); if (stopLive === stop) stopLive = null; };
  stopLive = stop;
  return `<div data-sig="${esc(spot.id)}">${signalHtml(spot.name, null, 0)}</div>`;
}
