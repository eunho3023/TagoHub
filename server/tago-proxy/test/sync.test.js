import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStations } from "../site/js/stations.js";

const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
// 불러온 화면 코드의 주기 확인이 시험을 붙잡지 않게
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { merge, stationKeyer, decodeFavs, decodeRecent, encodeSaved, decodeSaved } = await import("../site/js/syncmerge.js");

const st = stationKeyer(parseStations(["코드\t이름\t노선\t위도\t경도\t기관", "1\t시청\t1호선\t37.5657\t126.9769\t서울교통공사", "2\t시청\t2호선\t37.5637\t126.9754\t서울교통공사",
  "3\t시청\t1호선\t36.3512\t127.3848\t대전교통공사", "4\t강남\t2호선\t37.4979\t127.0276\t서울교통공사"].join("\n")));
const stop = (id, name = id) => ({ id, name, lat: 35.8, lng: 127.1, no: "101", city: "35010", routes: [] });
const station = (id, name, line) => ({ id, name, line });
const empty = { favStops: [], favStations: [], home: null, work: null, school: null, recStops: [], recStations: [], recPlaces: [] };
const go = (local, cloud, base, o = {}) => merge({ ...empty, ...local }, cloud, base, { st, now: 1000, ...o });
const ROUTE = "Route|JJB1|541|전주 ↔ 봉동|35010||||";
const favs = (...ids) => ids.map((i) => `Stop|${i}|${i}|101|35010|35.8|127.1|101`).join("\n");
const ids = (text) => decodeFavs(text).map((f) => f.id);

test("앱과 같은 저장 글: 이스케이프", () => {
  assert.equal(encodeSaved({ name: "a|b\\c", lat: 37.5, lng: 127 }), "a\\pb\\\\c|37.5|127");
  assert.deepEqual(decodeSaved("a\\pb\\\\c|37.5|127"), { name: "a|b\\c", lat: 37.5, lng: 127, address: null });
  assert.equal(decodeSaved(""), null);
  assert.equal(decodeFavs("Stop|A|a\\pb||1|||")[0].name, "a|b");
  assert.equal(decodeRecent("Place\ta\\tb\t\t\t\t1\t2\t\t5")[0].name, "a\tb");
});

test("처음 켜면 합침: 계정의 노선 즐겨찾기는 그대로, 집은 계정 것이 먼저", () => {
  const r = go({ favStops: [stop("B")], home: { name: "웹집", lat: 1, lng: 2 }, work: { name: "웹회사", lat: 1, lng: 2 } },
    { bus__favorites: ROUTE + "\n" + favs("A"), bus__saved_home: "앱집|3|4" }, null);
  assert.deepEqual(ids(r.put.bus__favorites), ["B", "JJB1", "A"]);
  assert.ok(r.put.bus__favorites.includes(ROUTE));
  assert.deepEqual(r.local.favStops.map((s) => s.id), ["B", "A"]);
  assert.equal(r.local.home.name, "앱집");
  assert.equal(r.put.bus__saved_home, undefined);
  assert.equal(r.put.bus__saved_work, "웹회사|1|2");
});

test("바뀐 것이 없으면 아무것도 안 씀", () => {
  const cloud = { bus__favorites: ROUTE + "\n" + favs("A"), bus__saved_home: "앱집|3|4", recent_items__items: "Place\t역\t주소\t\t\t37\t127\t\t900\nQuery\t전주\t\t\t\t\t\t\t800" };
  const a = go({}, cloud, null), b = merge(a.local, cloud, a.base, { st, now: 2000 });
  assert.deepEqual([a.put, b.put], [{}, {}]);
  assert.deepEqual(b.local, a.local);
});

test("한쪽에서 지우면 다른 쪽에서도 지워지고, 되살아나지 않음", () => {
  const a = go({ favStops: [stop("A"), stop("B")] }, {}, null);
  const web = merge({ ...a.local, favStops: [stop("A")] }, a.put, a.base, { st });
  assert.deepEqual(ids(web.put.bus__favorites), ["A"]);
  const app = merge(a.local, { ...a.put, bus__favorites: favs("B") }, a.base, { st });
  assert.deepEqual(app.local.favStops.map((s) => s.id), ["B"]);
  assert.equal(app.put.bus__favorites, undefined);
  // 웹에서 더하고 그사이 앱에서도 더함
  const both = merge({ ...a.local, favStops: [...a.local.favStops, stop("C")] }, { bus__favorites: favs("D", "A", "B") }, a.base, { st });
  assert.deepEqual(both.local.favStops.map((s) => s.id).sort(), ["A", "B", "C", "D"]);
});

test("집: 바꾼 쪽이 이김, 앱에서 지우면 웹에서도 지워짐", () => {
  const h = { name: "집", lat: 1, lng: 2 }, a = go({ home: h }, {}, null);
  assert.equal(merge({ ...a.local, home: { ...h, name: "새집" } }, a.put, a.base, { st }).put.bus__saved_home, "새집|1|2");
  assert.equal(merge(a.local, { bus__saved_home: "앱새집|5|6" }, a.base, { st }).local.home.name, "앱새집");
  assert.equal(merge(a.local, { bus__saved_home: "" }, a.base, { st }).local.home, null);
});

