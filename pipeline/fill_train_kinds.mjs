// 기차 시간표(app/src/main/assets/train_timetable.tsv)의 빈 "종류" 칸 채우기 (열차 번호 → KTX·ITX-새마을·무궁화호 …)
// 한국철도공사 시간표 파일에는 종류가 없어서 지도·시간표에 "열차 1201"처럼 나왔음 (2026-12-07).
// 국토교통부(TAGO) 출발·도착역 기차 조회(TrainInfo/GetStrtpntAlocFndTrainInfo)를 열차의 첫 역 → 끝 역으로 평일·토·일 하루씩 불러
// 같은 번호의 열차 종류를 적는다. "KTX-산천(A-type)" 같은 차량 형식은 떼어 "KTX-산천"으로.
// SR 은 2026-09-01 한국철도공사에 합쳐져 SRT 도 KTX 로 다니므로, 조회에 안 나온 수서발 열차(S 역)는 "KTX".
// 실행: node pipeline/fill_train_kinds.mjs   (local.properties 의 TAGO_SERVICE_KEY)
import fs from "node:fs";

const KEY = fs.readFileSync("local.properties", "utf8").match(/^TAGO_SERVICE_KEY=(.*)$/m)?.[1]?.trim();
if (!KEY) throw new Error("local.properties 에 TAGO_SERVICE_KEY 가 없어요");
const A = "app/src/main/assets/";
const FILE = A + "train_timetable.tsv";

/** 다음 평일·토·일 (YYYYMMDD) */
function days() {
  const out = {}, d = new Date(Date.now() + 9 * 3600e3);
  for (let i = 1; i <= 8; i++) {
    const t = new Date(d.getTime() + i * 86400e3), w = t.getUTCDay();
    const k = w === 0 ? "일" : w === 6 ? "토" : "평일";
    out[k] ||= t.toISOString().slice(0, 10).replace(/-/g, "");
  }
  return out;
}
const tidy = (k) => k.replace(/\s*\(.*?\)\s*/g, "").trim();
const plain = (n) => n.replace(/^S(?=[^A-Z])/, "");

const ids = new Map();
for (const l of fs.readFileSync(A + "train_stations.tsv", "utf8").split(/\r?\n/)) {
  const f = l.split("\t");
  if (f[0]?.startsWith("NAT")) ids.set(f[1], f[0]);
}
const lines = fs.readFileSync(FILE, "utf8").split(/\r?\n/).filter(Boolean);
const rows = lines.map((l) => l.split("\t"));
const want = new Map();   // "첫역>끝역" → Set(요일)
for (const r of rows) {
  const st = r[3].split(";").map((s) => plain(s.split("@")[0]));
  const k = st[0] + ">" + st[st.length - 1];
  if (!want.has(k)) want.set(k, new Set());
  want.get(k).add(r[2].replace(/^실적/, ""));
}
const D = days();
const kinds = new Map();
let calls = 0, failed = 0;
for (const [k, remarks] of want) {
  const [a, b] = k.split(">");
  if (!ids.has(a) || !ids.has(b)) continue;
  const dayKeys = [...remarks].map((r) => (r === "토" || r === "일" ? r : "평일"));
  for (const dk of new Set(dayKeys)) {
    const u = `https://apis.data.go.kr/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo?serviceKey=${KEY}&depPlaceId=${ids.get(a)}&arrPlaceId=${ids.get(b)}&depPlandTime=${D[dk]}&numOfRows=300&pageNo=1`;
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
  const k = kinds.get(r[0].trim());
  if (k) { r[1] = k; filled++; }
  else if (r[3].split(";").some((s) => /^S[^A-Z]/.test(s))) { r[1] = "KTX"; ktx++; }
  else unknown.push(r[0]);
}
fs.writeFileSync(FILE, rows.map((r) => r.join("\t")).join("\n") + "\n");
const count = {};
for (const r of rows) count[r[1] || "(모름)"] = (count[r[1] || "(모름)"] || 0) + 1;
console.log(`조회 ${calls}번 (실패 ${failed}), 종류 채움 ${filled}, 수서발 KTX ${ktx}, 모름 ${unknown.length}`);
console.log(Object.entries(count).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(", "));
if (unknown.length) console.log("모름:", unknown.slice(0, 40).join(" "));
