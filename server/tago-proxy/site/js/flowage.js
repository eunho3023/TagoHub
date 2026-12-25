// ── 오래된 소통 지우기 (2026-12-22 사용자 "오래된 교통정보 지우기", 앱 data/FlowAge.kt 와 같게) ──
/** 측정한 지 이보다 오래된 소통은 색을 칠하지 않음 (평소 3~8분 늦게 옴) */
export const FLOW_OLD_MS = 20 * 60000;
/** 측정 시각 "202612220925"(한국 시각) → ms. 모양이 다르면 null */
export function flowTime(t) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(t || ""));
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 9, +m[5]) : null;
}
/**
 * 아직 보여 줄 만한 소통인지. 측정 시각이 아예 없으면 받은 때([got])로.
 * 시각이 있는데 못 읽거나 10분 넘게 미래면 늦은 자료로: 제공처가 모양을 바꾼 채 멈추면 옛 정체가 끝없이 지금 것으로 보임 (2026-12-25)
 */
export const flowFresh = (t, got, now = Date.now()) => {
  const at = t == null || t === "" ? got ?? 0 : flowTime(t);
  return at != null && now - at < FLOW_OLD_MS && at - now <= FLOW_AHEAD_MS;
};
const FLOW_AHEAD_MS = 10 * 60000;
