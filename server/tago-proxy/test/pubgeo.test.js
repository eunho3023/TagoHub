import { test } from "node:test";
import assert from "node:assert/strict";
import { toKatec, fromKatec, vworldPlaces, vworldAddresses, vworldWhere, opinetStations, retryQueries, matchAllWords, pubRequest, handlePub, sdscStores, anchorSplits, storesMatching, pagesInTurn, storesByName, STORE_CATS, sdscZone, sdscBuilding, sdscBuildings, spbdBuilding, nearestBuilding, vworldBuilding, landmarkQueries, whereLandmark, parcelKey, tidyName, parcelBuilding, addressPlaces, roadKey } from "../src/pubgeo.js";

const near = (a, b, m) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 88000) < m;

test("KATEC: 오피넷 반포그린주유소 좌표가 브이월드 좌표와 몇 m 안, 왕복해도 같음", () => {
  const w = fromKatec(312740.1944, 545022.5152);
  assert.ok(near(w, [37.50324270057958, 127.01085909952566], 5), String(w));
  const k = toKatec(w[0], w[1]);
  assert.ok(Math.abs(k[0] - 312740.1944) < 0.05 && Math.abs(k[1] - 545022.5152) < 0.05, String(k));
});

const vw = (items) => ({ response: { status: "OK", result: { items } } });
const item = (title, category, x, y, road = "") => ({ title, category, address: { road, parcel: "" }, point: { x: String(x), y: String(y) } });

test("브이월드 장소: 같은 이름·자리는 하나로, 이름이 같은 것 → 교통시설 먼저", () => {
  const body = vw([
    item("신한은행청주터미널지점", "건물 > 제1종근린생활시설", 127.43, 36.62),
    item("청주터미널", "교통시설 > 버스터미널", 127.431, 36.626, "충북 청주시 흥덕구 풍산로 6"),
    item("청주터미널", "교통시설 > 버스터미널", 127.43101, 36.62601),
    item("청주터미널금융센터지점", "은행및저축기관 > 일반은행 > 신한은행", 127.432, 36.627),
  ]);
  const r = vworldPlaces(body, "청주 터미널", null);
  assert.equal(r.length, 3);
  assert.equal(r[0].name, "청주터미널");
  assert.equal(r[0].category, "버스터미널");
  assert.equal(r[0].address, "충북 청주시 흥덕구 풍산로 6");
  assert.deepEqual(vworldPlaces({ response: { status: "NOT_FOUND" } }, "x", null), []);
});

test("브이월드 장소: 같은 순위면 가까운 곳 먼저", () => {
  const body = vw([item("성심당", "음식점업", 127.38, 36.33), item("성심당", "음식점업", 127.43, 36.33)]);
  assert.equal(vworldPlaces(body, "성심당", [36.33, 127.43])[0].lng, 127.43);
});

test("브이월드 주소·좌표 → 주소", () => {
  const a = vworldAddresses(vw([{ address: { road: "서울특별시 중구 세종대로 110 (태평로1가)", parcel: "태평로1가 31", bldnm: "서울특별시청" }, point: { x: "126.9779", y: "37.5663" } }]));
  assert.deepEqual(a, [{ name: "서울특별시 중구 세종대로 110 (태평로1가)", address: "태평로1가 31 · 서울특별시청", lat: 37.5663, lng: 126.9779 }]);
  const w = vworldWhere({ response: { status: "OK", result: [{ type: "parcel", text: "충청북도 청주시 상당구 북문로3가 89-1", structure: { level1: "충청북도", level2: "청주시 상당구", level4L: "북문로3가", level4LC: "4311110400" } }] } });
  assert.deepEqual(w, { name: "충청북도 청주시 상당구 북문로3가 89-1", road: null, parcel: "충청북도 청주시 상당구 북문로3가 89-1", zip: null, legal: "4311110400", region: "충청북도 청주시 상당구 북문로3가" });
  assert.equal(vworldWhere({ response: { status: "NOT_FOUND" } }), null);
});

test("오피넷 주유소: 위도·경도로 바꾸고 가까운 순, 상표 이름", () => {
  const r = opinetStations({ RESULT: { OIL: [
    { UNI_ID: "B", POLL_DIV_CD: "GSC", OS_NM: "먼 곳", PRICE: 1900, DISTANCE: 900, GIS_X_COOR: 312563, GIS_Y_COOR: 545411 },
    { UNI_ID: "A", POLL_DIV_CD: "SKE", OS_NM: "반포그린주유소", PRICE: 1865, DISTANCE: 0.0, GIS_X_COOR: 312740.1944, GIS_Y_COOR: 545022.5152 },
  ] } });
  assert.deepEqual(r.map((s) => s.id), ["A", "B"]);
  assert.equal(r[0].brand, "SK에너지");
  assert.ok(near([r[0].lat, r[0].lng], [37.50324, 127.01086], 5));
  assert.deepEqual(opinetStations({}), []);
});

test("띄어 쓴 검색어: 붙인 말·가장 긴 낱말로 다시, 나머지 낱말이 든 곳만", () => {
  assert.deepEqual(retryQueries("스타벅스 강남"), ["스타벅스강남", "스타벅스"]);
  assert.deepEqual(retryQueries("서울역"), []);
  assert.deepEqual(anchorSplits("홍대 다이소"), [["홍대", "다이소"], ["다이소", "홍대"]]);
  assert.deepEqual(anchorSplits("서울역"), []);
  const ps = [{ name: "스타벅스 강남R점", address: "서울 강남구 강남대로 390" }, { name: "스타벅스 종로점", address: "서울 종로구 종로 1" }];
  assert.deepEqual(matchAllWords(ps, "스타벅스 강남").map((p) => p.name), ["스타벅스 강남R점"]);
});

test("요청 검사: 이상한 값은 null, 주유소는 500m 칸·반경으로 맞춤", () => {
  assert.equal(pubRequest("/w/pub/place", "?q="), null);
  assert.equal(pubRequest("/w/pub/place", "?q=" + "가".repeat(41)), null);
  assert.equal(pubRequest("/w/pub/where", "?lat=abc&lng=127"), null);
  assert.equal(pubRequest("/w/pub/gas", "?lat=37.5&lng=127&r=9000"), null);
  assert.equal(pubRequest("/w/pub/nope", ""), null);
  assert.equal(pubRequest("/w/pub/gas", "?lat=37.50312&lng=127.01088&r=2400").cacheKey, "gas?lat=37.505&lng=127.010&r=2500");
  assert.equal(pubRequest("/w/pub/where", "?lat=37.503123&lng=127.010881").cacheKey, "where5?lat=37.5031&lng=127.0109");
});

