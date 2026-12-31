// 지도 그림 맞추기 (화면 없음: map.js 가 쓰고, 테스트도 불러옴)
// ── 그린 것 저장해 두고 다시 쓰기 ──
// 예전엔 지도를 옮기거나 자료가 올 때마다 점(정류장 최대 400개·자전거·주차장·편의시설)과 선(서울 소통 최대 180개 × 2겹)을
// 전부 지우고 새로 만들어서, 그동안 지도 그림(타일)이 늦게 뜨고 서울처럼 점이 많은 곳에서 버벅였음.
// 이제 모양이 같은 것은 그대로 두고, 새로 생긴 것만 만들고 없어진 것만 지움
/** 점 열쇠: 모양을 정하는 값 (같으면 그대로 둠) */
// 입체 버스는 번호·이름표·진행 방향(15도 단위)까지: 빠져 있어 자리가 그대로인 버스는 이름표가 바뀌어도 예전 그림이 남았음
// (줌 15 아래에서 이름표 없이 그린 버스가 확대해도 이름표 없이 남다가, 버스가 움직이면 생겼다 없어졌다 함, 2026-11-25)
const bus3dKey = (b) => (b ? [b.no, b.caption || "", b.state || "", b.dir != null && Number.isFinite(b.dir) ? Math.round(b.dir / 5) : "", b.faint ? 1 : 0, b.tag || ""].join("/") : "");
export const dotKey = (d) => [d.id, d.lat, d.lng, d.color, d.ring, d.r, d.label, d.labelColor, d.labelUp ? 1 : 0, d.dir, d.arrow, d.chevron, bus3dKey(d.bus3d)].join("|");
/**
 * 움직이는 점 열쇠: 위치를 뺀 모양만. id 가 있는 점은 자리가 바뀌어도 같은 그림을 옮겨 씀 ([reconcile] 의 move).
 * 예전엔 달리는 열차·버스가 2초마다 지워지고 새로 만들어져, 누르는 사이 바뀌면 눌러도 아무 반응이 없었음 (2026-12-08)
 */
// 진행 방향은 있는지만 (각도가 바뀌면 옮길 때 화살표만 돌림: map.js turnDot)
const hasDir = (v) => (v != null && Number.isFinite(v) ? 1 : 0);
// 열차("tr:")는 이름표·행선지도 뺌: 확대·축소로 이름표가 생기고 없어질 때마다 열차가 통째로 새로 만들어져 사라졌다 나타났음.
// 이름표만 켜고 끔 (map.js turnDot, 2026-12-23 사용자)
const isTrain = (d) => String(d.id).startsWith("tr:");
export const dotShapeKey = (d) => [d.id, d.color, d.ring, d.r, isTrain(d) ? "" : d.label, d.labelColor, d.labelUp ? 1 : 0, hasDir(d.dir), d.arrow, d.chevron,
  // 입체 버스의 진행 방향은 열쇠에서 뺌 (자료마다 생겼다 없어졌다 해서 그림이 새로 만들어졌음: 화살표만 켜고 끔, map.js turnDot)
  // 말풍선(이름표·상태)도 뺌: 겹침을 줄이느라 켜고 끌 때마다 버스가 새로 만들어졌음 (map.js turnDot 이 글자만 바꿈, 2026-12-31)
  d.bus3d ? [d.bus3d.no, d.bus3d.rail ? 2 : d.bus3d.train ? 1 : 0, d.bus3d.faint ? 1 : 0].join("/") : ""].join("|");
/** 이번 그리기의 점 열쇠 함수: id 가 처음 나온 점은 위치 뺀 열쇠, id 가 없거나 겹치면 위치까지 (서로 다른 점이 하나로 합쳐지지 않게) */
export function dotKeys() {
  const seen = new Set();
  return (d) => (d.id != null && d.id !== "" && !seen.has(d.id) && seen.add(d.id) ? "m|" + dotShapeKey(d) : dotKey(d));
}
/** 선 열쇠: 색·굵기·점선·모든 꼭짓점 */
export const lineKey = (l) => [l.color, l.width, l.dash ? 1 : 0, l.casing === false ? 0 : 1, l.pts.map((p) => p[0].toFixed(6) + "," + p[1].toFixed(6)).join(";")].join("|");
/**
 * 지난번 [prev] (열쇠 → 그린 것) 와 이번 [items] 를 맞춤: 같은 열쇠는 다시 쓰고, 새것만 [make], 남은 것은 [remove]. 이번 것을 돌려줌.
 * [move]: 다시 쓰는 것에 이번 내용(자리 등)을 알려 줌 (위치 뺀 열쇠로 맞춘 점)
 */
export function reconcile(prev, items, keyOf, make, remove, move = null) {
  const next = new Map();
  for (const it of items) {
    const k = keyOf(it);
    if (next.has(k)) continue;
    const old = prev.get(k);
    if (old !== undefined) { next.set(k, old); prev.delete(k); if (move) move(old, it); } else next.set(k, make(it));
  }
  for (const o of prev.values()) remove(o);
  return next;
}

/** 점이 이보다 많으면 솎음 (서울 줌 15: 정류장 400·공영자전거 151·편의시설 146 = 697개에 확대·축소 뒤 0.68초 멈춤) */
export const THIN_OVER = 300;
/**
 * 빽빽한 점 솎기: [ds] 가 [over] 개보다 많으면 화면 [cellPx]px 칸마다 처음 점 하나만 (앞에 있는 점이 먼저).
 * 고른 점(위에 이름이 뜨는 labelUp: 고른 정류장)과 달리는 버스·열차는 늘 남김: 열차가 정류장과 같은 칸에 들 때마다 사라졌다 다시 나왔음 (사용자 보고 2026-12-23). [mpp]: 1px 이 몇 m
 */
export function thinDots(ds, mpp, cellPx = 22, over = THIN_OVER) {
  if (!mpp || ds.length <= over) return ds;
  const cell = mpp * cellPx, seen = new Set(), out = [];
  for (const d of ds) {
    if (d.labelUp || d.bus3d || String(d.id).startsWith("tr:")) { out.push(d); continue; }
    const k = Math.floor((d.lat * 110540) / cell) + ":" + Math.floor((d.lng * 111320 * Math.cos((d.lat * Math.PI) / 180)) / cell);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(d);
  }
  return out;
}

/** 미끄러져 가는 길: from → via(꺾이는 점들) → to 를 길이 비율로 (map.js glide) */
export function glidePath(from, to, via) {
  const pts = [from, ...(via || []), to], cum = [0];
  const k = Math.cos((from[0] * Math.PI) / 180);
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], (pts[i][1] - pts[i - 1][1]) * k));
  const len = cum[cum.length - 1];
  /** 0~1 → 길을 따라 그만큼 간 자리. at.m: 길이(m), at.rest(f): 그만큼 간 뒤에 남은 점들 */
  const at = (f) => {
    if (!(len > 0) || f >= 1) return to;
    const v = Math.max(0, f) * len;
    let i = 1;
    while (i < pts.length - 1 && cum[i] < v) i++;
    const seg = cum[i] - cum[i - 1], t = seg > 0 ? (v - cum[i - 1]) / seg : 1;
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  };
  at.m = len * 110540;
  at.rest = (f) => pts.slice(1).filter((_, i) => cum[i + 1] > f * len);
  return at;
}
