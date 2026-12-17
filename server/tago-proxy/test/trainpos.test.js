import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { adjacency, placeTrain, routeAhead, sideOf } from "../site/js/trainpos.js";

const lines = JSON.parse(readFileSync(new URL("../../../app/src/main/assets/subway_lines.json", import.meta.url), "utf8"));

test("지하철 노선 모양: 서울 실시간 노선 19개, 이음이 이어짐 (GTX-A 는 따로 운영되는 두 구간)", () => {
  assert.ok(Object.keys(lines).length >= 19);
  for (const [id, l] of Object.entries(lines)) {
    const p = l.stations.map((_, i) => i);
    const f = (i) => (p[i] === i ? i : (p[i] = f(p[i])));
    l.edges.forEach(([i, j]) => { p[f(i)] = f(j); });
    const parts = new Set(l.stations.map((_, i) => f(i))).size;
    assert.equal(parts, id === "1032" ? 2 : 1, `${l.name} 조각 ${parts}`);
  }
  // 2호선은 순환 (이음 수 = 역 수), 6호선 응암 순환: 구산–응암·응암–새절
  assert.equal(lines["1002"].edges.length, lines["1002"].stations.length);
  const six = lines["1006"], at = (n) => six.stations.findIndex((s) => s[0] === n);
  const has = (a, b) => six.edges.some(([i, j]) => (i === at(a) && j === at(b)) || (i === at(b) && j === at(a)));
  assert.ok(has("구산", "응암") && has("응암", "새절") && !has("구산", "새절"));
});

test("열차 자리: 도착은 그 역, 출발은 행선지 쪽 다음 역으로 30%, 진입은 앞 역에서 70%", () => {
  const line = { stations: [["가", 37.0, 127.0], ["나", 37.1, 127.0], ["다", 37.2, 127.0]], edges: [[0, 1], [1, 2]] };
  const adj = adjacency(line);
  const row = (st, s, dest = "다") => ({ statnNm: st, statnTnm: dest, trainSttus: String(s), trainNo: "1", updnLine: "0", directAt: "0", lstcarAt: "0" });
  assert.deepEqual([placeTrain(line, adj, row("나", 1)).lat, placeTrain(line, adj, row("나", 1)).at], [37.1, 1]);
  assert.ok(Math.abs(placeTrain(line, adj, row("나", 2)).lat - 37.13) < 1e-9);    // 다 쪽으로 30%
  assert.ok(Math.abs(placeTrain(line, adj, row("나", 0)).lat - 37.07) < 1e-9);    // 가에서 70%
  assert.ok(Math.abs(placeTrain(line, adj, row("나", 2, "가")).lat - 37.07) < 1e-9); // 반대 방향
  const one = lines["1001"], a1 = adjacency(one);                                  // '역'·괄호 붙은 이름
  assert.equal(one.stations[placeTrain(one, a1, row("서울역", 1, "청량리(서울시립대입구)")).at][0], "서울");
  assert.equal(placeTrain(line, adj, row("없는역", 1)), null);
  const real = lines["1002"], a2 = adjacency(real);
  const t = placeTrain(real, a2, { statnNm: "신설동", statnTnm: "성수", trainSttus: "1", trainNo: "1675", updnLine: "1", directAt: "0", lstcarAt: "0" });
  assert.equal(real.stations[t.at][0], "신설동");
  // 2호선 행선지 "성수종착" → 성수, 출발하면 성수 쪽 다음 역으로 (역 위가 아님)
  const s2 = placeTrain(real, a2, { statnNm: "을지로입구", statnTnm: "성수종착", trainSttus: "2", trainNo: "2", updnLine: "0", directAt: "0", lstcarAt: "0" });
  assert.equal(s2.dest, "성수");
  assert.notDeepEqual([s2.lat, s2.lng], real.stations[s2.at].slice(1, 3));
  // 이름이 다른 역·행선지: 성수종착(역), 신도림지선·응암순환(상선)(행선지), 지제·뚝섬유원지·세종왕릉
  const R = (st, de) => ({ statnNm: st, statnTnm: de, trainSttus: "1", trainNo: "3", updnLine: "0", directAt: "0", lstcarAt: "0" });
  const at = (id, r) => { const l = lines[id], t2 = placeTrain(l, adjacency(l), r); return t2 && [l.stations[t2.at][0], t2.dest]; };
  assert.deepEqual(at("1002", R("성수종착", "신도림지선")), ["성수", "신도림"]);
  assert.deepEqual(at("1006", R("역촌", "응암순환(상선)")), ["역촌", "응암"]);
  assert.deepEqual(at("1001", R("지제", "신창")), ["평택지제", "신창"]);
  assert.deepEqual(at("1007", R("뚝섬유원지", "장암")), ["자양", "장암"]);
  assert.deepEqual(at("1081", R("세종왕릉", "판교")), ["세종대왕릉", "판교"]);
  assert.deepEqual(at("1001", R("지행", "광운대행")), ["지행", "광운대"]);   // 역 이름 끝 '행'은 그대로
});

