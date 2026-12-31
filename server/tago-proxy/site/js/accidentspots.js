// 도보·자전거 길이 교통사고가 잦았던 곳 근처를 지나는지 (알리기만 하고 길은 바꾸지 않음, 2026-12-31).
// 자료: 전국교통사고다발지역표준데이터의 보행자(보행노인·보행어린이·스쿨존어린이)와 자전거 사고 지점 (pipeline/merge_datago_zones.py → accident_spots.csv).
// 지난 통계라 지금 위험하다거나 그 밖의 곳이 안전하다는 뜻은 아님. 자리는 이 기기 안에서만 견줌. 앱 data/AccidentSpots.kt 와 같은 규칙

/** 길에서 이 안(m)의 지점만, 길을 따라 이보다(m) 가까운 지점은 한 곳으로 */
export const SPOT_NEAR_M = 30, SPOT_MERGE_M = 100;

/** "w,위도,경도"(보행자) · "b,위도,경도"(자전거) 줄들 → {walk: [[위도, 경도]…], bicycle: […]} */
export function parseSpots(text) {
  const out = { walk: [], bicycle: [] };
  for (const l of String(text || "").split("\n")) {
    const f = l.trim().split(","), lat = parseFloat(f[1]), lng = parseFloat(f[2]);
    const list = f[0] === "w" ? out.walk : f[0] === "b" ? out.bicycle : null;
    if (list && Number.isFinite(lat) && Number.isFinite(lng)) list.push([lat, lng]);
  }
  return out;
}

/** 길 [pts] [[위도, 경도]…] 이 지나는 사고 잦은 곳 수. kind: "walk" | "bicycle" */
export function spotsNear(pts, spots, kind) {
  const list = spots?.[kind];
  if (!list?.length || !(pts?.length > 1)) return 0;
  const KY = 110574, KX = 111320 * Math.cos((pts[0][0] * Math.PI) / 180), pad = 0.0006;
  let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
  for (const [a, o] of pts) { s = Math.min(s, a); n = Math.max(n, a); w = Math.min(w, o); e = Math.max(e, o); }
  const at = [];
  for (const [la, lo] of list) {
    if (la < s - pad || la > n + pad || lo < w - pad || lo > e + pad) continue;
    let along = 0, best = Infinity, where = 0;
    for (let i = 1; i < pts.length; i++) {
      const ax = (pts[i - 1][1] - lo) * KX, ay = (pts[i - 1][0] - la) * KY, dx = (pts[i][1] - pts[i - 1][1]) * KX, dy = (pts[i][0] - pts[i - 1][0]) * KY;
      const l2 = dx * dx + dy * dy, t = l2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0, len = Math.sqrt(l2);
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) { best = d; where = along + t * len; }
      along += len;
    }
    if (best <= SPOT_NEAR_M) at.push(where);
  }
  at.sort((a, b) => a - b);
  return at.filter((x, i) => !i || x - at[i - 1] > SPOT_MERGE_M).length;
}

/** 안내 한 줄 */
export const spotText = (n, kind) => (kind === "bicycle"
  ? `지난 사고 통계에서 자전거 교통사고가 잦았던 곳 ${n}곳 근처를 지나요. 차와 보행자를 조심하세요`
  : `지난 사고 통계에서 보행자 교통사고가 잦았던 곳 ${n}곳 근처를 지나요. 길을 건널 때 차를 조심하세요`);
