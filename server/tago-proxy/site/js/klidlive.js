// 초정밀 버스(한국지역정보개발원) 지도 버스를 노선 선 따라 매초 움직이게 (사용자 요청 2026-12-08: "되는 곳은 되게 해줘야지").
// 자료는 1분마다 한꺼번에 새 위치가 오고(울산 2026-12-08 확인) 속도(km/h)·진행 방향이 같이 옴 →
// 받은 자리를 노선 선에 붙이고, 그 뒤로 지난 시간 × 속도만큼 선을 따라 앞으로 그림. 새 위치가 오면 거기서 다시.
// 앞서 그렸던 자리가 새 위치보다 앞이면 뒤로 돌아가지 않고 기다렸다가 따라잡으면 다시 움직임.
import { meters } from "./busahead.js";

/** 받은 뒤 이만큼(초)까지만 앞으로 (다음 자료는 1분 뒤) / 한 번에 이만큼(m)까지만 / 이보다 느리면(m/s) 서 있는 차 */
export const LEAD_MAX_S = 75, LEAD_MAX_M = 700, MOVING_MPS = 1;
/** 선에서 이보다 멀면 선에 붙이지 않고 받은 자리 그대로 / 앞서 그린 자리가 이보다 많이 앞이면 기다리지 않고 새 자리로 */
export const SNAP_M = 60, HOLD_MAX_M = 300;

const toRad = Math.PI / 180;
const brg = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * toRad), b[0] - a[0]) / toRad + 360) % 360;
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** 선 → 누적 거리까지 (한 번만 계산) */
export function lineOf(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + meters(pts[i - 1], pts[i]));
  return { pts, cum, len: cum[cum.length - 1] };
}

/**
 * 점을 선에 붙인 자리(처음부터 거리 m). 왕복 노선은 같은 길을 두 번 지나므로 진행 방향(dir, 도)과 75° 안인 구간을 먼저.
 * SNAP_M 안에 없으면 null
 */
export function project(line, p, dir = null, range = null, strict = false) {
  let best = null, bestD = SNAP_M, any = null, anyD = SNAP_M;
  const { pts, cum } = line;
  for (let i = 1; i < pts.length; i++) {
    // range [a, b] (선 처음부터 m): 그 구간에 걸친 조각만 (왕복 노선에서 반대쪽 길로 붙지 않게)
    if (range && (cum[i] < range[0] || cum[i - 1] > range[1])) continue;
    const a = pts[i - 1], b = pts[i];
    const kx = Math.cos(a[0] * toRad);
    const bx = (b[1] - a[1]) * kx, by = b[0] - a[0], px = (p[1] - a[1]) * kx, py = p[0] - a[0];
    const L2 = bx * bx + by * by;
    const t = L2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / L2)) : 0;
    const q = [a[0] + by * t, a[1] + (bx * t) / kx];
    const d = meters(p, q);
    const s = cum[i - 1] + (cum[i] - cum[i - 1]) * t;
    if (d < anyD) { anyD = d; any = s; }
    if (dir != null && angDiff(brg(a, b), dir) <= 75 && d < bestD) { bestD = d; best = s; }
  }
  return best != null ? best : strict && dir != null ? null : any;
}
/**
 * 지난 자리 [was](m)에서 이어 갈 새 자리. 방향이 맞는 곳을 앞뒤에서 먼저 찾아 지난 자리에 가까운 쪽으로.
 * 전엔 앞 4km 안에 방향이 맞는 곳이 없으면 가까운 반대편 차로를 골라, 조금 뒤로 고쳐진 버스가 종점을 돌아오듯 달렸음 (앱 KlidLive.follow 와 같음)
 */
export function follow(line, p, dir, was) {
  const ahead = [was - 60, was + 4000], a = project(line, p, dir, ahead, true), b = project(line, p, dir, [was - 1500, was - 60], true);
  if (a != null && b != null) return Math.abs(a - was) <= Math.abs(b - was) ? a : b;
  return a ?? b ?? project(line, p, dir, null, true) ?? project(line, p, dir, ahead) ?? project(line, p, dir);
}

