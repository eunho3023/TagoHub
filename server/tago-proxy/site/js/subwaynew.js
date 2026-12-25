// 막 열어서 국토교통부 역 목록·시간표에 아직 없는 지하철역 (site/subway_new.json, pipeline/openings.py 가 씀).
// 국토교통부가 넣으면 그쪽 것을 쓰고 여기 것은 저절로 안 쓰임
const EMPTY = { stations: [], names: {}, ends: [], notes: {} };
let dataP = null;
/** 자료 (못 받으면 빈 것, 다음에 다시) */
export const newStations = () => (dataP ||= fetch("subway_new.json").then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
  .then((j) => ({ ...EMPTY, ...j })).catch(() => { dataP = null; return EMPTY; }));

/** 역 찾기 결과 [{id, name, line}] 에 이름이 바뀐 역을 고치고, 검색어 [q] 가 든 새 역을 더함 (국토교통부가 이미 주면 안 더함) */
export function withNew(rows, q, d) {
  const out = rows.map((r) => (d.names[r.id] ? { ...r, name: d.names[r.id] } : r));
  const have = new Set(out.map((r) => r.id)), same = new Set(out.map((r) => r.name + "|" + r.line));
  return out.concat(d.stations.filter((s) => s.name.includes(q) && !have.has(s.id) && !same.has(s.name + "|" + s.line)));
}

/** 시간표 줄 [{min, end, arrivalOnly}] 의 옛 종점을 새 종점으로. 옛 종점 역에서는 이제 떠나는 열차 */
export function fixEnds(list, id, d) {
  const f = d.ends.find((e) => id.startsWith(e.op));
  return f ? list.map((x) => (x.end === f.from ? { ...x, end: f.to, arrivalOnly: id === f.at ? false : x.arrivalOnly } : x)) : list;
}

/** 시간표가 없는 새 역의 안내 글 (없으면 "") */
export const noteOf = (d, id) => (d && d.notes[id]) || "";
