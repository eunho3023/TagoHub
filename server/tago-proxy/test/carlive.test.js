import { test } from "node:test";
import assert from "node:assert/strict";
import { linkPairs, applyLive, withLive, liveState, liveNote } from "../site/js/carlive.js";

const part = (a, b, o = {}) => ({ a, b, rank: 3, ramp: false, spd: 80, name: "국도", m: 1000, sec: 60, wait: 0, pts: [[37.1, 127.1], [37.1, 127.11]], ...o });
const route = (parts) => ({ pts: [], m: 0, sec: parts.reduce((s, p) => s + p.sec + p.wait, 0), roads: [], parts });

test("링크 파일에서 지나는 링크만: 번호·검지기, 폴리라인 속 따옴표·역슬래시에도", () => {
  const text = JSON.stringify({ l: [["11", 1, 2, "a\\\"[b", 0], ["12", 2, 3, "zz", 1, ["11", ""]], ["13", 3, 4, "q", "VDS1"]] });
  const m = linkPairs(text, new Set(["1>2", "2>3", "3>4", "9>9"]));
  assert.deepEqual([...m], [["1>2", ["11", ""]], ["2>3", ["12", ""]], ["3>4", ["13", "VDS1"]]]);
  assert.equal(linkPairs("<html>", new Set(["1>2"])).size, 0);
});

test("느린 구간은 시간이 늘고 상태가 정체, 자료 없으면 그대로", () => {
  const r = route([part(1, 2), part(2, 3)]);
  assert.equal(applyLive(r, [0, 0]), r);
  const x = applyLive(r, [10, 80]);
  assert.equal(x.sec, 360 + 45);
  assert.deepEqual(x.roads.map((q) => q.state), [1, 4]);
  assert.deepEqual(x.live, { m: 2000, all: 2000 });
});

test("빈 구간은 같은 길 1km 안의 앞뒤 평균, 다른 길·먼 곳·연결로는 어림 그대로", () => {
  const x = applyLive(route([part(1, 2), part(2, 3, { m: 500, sec: 30 }), part(3, 4), part(4, 5, { name: "다른길" }), part(5, 6, { ramp: true })]), [20, 0, 40, 0, 0]);
  assert.equal(x.sec, Math.round(180 + 500 / (30 / 3.6) + 90 + 60 + 60));
  assert.equal(x.live.m, 2500);
  assert.equal(applyLive(route([part(1, 2), part(2, 3, { m: 1500 }), part(3, 4)]), [40, 0, 0]).live.m, 2500);
});

test("제한속도보다 빠르게 보지 않고, 속도에 든 신호 대기는 두 번 세지 않음", () => {
  assert.equal(applyLive(route([part(1, 2)]), [140]).sec, 45);
  assert.equal(applyLive(route([part(1, 2), part(2, 3, { wait: 22 })]), [80, 80]).sec, 45 + 45 + 14);
});

test("상태 기준은 지도 소통 색과 같게 (고속도로 70·40, 국도 40·20, 시내 30·15, 좁은 길 20·10)", () => {
  assert.deepEqual([[1, 100], [3, 80], [4, 50], [7, 30]].map(([rank, spd]) => [70, 40, 30, 20, 15, 10, 5].map((v) => liveState(v, { rank, spd })).join("")), ["4311111", "4433111", "4443311", "4444331"]);
});

test("칸마다 받아 맞추고, 받기 실패·늦음이면 원래 시간", async () => {
  const text = JSON.stringify({ l: [["11", 1, 2, "a", 0], ["12", 2, 3, "b", 0]] });
  const asked = [];
  const io = { text: async (p) => { asked.push(p); return text; }, highway: async () => null, road: async (t, c) => { asked.push(t + c); return { 11: 20, 12: 20 }; } };
  const r = route([part(1, 2), part(2, 3)]);
  assert.equal((await withLive(r, io)).sec, 360);
  assert.deepEqual(asked, ["data/files/road_links/254_74.json", "254_74false"]);
  assert.equal(await withLive(r, { ...io, road: async () => { throw new Error("x"); } }), r);
  assert.equal(await withLive(r, { ...io, road: () => new Promise(() => {}) }, 20), r);
  assert.equal(await withLive(null, io), null);
});

test("고속도로는 국가교통정보센터 먼저, 없으면 도로공사 검지기", async () => {
  const text = JSON.stringify({ l: [["11", 1, 2, "a", "V1"], ["12", 2, 3, "b", "V2"]] });
  const io = { text: async () => text, highway: async () => ({ s: { 11: 50 }, v: { V1: [1, 90], V2: [2, 60] } }), road: async () => null };
  const x = await withLive(route([part(1, 2, { rank: 1, spd: 100 }), part(2, 3, { rank: 1, spd: 100 })]), io);
  assert.equal(x.sec, 72 + 60);
});

test("도시고속도로는 한 파일 목록과 국도 칸의 속도로", async () => {
  const asked = [], text = JSON.stringify({ l: [["21", 1, 2, "", 0]] });
  const io = { text: async (p) => { asked.push(p); return text; }, highway: async () => null, road: async (t, c) => { asked.push(t + c); return { 21: 20 }; } };
  assert.equal((await withLive(route([part(1, 2, { rank: 2 })]), io)).sec, 180);
  assert.deepEqual(asked, ["data/files/road_links/express.json", "254_74false"]);
});

test("안내 글: 반영한 비율, 없으면 제한속도 어림", () => {
  assert.match(liveNote({ m: 720, all: 1000 }), /72%/);
  assert.match(liveNote({ m: 720, all: 1000 }, 0, 19 * 60000), /지금 도로 속도/);
  assert.match(liveNote({ m: 720, all: 1000 }, 0, 25 * 60000), /72%는 25분 전 도로 속도/);
  assert.match(liveNote(null), /반영되지 않아요/);
});
