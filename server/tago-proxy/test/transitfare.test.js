import { test } from "node:test";
import assert from "node:assert/strict";
import { fareOf, capitalExtra, sinbundangExtra } from "../site/js/transitfare.js";

const bus = (cate, km, kind = 0, name = "x") => ({ type: "BUS", cate, kind, distance: km * 1000, vehicles: [name] });
const sbd = (from, to, km) => ({ type: "SUBWAY", vehicles: ["신분당선"], distance: km * 1000, stops: [from, "가운데", to] });
const sub = (name, km) => ({ type: "SUBWAY", vehicles: [name], distance: km * 1000 });
const walk = { type: "WALKING", distance: 300, vehicles: [] };
const R = (...steps) => ({ steps });

test("수도권 거리 추가", () => {
  assert.equal(capitalExtra(9), 0);
  assert.equal(capitalExtra(10), 0);
  assert.equal(capitalExtra(12), 100);
  assert.equal(capitalExtra(20), 200);
  assert.equal(capitalExtra(50), 800);
  assert.equal(capitalExtra(58), 900);
  assert.equal(capitalExtra(35, 30), 100);
});

test("서울 버스 하나는 거리와 상관없이 기본요금", () => {
  assert.equal(fareOf(R(walk, bus("1100_1", 25), walk)), 1500);
  assert.equal(fareOf(R(bus("1100_6", 3))), 1200);
});

test("수도권 환승: 비싼 기본요금 + 합친 거리 추가", () => {
  assert.equal(fareOf(R(bus("1100_2", 4), sub("서울2호선", 14))), 1550 + 200);
  assert.equal(fareOf(R(bus("3100_01", 6), bus("1100_1", 3))), 1650);
  assert.equal(fareOf(R(bus("1100_4", 20), bus("1100_1", 15))), 3000 + 100);
});

test("지하철만: 10km 넘으면 5km마다 100원", () => {
  assert.equal(fareOf(R(sub("서울2호선", 8))), 1550);
  assert.equal(fareOf(R(sub("서울2호선", 18))), 1750);
});

test("공항철도: 청라국제도시를 지나 공항 쪽으로 가면 따로 정한 운임이라 모름", () => {
  const arex = (from, to) => ({ type: "SUBWAY", vehicles: ["공항철도"], distance: 40000, stops: [from, to] });
  for (const n of ["영종", "운서", "공항화물청사", "인천공항1터미널", "인천공항2터미널"]) assert.equal(fareOf(R(arex("서울", n))), null, n);
  assert.equal(fareOf(R(arex("서울", "청라국제도시"))), 1550 + 600);
});

test("부산·대구·대전: 무료 환승, 도시철도는 10km 기준 구간", () => {
  assert.equal(fareOf(R(bus("2100_1", 5), sub("부산1호선", 12))), 1800);
  assert.equal(fareOf(R(sub("부산2호선", 6))), 1600);
  assert.equal(fareOf(R(bus("2200_4", 5), sub("대구2호선", 9))), 1500);
  assert.equal(fareOf(R(bus("2200_1", 5))), 1950);
  assert.equal(fareOf(R(sub("대전1호선", 11))), 1650);
});

test("모르는 노선이나 권역이 섞이면 요금을 보이지 않음", () => {
  assert.equal(fareOf(R(bus("3100_05", 3))), null);
  assert.equal(fareOf(R(sub("신분당선", 10))), null);
  assert.equal(fareOf(R(bus("", 3))), null);
  assert.equal(fareOf(R(bus("1100_1", 3, 2))), null);
  assert.equal(fareOf(R(bus("2100_1", 3), bus("1100_1", 3))), null);
  assert.equal(fareOf(R(walk)), null);
});

test("울산: 일반·직행좌석(시계외)·리무진·지선, 갈아타면 비싼 쪽", () => {
  assert.equal(fareOf(R(bus("2600_03", 8))), 1500);
  assert.equal(fareOf(R(bus("2600_02", 20, 0, "1114"))), 2300);
  assert.equal(fareOf(R(bus("2600_02", 30, 0, "1214"))), 2900);
  assert.equal(fareOf(R(bus("2600_01", 30, 0, "5003"))), 3900);
  assert.equal(fareOf(R(bus("2600_04", 3), bus("2600_03", 6))), 1500);
  assert.equal(fareOf(R(bus("2600_05", 2))), 1000);
});

