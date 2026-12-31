// 기차·버스·항공·여객선 화면이 자료보다 더 안다고 말하지 않는지 (앱 TimetableFactsTest.kt 와 같은 값)
import { test } from "node:test";
import assert from "node:assert/strict";
globalThis.location ??= { href: "https://x/", search: "", pathname: "/", hostname: "x", origin: "https://x" };
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.localStorage ??= { getItem: () => null, setItem() {} };
// 화면 모듈(trips.js·ferry.js)을 불러오기만 하려는 빈 화면
const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, append() {}, appendChild() {}, prepend() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document ??= { ...el(), visibilityState: "visible", documentElement: el(), body: el(), head: el(), createElement: el, getElementById: () => null };
for (const k of ["MutationObserver", "ResizeObserver", "IntersectionObserver"]) globalThis[k] ??= class { observe() {} unobserve() {} disconnect() {} };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
// 화면 모듈의 되풀이 시계가 시험이 끝난 뒤 붙잡지 않게
for (const k of ["setInterval", "setTimeout"]) { const real = globalThis[k]; globalThis[k] = (...a) => { const t = real(...a); t.unref?.(); return t; }; }
const { isExtra, extraNos, avgLabel } = await import("../site/js/railtrains.js");
const { directTrips } = await import("../site/js/trips.js");
const { emptyNote } = await import("../site/js/coachweekday.js");
const { coachMark } = await import("../site/js/coachall.js");
const { changedDep, gotText, hasStatus } = await import("../site/js/airlive.js");
const { status } = await import("../site/js/ferry.js");

const thu = { iso: 4, ymd: "20261231" }, fri = { iso: 5, ymd: "20270101" };
const t = (no, kind, remark) => ({ no, kind, remark, stops: [["서울", 600, 600], ["부산", 760, 755]], keys: ["서울", "부산"] });

test("임시열차: 정해진 날에만, 요일로도 다니면 임시가 아님", () => {
  const all = [t("1", "KTX", "실적월화수목금토일"), t("1", "KTX", "날짜20261231"), t("901", "KTX", "날짜20261231")];
  assert.equal(isExtra("날짜20261231"), true);
  assert.equal(isExtra("실적평일"), false);
  assert.deepEqual([...extraNos(all, thu)], ["901"]);
  assert.deepEqual([...extraNos(all, fri)], []);
});
test("시간표 목록: 지난 기록에만 있는 열차는 빼고 임시열차는 표시", () => {
  const all = [t("5", "임시열차", "실적월화수목금토일"), t("7", "KTX", "실적월화수목금토일"), t("901", "KTX", "날짜20261231")];
  assert.deepEqual(directTrips(all, thu, "서울", "부산").map((x) => [x.no, x.extra]), [["7", false], ["901", true]]);
  assert.deepEqual(directTrips(all, fri, "서울", "부산").map((x) => x.no), ["7"]);
});
test("평균 지연 이름: 기간을 적고, 멈춘 자료는 최근이라 하지 않음", () => {
  const d = { from: "20261217", to: "20261230" };
  assert.deepEqual(avgLabel(d, "20261231"), { name: "최근 2주 평균", span: "12.17~12.30 운행 기록" });
  assert.deepEqual(avgLabel(d, "20270106"), { name: "최근 2주 평균", span: "12.17~12.30 운행 기록" });
  assert.deepEqual(avgLabel(d, "20270107"), { name: "12.17~12.30 평균", span: null });
  assert.deepEqual(avgLabel({}, "20261231"), { name: "최근 2주 평균", span: null });
  assert.deepEqual(avgLabel(null, "20261231"), { name: "최근 2주 평균", span: null });
});
test("버스가 안 나올 때: 공개 전인지 못 찾은 것인지", () => {
  assert.match(emptyNote("서울", "부산", 1, true), /아직 공개되지 않았어요/);
  assert.match(emptyNote("서울", "부산", 0, true), /찾지 못했어요/);
  assert.match(emptyNote("서울", "부산", 3, false), /찾지 못했어요/);
  assert.match(emptyNote("서울", "부산", 4, false), /아직 공개되지 않았어요/);
});
test("지도 버스: 어느 축척에서나 예상이라고 적음", () => {
  const net = { trips: [{ s: ["a", "b"] }], spots: new Map([["a", { name: "서울" }], ["b", { name: "부산종합터미널" }]]) };
  assert.deepEqual(coachMark(net, 0, 11), { no: "예상 · 부산종합터미", caption: null });
  assert.deepEqual(coachMark(net, 0, 14), { no: "예상 · 부산종합터미", caption: "서울 출발" });
  assert.equal(coachMark(net, 0, 14, true).caption, "서울 출발 · 평일 시간표");
});
test("바뀐 출발 시각: 자정을 넘기면 다음 날, 결항·그대로는 없음", () => {
  assert.deepEqual(changedDep(845, { scheduled: "14:05", estimated: "14:40", remark: "지연" }), { min: 880, text: "14:40", plan: "14:05" });
  assert.deepEqual(changedDep(1430, { scheduled: "23:50", estimated: "00:20" }), { min: 1460, text: "00:20", plan: "23:50" });
  assert.equal(changedDep(845, { scheduled: "14:05", estimated: "14:05" }), null);
  assert.equal(changedDep(845, { scheduled: "14:05", estimated: "14:40", remark: "결항" }), null);
  assert.equal(changedDep(845, undefined), null);
  assert.equal(gotText(Date.UTC(2026, 11, 31, 5, 5), "한국공항공사"), "14:05 받음 · 한국공항공사");
  assert.deepEqual([hasStatus("GMP"), hasStatus("ICN"), hasStatus("XXX")], [true, true, false]);
});
test("여객선 상태: 운항중·출항중 둘 다 운항 중", () => {
  for (const state of ["운항중", "출항중"]) assert.equal(status({ kind: "정상", state }), "운항 중");
});
