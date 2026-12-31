// 정해진 날짜에만 다니는 임시열차를 기차 시간표(app/src/main/assets/train_timetable.tsv)에 넣는다 (2026-12-31 사용자 "임시열차 6편도 넣어서 배포해줘").
// 시간표 파일은 요일마다 되풀이되는 열차뿐이라, 연말연시·명절에 며칠만 다니는 열차(2026-12-31 KTX 4003 …)가 길찾기와 지도에 없었음.
// 국토교통부(TAGO) 출발·도착역 기차 조회를 앞으로 DAYS 일 동안 주요 두 역 사이마다 불러, 그날 우리 시간표에 없는 번호를 찾고
// 그 열차가 서는 역은 후보 역마다 "처음 역 → 그 역", "그 역 → 끝 역"으로 물어 계획 도착·출발 시각을 채운다.
// 운행요일 칸은 "날짜20261231,20270101" (railtrains.js·TrainTable.kt runsOn). 예전 앱은 이 표기를 몰라 그냥 안 그림.
// 매번 앞선 "날짜" 줄을 새로 찾은 것으로 바꾸므로 지난 날짜는 저절로 없어짐. 조회에 하나라도 실패하면 파일을 그대로 두고,
// 국토교통부가 그날 열차를 거의 주지 않으면(그런 날이 있음) 그날은 앞서 찾은 것을 남긴다.
// 평택지제는 국토교통부 역 번호가 없어 물을 수 없음 → 설 수도 있는 열차는 "확인 필요"로 적기만 함.
// 실행: node pipeline/build_extra_trains.mjs [--days 28]   (local.properties 의 TAGO_SERVICE_KEY)
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { runsOn } from "../server/tago-proxy/site/js/railtrains.js";

const A = "app/src/main/assets/", FILE = A + "train_timetable.tsv", DATES = "날짜";
/** 거의 모든 열차가 이 가운데 한 쌍에는 함께 섬 (두 방향 모두 물음) */
export const PAIRS = [["서울", "대전"], ["서울", "부산"], ["용산", "익산"], ["용산", "광주송정"], ["용산", "천안"], ["수서", "대전"], ["수서", "익산"], ["서울", "강릉"], ["청량리", "제천"], ["동대구", "부산"], ["동대구", "포항"], ["익산", "순천"], ["부전", "태화강"]];
/** 하루에 이보다 적게 오면 자료가 빈 것으로 봄 (보통 500편 넘음) */
const DAY_MIN = 200;
const plain = (n) => { const t = n.replace(/^S(?=[^A-Z])/, "").trim(); return t === "여수엑스포" ? "여수EXPO" : t; };
const tidy = (k) => String(k || "").replace(/\s*\(.*?\)\s*/g, "").trim();
const isoOf = (ymd) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay() || 7;
/** "20261231235900" → 운행일 [ymd] 0시부터 분 */
const minOf = (ts, ymd) => {
  const day = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 86400e3;
  return (day(ts) - day(ymd)) * 1440 + +ts.slice(8, 10) * 60 + +ts.slice(10, 12);
};

