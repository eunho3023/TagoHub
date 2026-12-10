// 시간표 고치기 계산 (화면 없음: bus.js 정류장 시간표, traintimes.js 기차 고치기가 쓰고 테스트도 불러옴)

/** "06:10 6:40 0710, 23:55 24:20" → 하루 중 분 목록 (24시 넘는 것도). 못 읽는 조각은 bad 에 */
export function parseTimes(text) {
  const out = [], bad = [];
  for (const tok of String(text || "").split(/[\s,·/]+/).filter(Boolean)) {
    const m = /^(\d{1,2}):?(\d{2})$/.exec(tok);
    if (m && +m[1] <= 29 && +m[2] < 60) out.push(+m[1] * 60 + +m[2]); else bad.push(tok);
  }
  return { times: [...new Set(out)].sort((a, b) => a - b), bad };
}
export const dayKey = (d) => (d === 6 ? "sat" : d === 7 ? "holi" : "weekday");
/**
 * 정류장 하나에서 고친 시각 → 그 노선의 기점 출발 시각 고침 (kind "bustime"): 시각 − 기점에서 이 정류장까지 걸리는 분.
 * 고친 요일 묶음만 바꾸고 나머지는 지금 쓰는 시각(고친 것 > 공식 > 첫차·막차·배차 계산)을 그대로 담음. 다른 정류장은 거리대로 다시 계산됨
 */
export function busFixPayload(stopTimes, baseOffset, key, current) {
  const off = Math.round(baseOffset || 0);
  const deps = stopTimes.map((m) => m - off).map((m) => (m < 0 ? m + 1440 : m)).filter((m) => m >= 0 && m <= 1799);
  const out = {};
  for (const k of ["weekday", "sat", "holi"]) if (current[k] && current[k].length) out[k] = [...current[k]];
  out[key] = [...new Set(deps)].sort((a, b) => a - b);
  if (!out[key].length) out.exact = true;
  return out;
}

/** 고치는 중인 정차역 [[역, 도착|null, 출발|null]] 에서 k 번째 역의 도착/출발을 v 로, follow 면 뒤 역도 같은 만큼 */
export function shiftStops(rows, k, which, v, follow = true) {
  const out = rows.map((r) => [...r]);
  const old = out[k][which];
  if (old == null || v == null) { out[k][which] = v; return out; }
  const delta = v - old;
  out[k][which] = v;
  if (!follow || !delta) return out;
  // 도착을 바꾸면 그 역 출발과 뒤 역 모두, 출발을 바꾸면 뒤 역 모두
  if (which === 1 && out[k][2] != null) out[k][2] += delta;
  for (let j = k + 1; j < out.length; j++) for (const w of [1, 2]) if (out[j][w] != null) out[j][w] += delta;
  return out;
}
