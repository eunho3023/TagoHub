// 길찾기 경로의 기차 요금 (어른 일반실, 국토교통부 열차정보 TrainInfo). 앱 data/TrainFare.kt 와 같은 규칙.
// 앞 버스가 늦어 다른 열차로 바뀌면 요금도 바뀌므로 두 역 사이 그날 요금표를 받아 두고, 그릴 때마다 지금 열차로 셈
// 통신하는 부분(trips.js·core.js)은 물을 때 불러옴 (테스트도 이 파일을 불러옴)

/** 역 이름 맞추기. 시간표 파일의 수서발 역은 앞에 S ("S수서") → 떼지 않아 수서·동탄을 고를 수 없었음 (2026-12-25) */
export const norm = (n) => { const t = n.replace(/\(.*?\)/g, "").replace(/\s+/g, "").replace(/^S(?=[가-힣])/, ""); return t === "여수엑스포" || t === "여수EXPO" ? "여수EXPO" : t === "평택지제" ? "지제" : t; };

const tables = new Map(), asked = new Map();
const trainsOf = (r) => r.steps.filter((s) => s.type === "TRAIN" && s.stops.length > 1);
const pairOf = (s) => norm(s.stops[0]) + ">" + norm(s.stops[s.stops.length - 1]);
const family = (kind) => (/^KTX/.test(kind) ? "KTX" : kind);

/** 국토교통부 열차들 [{no, kind, fare}] → 번호·종류로 찾는 요금표 (요금이 없는 열차는 뺌) */
export function fareTable(rows) {
  const no = new Map(), kind = new Map();
  for (const r of rows) {
    if (!r.fare) continue;
    no.set(String(r.no), r.fare);
    for (const k of new Set([r.kind || "", family(r.kind || "")])) kind.set(k, Math.min(kind.get(k) ?? Infinity, r.fare));
  }
  return { no, kind };
}
/** "KTX-산천 101" 의 요금: 그 열차, 없으면 같은 종류의 가장 싼 요금. 모르면 null */
export function fareIn(table, label) {
  const at = label.lastIndexOf(" "), kind = label.slice(0, at);
  return table?.no.get(label.slice(at + 1)) ?? table?.kind.get(kind) ?? table?.kind.get(family(kind)) ?? null;
}
/** 기차가 있는 경로의 요금(fare)을 지금 타는 열차로 채움: 기차 요금 + 역까지·역에서 버스·지하철(ground). 하나라도 모르면 null */
export function applyFares(routes, get = (k) => tables.get(k)) {
  for (const r of routes || []) {
    const t = trainsOf(r);
    if (!t.length) continue;
    const won = t.map((s) => fareIn(get(pairOf(s)), s.vehicles[0] || ""));
    r.railFare = won.every((x) => x != null) ? won.reduce((a, b) => a + b, 0) : null;
    r.fare = r.railFare != null && r.ground != null ? r.railFare + r.ground : null;
  }
}
async function ask(from, to, day) {
  const [{ trainApi, trainStations }, { addDays, ymd }] = await Promise.all([import("./trips.js"), import("./core.js")]);
  const st = await trainStations(), a = st.find((s) => norm(s.name) === from), b = st.find((s) => norm(s.name) === to);
  if (!a || !b) return fareTable([]);
  // 그날 열차를 주지 않는 날이 있음 → 다음 날 요금으로 (같은 구간·종류면 날마다 같음)
  for (const d of [day, addDays(day, 1)]) {
    const rows = await trainApi(a.id, b.id, ymd(d));
    if (!rows) return null;
    const t = fareTable(rows);
    if (t.no.size) return t;
  }
  return fareTable([]);
}
/** 경로들이 타는 두 역의 요금표를 받음 (한 번 받은 것은 다시 묻지 않음, 못 받은 것은 다음에 다시). 새로 받은 게 있으면 true. day: {y, m, d} */
export async function loadFares(routes, day) {
  const want = [...new Set((routes || []).flatMap(trainsOf).map(pairOf))].filter((k) => !tables.has(k));
  const got = await Promise.all(want.map((k) => {
    if (!asked.has(k)) asked.set(k, ask(...k.split(">"), day).catch(() => null).then((t) => { asked.delete(k); if (t) tables.set(k, t); return !!t; }));
    return asked.get(k);
  }));
  return got.some(Boolean);
}