/** 시간표 글자 → 줄들 [{f, no, stops: [[역, 출발, 도착]…]}] ("날짜" 줄은 뺌) */
export const regular = (text) => text.split(/\r?\n/).filter(Boolean).map((l) => l.split("\t")).filter((f) => !f[2].startsWith(DATES)).map((f) => {
  const arr = (f[4] || "").split(";");
  return { f, no: f[0].trim(), stops: f[3].split(";").map((s, i) => { const k = s.lastIndexOf("@"), m = +s.slice(k + 1); return [plain(s.slice(0, k)), m, arr[i] ? +arr[i] : m]; }) };
});
/** 그날 조회에 나온 열차 [{no, kind, a, z, dep, arr}] 가운데 우리 시간표로는 그날 다니지 않는 것 (번호마다 가장 먼 구간 하나) */
export function extrasOf(rows, live, ymd) {
  const day = { iso: isoOf(ymd), ymd }, have = new Set(rows.filter((r) => runsOn(r.f[2], day)).map((r) => r.no)), out = new Map();
  for (const t of live) if (!have.has(t.no) && !(out.get(t.no)?.arr - out.get(t.no)?.dep >= t.arr - t.dep)) out.set(t.no, t);
  return [...out.values()];
}
/** 다른 날 다니는 같은 번호 줄에서 두 역의 시각까지 같으면 그 정차역들 [[역, 출발, 도착]…] */
export const sameStops = (list, t) => list.find((x) => x.no === t.no && x.stops.some((s) => s[0] === t.a && s[1] === t.dep) && x.stops.some((s) => s[0] === t.z && s[2] === t.arr))?.stops || null;
/** 후보 역: [t] 의 두 역을 이 차례로 지나는 열차들이 서는 역 (KTX 는 KTX 가 서는 역만) */
export function candidates(rows, t) {
  const fast = t.kind.startsWith("KTX"), out = new Set();
  for (const r of rows) {
    if (fast !== r.f[1].startsWith("KTX")) continue;
    const n = r.stops.map((s) => s[0]), i = n.indexOf(t.a), j = n.indexOf(t.z);
    if (i >= 0 && j > i) for (const s of n) out.add(s);
  }
  return [...out];
}
/** 정차역 [[역, 출발, 도착]…] 이 말이 되는지: 시각이 차례로 늘고 역이 겹치지 않음 */
export const sane = (st) => st.length >= 2 && new Set(st.map((s) => s[0])).size === st.length && st.every((s, i) => s.every((v) => v != null) && s[2] <= s[1] && (!i || st[i - 1][1] < s[2]));
/** 찾은 것 [{no, kind, stops, days}] → "날짜" 줄을 새로 바꾼 시간표 줄들 (번호 순, 같은 번호는 원래 줄 뒤). [unsure] 날짜는 앞서 찾은 줄에서 그날만 남김 */
export function merge(text, extras, unsure = []) {
  const keep = text.split(/\r?\n/).filter(Boolean).map((l) => {
    const f = l.split("\t");
    if (!f[2].startsWith(DATES)) return l;
    const d = f[2].slice(DATES.length).split(",").filter((x) => unsure.includes(x));
    return d.length ? [f[0], f[1], DATES + d.join(","), ...f.slice(3)].join("\t") : null;
  }).filter(Boolean);
  // 역 이름은 평소 줄과 같은 표기로 (수서 → "S수서", 여수EXPO → "여수엑스포"): 표기가 다르면 다른 역이 됨
  const spell = new Map(keep.map((l) => l.split("\t")).filter((f) => !f[2].startsWith(DATES)).flatMap((f) => f[3].split(";").map((s) => s.slice(0, s.lastIndexOf("@")))).map((n) => [plain(n), n]));
  const add = extras.map((x) => [x.no, x.kind, DATES + [...new Set(x.days)].sort().join(","), x.stops.map((s) => `${spell.get(s[0]) || s[0]}@${s[1]}`).join(";"), x.stops.map((s) => s[2]).join(";")].join("\t"));
  return [...keep, ...add].map((l, i) => [parseInt(l, 10), i, l]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

async function main() {
  const at = process.argv.indexOf("--days"), DAYS = at > 0 ? +process.argv[at + 1] : 28;
  const rawKey = process.env.TAGO_SERVICE_KEY?.trim() || fs.readFileSync("local.properties", "utf8").match(/^TAGO_SERVICE_KEY=(.*)$/m)?.[1]?.replace(/\\(.)/g, "$1").trim();
  if (!rawKey) throw new Error("TAGO_SERVICE_KEY 가 없어요 (환경변수 또는 local.properties)");
  const KEY = encodeURIComponent(decodeURIComponent(rawKey));
  const ids = new Map(fs.readFileSync(A + "train_stations.tsv", "utf8").split(/\r?\n/).map((l) => l.split("\t")).filter((f) => f[0]?.startsWith("NAT")).map((f) => [f[1], f[0]]));
  const text = fs.readFileSync(FILE, "utf8"), rows = regular(text), cache = new Map();
  let calls = 0, next = 0;
  /** 조회 사이를 GAP 만큼 띄움: 초당 요청 한도가 있고, 같은 키를 서비스도 함께 씀 */
  const GAP = 400, turn = async (wait = 0) => { const now = Date.now(), at = Math.max(now, next) + wait; next = at + GAP; await new Promise((r) => setTimeout(r, at - now)); };
  /** 그날 두 역을 이 차례로 지나는 열차들. 다섯 번 실패하면 멈춤 (반쪽 자료로 파일을 바꾸지 않게) */
  const ask = (a, z, ymd) => {
    const k = `${a}>${z}@${ymd}`;
    if (a === z || !ids.has(a) || !ids.has(z)) return [];
    if (!cache.has(k)) cache.set(k, (async () => {
      const u = `https://apis.data.go.kr/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo?serviceKey=${KEY}&depPlaceId=${ids.get(a)}&arrPlaceId=${ids.get(z)}&depPlandTime=${ymd}&numOfRows=500&pageNo=1&_type=json`;
      for (let n = 0; ; n++) {
        try {
          await turn();
          calls++;
          const j = JSON.parse(await (await fetch(u, { signal: AbortSignal.timeout(20000) })).text()), code = j.response?.header?.resultCode;
          if (code !== "00" && code !== "0") throw new Error(j.OpenAPI_ServiceResponse?.cmmMsgHeader?.returnAuthMsg || "응답 " + code);
          return [].concat(j.response.body?.items?.item || []).map((x) => ({ no: String(+x.trainno), kind: tidy(x.traingradename), a, z, dep: minOf(String(x.depplandtime), ymd), arr: minOf(String(x.arrplandtime), ymd) }));
        } catch (e) {
          if (n >= 4) throw new Error(`${k} 조회 실패: ${String(e.message).replace(KEY, "<KEY>")}`);
          await turn(3000 * (n + 1));   // 뒤에 줄 선 조회도 함께 기다림
        }
      }
    })());
    return cache.get(k);
  };
  /** 넷씩 */
  const each = async (list, f) => { const out = []; let i = 0; await Promise.all([0, 1, 2, 3].map(async () => { while (i < list.length) { const n = i++; out[n] = await f(list[n]); } })); return out; };

  const found = [], odd = [], unsure = [], noId = [], now = Date.now() + 9 * 3600e3;
  for (let n = 0; n < DAYS; n++) {
    const ymd = new Date(now + n * 86400e3).toISOString().slice(0, 10).replace(/-/g, "");
    const live = (await each(PAIRS.flatMap(([a, z]) => [[a, z], [z, a]]), ([a, z]) => ask(a, z, ymd))).flat();
    if (new Set(live.map((t) => t.no)).size < DAY_MIN) { unsure.push(ymd); continue; }
    for (const t of extrasOf(rows, live, ymd)) {
      const was = found.find((x) => sameStops([x], t));
      if (was) { was.days.push(ymd); continue; }
      let stops = sameStops(rows, t);
      if (!stops) {
        const pick = (list) => list.find((x) => x.no === t.no), all = candidates(rows, t), C = all.filter((s) => ids.has(s));
        if (all.length > C.length) noId.push(`${t.no}(${all.filter((s) => !ids.has(s)).join(",")})`);
        // 어느 역에 서는지 (t.a 앞쪽과 뒤쪽)
        const seen = (await each(C, async (s) => { const after = pick(await ask(t.a, s, ymd)), before = after ? null : pick(await ask(s, t.a, ymd)); return [s, after ? after.arr : before ? before.dep : s === t.a ? t.dep : null]; }))
          .filter((x) => x[1] != null).sort((x, y) => x[1] - y[1]).map((x) => x[0]);
        const first = seen[0], last = seen[seen.length - 1];
        stops = await each(seen, async (s) => { const arr = s === first ? null : pick(await ask(first, s, ymd))?.arr, dep = s === last ? arr : pick(await ask(s, last, ymd))?.dep; return [s, dep ?? null, (s === first ? dep : arr) ?? null]; });
      }
      if (sane(stops)) found.push({ no: t.no, kind: t.kind, stops, days: [ymd] }); else odd.push(`${ymd} ${t.no}`);
    }
  }
  const lines = merge(text, found, unsure);
  fs.writeFileSync(FILE, lines.join("\n") + "\n");
  console.log(`조회 ${calls}번, 앞으로 ${DAYS}일 임시열차 ${found.length}편${odd.length ? `, 정차역을 못 찾아 뺀 것 ${odd.join(" · ")}` : ""}${unsure.length ? `, 열차가 거의 없어 예전 것을 둔 날 ${unsure.join(",")}` : ""}${noId.length ? `, 정차 여부 확인 필요 ${noId.join(" · ")}` : ""}`);
  for (const x of found) console.log(` ${x.no} ${x.kind} ${x.days.join(",")} ${x.stops.map((s) => `${s[0]} ${Math.floor(s[2] / 60)}:${String(s[2] % 60).padStart(2, "0")}`).join(" → ")}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
