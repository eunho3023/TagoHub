// 지하철 시간표 방향 나누기 (subway.js 역 화면). 국토교통부 역별 시간표 API 가 어떤 노선(부산김해경전철 등)은 상행·하행 목록에
// 두 방향 열차를 섞어 줌 (2026-12-02 김해시청: 상행·하행 모두 사상행·가야대행이 번갈아). 그런 때만 행선지로 다시 나눔.

/** 목록의 행선지별 수 (종착 표시 열차는 빼고) */
function ends(list) {
  const m = new Map();
  for (const d of list) if (!d.arrivalOnly && d.end) m.set(d.end, (m.get(d.end) || 0) + 1);
  return m;
}

/** 상행·하행에 같은 행선지들이 비슷하게 섞였는지: 행선지 두 곳 넘게 같고, 어느 쪽도 한 행선지가 75% 를 넘지 않음 */
export function mixedDirs(up, down) {
  const a = ends(up || []), b = ends(down || []);
  if (a.size < 2 || a.size !== b.size || [...a.keys()].some((k) => !b.has(k))) return false;
  const top = (m) => Math.max(...m.values()) / [...m.values()].reduce((x, y) => x + y, 0);
  return top(a) <= 0.75 && top(b) <= 0.75;
}

/**
 * 화면에 보일 방향 [[제목, 열차들]]. 보통은 [["상행", up], ["하행", down]],
 * 섞여 왔으면 두 목록을 합쳐(같은 시각·행선지는 하나) 행선지마다 [["○○ 방면", …]] (시각 차례)
 */
export function directions(up, down, circular = false) {
  if (circular || !mixedDirs(up, down)) return [["상행", up], ["하행", down]];
  const seen = new Set(), by = new Map();
  for (const d of [...up, ...down].sort((x, y) => x.min - y.min)) {
    const k = d.min + "|" + d.end;
    if (seen.has(k)) continue;
    seen.add(k);
    if (!by.has(d.end)) by.set(d.end, []);
    by.get(d.end).push(d);
  }
  return [...by].filter(([, l]) => l.some((d) => !d.arrivalOnly)).sort((x, y) => y[1].length - x[1].length).map(([end, l]) => [end + " 방면", l]);
}