/** 선 위 거리 s 에서 차가 볼 쪽(도): 앞뒤 [half]m 두 점을 이은 방향이라 모퉁이에서 조금씩 꺾임. 너무 짧으면 null */
export function noseAt(line, s, half = 12) {
  const a = pointAt(line, s - half), b = pointAt(line, s + half);
  return b.s - a.s < 2 ? null : meters([a.lat, a.lng], [b.lat, b.lng]) < 2 ? b.dir : brg([a.lat, a.lng], [b.lat, b.lng]);
}
/** 선 위 거리 a → b 사이에 꺾이는 점들 (뒤로 가면 거꾸로) */
export function cornersBetween(line, a, b) {
  const lo = Math.min(a, b), hi = Math.max(a, b), out = line.pts.filter((_, i) => line.cum[i] > lo && line.cum[i] < hi);
  return a > b ? out.reverse() : out;
}

/** 선 위 거리 s 의 자리와 그곳 진행 방향 */
export function pointAt(line, s) {
  const { pts, cum, len } = line;
  const v = Math.max(0, Math.min(len, s));
  let lo = 1, hi = pts.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < v) lo = m + 1; else hi = m; }
  const a = pts[lo - 1], b = pts[lo], seg = cum[lo] - cum[lo - 1];
  const t = seg > 0 ? (v - cum[lo - 1]) / seg : 0;
  return { lat: a[0] + (b[0] - a[0]) * t, lng: a[1] + (b[1] - a[1]) * t, dir: brg(a, b), seg: lo - 1, s: v };
}

/**
 * 정류장을 아는 노선 화면(TAGO 버스 위치는 정류장을 지날 때만 바뀌는 지역이 많음, 사용자 보고 2026-12-20 "정류장이 지나야 버스가 지나가"):
 * 받은 자리에서 다음 정류장 [STOP_GAP_M] 앞까지는 계속 움직이고, 그 정류장을 지났다는 자료가 오기 전에는 넘어가지 않음.
 * 아직 빠르기를 모르면(처음 본 버스) 받은 지 [ASSUME_FRESH_S] 안일 때만 [ASSUME_MPS](시내버스 평균 약 18km/h)로
 */
export const STOP_GAP_M = 15, STOP_LEAD_S = 300, ASSUME_MPS = 5, ASSUME_FRESH_S = 120;
/**
 * 정류장 구간 win {lo, hi}: 목록이 "이 정류장에 있음"이라 한 정류장 자리(lo)부터 다음 정류장 앞(hi)까지.
 * GPS 좌표가 정류장 정보보다 늦게 오면 지도 버스가 이미 지난 정류장 앞에서 멈춰 기다렸음 (사용자 보고 2026-12-21 전주 2번):
 * 받은 자리를 이 구간 안으로 맞춤. 좌표는 구간 앞뒤 [WIN_PAD_M] 안에서만 선에 붙임
 */
export const WIN_PAD_M = 40;

/**
 * GPS 자리가 오는 버스(win.gps)는 다음 정류장까지 밀지 않음: 자료가 늦는 동안 5분까지 앞으로 밀어, 도착까지 5분 남은 버스가 정류장 바로 앞에 서서
 * 기다렸음 (사용자 신고 2026-12-30 구례 7-5). 받은 자리에서 [GPS_LEAD_S]초·[GPS_LEAD_M]m 까지만, 빠르기는 목록의 "n분"(win.mps)의
 * [GPS_LEAD_K]배까지, 받은 순간 서 있었으면 그 자리. 2026-12-30 저녁 교통안전공단 버스 11대 실측(GPS 는 보통 17~21초, 길면 3분마다 새로 옴):
 * 평균 오차 받은 자리 그대로 170·282m, 전 방식 106·148m, 이 값 121·138m (구례·다른 시군), 정류장 앞에 먼저 가 기다린 시간은 3초→1초 (배수 한도가 없으면 26초)
 * 정류장 자리만 오는 버스는 정류장 사이를 목록의 "n분"과 같은 빠르기(win.mps)로 감 → 먼저 가서 기다리지 않음
 */
