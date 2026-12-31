// 공항 실시간 자료 받기 (화면은 air.js). 화면 코드와 떼어 두어 자동 시험에서 부를 수 있음 (2026-12-28, 못 받은 것을 "정보가 없어요"라고 하던 것).
import { getText } from "./core.js";

export const ICN = "ICN";
export const LOT_AIRPORT = { GMP: "김포", PUS: "김해", CJU: "제주", TAE: "대구", KWJ: "광주", RSU: "여수", USN: "울산", KUV: "군산", WJU: "원주", CJJ: "청주", MWX: "무안", HIN: "사천", YNY: "양양" };

// ── 실시간 (서버 /w/kac/, /w/icn/) ──
function rows(body) {
  const b = body?.response?.body;
  const items = b?.items;
  const raw = items && !Array.isArray(items) ? items.item : items;
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
}
const total = (body) => parseInt(body?.response?.body?.totalCount, 10) || 0;
const hhmm = (s) => (s && String(s).length >= 12 ? `${String(s).slice(8, 10)}:${String(s).slice(10, 12)}` : null);
export const S = (v) => (v == null || v === "" || v === "null" ? null : String(v).trim());
export const normNo = (n) => n.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/** 실시간 운항(오늘의 지연·결항)을 받을 수 있는 공항인지 */
export const hasStatus = (code) => code === ICN || code in LOT_AIRPORT || code === "KPO";
/** "14:05 받음 · 한국공항공사" (한국 시각, 앱 LiveInfo.gotText 와 같음) */
export const gotText = (ms, source) => `${new Date(ms + 9 * 3600e3).toISOString().slice(11, 16)} 받음 · ${source}`;
export const flightSource = (code) => (code === ICN ? "인천국제공항공사" : "한국공항공사");
export const NO_STATUS = "실시간 지연·결항 정보를 받지 못했어요. 시간표만 보여 드려요.";
/** 시간표의 편([depMin] 분)에 실시간 줄 [s] 의 바뀐 출발 시각 → {min, text, plan}. 그대로이거나 결항이면 null. 자정을 넘나들면 min 도 하루를 더하고 뺌 */
export function changedDep(depMin, s) {
  if (!s || !s.estimated || s.estimated === s.scheduled || /결항/.test(s.remark || "")) return null;
  const [h, m] = s.estimated.split(":").map(Number);
  let min = h * 60 + m;
  if (!Number.isFinite(min)) return null;
  if (min < depMin - 720) min += 1440; else if (min > depMin + 720) min -= 1440;
  return { min, text: s.estimated, plan: s.scheduled || `${pad(Math.floor(depMin / 60) % 24)}:${pad(depMin % 60)}` };
}
const pad = (n) => String(n).padStart(2, "0");

export async function status(code, day) {
  if (code === ICN) {
    const term = (t) => ({ P01: "T1", P02: "탑승동", P03: "T2" })[t] || null;
    const one = async (dep) => {
      const out = [];
      for (let page = 1; page <= 5; page++) {
        const body = JSON.parse(await getText("w/icn/" + (dep ? "dep" : "arr"), { date: day, pageNo: page }));
        const r = rows(body);
        out.push(...r.filter((m) => S(m.flightId)).map((m) => ({
          flight: S(m.flightId), airline: S(m.airline) || "", scheduled: hhmm(m.scheduleDatetime), estimated: hhmm(m.estimatedDatetime), remark: S(m.remark),
          departure: dep, other: S(m.airport) || "", gate: [term(m.terminalId), S(m.gateNumber) !== "-" ? S(m.gateNumber) : null].filter(Boolean).join(" ") || null,
          codeshare: String(m.codeshare || "").toLowerCase() === "slave",
        })));
        if (r.length < 1000 || out.length >= total(body)) break;
      }
      return out;
    };
    return (await Promise.all([one(true), one(false)])).flat();
  }
  if (!(code in LOT_AIRPORT) && code !== "KPO") return [];
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const body = JSON.parse(await getText("w/kac/flight-aircraft-status/info", { air: code, date: day, pageNo: page }));
    const r = rows(body);
    out.push(...r.filter((m) => S(m.airFln)).map((m) => ({
      flight: S(m.airFln), airline: S(m.airlineKorean) || "", scheduled: hhmm(m.std), estimated: hhmm(m.etd), remark: S(m.rmkKor),
      departure: m.io === "O", other: S(m.city) || "", gate: S(m.gate), codeshare: m.cdsrYn === "Y",
    })));
    if (r.length < 100 || out.length >= total(body)) break;
  }
  return out;
}

/** 공항 실시간 정보. 하나도 못 받으면 failed (정보가 없는 공항과 가림) */
export async function live(code) {
  let asked = 0, missed = 0;
  const safe = (p) => { asked++; return p.then((t) => rows(JSON.parse(t))).catch(() => { missed++; return []; }); };
  const v = { GMP: "v1", CJU: "v1", PUS: "v2", CJJ: "v2", TAE: "v2" }[code];
  const [cong, proc, lots] = await Promise.all([
    v ? safe(getText("w/kac/airport-congestion/" + v)) : [], safe(getText("w/kac/airport-process-time/v1")), safe(getText("w/kac/parking-congestion/info")),
  ]);
  const c = cong.find((m) => m.IATA_APCD === code), p = proc.find((m) => m.IATA_APCD === code);
  const n = (x) => (x == null || x === "" ? null : parseInt(x, 10));
  return {
    failed: missed === asked,
    time: S(c?.PRC_HR), levels: ["A", "B", "C"].map((k) => n(c?.[`CGDR_${k}_LVL`])), all: n(c?.CGDR_ALL_LVL),
    // 상태 코드가 1 이 아니면 한 구간만 재고 나머지가 0 이라 평균을 믿을 수 없음 → 화면에서 뺌. 공항은 붐비는 아침에도 2 라서 "운영 안 함"도 아님 (2026-12-28)
    processTime: S(p?.PRC_HR), processOpen: p ? n(p.OPR_STS_CD) === 1 : null, processSec: n(p?.STY_TCT_AVG_ALL),
    lots: LOT_AIRPORT[code] ? lots.filter((m) => String(m.airportKor || "").startsWith(LOT_AIRPORT[code])).map((m) => [S(m.parkingAirportCodeName), S(m.parkingCongestion), S(m.parkingCongestionDegree)]).filter((x) => x[0]) : [],
  };
}
