// 기차 시간표(app/src/main/assets/train_timetable.tsv)의 시각을 계획 시각으로 바꾸고 역마다 도착 시각을 더한다.
// 한국철도공사 운행정보 API 는 지난 하루의 '실제' 시각이라, 그날 늦거나 일찍 온 만큼 코레일 앱(계획 시각)과 1~2분씩 달랐음
// (ITX-마음 1527: 파일 익산 17:11·여수 19:12, 계획 17:10·19:14) (2026-12-07). 중간 역은 출발 시각만 있어서
// 지도 점이 역에 서지 않았고 카드의 "다음 정차" 도 도착이 아닌 출발 시각이었음.
// 국토교통부(TAGO) 출발·도착역 기차 조회(GetStrtpntAlocFndTrainInfo)를 이웃한 두 정차역마다 불러, 같은 번호 열차의
// 앞 역 계획 출발·뒤 역 계획 도착을 적는다 (한 번 부르면 그 두 역을 지나는 모든 열차가 옴).
// 평일(다음 수요일)·토·일 하루씩. 받은 것은 pipeline/cache/train_plan_cache.json 에 두어, 하루 호출 한도에 걸려 멈추면 다음에 이어 받음.
// 줄 형식: 번호 \t 종류 \t 운행요일 \t 역@출발분;… \t 역마다 도착분(첫 역은 출발분과 같음, ;로 구분)
//   다섯째 칸이 없으면 예전처럼 도착 = 출발. 계획 시각을 다 찾지 못한 열차는 예전 시각 그대로 (다섯째 칸 없음).
// 실행: node pipeline/plan_train_times.mjs   (local.properties 의 TAGO_SERVICE_KEY)
import fs from "node:fs";

const KEY = fs.readFileSync("local.properties", "utf8").match(/^TAGO_SERVICE_KEY=(.*)$/m)?.[1]?.trim();
if (!KEY) throw new Error("local.properties 에 TAGO_SERVICE_KEY 가 없어요");
const A = "app/src/main/assets/";
const FILE = A + "train_timetable.tsv";
const CACHE = "pipeline/cache/train_plan_cache.json";
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, "utf8")) : {};
const save = () => { fs.mkdirSync("pipeline/cache", { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify(cache)); };

/** 다음 수요일·토요일·일요일 (YYYYMMDD) */
function days() {
  const out = {}, d = new Date(Date.now() + 9 * 3600e3);
  for (let i = 1; i <= 8; i++) {
    const t = new Date(d.getTime() + i * 86400e3), w = t.getUTCDay();
    const k = w === 0 ? "일" : w === 6 ? "토" : w === 3 ? "평일" : null;
    if (k) out[k] ||= t.toISOString().slice(0, 10).replace(/-/g, "");
  }
  return out;
}
const D = days();
const plain = (n) => { const t = n.replace(/^S(?=[^A-Z])/, "").trim(); return t === "여수엑스포" ? "여수EXPO" : t; };
const ids = new Map();
for (const l of fs.readFileSync(A + "train_stations.tsv", "utf8").split(/\r?\n/)) {
  const f = l.split("\t");
  if (f[0]?.startsWith("NAT")) ids.set(f[1], f[0]);
}

const lines = fs.readFileSync(FILE, "utf8").split(/\r?\n/).filter(Boolean);
const rows = lines.map((l) => {
  const f = l.split("\t");
  return { f, no: f[0].trim(), day: f[2].replace(/^실적/, ""), stops: f[3].split(";").map((s) => { const i = s.lastIndexOf("@"); return [s.slice(0, i), parseInt(s.slice(i + 1), 10)]; }) };
});
const dayOf = (r) => (r.day === "토" || r.day === "일" ? r.day : "평일");

// 부를 것: (앞 역, 뒤 역, 날짜). 평일 먼저
const want = new Set();
for (const dk of ["평일", "토", "일"]) for (const r of rows) {
  if (dayOf(r) !== dk) continue;
  for (let i = 1; i < r.stops.length; i++) {
    const a = plain(r.stops[i - 1][0]), b = plain(r.stops[i][0]);
    if (ids.has(a) && ids.has(b)) want.add(`${a}>${b}@${D[dk]}`);
  }
}
const todo = [...want].filter((k) => !(k in cache));
console.log(`이웃 역 조회 ${want.size}개 중 받아 둔 것 ${want.size - todo.length}, 남은 것 ${todo.length}`);

let stopped = null, calls = 0;
async function one(k) {
  const [ab, day] = k.split("@"), [a, b] = ab.split(">");
  const u = `https://apis.data.go.kr/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo?serviceKey=${KEY}&depPlaceId=${ids.get(a)}&arrPlaceId=${ids.get(b)}&depPlandTime=${day}&numOfRows=500&pageNo=1&_type=json`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const t = await (await fetch(u)).text();
      calls++;
      if (/LIMITED_NUMBER|SERVICE_KEY|SERVICE ACCESS DENIED/.test(t)) { stopped = t.match(/<returnAuthMsg>(.*?)</)?.[1] || "호출 한도"; return; }
      const j = JSON.parse(t), code = j.response?.header?.resultCode;
      if (code !== "00" && code !== "0") throw new Error(code);
      // [번호, 출발 시각(YYYYMMDDHHMMSS), 도착 시각]
      cache[k] = [].concat(j.response.body?.items?.item || []).map((it) => [String(it.trainno).replace(/^0+/, ""), String(it.depplandtime), String(it.arrplandtime)]);
      return;
    } catch { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); }
  }
}
for (let i = 0; i < todo.length && !stopped; i += 4) {
  await Promise.all(todo.slice(i, i + 4).map(one));
  if (i % 100 === 0) { save(); process.stdout.write(`\r${i + 4}/${todo.length}`); }
}
save();
console.log(`\n호출 ${calls}번${stopped ? `, 멈춤: ${stopped} (다시 실행하면 이어 받음)` : ""}`);

