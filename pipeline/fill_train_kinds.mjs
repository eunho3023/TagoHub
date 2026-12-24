// 기차 시간표(app/src/main/assets/train_timetable.tsv)의 빈 "종류" 칸 채우기 (열차 번호 → KTX·ITX-새마을·무궁화호 …)
// 한국철도공사 시간표 파일에는 종류가 없어서 지도·시간표에 "열차 1201"처럼 나왔음 (2026-12-07).
// 국토교통부(TAGO) 출발·도착역 기차 조회(TrainInfo/GetStrtpntAlocFndTrainInfo)를 열차의 첫 역 → 끝 역으로 평일·토·일 하루씩 불러
// 같은 번호의 열차 종류를 적는다. "KTX-산천(A-type)" 같은 차량 형식은 떼어 "KTX-산천"으로.
// SR 은 2026-09-01 한국철도공사에 합쳐져 SRT 도 KTX 로 다니므로, 조회에 안 나온 수서발 열차(S 역)는 "KTX".
// 시간표 역 이름 "여수엑스포" 는 역 파일에서 "여수EXPO" 라 예전엔 전라선 무궁화(1521~1542) 14편을 조회하지 못했음 (2026-12-07).
// 이미 종류가 있는 열차는 그대로 두고, 빈 열차가 있는 구간만 다음 3주 같은 요일들로 조회 (임시·관광열차는 날마다 다니지 않음).
// 그래도 안 나온 열차(지난 운행 기록에만 있는 임시·관광열차)는 "임시열차": 웹 지도는 그리지 않음 (railtrains.js railPositions).
// 실행: node pipeline/fill_train_kinds.mjs   (local.properties 의 TAGO_SERVICE_KEY)
import fs from "node:fs";

// 환경변수 먼저 (GitHub Actions 매주 갱신), 없으면 local.properties. 인코딩된 키·안 된 키 모두 됨
const rawKey = process.env.TAGO_SERVICE_KEY?.trim() || fs.readFileSync("local.properties", "utf8").match(/^TAGO_SERVICE_KEY=(.*)$/m)?.[1]?.replace(/\\(.)/g, "$1").trim();
if (!rawKey) throw new Error("TAGO_SERVICE_KEY 가 없어요 (환경변수 또는 local.properties)");
const KEY = encodeURIComponent(decodeURIComponent(rawKey));
const A = "app/src/main/assets/";
const FILE = A + "train_timetable.tsv";

/**
 * 운행요일 표기 → 조회할 날짜들 (다음 4주 안, 가까운 날부터). 수요일에 다니면 수요일, 아니면 그 열차가 다니는 첫 요일.
 * 예전엔 평일을 모두 수요일로 물어서 금요일에만 다니는 열차를 찾지 못했음 (2026-12-24). 양력 공휴일은 운행이 달라 건너뜀
 */
const HOLIDAYS = new Set(["0101", "0301", "0505", "0606", "0815", "1003", "1009", "1225"]);
function datesFor(remark) {
  const r = remark.replace(/^실적/, ""), set = r === "평일" ? "월화수목금" : r, c = set.includes("수") ? "수" : [..."월화목금토일"].find((x) => set.includes(x)) || "수";
  const out = [], now = Date.now() + 9 * 3600e3;
  for (let i = 1; i <= 28; i++) {
    const t = new Date(now + i * 86400e3), s = t.toISOString().slice(0, 10).replace(/-/g, "");
    if ("일월화수목금토"[t.getUTCDay()] === c && !HOLIDAYS.has(s.slice(4))) out.push(s);
  }
  return out;
}
const tidy = (k) => k.replace(/\s*\(.*?\)\s*/g, "").trim();
const plain = (n) => { const t = n.replace(/^S(?=[^A-Z])/, ""); return t === "여수엑스포" ? "여수EXPO" : t; };

const ids = new Map();
for (const l of fs.readFileSync(A + "train_stations.tsv", "utf8").split(/\r?\n/)) {
  const f = l.split("\t");
  if (f[0]?.startsWith("NAT")) ids.set(f[1], f[0]);
}
const lines = fs.readFileSync(FILE, "utf8").split(/\r?\n/).filter(Boolean);
const rows = lines.map((l) => l.split("\t"));
const want = new Map();   // "첫역>끝역" → Set(요일)
for (const r of rows) {
  if (r[1]) continue;
  const st = r[3].split(";").map((s) => plain(s.split("@")[0]));
  const k = st[0] + ">" + st[st.length - 1];
  if (!want.has(k)) want.set(k, new Set());
  want.get(k).add(r[2].replace(/^실적/, ""));
}
const kinds = new Map();
let calls = 0, failed = 0;
for (const [k, remarks] of want) {
  const [a, b] = k.split(">");
  if (!ids.has(a) || !ids.has(b)) continue;
  for (const day of new Set([...remarks].flatMap(datesFor))) {
    const u = `https://apis.data.go.kr/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo?serviceKey=${KEY}&depPlaceId=${ids.get(a)}&arrPlaceId=${ids.get(b)}&depPlandTime=${day}&numOfRows=300&pageNo=1`;
    calls++;
    try {
      const j = await (await fetch(u)).json();
      for (const it of [].concat(j.response?.body?.items?.item || [])) {
        const no = String(it.trainno).replace(/^0+/, "");
        if (it.traingradename) kinds.set(no, tidy(it.traingradename));
      }
    } catch (e) { failed++; }
  }
}
let filled = 0, ktx = 0, unknown = [];
for (const r of rows) {
  if (r[1]) continue;
  const k = kinds.get(r[0].trim());
  if (k) { r[1] = k; filled++; }
  else if (r[3].split(";").some((s) => /^S[^A-Z]/.test(s))) { r[1] = "KTX"; ktx++; }
  else { r[1] = "임시열차"; unknown.push(r[0]); }
}
fs.writeFileSync(FILE, rows.map((r) => r.join("\t")).join("\n") + "\n");
const count = {};
for (const r of rows) count[r[1] || "(모름)"] = (count[r[1] || "(모름)"] || 0) + 1;
console.log(`조회 ${calls}번 (실패 ${failed}), 종류 채움 ${filled}, 수서발 KTX ${ktx}, 모름 ${unknown.length}`);
console.log(Object.entries(count).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(", "));
if (unknown.length) console.log("임시열차로 적음:", unknown.slice(0, 40).join(" "));