export const GPS_LEAD_S = 120, GPS_LEAD_M = 800, GPS_LEAD_K = 2;

/** 새 자리가 앞이면 이 시간(초) 안에 따라잡음 (한 번에 뛰지 않게) / 이보다 멀면 그냥 옮김 */
export const CATCH_S = 15, JUMP_M = 1500;
/** 처음 보인 지 이 시간(ms) 안에 선을 받으면 미끄러지지 않고 바로 예측 자리에 (화면을 막 열었을 때) */
export const FRESH_SHOW_MS = 5000;

/**
 * 버스마다 마지막 위치를 기억하고, 지금 그릴 자리를 줌.
 * fix: {lat, lng, at(ms, 자료 시각), spd(km/h), dir(도)}.
 * 예측 속도: 같은 선에서 앞 위치와 이번 위치 사이를 실제로 간 평균 속도(정류장·신호 정차 포함). 처음엔 받은 순간 속도.
 * 그린 자리는 예측 자리를 쫓아감: 앞이면 CATCH_S 안에 미끄러져 따라가고, 뒤(HOLD_MAX_M 안)면 그 자리에서 기다림
 */
export function liveTracker() {
  const st = new Map();   // key → {fix, prev, line, s0, v, shown, drawnAt}
  return {
    /** 새로 받은 위치 (같은 시각 자료면 그대로) */
    update(key, fix) {
      const o = st.get(key);
      if (o && o.fix.at === fix.at && o.fix.lat === fix.lat && o.fix.lng === fix.lng) return;
      if (o) { o.prev = o.line && o.s0 != null ? { line: o.line, s: o.s0, at: o.fix.at } : null; o.fix = fix; o.line = null; }
      else st.set(key, { fix, prev: null, line: null, s0: null, v: 0, shown: null, shownLine: null, drawnAt: 0, born: null });
    },
    /** 처음 그리려 한 뒤 지난 시간 (ms) */
    age(key, now = Date.now()) { const o = st.get(key); if (!o) return 0; if (o.born == null) o.born = now; return now - o.born; },
    /** 이번 목록에 없는 차는 잊음 */
    keep(keys) { for (const k of [...st.keys()]) if (!keys.has(k)) st.delete(k); },
    /** 지금 그릴 자리 {lat, lng, dir}. line 은 lineOf 결과(없으면 받은 자리 그대로), stops 는 정류장 자리(선 처음부터 m, 작은 것부터) */
    pos(key, line, now = Date.now(), stops = null, win = null) {
      const o = st.get(key);
      if (!o) return null;
      if (o.born == null) o.born = now;
      const f = o.fix, raw = { lat: f.lat, lng: f.lng, dir: Number.isFinite(f.dir) && f.dir >= 0 ? f.dir : null };
      if (!line) return raw;
      const wk = win && Number.isFinite(win.lo) ? win.lo + ":" + (Number.isFinite(win.hi) ? win.hi : "") : "";
      if (o.line !== line || o.winKey !== wk) {
        o.line = line; o.winKey = wk;
        const inst = (f.spd || 0) / 3.6, dirIn = inst >= MOVING_MPS && Number.isFinite(f.dir) ? f.dir : null;
        if (wk) {
          const hi = Number.isFinite(win.hi) ? Math.max(win.lo, win.hi) : line.len;
          const s = project(line, [f.lat, f.lng], dirIn, [win.lo - WIN_PAD_M, hi + WIN_PAD_M]);
          o.s0 = s == null ? win.lo : Math.max(win.lo, Math.min(hi, s));
        } else o.s0 = project(line, [f.lat, f.lng], dirIn);
        const p = o.prev, dt = p ? (f.at - p.at) / 1000 : 0;
        o.catchV = null;
        // 빠르기를 모르는 버스: 이 자리를 받은 지 얼마 안 됐을 때만 달리는 중으로 봄 (한 번 정하면 다음 자료까지 그대로)
        // win.assume: 정류장 자리만 오는 버스(전주)는 정류장을 지난 때(f.at)부터 늘 달리는 중으로 봄 (멈춤 자리 win.hi 에서 기다림)
        o.assume = !!(wk && win.assume) || (now - f.at) / 1000 <= ASSUME_FRESH_S;
        o.v = p && p.line === line && o.s0 != null && dt >= 20 && dt <= (stops ? 600 : 180) && o.s0 >= p.s ? Math.min(25, (o.s0 - p.s) / dt) : inst;
      }
      if (o.s0 == null) { o.shown = null; return raw; }
      let target, vNow = o.v;   // 이번에 쓰는 빠르기 (정류장 모드에선 모르면 가정한 빠르기)
      if (stops && stops.length) {
        const age = Math.max(0, (now - f.at) / 1000), sec = Math.min(STOP_LEAD_S, age);
        let v = o.v >= MOVING_MPS ? o.v : o.assume ? ASSUME_MPS : 0;
        const gps = !!(win && win.gps);
        if (gps) v = Number.isFinite(f.spd) && f.spd / 3.6 < MOVING_MPS ? 0 : o.v < MOVING_MPS ? 0 : win.mps > 0 ? Math.min(o.v, win.mps * GPS_LEAD_K) : o.v;
        else if (win && win.mps > 0) v = win.assume ? win.mps : Math.min(v, win.mps);
        const next = stops.find((x) => x > o.s0 + STOP_GAP_M);
        let cap = next != null ? Math.max(o.s0, next - STOP_GAP_M) : line.len;
        if (wk && Number.isFinite(win.hi)) cap = Math.min(cap, Math.max(o.s0, win.hi));
        target = Math.min(cap, o.s0 + (gps ? Math.min(GPS_LEAD_M, v * Math.min(GPS_LEAD_S, age)) : v * sec)); vNow = v;
      } else {
        const sec = Math.max(0, Math.min(LEAD_MAX_S, (now - f.at) / 1000));
        target = o.s0 + (o.v >= MOVING_MPS ? Math.min(LEAD_MAX_M, o.v * sec) : 0);
      }
      // 선을 처음 받았을 때: 화면을 막 열었으면 바로 예측 자리, 받은 자리에 한동안 서 있었으면 거기서 미끄러져 감
      if (o.shown == null || o.shownLine !== line) {
        o.shown = now - (o.born ?? now) <= FRESH_SHOW_MS ? target : o.s0; o.shownLine = line; o.drawnAt = now;
        return pointAt(line, o.shown);
      }
      const dt = (now - o.drawnAt) / 1000;
      let s = target;
      if (o.shown != null && o.shownLine === line && dt > 0 && dt <= 5) {
        const gap = target - o.shown;
        if (gap < 0 && -gap <= HOLD_MAX_M && vNow >= MOVING_MPS) s = o.shown;             // 뒤로 가지 않고 기다림 (곧 따라잡음)
        else if (gap < 0 && -gap <= JUMP_M) {
          // 선 차(평균 속도 0)거나 너무 앞서 그렸으면 기다려도 안 따라옴: 천천히 뒤로
          if (o.catchV == null) o.catchV = -gap / CATCH_S;
          s = Math.max(target, o.shown - o.catchV * dt);
        } else if (gap > 0 && gap <= JUMP_M) {
          // 미끄러져 따라감: 새 위치를 받고 처음 벌어진 거리를 CATCH_S 안에 메우는 빠르기로 (그 뒤로는 예측 자리 그대로)
          if (o.catchV == null) o.catchV = vNow + gap / CATCH_S;
          s = Math.min(target, o.shown + Math.max(vNow, o.catchV) * dt);
        }
      }
      o.shown = s; o.shownLine = line; o.drawnAt = now;
      return pointAt(line, s);
    },
  };
}