function fakeFetch(routes) {
  const calls = [];
  const f = async (u, init) => {
    calls.push({ u: String(u), init });
    for (const [pat, body] of routes) if (String(u).includes(pat)) return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
    return new Response("no", { status: 404 });
  };
  f.calls = calls;
  return f;
}
const ctx = { waitUntil() {} };

test("장소: 브이월드가 띄어 쓴 말을 못 찾으면 브이월드에 나눠서 다시 (카카오에는 묻지 않음)", async () => {
  const calls = [];
  const f = async (u) => {
    calls.push(String(u));
    const q = new URL(String(u)).searchParams.get("query");
    const body = q === "스타벅스" ? vw([item("스타벅스 종로점", "음식점 > 카페", 126.98, 37.57, "서울 종로구 종로 1"), item("스타벅스 강남R점", "음식점 > 카페", 127.0286, 37.4979, "서울 강남구 강남대로 390")])
      : { response: { status: "NOT_FOUND" } };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const res = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/place?q=" + encodeURIComponent("스타벅스 강남")), { VWORLD_KEY: "vk", KAKAO_REST_KEY: "kk" }, ctx, { fetcher: f });
  const j = await res.json();
  assert.equal(j.src, "vworld");
  assert.deepEqual(j.places.map((p) => p.name), ["스타벅스 강남R점"]);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((u) => u.includes("api.vworld.kr") && u.includes("key=vk")));
});

test("장소: 브이월드가 찾으면 카카오에 묻지 않음", async () => {
  const f = fakeFetch([["api.vworld.kr", vw([item("서울역", "철도시설 > 철도/지하철 > 승강장", 126.97, 37.55)])]]);
  const j = await (await handlePub(new Request("https://x/"), new URL("https://x/w/pub/place?q=서울역"), { VWORLD_KEY: "vk", KAKAO_REST_KEY: "kk" }, ctx, { fetcher: f })).json();
  assert.equal(j.src, "vworld");
  assert.equal(f.calls.length, 1);
});

test("주유소: 오피넷에 KATEC 좌표로 묻고, 키가 없으면 500", async () => {
  const f = fakeFetch([["opinet.co.kr", '\n\n {"RESULT": {"OIL":[{"UNI_ID":"A","POLL_DIV_CD":"GSC","OS_NM":"반포그린주유소","PRICE":1865,"DISTANCE":0.0,"GIS_X_COOR":312740.1944,"GIS_Y_COOR":545022.5152}]}}\n']]);
  const j = await (await handlePub(new Request("https://x/"), new URL("https://x/w/pub/gas?lat=37.5032&lng=127.0109&r=1000"), { OPINET_KEY: "ok" }, ctx, { fetcher: f })).json();
  assert.equal(j.stations[0].name, "반포그린주유소");
  const q = new URL(f.calls[0].u).searchParams;
  assert.equal(q.get("code"), "ok");
  assert.ok(Math.abs(+q.get("x") - 312740) < 400 && Math.abs(+q.get("y") - 545022) < 400, q.toString());
  const miss = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/gas?lat=37.5&lng=127&r=1000"), {}, ctx, { fetcher: f });
  assert.equal(miss.status, 500);
});

test("장소: 브이월드가 오류면 빈 결과를 15초만 저장 (카카오에는 묻지 않음, 예전 5분은 중계가 잠깐 끊겨도 5분간 \"없음\")", async () => {
  const f = fakeFetch([]);
  const res = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/place?q=서울역"), { VWORLD_KEY: "vk", KAKAO_REST_KEY: "kk" }, ctx, { fetcher: f });
  const j = await res.json();
  assert.equal(j.src, "vworld");
  assert.deepEqual(j.places, []);
  assert.equal(j.short, undefined);
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=15");
  assert.ok(f.calls.every((c) => !c.u.includes("kakao")));
});

const store = (nm, br, lat, lon, scls, sname) => ({ bizesNm: nm, brchNm: br, lat, lon, indsSclsCd: scls, indsSclsNm: sname, rdnmAdr: "도로 " + nm });

test("상가정보: 가까운 순, 지점명 붙임, 같은 가게(GS25 = 지에스25)는 하나, 분류 거르기", () => {
  const body = { body: { items: [
    store("씨유", "먼점", 35.83, 127.15, "G20405", "편의점"),
    store("GS25", "광장점", 35.8201, 127.148, "G20405", "편의점"),
    store("지에스25", "광장점", 35.8201, 127.1481, "G20405", "편의점"),
    store("카페", "", 35.8202, 127.148, "I21201", "카페"),
    store("", "", 35.82, 127.148, "G20405", "편의점"),
  ] } };
  const out = sdscStores(body, 35.82, 127.148);
  assert.deepEqual(out.map((p) => p.name), ["GS25 광장점", "카페", "씨유 먼점"]);
  assert.equal(out[0].dist, 11);
  assert.equal("k" in out[0], false);
  assert.deepEqual(sdscStores(body, 35.82, 127.148, STORE_CATS.FD6.keep).map((p) => p.name), []);   // 음식점 단추에 카페는 빠짐
  assert.ok(STORE_CATS.HP8.keep.test("Q10201") && !STORE_CATS.HP8.keep.test("Q10401"));           // 병원·의원만
  assert.deepEqual(sdscStores({ response: { header: { resultCode: "03" } } }, 35.82, 127.148), []);  // 자료 없음
  assert.deepEqual(STORE_CATS.BK9, { bank: true });   // 은행은 상가정보에 없어 브이월드 장소로
  // 업종이 잘못 적힌 가게: 카페로 적힌 미용실은 빼고, 약국은 이름에 약국이 있는 것만
  const odd = { body: { items: [store("철수파마", "", 35.8201, 127.148, "I21201", "카페"), store("커피집", "", 35.8202, 127.148, "I21201", "카페")] } };
  assert.deepEqual(sdscStores(odd, 35.82, 127.148, null, STORE_CATS.CE7.bad).map((p) => p.name), ["커피집"]);
  const ph = { body: { items: [store("온누리약국", "", 35.8201, 127.148, "G21501", "약국"), store("건강마트", "", 35.8202, 127.148, "G21501", "약국")] } };
  assert.deepEqual(sdscStores(ph, 35.82, 127.148, null, null, STORE_CATS.PM9.need).map((p) => p.name), ["온누리약국"]);
});