// 열차마다 계획 시각 맞추기
const minOf = (ts, base) => {
  const d = Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8)), b0 = Date.UTC(+base.slice(0, 4), +base.slice(4, 6) - 1, +base.slice(6, 8));
  return Math.round((d - b0) / 86400e3) * 1440 + +ts.slice(8, 10) * 60 + +ts.slice(10, 12);
};
let done = 0, partial = 0, moved = 0;
for (const r of rows) {
  const day = D[dayOf(r)], n = r.stops.length, dep = Array(n).fill(null), arr = Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const hit = (cache[`${plain(r.stops[i - 1][0])}>${plain(r.stops[i][0])}@${day}`] || []).find((x) => x[0] === r.no);
    if (!hit) continue;
    dep[i - 1] = minOf(hit[1], day);
    arr[i] = minOf(hit[2], day);
  }
  arr[0] = dep[0];
  dep[n - 1] = arr[n - 1];
  const ok = dep.every((v) => v != null) && arr.every((v) => v != null);
  // 시각이 차례대로 늘고, 예전(실제) 시각과 30분 넘게 다르지 않을 때만 (다른 날 다른 열차가 같은 번호일 때 막음)
  const sane = ok && dep.every((v, i) => arr[i] <= v && (i === 0 || dep[i - 1] < arr[i])) && r.stops.every(([, m], i) => Math.abs(dep[i] - m) <= 30);
  if (!sane) { if (dep.some((v) => v != null)) partial++; continue; }
  // 자정 전 출발 기준으로 (예전 파일처럼 첫 역이 0~1439분)
  const shift = dep[0] >= 1440 ? -1440 * Math.floor(dep[0] / 1440) : 0;
  if (r.stops.some(([, m], i) => m !== dep[i] + shift)) moved++;
  r.f[3] = r.stops.map(([s], i) => `${s}@${dep[i] + shift}`).join(";");
  r.f[4] = arr.map((v) => v + shift).join(";");
  r.f.length = 5;
  done++;
}
fs.writeFileSync(FILE, rows.map((r) => r.f.join("\t")).join("\n") + "\n");
console.log(`계획 시각으로 바꿈 ${done}/${rows.length} (그중 시각이 달라진 것 ${moved}), 일부만 찾아 그대로 둔 것 ${partial}`);