test("신분당선: 수도권 기본 + 거리 + 구간 별도운임 (신분당선 운임 안내)", () => {
  assert.equal(sinbundangExtra("신사(신분당선)", "강남(신분당선)"), 700);
  assert.equal(sinbundangExtra("강남", "판교"), 1000);
  assert.equal(sinbundangExtra("미금", "광교"), 1000);
  assert.equal(sinbundangExtra("광교중앙", "양재"), 1500);
  assert.equal(sinbundangExtra("신논현", "정자"), 1700);
  assert.equal(sinbundangExtra("신사", "광교"), 2200);
  assert.equal(sinbundangExtra("정자", "판교"), 1000);
  assert.equal(sinbundangExtra("서울역", "광교"), null);
  // 강남→판교 약 18km: 1,550 + 200 + 1,000
  assert.equal(fareOf(R(sbd("강남(신분당선)", "판교(신분당선)", 18))), 2750);
  // 2호선 6km 갈아타 강남→정자 약 21km (합 27km): 1,550 + 400 + 1,000
  assert.equal(fareOf(R(sub("서울2호선", 6), sbd("강남", "정자역", 21))), 2950);
  assert.equal(fareOf(R(sbd("어디", "광교", 10))), null);
});

test("시·군 버스: 하나로 확인된 요금만, 시계 밖·다른 요금 노선·확인 안 된 환승은 모름", () => {
  const at = (cate, name, a, b) => ({ ...bus(cate, 3, 0, name), points: [a, b] });
  assert.equal(fareOf(R(bus("3501_02", 8, 0, "61"))), 1650);
  assert.equal(fareOf(R(bus("3501_02", 8), bus("3501_02", 3))), null);          // 전주 환승 조건은 확인하지 못함
  assert.equal(fareOf(R(bus("3401_01", 8), bus("3401_01", 3))), 1500);
  assert.equal(fareOf(R(bus("3401_01", 8), bus("3401_01", 3), bus("3401_01", 3), bus("3401_01", 3))), null);
  assert.equal(fareOf(R(bus("3710_02", 8), sub("대구2호선", 9))), 1500);        // 대구권 무료환승
  assert.equal(fareOf(R(bus("3758_01", 8, 0, "250"))), 2000);
  const city = [35.15, 126.85];
  assert.equal(fareOf(R(at("2400_04", "18", city, [35.16, 126.9]))), 1250);
  assert.equal(fareOf(R(at("2400_04", "18", city, [35.02, 126.8]))), null);
  assert.equal(fareOf(R(at("2400_04", "나주160", city, city))), null);
  assert.equal(fareOf(R(bus("2400_04", 3, 0, "18"))), null);                     // 자리를 모르면 모름
  assert.equal(fareOf(R(bus("3304_03", 3, 0, "1005"))), null);
  assert.equal(fareOf(R(bus("3304_03", 3, 0, "105"))), 1650);
});

test("앱 TransitFare.kt 와 같은 표", async () => {
  const { readFileSync } = await import("node:fs");
  const kt = readFileSync(new URL("../../../app/src/main/java/com/eunho/tagohub/data/TransitFare.kt", import.meta.url), "utf8");
  const js = readFileSync(new URL("../site/js/transitfare.js", import.meta.url), "utf8");
  const part = (t, a, b) => { const i = t.indexOf(a); assert.ok(i >= 0, a); return t.slice(i, t.indexOf(b, i)); };
  const pairs = (t, re) => Object.fromEntries([...t.matchAll(re)].map((m) => [m[1], m[2]]));
  const same = (n, end, ktRe, jsRe, fix = (x) => x) => {
    const a = pairs(part(kt, `val ${n} = `, `\n    ${end}`), ktRe), b = pairs(part(js, `const ${n} = `, "\n" + (n === "BUS" || n === "SKIP" ? "}" : "/")), jsRe);
    assert.ok(Object.keys(b).length > 2, n);
    assert.deepEqual(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, fix(v)])), b, n);
  };
  same("BUS", ")", /"(\d+_\d+)" to (\d+)/g, /"(\d+_\d+)": (\d+)/g);
  same("SKIP", ")", /"(\d+_\d+)" to Regex\("(.*)"\)/g, /"(\d+_\d+)": \/(.*)\//g, (v) => v.replaceAll("\\\\", "\\").replaceAll("\\$", "$"));
  same("BOX", "/", /"(\d+)" to doubleArrayOf\(([^)]*)\)/g, /(\d+): \[([^\]]*)\]/g);
  same("FREE", "private", /"(\d+)" to (\d+)/g, /(\d+): (\d+)/g);
});