test("상가정보 요청: 분류·좌표 검사, 50m 칸, 가까운 반경부터 넓혀 15곳 넘으면 멈춤", async () => {
  assert.equal(pubRequest("/w/pub/store", "?cat=XX9&lat=35.82&lng=127.14"), null);
  assert.equal(pubRequest("/w/pub/store", "?cat=CS2&lat=x&lng=127.14"), null);
  assert.equal(pubRequest("/w/pub/store", "?cat=CS2&lat=35.82012&lng=127.14826").cacheKey, "store3?cat=CS2&lat=35.8200&lng=127.1485");
  const seen = [];
  const many = (n) => ({ body: { items: Array.from({ length: n }, (_, i) => store("가게" + i, "", 35.82 + i * 1e-4, 127.148, "G20405", "편의점")) } });
  const fetcher = async (u) => { seen.push(u); const r = new URL(u).searchParams.get("radius"); return new Response(JSON.stringify(many(r === "300" ? 3 : 20))); };
  const env = { DATA_GO_KR_KEY: "a/b+c" };
  const url = new URL("https://x/w/pub/store?cat=CS2&lat=35.82&lng=127.148");
  const r = await handlePub(new Request(url), url, env, { waitUntil() {} }, { fetcher });
  const j = await r.json();
  assert.equal(j.places.length, 15);
  assert.deepEqual(seen.map((u) => new URL(u).searchParams.get("radius")), ["300", "800"]);
  assert.ok(seen[0].includes("serviceKey=a%2Fb%2Bc") && seen[0].includes("indsSclsCd=G20405") && seen[0].startsWith("https://apis.data.go.kr/B553077/"));
  assert.equal((await handlePub(new Request(url), url, {}, { waitUntil() {} }, { fetcher })).status, 500);   // 키 없음
});

test("상권 이름: 자리가 들어간 상권, 없으면 200m 안 가장 가까운 상권, 그것도 없으면 null (상가정보 주요상권)", () => {
  const sq = (x, y, d) => `POLYGON ((${x - d} ${y - d}, ${x + d} ${y - d}, ${x + d} ${y + d}, ${x - d} ${y + d}, ${x - d} ${y - d}))`;
  const body = { body: { items: [
    { trarNo: "1", mainTrarNm: "강남역9번 출구", coords: sq(127.0276, 37.4979, 0.001) },
    { trarNo: "2", mainTrarNm: "역삼역2번 출구", coords: sq(127.0366, 37.5006, 0.001) },
  ] } };
  assert.deepEqual(sdscZone(body, 37.4979, 127.0276), { name: "강남역9번 출구", no: "1", inside: true });
  const n = sdscZone(body, 37.4979, 127.0300);      // 상권 밖 약 120m
  assert.equal(n.name, "강남역9번 출구"); assert.equal(n.inside, false); assert.ok(n.dist > 50 && n.dist <= 200);
  assert.equal(sdscZone(body, 37.51, 127.06), null);
  assert.equal(sdscZone({ body: { items: [] } }, 37.5, 127), null);
});

test("같은 건물 가게: 층 낮은 순(지하 먼저), 지점명 붙이고 같은 이름은 하나", () => {
  const body = { body: { items: [
    { bizesNm: "스타벅스", brchNm: "강남역점", indsSclsNm: "카페", flrNo: "2" },
    { bizesNm: "오!맛난집", indsSclsNm: "김밥/만두/분식", flrNo: "B1" },
    { bizesNm: "스타벅스", brchNm: "강남역점", indsSclsNm: "카페", flrNo: "2" },
    { bizesNm: "온리프의원", indsSclsNm: "피부/비뇨기과 의원", flrNo: "" },
  ] } };
  assert.deepEqual(sdscBuilding(body).map((s) => s.name), ["오!맛난집", "온리프의원", "스타벅스 강남역점"]);
  assert.equal(sdscBuilding(body)[2].floor, "2");
});

test("상권·건물 요청 모양: 좌표·건물관리번호만, 잘못된 값은 거절", () => {
  assert.equal(pubRequest("/w/pub/zone", "?lat=37.49791&lng=127.02762").cacheKey, "zone?lat=37.4980&lng=127.0275");
  assert.equal(pubRequest("/w/pub/zone", "?lat=abc&lng=127"), null);
  assert.equal(pubRequest("/w/pub/building", "?key=1165010800113180008019994").cacheKey, "bldg2?key=1165010800113180008019994");
  assert.equal(pubRequest("/w/pub/here", "?lat=37.5671485&lng=126.9787201").cacheKey, "here3?lat=37.56715&lng=126.97872");
  assert.equal(pubRequest("/w/pub/here", "?lat=x&lng=1"), null);
  assert.equal(pubRequest("/w/pub/bldgs", "?lat=37.4979&lng=127.0276").cacheKey, "bldgs?lat=37.498&lng=127.028");
  assert.equal(pubRequest("/w/pub/building", "?key=../x"), null);
});

test("주소: 브이월드가 오류면 빈 결과가 아니라 502, 찾았는데 없으면 브라우저에도 5분만", async () => {
  const bad = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/address?q=세종대로 110"), { VWORLD_KEY: "vk" }, ctx, { fetcher: fakeFetch([]) });
  assert.equal(bad.status, 502);
  const none = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/address?q=없는주소 1"), { VWORLD_KEY: "vk" }, ctx, { fetcher: fakeFetch([["api.vworld.kr", vw([])]]) });
  assert.deepEqual((await none.json()).places, []);
  assert.equal(none.headers.get("Cache-Control"), "public, max-age=300");
});

// ── 지도에서 누른 곳이 학교·마트면 그 이름 (2026-12-08, 브이월드 장소 검색 결과 모양) ──
const poi = (title, category, y, x, parcel = "") => ({ title, category, point: { x: String(x), y: String(y) }, address: { road: "", parcel } });
const SCHOOL = poi("전주중앙초등학교", "중앙행정기관 > 교육부 > 초등학교", 35.81491, 127.15137, "전북특별자치도 전주시 완산구 풍남동3가 67-3");

