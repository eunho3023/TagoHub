// 노선 화면 정류장 줄마다 보이는 것 (네이버·카카오 노선 화면처럼, 사용자 요청 2026-12-21)

/** "05:50"·"0550" → 분 (못 읽으면 null) */
export function clockMinutes(t) { const m = /^(\d{1,2}):?(\d\d)$/.exec(String(t || "").trim()); return m ? +m[1] * 60 + +m[2] : null; }

const hm = (t) => { const x = ((Math.round(t) % 1440) + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0"); };

/**
 * cum: 첫 정류장부터 각 정류장까지 걸리는 분 (busdata.cumMinutes), busIdx: 버스들이 있는 정류장 순번,
 * firstLast: [기점 첫차 분, 막차 분] 또는 null (막차가 자정을 넘으면 +1440 해서),
 * originWait: 기점(0번)에 서 있는 버스가 출발할 때까지 남은 분 (모르면 null → 기점 버스는 빼고 셈: 출발 전인데 "2분"으로 보였음)
 * → 정류장마다 {times: "06:37~22:57" | null, eta: 오는 버스 앞 두 대 [{m: 분, n: 정류장 수}]}
 *   (그 정류장에 서 있는 버스는 빼고, 가까운 차례)
 */
export function stopRowInfo(cum, busIdx, firstLast, originWait = 0) {
  const fl = firstLast && firstLast[0] != null ? [firstLast[0], firstLast[1] != null ? firstLast[1] : firstLast[0]] : null;
  return cum.map((cj, j) => ({
    times: fl ? `${hm(fl[0] + cj)}~${hm(fl[1] + cj)}` : null,
    eta: busIdx.filter((i) => i >= 0 && i < j && (i > 0 || originWait != null)).map((i) => ({ n: j - i, m: cj - cum[i] + (i === 0 ? originWait : 0) })).sort((a, b) => a.m - b.m).slice(0, 2),
  }));
}
