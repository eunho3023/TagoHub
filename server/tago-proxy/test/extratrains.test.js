import test from "node:test";
import assert from "node:assert/strict";
import { regular, extrasOf, sameStops, candidates, sane, merge } from "../../../pipeline/build_extra_trains.mjs";

const TT = ["101\tKTX\t실적월화수목금토일\t서울@600;대전@660;부산@760\t600;658;760", "103\tKTX\t실적토\t서울@700;광명@716;대전@770;부산@870\t700;715;768;870",
  "1201\t무궁화호\t실적평일\t서울@610;조치원@700;대전@730\t610;699;730", "4001\tKTX\t날짜20261230\t서울@800;대전@860\t800;860"].join("\n") + "\n";
const rows = regular(TT);
const t = (no, dep, arr, a = "서울", z = "대전", kind = "KTX") => ({ no, kind, a, z, dep, arr });

test("임시열차 찾기: 그날 우리 시간표로 안 다니는 번호만, 번호마다 가장 먼 구간", () => {
  const live = [t("101", 600, 658), t("103", 700, 768), t("4003", 618, 682), t("4003", 618, 777, "서울", "부산")];
  assert.deepEqual(extrasOf(rows, live, "20261231").map((x) => [x.no, x.z]), [["103", "대전"], ["4003", "부산"]]);   // 목요일: 103 은 토요일 열차
  assert.deepEqual(extrasOf(rows, live, "20270102").map((x) => x.no), ["4003"]);
  assert.ok(!rows.some((r) => r.no === "4001"));                                                                   // 앞서 넣은 날짜 줄은 우리 시간표로 안 침
});

test("임시열차 정차역: 다른 요일 줄과 두 역 시각이 같으면 그대로, 아니면 같은 종류 열차가 서는 역을 후보로", () => {
  assert.deepEqual(sameStops(rows, t("103", 700, 768)).map((s) => s[0]), ["서울", "광명", "대전", "부산"]);
  assert.equal(sameStops(rows, t("103", 705, 773)), null);
  assert.deepEqual(candidates(rows, t("4003", 618, 682)).sort(), ["광명", "대전", "부산", "서울"]);
  assert.deepEqual(candidates(rows, t("4211", 731, 845, "서울", "대전", "ITX-새마을")).sort(), ["대전", "서울", "조치원"]);
  assert.ok(sane([["서울", 618, 618], ["대전", 684, 682], ["부산", 777, 777]]));
  assert.ok(!sane([["서울", 618, 618], ["대전", null, 682], ["부산", 777, 777]]));
  assert.ok(!sane([["서울", 618, 618], ["대전", 600, 600]]));
});

test("임시열차 줄 넣기: 앞선 날짜 줄은 지우고, 번호 순, 날짜는 겹치지 않게", () => {
  const out = merge(TT, [{ no: "1101", kind: "ITX-새마을", days: ["20270102", "20270101", "20270101"], stops: [["서울", 680, 680], ["대전", 787, 787]] }]);
  assert.deepEqual(out.map((l) => l.split("\t")[0]), ["101", "103", "1101", "1201"]);
  assert.equal(out[2], "1101\tITX-새마을\t날짜20270101,20270102\t서울@680;대전@787\t680;787");
  assert.ok(merge(TT, [], ["20261230"]).some((l) => l.startsWith("4001\tKTX\t날짜20261230\t")));   // 자료가 빈 날은 앞서 찾은 것을 남김
});

test("임시열차 역 이름은 평소 줄과 같은 표기로 씀 (S수서, 여수엑스포)", () => {
  const text = "301\tKTX\t실적월\tS수서@330;S동탄@347;부산@486\t330;346;486\n501\tKTX\t실적월\t용산@300;여수엑스포@480\t300;480\n";
  const out = merge(text, [{ no: "4015", kind: "KTX-산천", days: ["20261231"], stops: [["수서", 724, 724], ["동탄", 741, 739], ["부산", 886, 886]] }, { no: "4007", kind: "KTX", days: ["20261231"], stops: [["용산", 791, 791], ["여수EXPO", 980, 980]] }]);
  assert.ok(out.includes("4015\tKTX-산천\t날짜20261231\tS수서@724;S동탄@741;부산@886\t724;739;886"));
  assert.ok(out.includes("4007\tKTX\t날짜20261231\t용산@791;여수엑스포@980\t791;980"));
});