test("누른 곳 이름: 학교는 같은 땅일 때만 (둘레 길·공터·옆집은 주소)", () => {
  // 학교 땅 (건물 이름 없음)
  assert.equal(whereLandmark([SCHOOL], 35.8150, 127.1515, { parcel: "전북특별자치도 전주시 완산구 풍남동3가 67-3", road: "경기전길 99" }), "전주중앙초등학교");
  // 옆집 (다른 땅, 건물 있음): 54m 떨어졌어도 학교라 하지 않음
  assert.equal(whereLandmark([SCHOOL], 35.81491, 127.15197, { parcel: "전북특별자치도 전주시 완산구 풍남동3가 67-33", road: "태조로 26" }), null);
  // 학교 둘레 길·공터 (건물 없는 다른 땅): 가까워도 학교라 하지 않음 (2026-12-08 화면 녹화: 학교 둘레를 누르면 다 학교)
  assert.equal(whereLandmark([SCHOOL], 35.8156, 127.1514, { parcel: "풍남동3가 67-5" }), null);
  // 운동장 (학교 땅, 건물 없음)
  assert.equal(whereLandmark([SCHOOL], 35.8152, 127.1514, { parcel: "풍남동3가 67-3" }), "전주중앙초등학교");
  // 학교 도서관·정류장은 이름으로 안 씀, 제대로 된 건물 이름이 있으면 학교를 찾지 않음
  assert.equal(whereLandmark([poi("전주중앙초등학교", "학교도서관", 35.81491, 127.15137)], 35.81491, 127.15137, {}), null);
  assert.equal(whereLandmark([SCHOOL], 35.81491, 127.15137, { building: "한옥마을 공영주차장" }), null);
  assert.equal(whereLandmark([SCHOOL], 35.81491, 127.15137, { building: "본관", parcel: "풍남동3가 67-3", road: "경기전길 99" }), "전주중앙초등학교");
});

test("누른 곳 이름: 마트는 업종이 마트인 것 먼저, 마트 안 가게는 빼고, 상표 뒤를 띄움", () => {
  const at = { parcel: "전북특별자치도 전주시 완산구 서신동 767", road: "당산로 111", building: "E마트" };
  const items = [
    poi("스타벅스 전주이마트점", "카페 > 프랜차이즈 > 스타벅스", 35.83259, 127.12045, "서신동 767"),
    poi("이마트전주송희", "의약품,의료용기구,화장품및방향제소매업 > 화장품소매업", 35.83259, 127.12045, "서신동 767"),
    poi("이마트", "도로시설 > 버스터미널/정류장", 35.83259, 127.12045),
    poi("이마트전주점", "음ㆍ식료품위주종합소매업 > 슈퍼마켓 > 슈퍼마켓", 35.83272, 127.12045, "서신동 767"),
  ];
  assert.equal(whereLandmark(items, 35.83259, 127.12045, at), "이마트 전주점");
  // 업종이 사업장으로만 있는 홈플러스
  assert.equal(whereLandmark([poi("홈플러스(주)효자점", "기타식품제조업", 35.80660, 127.11425, "효자동1가 431-5")], 35.80660, 127.11425,
    { parcel: "전북특별자치도 전주시 완산구 효자동1가 431-5", road: "용머리로 31" }), "홈플러스 효자점");
  // 다른 땅의 건물을 눌렀으면 NEAR_M 넘는 마트는 아님
  assert.equal(whereLandmark(items.slice(3), 35.83310, 127.12045, { parcel: "서신동 800", road: "당산로 99" }), null);
});

test("누른 곳 이름: 물어볼 말·지번·이름 다듬기", () => {
  assert.deepEqual(landmarkQueries("전주시청"), []);
  assert.deepEqual(landmarkQueries("E마트").map((q) => q[0]), ["마트", "홈플러스", "백화점"]);
  assert.deepEqual(landmarkQueries("").map((q) => q[0]), ["학교", "아파트", "마트", "홈플러스", "백화점"]);
  assert.deepEqual(landmarkQueries("101동").map((q) => q[0])[0], "학교");
  assert.equal(parcelKey("전북특별자치도 전주시 완산구 효자동1가 431-5 대"), "효자동1가 431-5");
  assert.equal(parcelKey("경기도 화성시 서신면 상안리 산 872"), "상안리 산872");
  assert.equal(parcelKey(""), null);
  assert.equal(tidyName("롯데마트(송천점)"), "롯데마트 송천점");
  assert.equal(tidyName("홈플러스(주)전주효자점"), "홈플러스 전주효자점");
  assert.equal(tidyName("고산농협하나로마트"), "고산농협하나로마트");
  assert.equal(vworldBuilding({ response: { status: "OK", result: [{ type: "road", structure: { detail: "E마트" } }] } }), "E마트");
  assert.equal(vworldBuilding({ response: { status: "NOT_FOUND" } }), "");
});

test("/w/pub/where: 건물 이름 없는 학교 땅이면 장소 검색으로 학교 이름, 건물 이름이 있으면 검색 안 함", async () => {
  const addr = (detail) => ({ response: { status: "OK", result: [
    { type: "parcel", text: "전북특별자치도 전주시 완산구 풍남동3가 67-3", structure: { level1: "전북특별자치도", level2: "전주시 완산구", level4L: "풍남동3가", level4LC: "4511111000" } },
    { type: "road", text: "전북특별자치도 전주시 완산구 경기전길 99", structure: { detail } }] } });
  const run = async (detail) => {
    const asked = [];
    const get = async (u) => { asked.push(u); return u.includes("/address?") ? addr(detail) : vw(u.includes("query=%ED%95%99%EA%B5%90") ? [SCHOOL] : []); };
    const w = await pubRequest("/w/pub/where", "?lat=35.81491&lng=127.15137").run({ VWORLD_KEY: "k" }, get);
    return { name: w.name, asked: asked.length };
  };
  assert.deepEqual(await run(""), { name: "전주중앙초등학교", asked: 6 });
  assert.deepEqual(await run("전주중앙초등학교"), { name: "전주중앙초등학교", asked: 1 });
  assert.deepEqual(await run("2동"), { name: "전주중앙초등학교", asked: 6 });
});

test("/w/pub/where?quick=1: 주소만 바로 (브이월드 한 번), 저장 열쇠는 따로 (2026-12-20 주소 먼저)", async () => {
  const P = "전북특별자치도 전주시 완산구 풍남동3가 67-3";
  const body = { response: { status: "OK", result: [{ type: "parcel", text: P, zipcode: "55041", structure: { level1: "전북특별자치도", level2: "전주시 완산구", level4L: "풍남동3가", level4LC: "4511111000" } }] } };
  const asked = [];
  const get = async (u) => { asked.push(u); return u.includes("/address?") ? body : vw([SCHOOL]); };
  const job = pubRequest("/w/pub/where", "?lat=35.81491&lng=127.15137&quick=1");
  assert.equal(job.cacheKey, "where5q?lat=35.8149&lng=127.1514");
  const w = await job.run({ VWORLD_KEY: "k" }, get);
  assert.equal(w.parcel, P);
  assert.equal(w.zip, "55041");
  assert.equal(asked.length, 1);
  assert.equal(pubRequest("/w/pub/where", "?lat=35.81491&lng=127.15137").cacheKey, "where5?lat=35.8149&lng=127.1514");
});

