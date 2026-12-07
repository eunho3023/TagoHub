// 기차역 좌표 바로잡기: 시간표(train_timetable.tsv)에 나오는 역을 카카오 장소검색(기차역)과 견줘
// 1km 넘게 다르거나 좌표가 없으면 카카오 좌표로 바꾸고, 파일에 없는 역은 줄을 더한다.
// 2026-12-07: 마산·창원·나주·행신 등 수십 km 틀린 역, 용궁·점촌·함창처럼 한 칸씩 밀린 역, 김천(김천구미 자리)이 있었음.
// 실행: node pipeline/fix_train_stations.mjs   (local.properties 의 KAKAO_REST_KEY)
import fs from "node:fs";

const KEY = fs.readFileSync("local.properties", "utf8").match(/^KAKAO_REST_KEY=(.*)$/m)?.[1]?.trim();
if (!KEY) throw new Error("local.properties 에 KAKAO_REST_KEY 가 없어요");
const A = "app/src/main/assets/";
const FILE = A + "train_stations.tsv";
/** 파일에 없는 역: 이름, 지역 */
const ADD = { "평택지제": "경기도" };

const used = new Set();
for (const l of fs.readFileSync(A + "train_timetable.tsv", "utf8").split("\n")) {
  const f = l.split("\t");
  if (f[3]) for (const s of f[3].split(";")) used.add(s.split("@")[0].replace(/^S/, ""));
}
const lines = fs.readFileSync(FILE, "utf8").split(/\r?\n/).filter(Boolean);
const rows = lines.map((l) => l.split("\t"));
const byName = new Map(rows.map((r) => [r[1], r]));
const flat = (s) => s.replace(/역(?=\()/, "").replace(/[()\s]/g, "").replace(/역$/, "").replace("EXPO", "엑스포");
const km = (a, b, c, d) => Math.hypot((a - c) * 111, (b - d) * 89);

async function kakao(name) {
  const q = flat(name) + "역";
  const r = await fetch("https://dapi.kakao.com/v2/local/search/keyword.json?size=10&query=" + encodeURIComponent(q), { headers: { Authorization: "KakaoAK " + KEY } });
  const docs = (await r.json()).documents || [];
  // 이름이 똑같은 기차역만 (비슷한 이름의 다른 역으로 바꾸지 않게)
  return docs.find((d) => /기차역/.test(d.category_name) && flat(d.place_name) === flat(q));
}

let fixed = 0, added = 0;
for (const name of [...used].sort()) {
  let row = byName.get(name) || (name === "여수엑스포" ? byName.get("여수EXPO") : null);
  if (!row && !ADD[name]) continue;
  const d = await kakao(name);
  if (!d) continue;
  const lat = (+d.y).toFixed(6), lng = (+d.x).toFixed(6);
  if (!row) {
    row = ["KK" + d.id, name, ADD[name], lat, lng, "1"];
    rows.push(row); byName.set(name, row); added++;
    console.log(`더함 ${name} ${lat},${lng}`);
    continue;
  }
  const off = row[3] ? km(+row[3], +row[4], +lat, +lng) : Infinity;
  if (off > 1) {
    console.log(`고침 ${row[1]} ${row[3] || "-"},${row[4] || "-"} → ${lat},${lng} (${Number.isFinite(off) ? off.toFixed(1) + "km" : "좌표 없음"})`);
    row[3] = lat; row[4] = lng; fixed++;
  }
}
fs.writeFileSync(FILE, rows.map((r) => r.join("\t")).join("\n") + "\n");
console.log(`고친 역 ${fixed}, 더한 역 ${added}`);
