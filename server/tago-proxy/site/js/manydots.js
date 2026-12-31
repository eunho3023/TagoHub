// 점이 아주 많을 때 그림 한 장에 그림 (전국 고속·시외버스 2,800대, 사용자 요청 2026-12-27).
// 하나씩 지도 위에 올리면(L.marker) 2초마다 수천 개를 옮기느라 화면이 멈춤.
const PAD = 0.25;

/** 화면 점 [x, y] 에서 가장 가까운 점 ([px] 안, 없으면 null). spots: [{x, y, d}] */
export function nearestDot(spots, x, y, px = 14) {
  let best = null, d0 = px * px;
  for (const s of spots) { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d <= d0) { d0 = d; best = s.d; } }
  return best;
}

/** Leaflet 지도에 붙임 → { set([{id, lat, lng, color, r, hollow(속을 비움: 예상 위치)}]), hit(latlng) → 점 또는 null } */
export function manyDots(L, map) {
  const pane = map.createPane("many");
  pane.style.zIndex = 590;   // 노선 선(400) 위, 이름표 있는 점(600) 아래
  pane.style.pointerEvents = "none";
  const el = document.createElement("canvas");
  el.style.position = "absolute";
  el.className = "leaflet-zoom-hide";   // 확대하는 동안은 감췄다가 새 자리에 다시
  let list = [], spots = [];
  const draw = () => {
    spots = [];
    if (!list.length) { el.remove(); return; }
    if (!el.parentNode) pane.appendChild(el);
    const size = map.getSize(), dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(size.x * (1 + PAD * 2)), h = Math.round(size.y * (1 + PAD * 2));
    if (el.width !== w * dpr || el.height !== h * dpr) { el.width = w * dpr; el.height = h * dpr; el.style.width = w + "px"; el.style.height = h + "px"; }
    const o = map.containerPointToLayerPoint([-size.x * PAD, -size.y * PAD]).round();
    L.DomUtil.setPosition(el, o);
    const ctx = el.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    for (const d of list) {
      const p = map.latLngToLayerPoint([d.lat, d.lng]), x = p.x - o.x, y = p.y - o.y;
      if (x < 0 || y < 0 || x > w || y > h) continue;
      ctx.beginPath();
      ctx.arc(x, y, d.r, 0, 7);
      ctx.fillStyle = d.hollow ? "#fff" : d.color;
      ctx.strokeStyle = d.hollow ? d.color : "#fff";
      ctx.lineWidth = d.hollow ? 1.8 : 1;
      ctx.fill();
      ctx.stroke();
      spots.push({ x: p.x, y: p.y, d });
    }
  };
  map.on("moveend zoomend resize viewreset", draw);
  // 두 손가락으로 확대하는 동안은 zoom 만 옴: 안 그리면 점이 지도와 따로 놂
  let soon = 0;
  map.on("zoom", () => { if (!list.length || map._animatingZoom || soon) return; soon = requestAnimationFrame(() => { soon = 0; if (!map._animatingZoom) draw(); }); });
  return {
    set(next) { if (!next.length && !list.length) return; list = next; if (!map._animatingZoom) draw(); },
    hit(latlng) { if (!spots.length) return null; const p = map.latLngToLayerPoint(latlng); return nearestDot(spots, p.x, p.y); },
  };
}