test("/w/pub/where: 우편번호, 건물 옆 마당(지번만)이면 그 땅 대표 지점으로 도로명", async () => {
  const P = "전북특별자치도 전주시 완산구 효자동2가 1325", R = "전북특별자치도 전주시 완산구 홍산로 111 (효자동2가)";
  const st = { level1: "전북특별자치도", level2: "전주시 완산구", level4L: "효자동2가", level4LC: "4511112200" };
  const parcelOnly = { response: { status: "OK", result: [{ type: "parcel", text: P, zipcode: "55065", structure: st }] } };
  const onBuilding = { response: { status: "OK", result: [{ type: "parcel", text: P, zipcode: "55065", structure: st }, { type: "road", text: R, zipcode: "55065", structure: { detail: "" } }] } };
  const asked = [];
  const get = async (u) => {
    asked.push(u);
    if (u.includes("/address?")) return u.includes("point=127.102483%2C35.804163") ? onBuilding : parcelOnly;
    if (u.includes("category=parcel")) return vw([{ address: { parcel: P, road: "", bldnm: "" }, point: { x: "127.102483", y: "35.804163" } }]);
    return vw([]);
  };
  const w = await pubRequest("/w/pub/where", "?lat=35.80380&lng=127.10290").run({ VWORLD_KEY: "k" }, get);
  assert.equal(w.road, R);
  assert.equal(w.parcel, P);
  assert.equal(w.zip, "55065");
  assert.equal(w.name, R);
  assert.ok(asked[0].includes("zipcode=true"));
  // 대표 지점도 다른 땅이면 도로명을 쓰지 않음
  const other = { response: { status: "OK", result: [{ type: "parcel", text: "전북특별자치도 전주시 완산구 효자동2가 1400", structure: st }, { type: "road", text: "홍산로 1", structure: {} }] } };
  const get2 = async (u) => u.includes("/address?") ? (u.includes("point=127.102483%2C35.804163") ? other : parcelOnly) : u.includes("category=parcel") ? vw([{ address: { parcel: P }, point: { x: "127.102483", y: "35.804163" } }]) : vw([]);
  const w2 = await pubRequest("/w/pub/where", "?lat=35.80380&lng=127.10290").run({ VWORLD_KEY: "k" }, get2);
  assert.equal(w2.road, null);
  assert.equal(w2.name, P);
});

test("누른 곳 이름: 아파트 단지 이름 글자(건물 밖)를 누르면 단지 이름, 단지 안이면 옆 학교보다 그 땅 건물 이름", () => {
  const apt = poi("에코시티더샵아파트", "시설구역경계 > 아파트단지", 35.872076, 127.128663, "전북특별자치도 전주시 덕진구 송천동2가 1338");
  const at = { parcel: "전북특별자치도 전주시 덕진구 송천동2가 1338" };
  assert.equal(whereLandmark([apt], 35.87210, 127.12870, at), "에코시티더샵아파트");
  // 다른 땅이면 (건물이 있든 없든) 단지 이름을 쓰지 않음
  assert.equal(whereLandmark([apt], 35.87210, 127.12870, { parcel: "송천동2가 1400", road: "세병로 1" }), null);
  assert.equal(whereLandmark([apt], 35.87210, 127.12870, { parcel: "송천동2가 1400" }), null);
  // 단지 안(건물 없는 땅): 100m 떨어진 다른 땅 학교보다 그 땅에 등록된 건물 이름
  const school = poi("단국공업고등학교", "중앙행정기관 > 교육부 > 고등학교", 37.4956, 127.0570, "서울특별시 강남구 대치동 1000");
  assert.equal(whereLandmark([school], 37.4947, 127.0570, { parcel: "서울특별시 강남구 대치동 1027", parcelName: "래미안 대치 팰리스" }), "래미안 대치 팰리스");
  assert.equal(whereLandmark([school], 37.4947, 127.0570, { parcel: "서울특별시 강남구 대치동 1027" }), null);
  assert.equal(parcelBuilding(vw([{ address: { bldnm: "", parcel: "대치동 1027-1" } }, { address: { bldnm: "래미안 대치 팰리스", parcel: "서울특별시 강남구 대치동 1027" } }]), "서울특별시 강남구 대치동 1027"), "래미안 대치 팰리스");
  assert.equal(parcelBuilding(vw([{ address: { bldnm: "래미안", parcel: "대치동 1027-1" } }]), "서울특별시 강남구 대치동 1027"), null);
});

test("누른 자리 건물: 브이월드 도로명주소 건물 → 건물관리번호·이름·도로명", () => {
  const body = { response: { status: "OK", result: { featureCollection: { features: [{ properties: {
    bd_mgt_sn: "1114010100100250001000001", buld_nm: "원창빌딩", sido: "서울특별시", sigungu: "중구", rd_nm: "세종대로20길", buld_no: "23" } }] } } } };
  assert.deepEqual(spbdBuilding(body), { key: "1114010100100250001000001", building: "원창빌딩", address: "서울특별시 중구 세종대로20길 23" });
  assert.equal(spbdBuilding({ response: { status: "NOT_FOUND" } }), null);
});

test("누른 자리 건물 가게: 건물 찾고 그 건물 가게, 건물 밖이면 none (짧게 저장)", async () => {
  const spbd = { response: { status: "OK", result: { featureCollection: { features: [{ properties: { bd_mgt_sn: "1114010100100250001000001", buld_nm: "원창빌딩" } }] } } } };
  const shops = { body: { items: [{ bizesNm: "카페A", indsSclsNm: "카페", flrNo: "1" }, { bizesNm: "식당B", indsSclsNm: "한식", flrNo: "B1" }] } };
  const f = fakeFetch([["LT_C_SPBD", spbd], ["storeListInBuilding", shops]]);
  const env = { VWORLD_KEY: "vk", DATA_GO_KR_KEY: "dk" };
  const r = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/here?lat=37.56715&lng=126.97872"), env, ctx, { fetcher: f });
  const j = await r.json();
  assert.equal(j.key, "1114010100100250001000001"); assert.equal(j.building, "원창빌딩");
  assert.deepEqual(j.places.map((x) => x.name), ["식당B", "카페A"]);
  assert.ok(f.calls.some((c) => c.u.includes("key=1114010100100250001000001")));
  const none = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/here?lat=37.5&lng=127.0"), env, ctx, { fetcher: fakeFetch([["LT_C_SPBD", { response: { status: "NOT_FOUND" } }]]) });
  assert.deepEqual(await none.json(), { none: true, places: [] });
  assert.match(none.headers.get("Cache-Control"), /max-age=300/);
});