test("역: 앱의 역 묶음과 웹의 노선별 역을 같은 역으로, 다른 도시의 같은 이름은 따로", () => {
  const cloud = { bus__favorites: "Station|g7|시청|1호선·2호선||37.5647|126.9761|" };
  assert.deepEqual(go({ favStations: [station("MTRS22", "시청", "2호선")] }, cloud, null).put, {});
  const dj = go({ favStations: [station("MTRDJ1", "시청", "대전 1호선")] }, cloud, null);
  assert.equal(decodeFavs(dj.put.bus__favorites).length, 2);
  // 웹에서 여는 번호를 아직 모르면 건너뛰되 계정에서 지우지 않음
  const r = go({}, cloud, null);
  assert.deepEqual([r.local.favStations, r.put, r.base.favs], [[], {}, []]);
  assert.deepEqual(merge(r.local, cloud, r.base, { st, webStation: () => station("MTRS1", "시청", "1호선") }).local.favStations.map((s) => s.id), ["MTRS1"]);
});

test("최근 기록: 검색어는 그대로, 지우기는 계정에서도, 밀려난 것은 안 지움", () => {
  const P = (n, at) => `Place\t${n}\t\t\t\t37\t127\t\t${at}`, Q = "Query\t전주역\t\t\t\t\t\t\t50";
  const many = Array.from({ length: 15 }, (_, i) => P("곳" + i, 100 + i)).join("\n") + "\n" + Q;
  const a = go({}, { recent_items__items: many }, null);
  assert.equal(a.local.recPlaces.length, 10);
  assert.equal(a.local.recPlaces[0].name, "곳14");
  const b = merge({ ...a.local, recPlaces: [{ name: "새곳", lat: 1, lng: 2, address: null }, ...a.local.recPlaces].slice(0, 10) }, { recent_items__items: many }, a.base, { st, now: 999 });
  const rows = decodeRecent(b.put.recent_items__items);
  assert.equal(rows.length, 17);
  assert.equal(rows[0].name, "새곳");
  assert.ok(rows.some((r) => r.kind === "Query"));
  const c = merge({ ...a.local, recPlaces: [] }, { recent_items__items: many }, a.base, { st, now: 999 });
  assert.deepEqual(decodeRecent(c.put.recent_items__items).map((r) => r.kind), ["Query"]);
  assert.deepEqual(c.local.recPlaces, []);
});

test("「내 계정 것만」: 앞사람 것은 계정에 안 보내고 지우며, 고른 뒤 내가 더한 것은 남음 (2026-12-25)", () => {
  const drop = { ...empty, favStops: [stop("A"), stop("B")], favStations: [station("S1", "강남", "2호선")], home: { name: "앞사람집", lat: 1, lng: 2 }, work: { name: "앞사람회사", lat: 1, lng: 2 }, recPlaces: [{ name: "앞사람 간 곳", lat: 37, lng: 127, address: null }] };
  const base = merge(drop, {}, null, { st }).base;
  const cloud = { bus__favorites: favs("B", "C") + "\nStation|S9|강남|2호선||||", bus__saved_home: "내집|3|4" };
  const r = merge(drop, cloud, base, { st });
  assert.deepEqual(r.put, {});
  assert.deepEqual(r.local.favStops.map((s) => s.id).sort(), ["B", "C"]);
  assert.equal(r.local.favStations.length, 1);          // 둘 다 가진 역은 사라지지 않음
  assert.equal(r.local.home.name, "내집");
  assert.equal(r.local.work, null);
  assert.deepEqual(r.local.recPlaces, []);
  // 연결이 안 되는 동안 더한 정류장과 집
  const later = merge({ ...drop, favStops: [...drop.favStops, stop("N")], home: { name: "새집", lat: 5, lng: 6 } }, cloud, base, { st });
  assert.deepEqual(ids(later.put.bus__favorites).filter((x) => x !== "S9").sort(), ["B", "C", "N"]);
  assert.equal(later.put.bus__saved_home, "새집|5|6");
  assert.equal(later.put.bus__saved_work, undefined);
  // 계정이 비어 있어도 앞사람 것을 보내지 않음
  const none = merge(drop, {}, base, { st });
  assert.deepEqual([none.put, none.local.favStops, none.local.home], [{}, [], null]);
});

test("버스 노선 즐겨찾기: 앱 것을 받고, 웹에서 더하고 지운 것도 계정에 (2026-12-30)", () => {
  const a = go({}, { bus__favorites: ROUTE }, null);
  assert.deepEqual(a.local.favRoutes, [{ id: "JJB1", no: "541", type: null, city: "35010", start: "전주", end: "봉동" }]);
  assert.equal(a.put.bus__favorites, undefined);
  // 웹에서 더함: 앱이 읽는 줄 그대로
  const mine = { id: "JJB2", no: "61", type: "일반버스", city: "35010", start: "가", end: "나" };
  const b = go({ favRoutes: [mine, ...a.local.favRoutes] }, { bus__favorites: ROUTE }, a.base);
  assert.equal(b.put.bus__favorites, "Route|JJB2|61|가 ↔ 나|35010|||일반버스\n" + ROUTE);
  // 웹에서 지움
  assert.equal(go({ favRoutes: [mine] }, { bus__favorites: b.put.bus__favorites }, b.base).put.bus__favorites, "Route|JJB2|61|가 ↔ 나|35010|||일반버스");
  // 노선을 모르던 예전 판이 맞춘 모습(base)에서는 앱의 노선을 지우지 않음
  const old = go({}, { bus__favorites: ROUTE }, { favs: [], places: {}, rec: {}, front: {} });
  assert.equal(old.put.bus__favorites, undefined);
  assert.equal(old.local.favRoutes.length, 1);
});
