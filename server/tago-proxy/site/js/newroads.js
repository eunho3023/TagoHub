// 새로 개통했는데 브이월드 배경 지도 그림에 아직 없는 길을 배경 바로 위에 직접 그림
// (2026-12-25 사용자 "어제 광주강진고속도로가 개통했는데 우리한테는 안 떠"). 자료: site/new_roads.json (pipeline/build_new_roads.py, 국토교통부 표준노드링크).
// 새로 개통한 도시철도(양산선)도 같은 까닭으로 site/new_rails.json (pipeline/build_new_rails.py) 을 받아 그 위에 노선 색으로 그림 (2026-12-31).
// 브이월드 그림에 나오면 자료에서 빼면 됨. 앱(VWorldCanvas.kt)도 같은 파일을 받아 그림
import { decodePolyline } from "./busdata.js";

/** 확대 단계 → 본선 굵기 (브이월드 고속도로 굵기에 맞춤). 연결로는 13단계부터 */
export const mainWidth = (z) => (z <= 8 ? 1.5 : z <= 10 ? 2.5 : z <= 12 ? 3.5 : z <= 14 ? 5 : z <= 16 ? 8 : 12);
export const RAMP_Z = 13, NAME_Z = 11, SHIELD_Z = 9;

/** "영암IC" → ["영암", "IC"], "강진JC" → ["강진", "JC"] (배경 지도처럼 배지와 이름을 나눔) */
export const badge = (s) => (/JC$/.test(s) ? [s.slice(0, -2), "JC"] : [s.replace(/IC$/, ""), "IC"]);

export function parseRoads(json) {
  return (json && Array.isArray(json.roads) ? json.roads : []).map((r) => ({
    name: String(r.name || ""), no: String(r.no || ""),
    kind: r.kind === 103 ? 103 : 101,
    main: (r.main || []).map((s) => decodePolyline(s, 5)).filter((l) => l.length > 1),
    ramp: (r.ramp || []).map((s) => decodePolyline(s, 5)).filter((l) => l.length > 1),
    ic: (r.ic || []).filter((m) => Number.isFinite(m[1]) && Number.isFinite(m[2])),
  }));
}

/** new_rails.json → [{name, color, main: [선…], st: [[역 이름, 위도, 경도]…]}] */
export function parseRails(json) {
  return (json && Array.isArray(json.rails) ? json.rails : []).map((r) => ({
    name: String(r.name || ""), color: /^#[0-9A-Fa-f]{6}$/.test(r.color) ? r.color : "#4B5563",
    main: (r.main || []).map((s) => decodePolyline(s, 5)).filter((l) => l.length > 1),
    st: (r.st || []).filter((m) => Number.isFinite(m[1]) && Number.isFinite(m[2])),
  }));
}
/** 확대 단계 → 노선 굵기 (배경 지도의 지하철 선과 비슷하게) */
export const railWidth = (z) => (z <= 9 ? 1.5 : z <= 11 ? 2.5 : z <= 14 ? 3.5 : 5);
export const STATION_Z = 13;

/** 지도(Leaflet)에 층을 올림. 못 받으면 아무것도 안 그림. night() = 야간 지도인지 → 색 다시 칠하기 함수를 돌려줌 */
export function newRoads(L, map, night) {
  const pane = map.createPane("newroads");
  pane.style.zIndex = 250;                     // 지도 그림(200) 위, 노선·소통 선(400) 아래
  pane.style.pointerEvents = "none";
  const renderer = L.canvas({ pane: "newroads", padding: 0.5 });
  const lines = L.layerGroup().addTo(map), names = L.layerGroup().addTo(map);
  let roads = [], rails = [], shown = "";
  const text = (cls, s) => { const e = document.createElement("span"); e.className = cls; e.textContent = s; return e; };
  const mark = (at, el) => L.marker(at, { pane: "newroads", interactive: false, keyboard: false, icon: L.divIcon({ html: el, className: "", iconSize: [0, 0] }) }).addTo(names);
  const draw = () => {
    const z = Math.round(map.getZoom()), dark = night(), key = `${z}|${dark}|${roads.length}|${rails.length}`;
    if (key === shown) return;
    shown = key;
    lines.clearLayers(); names.clearLayers();
    for (const r of roads) {
      const [edge, fill] = r.kind === 103 ? (dark ? ["#45402f", "#857a58"] : ["#c9b684", "#efe0b3"]) : dark ? ["#4a3d1f", "#a5853f"] : ["#cf9538", "#f1c878"];   // 일반국도는 배경 지도처럼 옅고 조금 가늘게
      const w = mainWidth(z) * (r.kind === 103 ? 0.8 : 1);
      const sets = [...(z >= RAMP_Z ? [[r.ramp, w * 0.6]] : []), [r.main, w]];
      // 테두리를 모두 먼저 그려야 만나는 곳이 매끈함
      for (const [ls, ww] of sets) if (ls.length) L.polyline(ls, { renderer, color: edge, weight: ww + (z > 10 ? 2 : 1), interactive: false }).addTo(lines);
      for (const [ls, ww] of sets) if (ls.length) L.polyline(ls, { renderer, color: fill, weight: ww, interactive: false }).addTo(lines);
      const long = r.main.reduce((a, b) => (b.length > a.length ? b : a), []);
      if (z >= SHIELD_Z && r.no && long.length) mark(long[long.length >> 1], text("nr-no", r.no));
      if (z >= NAME_Z) for (const m of r.ic) { const [n, k] = badge(m[0]); mark([m[1], m[2]], text(`nr-ic ${k.toLowerCase()}`, n)); }
    }
    for (const r of rails) {
      const w = railWidth(z);
      if (z >= 10) L.polyline(r.main, { renderer, color: dark ? "#1b2430" : "#ffffff", weight: w + 2, interactive: false }).addTo(lines);
      L.polyline(r.main, { renderer, color: r.color, weight: w, interactive: false }).addTo(lines);
      if (z >= STATION_Z) for (const [n, la, ln] of r.st) {
        L.circleMarker([la, ln], { renderer, radius: 4, color: r.color, weight: 2.5, fillColor: "#ffffff", fillOpacity: 1, interactive: false }).addTo(lines);
        mark([la, ln], text("nr-st", n));
      }
    }
  };
  map.on("zoomend", draw);
  fetch("new_rails.json").then((r) => (r.ok ? r.json() : null)).then((j) => { rails = parseRails(j); draw(); }).catch(() => { /* 배경 지도만 */ });
  fetch("new_roads.json").then((r) => (r.ok ? r.json() : null)).then((j) => { roads = parseRoads(j); draw(); }).catch(() => { /* 배경 지도만 */ });
  return draw;
}