test("지도 건물 가게: 건물마다 하나로 묶고 가게 많은 건물 먼저", () => {
  const body = { body: { items: [
    { bldMngNo: "1111", bldNm: "가빌딩", bizesNm: "a", lat: "37.5", lon: "127.0", rdnmAdr: "도로 1" },
    { bldMngNo: "2222222222", bldNm: "", bizesNm: "b", lat: "37.6", lon: "127.1" },
    { bldMngNo: "1111111111", bldNm: "나빌딩", bizesNm: "c", lat: "37.5", lon: "127.0" },
    { bldMngNo: "1111111111", bldNm: "나빌딩", bizesNm: "d", lat: "37.5002", lon: "127.0002" },
  ] } };
  const out = sdscBuildings(body);
  assert.deepEqual(out.map((b) => [b.bldg, b.count]), [["1111111111", 2], ["2222222222", 1]]);   // 번호가 짧은(잘못된) 것은 뺌
  assert.equal(out[0].name, "나빌딩"); assert.equal(out[0].lat, 37.5001); assert.deepEqual(out[0].top, ["c", "d"]);
  assert.equal(out[1].name, null);
});

test("누른 자리 건물: 브이월드가 안 되면 상가정보 25m 안 가장 가까운 가게의 건물, 5분만 저장", async () => {
  const near = { body: { items: [
    { bldMngNo: "2222222222", bldNm: "먼빌딩", lat: "37.5003", lon: "127.0" },
    { bldMngNo: "1111111111", bldNm: "가까운빌딩", rdnmAdr: "도로 5", lat: "37.50005", lon: "127.0" },
  ] } };
  assert.deepEqual(nearestBuilding(near, 37.5, 127.0), { key: "1111111111", building: "가까운빌딩", address: "도로 5" });
  assert.equal(nearestBuilding({ body: { items: [{ bldMngNo: "2222222222", lat: "37.5003", lon: "127.0" }] } }, 37.5, 127.0), null);   // 33m
  const f = async (u) => {
    if (String(u).includes("vworld")) return new Response("x", { status: 520 });
    if (String(u).includes("storeListInRadius")) return new Response(JSON.stringify(near));
    return new Response(JSON.stringify({ body: { items: [{ bizesNm: "가게", flrNo: "1" }] } }));
  };
  const r = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/here?lat=37.5&lng=127.0"), { VWORLD_KEY: "vk", DATA_GO_KR_KEY: "dk" }, ctx, { fetcher: f });
  const j = await r.json();
  assert.equal(j.key, "1111111111"); assert.equal(j.places.length, 1);
  assert.match(r.headers.get("Cache-Control"), /max-age=300/);
});

test("/w/pub/where: 브이월드가 안 되면 통계청 SGIS 주소 (5분만 저장), 토큰이 끝나면 새로 받음", async () => {
  const { sgisWhere, resetSgisToken } = await import("../src/pubgeo.js");
  const road = { errCd: 0, result: [{ sido_nm: "전북특별자치도", sgg_nm: "전주시 완산구", full_addr: "전북특별자치도 전주시 완산구 효자로 225", bd_nm: "전북특별자치도청", sub_bd_nm: "" }] };
  const lot = { errCd: 0, result: [{ sido_nm: "전북특별자치도", sgg_nm: "전주시 완산구", emdong_nm: "효자5동", main_no: "1", full_addr: "전북특별자치도 전주시 완산구 효자5동 1" }] };
  assert.deepEqual(sgisWhere(road, lot), { name: "전북특별자치도청", road: "전북특별자치도 전주시 완산구 효자로 225", parcel: null, legal: null, region: "전북특별자치도 전주시 완산구 효자5동" });
  // 도로명이 없는 땅: 행정동 이름에 붙은 번지는 실제 지번이 아니라서 동까지만
  assert.equal(sgisWhere({ errCd: -100, errMsg: "검색결과가 존재하지 않습니다" }, lot).name, "전북특별자치도 전주시 완산구 효자5동");
  assert.equal(sgisWhere(null, { errCd: -100 }), null);

  resetSgisToken();
  let auths = 0, expired = true;
  const asked = [];
  const get = async (u) => {
    asked.push(u);
    if (u.includes("vworld")) throw new Error("HTTP 520");
    if (u.includes("/auth/")) { auths++; return { errCd: 0, result: { accessToken: "t" + auths, accessTimeout: String(Math.floor(Date.now() / 1000) + 14400) } }; }
    if (u.includes("accessToken=t1") && expired) return { errCd: -401, errMsg: "인증정보가 존재하지 않습니다" };
    return u.includes("addr_type=10") ? road : lot;
  };
  const job = pubRequest("/w/pub/where", "?lat=35.82031&lng=127.11052");
  const w = await job.run({ VWORLD_KEY: "k", SGIS_KEY: "a", SGIS_SECRET: "b" }, get);
  assert.equal(w.name, "전북특별자치도청");
  assert.equal(w.short, true);
  assert.ok(asked.some((u) => u.startsWith("https://sgisapi.mods.go.kr/OpenAPI3/addr/rgeocodewgs84.json?") && u.includes("x_coor=127.1105") && u.includes("y_coor=35.8203")));
  assert.ok(auths >= 2);
  // 토큰은 다시 씀
  expired = false; const before = auths;
  await job.run({ VWORLD_KEY: "k", SGIS_KEY: "a", SGIS_SECRET: "b" }, get);
  assert.equal(auths, before);
  // SGIS 키가 없으면 예전처럼 오류
  await assert.rejects(job.run({ VWORLD_KEY: "k" }, get), /520/);
});