test("선로 모양: 풀기·방향·선 위 지점", async () => {
  const { decodePath, edgePath, alongPath } = await import("../site/js/trainpos.js");
  // "_p~iF~ps|U_ulLnnqC_mqNvxq`@" = (38.5,-120.2),(40.7,-120.95),(43.252,-126.453)
  const pts = decodePath("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.deepEqual(pts, [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  const line = { stations: [["A", 37.5, 127.0], ["B", 37.51, 127.0]], edges: [[0, 1]], paths: ["_p~iF~ps|U_ulLnnqC_mqNvxq`@"] };
  assert.deepEqual(edgePath(line, 0, 1)[0], [38.5, -120.2]);
  assert.deepEqual(edgePath(line, 1, 0)[0], [43.252, -126.453]);
  const noPath = { stations: line.stations, edges: [[0, 1]], paths: [""] };
  assert.deepEqual(edgePath(noPath, 0, 1), [[37.5, 127.0], [37.51, 127.0]]);
  const mid = alongPath([[37.5, 127.0], [37.51, 127.0]], 0.5);
  assert.ok(Math.abs(mid[0] - 37.505) < 1e-9 && mid[1] === 127.0);
});

test("열차 자리: 받은 뒤 흐른 시간만큼 달리는 쪽으로, 다음 역 바로 앞까지만, 다시 받아도 뒤로 안 튐", async () => {
  const { advanceTrain, carryOver } = await import("../site/js/trainpos.js");
  // 가–나 약 11km 남북 선 (1초에 11m 면 1000초에 끝)
  const line = { stations: [["가", 37.0, 127.0], ["나", 37.1, 127.0], ["다", 37.2, 127.0]], edges: [[0, 1], [1, 2]] };
  const adj = adjacency(line);
  const row = (st, s) => ({ statnNm: st, statnTnm: "다", trainSttus: String(s), trainNo: "7", updnLine: "0", directAt: "0", lstcarAt: "0" });
  const dep = placeTrain(line, adj, row("가", 2));                    // 가 출발: 가→나 30%
  assert.deepEqual(dep.seg, [0, 1, 0.3]);
  const later = advanceTrain(line, dep, 100);                          // 100초 → 약 1.1km 더
  assert.ok(later.lat > dep.lat + 0.009 && later.lat < dep.lat + 0.011, String(later.lat));
  assert.ok(advanceTrain(line, dep, 1e6).lat <= 37.09 + 1e-9);          // 다음 역 앞(90%)까지만
  const stop = placeTrain(line, adj, row("나", 1));
  assert.equal(advanceTrain(line, stop, 100).lat, 37.1);               // 역에 서 있으면 그대로
  // 다시 받으니 '나 전역 출발'(가→나 30%) → 앞서 그린 자리부터
  const again = carryOver(later, placeTrain(line, adj, row("나", 3)));
  assert.ok(Math.abs(again.seg[2] - later.f) < 1e-9);
  assert.equal(carryOver(later, stop), stop);                          // 다른 상태면 받은 대로
});

test("열차 카드: 지금 역부터 행선지까지 남은 역 (4호선 진접행·오이도행, 1호선 인천행)", () => {
  for (const [id, from, to] of [["1004", "서울", "진접"], ["1004", "명동", "오이도"], ["1001", "구로", "인천"]]) {
    const l = lines[id], idx = (n) => l.stations.findIndex((s) => s[0] === n);
    const r = routeAhead(adjacency(l), idx(from), idx(to)).map((i) => l.stations[i][0]);
    assert.equal(r[0], from);
    assert.equal(r[r.length - 1], to);
    assert.equal(new Set(r).size, r.length);
    for (let k = 1; k < r.length; k++) assert.ok(l.edges.some(([i, j]) => (l.stations[i][0] === r[k - 1] && l.stations[j][0] === r[k]) || (l.stations[j][0] === r[k - 1] && l.stations[i][0] === r[k])), r[k]);
  }
  const l = lines["1004"], s = l.stations.findIndex((x) => x[0] === "서울");
  assert.deepEqual(routeAhead(adjacency(l), s, s), [s]);
  assert.deepEqual(routeAhead(adjacency(l), s, null), [s]);
  const t = placeTrain(l, adjacency(l), { statnNm: "서울역", statnTnm: "진접", trainSttus: "2", trainNo: "4001" });
  assert.equal(l.stations[t.destIdx][0], "진접");
});

test("같은 역에 선 상·하행 열차는 가는 쪽 오른쪽으로 비켜 겹치지 않음 (2026-12-08)", () => {
  const line = { stations: [["가", 37.0, 127.0], ["나", 37.1, 127.0], ["다", 37.2, 127.0]], edges: [[0, 1], [1, 2]] };
  const adj = adjacency(line);
  const row = (dest) => ({ statnNm: "나", statnTnm: dest, trainSttus: "1", trainNo: "1", updnLine: "0", directAt: "0", lstcarAt: "0" });
  const up = placeTrain(line, adj, row("다")), down = placeTrain(line, adj, row("가"));
  assert.deepEqual([up.lat, up.lng], [down.lat, down.lng]);   // 받은 자리는 같은 역
  const [ua, ul] = sideOf(up, 20), [da, dl] = sideOf(down, 20);
  assert.ok(Math.abs(ua - 37.1) < 1e-9 && Math.abs(da - 37.1) < 1e-9);   // 남북으로 가는 노선이라 동서로만 비킴
  assert.ok(ul > 127 && dl < 127, `${ul} ${dl}`);                          // 북쪽으로 가면 동쪽, 남쪽으로 가면 서쪽
  assert.ok(Math.abs((ul - 127) * 111320 * Math.cos((37.1 * Math.PI) / 180) - 20) < 0.01);
  // 가는 쪽을 모르면 그대로
  assert.deepEqual(sideOf({ lat: 1, lng: 2 }, 20), [1, 2]);
});