test("/w/pub/where: 브이월드가 늦으면 기다리지 않고 SGIS 주소, 늦은 브이월드가 실패해도 괜찮음", async () => {
  const { resetSgisToken } = await import("../src/pubgeo.js");
  resetSgisToken();
  const road = { errCd: 0, result: [{ sido_nm: "전북특별자치도", sgg_nm: "전주시 완산구", full_addr: "전북특별자치도 전주시 완산구 효자로 225" }] };
  let fail;
  const get = (u) => {
    if (u.includes("vworld")) return new Promise((_, no) => { fail = () => no(new Error("HTTP 520")); });
    if (u.includes("/auth/")) return Promise.resolve({ errCd: 0, result: { accessToken: "t", accessTimeout: String(Date.now() + 3600000) } });
    return Promise.resolve(u.includes("addr_type=10") ? road : { errCd: -100 });
  };
  const t0 = Date.now();
  const w = await pubRequest("/w/pub/where", "?lat=35.82031&lng=127.11052").run({ VWORLD_KEY: "k", SGIS_KEY: "a", SGIS_SECRET: "b", WHERE_WAIT_MS: "30" }, get);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(w.name, "전북특별자치도 전주시 완산구 효자로 225");
  assert.equal(w.short, true);
  fail();
  await new Promise((r) => setTimeout(r, 10));
});

test("장소: 지도 가운데가 있으면 둘레 20km 도 같이 찾아 가까운 곳이 먼저 (전국에 많은 이름)", async () => {
  const f = async (u) => {
    const near = new URL(String(u)).searchParams.has("bbox");
    const body = near ? vw([item("롯데하이마트 둔산점", "가전", 127.38, 36.35)]) : vw([item("하이마트 울산점", "가전", 129.3, 35.5), item("하이마트 군산점", "가전", 126.7, 35.97)]);
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const j = await (await handlePub(new Request("https://x/"), new URL("https://x/w/pub/place?q=하이마트&x=127.385&y=36.351"), { VWORLD_KEY: "vk" }, ctx, { fetcher: f })).json();
  assert.equal(j.places[0].name, "롯데하이마트 둔산점");
  assert.equal(j.places.length, 3);
});

test("그 주소에 있는 곳: 같은 도로명주소의 브이월드 장소만, 대표 이름은 관공서 먼저 (도교육청)", () => {
  const it = (title, category, road) => ({ title, category, address: { road } });
  const r = addressPlaces([
    it("전라북도교육청", "공공기관 > 시도교육청", "전북특별자치도 전주시 완산구 효자동2가 홍산로 111"),
    it("전북특별자치도교육청어린이집", "교육 > 직장어린이집", "전북특별자치도 전주시 완산구 효자동2가 홍산로 111"),
    it("민방위대피소", "민방위대피소", "전북특별자치도 전주시 완산구 효자동2가 홍산로 111"),
    it("에이마트", "쇼핑 > 통신판매업", "전북특별자치도 전주시 완산구 효자동2가 홍산로 111"),
    it("동암고교", "교육부", "전북특별자치도 전주시 완산구 효자동2가 소태정4길 1"),
  ], "전북특별자치도 전주시 완산구 홍산로 111");
  assert.equal(r.main, "전라북도교육청");
  assert.deepEqual(r.list.map((x) => x.name), ["전라북도교육청", "에이마트", "전북특별자치도교육청어린이집"]);
  assert.equal(roadKey("전북특별자치도 전주시 완산구 홍산로 111 (효자동2가)"), "홍산로 111");
});

test("음식점: 일반·무도 유흥 주점은 빼고 요리 주점·한식은 남김", () => {
  const k = STORE_CATS.FD6.keep;
  assert.ok(k.test("I20101") && k.test("I21104"));
  assert.ok(!k.test("I21101") && !k.test("I21102") && !k.test("I21201"));
});

test("장소: 브이월드가 점검·오류면 지도 가운데 둘레 상가정보에서 이름으로 (공공데이터포털)", async () => {
  const items = [store("스타벅스", "홍대역점", 37.5575, 126.9245, "I21201", "카페"), store("김밥천국", "", 37.557, 126.924, "I20101", "김밥"), store("스타벅스", "서교점", 37.552, 126.92, "I21201", "카페")];
  const f = fakeFetch([["sdsc2/storeListInRadius", { body: { items } }]]);
  const res = await handlePub(new Request("https://x/"), new URL("https://x/w/pub/place?q=" + encodeURIComponent("스타 벅스") + "&x=126.9245&y=37.5572"), { VWORLD_KEY: "vk", DATA_GO_KR_KEY: "dk" }, ctx, { fetcher: f });
  const j = await res.json();
  assert.equal(j.src, "sdsc");
  assert.deepEqual(j.places.map((p) => p.name), ["스타벅스 홍대역점", "스타벅스 서교점"]);
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=60");
});

test("상가정보 이름 찾기: 앞이 맞는 이름 먼저, 그다음 가까운 순", () => {
  const stores = [{ name: "더스타벅스", dist: 10 }, { name: "스타벅스 B점", dist: 300 }, { name: "스타벅스 A점", dist: 100 }, { name: "이디야", dist: 5 }];
  assert.deepEqual(storesMatching(stores, "스타벅스").map((p) => p.name), ["스타벅스 A점", "스타벅스 B점", "더스타벅스"]);
  assert.deepEqual(storesMatching(stores, " "), []);
});

test("상가정보 여러 쪽: 3쪽씩 차례로, 실패한 쪽은 한 번 더 (한꺼번에 부르면 429)", async () => {
  let live = 0, peak = 0;
  const tried = {};
  const page = async (n) => {
    tried[n] = (tried[n] || 0) + 1;
    live++; peak = Math.max(peak, live);
    await new Promise((ok) => setTimeout(ok, 5));
    live--;
    if (n === 4 && tried[n] === 1) throw new Error("HTTP 429");
    if (n === 6) throw new Error("HTTP 500");
    return { n };
  };
  const out = await pagesInTurn(page, 6, { wait: 1 });
  assert.equal(peak <= 3, true);
  assert.deepEqual(out.map((b) => b && b.n), [2, 3, 4, 5, null, 7]);
  assert.equal(tried[4], 2);
  assert.deepEqual(await pagesInTurn(page, 0), []);
});

test("상가정보 이름 찾기: 시간 안에 다 못 받으면 받은 쪽으로 먼저 답하고 나머지는 뒤에서", async () => {
  const mk = (n) => ({ body: { totalCount: 900, items: [store(n === 1 ? "스타벅스" : "이디야", "A" + n, 37.5575, 126.9245, "I21201", "카페")] } });
  const get = async (u) => { const n = +new URL(u).searchParams.get("pageNo"); if (n > 1) await new Promise((ok) => setTimeout(ok, 80)); return mk(n); };
  const later = [];
  const out = await storesByName({ DATA_GO_KR_KEY: "k" }, get, "스타벅스", [37.5572, 126.9245], { waitUntil: (p) => later.push(p) }, 30);
  assert.deepEqual(out.map((p) => p.name), ["스타벅스 A1"]);
  assert.equal(later.length, 1);
  const all = await later[0];
  assert.equal(all.length, 3);
});

test("상가정보 이름 찾기: 못 받은 쪽이 있으면 더 넓은 반경으로 넘어가지 않음", async () => {
  const radii = [];
  const get = async (u) => {
    const sp = new URL(u).searchParams, n = +sp.get("pageNo");
    radii.push(sp.get("radius"));
    if (n === 2) throw new Error("HTTP 504");
    return { body: { totalCount: 900, items: [store("이디야", "A" + n, 37.5575, 126.9245, "I21201", "카페")] } };
  };
  const out = await storesByName({ DATA_GO_KR_KEY: "k" }, get, "스타벅스", [37.5572, 126.9245], null, 2000);
  assert.equal(out.length, 0);
  assert.equal(radii.includes("1000"), false);
  assert.equal(out.seen, "500m 2/900");
});

test("은행: 브이월드 장소에서 은행만, 같은 지점은 하나로, 가까운 순", async () => {
  const { vworldBanks } = await import("../src/pubgeo.js");
  const it = (title, category, y, x, road = "길 1") => ({ title, category, point: { x: String(x), y: String(y) }, address: { road, parcel: "" } });
  const body = (items) => ({ response: { status: "OK", result: { items } } });
  const r = vworldBanks([body([
    it("전주지점", "금융 > 은행 > 전북은행", 35.8200, 127.1480),
    it("전북은행 전주지점", "금융 > 은행 > 전북은행", 35.8202, 127.1481),            // 같은 지점 → 이름이 온전한 것
    it("전북은행전주지점입구", "교통시설", 35.8201, 127.1480),                        // 정류장
    it("전북은행365코너", "금융 > 은행 > 전북은행", 35.8210, 127.1480),
    it("중소기업은행 전주지점", "공공기관", 35.8230, 127.1480),
    it("한옥빌딩/전주농협 풍남지점", "건물 > 제1종근린생활시설", 35.8215, 127.1500),
    it("전주농협 하나로마트", "건물 > 제1종근린생활시설", 35.8216, 127.1500),
    it("전주본부", "금융 > 은행 > 한국은행", 35.8201, 127.1482),
    it("먼은행 지점", "금융 > 은행", 35.9, 127.1480),
  ]), body([it("전주중앙신협", "금융 > 신협", 35.8240, 127.1480)])], 35.82, 127.148);
  assert.deepEqual(r.map((p) => p.name), ["전북은행 전주지점", "전주농협 풍남지점", "IBK기업은행 전주지점", "전주중앙신협"]);
  assert.equal(r[0].category, "은행");
});

test("은행: 일부만 받았으면 짧게 저장, 하나도 못 받으면 오류", async () => {
  const { BANK_QUERIES } = await import("../src/pubgeo.js");
  const r = pubRequest("/w/pub/store", "cat=BK9&lat=35.82&lng=127.148");
  const ok = { response: { status: "OK", result: { items: [{ title: "전북은행 본점", category: "금융 > 은행 > 전북은행", point: { x: "127.148", y: "35.82" }, address: {} }] } } };
  const urls = [];
  const some = await r.run({ VWORLD_KEY: "k" }, async (u) => { urls.push(String(u)); if (urls.length === 2) throw new Error("끊김"); return ok; });
  assert.equal(urls.length, BANK_QUERIES.length);
  assert.ok(urls.every((u) => u.includes("api.vworld.kr")));
  assert.equal(some.places.length, 1);
  assert.equal(some.short, 60);
  await assert.rejects(r.run({ VWORLD_KEY: "k" }, async () => { throw new Error("끊김"); }));
});

test("장소: 전기차충전소로도 실린 곳을 그 장소의 분류처럼 보이지 않게, 두 번 나온 매장은 하나로 (2026-12-31)", () => {
  // "서울시청": 같은 이름이 충전소 한 줄뿐이어도 맨 앞에 두되 분류는 뺌
  const city = vworldPlaces(vw([
    item("서울시청", "자동차시설 > 전기차충전소", 126.978, 37.5666, "서울특별시 중구 세종대로 110"),
    item("서울시청 서소문청사", "공공기관 > 시청", 126.975, 37.5645),
  ]), "서울시청", null);
  assert.deepEqual(city.map((p) => [p.name, p.category]), [["서울시청", null], ["서울시청 서소문청사", "시청"]]);
  // "스타벅스 전주": 띄어쓰기만 다르고 50m 안인 충전소 줄은 매장 쪽으로 합치고, 주소는 아는 것을 씀
  const star = vworldPlaces(vw([
    item("스타벅스 전주만성DT점", "자동차시설 > 전기차충전소", 127.07, 35.84, "전북 전주시 덕진구 만성로 1"),
    item("스타벅스전주만성DT점", "음식점 > 카페", 127.0705, 35.84),
    item("스타벅스 전주에코DT점", "음식점 > 카페", 127.12, 35.87, "전북 전주시 덕진구 세병로 1"),
    item("스타벅스 전주에코DT점", "자동차시설 > 전기차충전소", 127.121, 35.87, "전북 전주시 덕진구 세병로 1"),
  ]), "스타벅스 전주", null);
  assert.deepEqual(star.map((p) => [p.name, p.category, p.address]), [["스타벅스전주만성DT점", "카페", "전북 전주시 덕진구 만성로 1"], ["스타벅스 전주에코DT점", "카페", "전북 전주시 덕진구 세병로 1"]]);
  // 충전소를 찾을 때는 뒤로 미루지 않고 분류도 그대로
  const ev = vworldPlaces(vw([item("한옥마을 충전소", "자동차시설 > 전기차충전소", 127.15, 35.81), item("한옥마을 충전소 카페", "음식점 > 카페", 127.16, 35.81)]), "한옥마을 충전소", null);
  assert.equal(ev[0].category, "전기차충전소");
  // 멀리 떨어진 같은 이름은 합치지 않음
  assert.equal(vworldPlaces(vw([item("김밥집", "음식점 > 분식", 127.1, 35.8), item("김밥집", "음식점 > 분식", 127.11, 35.8)]), "김밥집", null).length, 2);
});
