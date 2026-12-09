import test from "node:test";
import assert from "node:assert/strict";
import { parseRss, relevant, eventKey, groupNews, handleCandidates, NEWS_URLS, BING_URLS } from "../src/newsalert.js";

const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([t, s, d, l]) =>
  `<item><title>${t} - ${s}</title><link>${l || "https://n/" + encodeURIComponent(t)}</link><pubDate>${d}</pubDate><source url="https://s">${s}</source></item>`).join("")}</channel></rss>`;

test("뉴스 RSS 읽기: 제목 끝 언론사는 떼고, 글자 바꿈 풀기", () => {
  const out = parseRss(rss([["철도노조 10일 파업 &amp; 비상수송", "연합뉴스", "Wed, 09 Dec 2026 07:58:00 GMT"]]));
  assert.deepEqual(out, [{ title: "철도노조 10일 파업 & 비상수송", source: "연합뉴스", link: "https://n/" + encodeURIComponent("철도노조 10일 파업 &amp; 비상수송"), at: Date.parse("2026-12-09T07:58:00Z") }]);
  assert.equal(NEWS_URLS.length, 2);
  assert.ok(NEWS_URLS.every((u) => u.startsWith("https://news.google.com/rss/search?q=") && u.includes("when:3d")));
  // 빙: 언론사는 News:Source, 가운뎃점은 "&amp;#183;" 로 두 번 감싸 옴
  const bing = parseRss('<rss><channel><item><title>KTX&amp;#183;전철 감축 운행</title><link>https://b/1</link><pubDate>Wed, 09 Dec 2026 00:29:12 GMT</pubDate><News:Source>연합뉴스</News:Source></item></channel></rss>');
  assert.equal(bing[0].title, "KTX·전철 감축 운행");
  assert.equal(bing[0].source, "연합뉴스");
  assert.ok(BING_URLS.every((u) => u.startsWith("https://www.bing.com/news/search?q=") && u.includes("format=rss")));
});

test("공지 후보 거르기와 같은 일 열쇠", () => {
  assert.equal(relevant("철도노조 내일 총파업"), true);
  assert.equal(relevant("의사 파업 장기화"), false);            // 교통이 아님
  assert.equal(relevant("日 JAL·ANA 항공편 결항"), false);       // 다른 나라
  assert.equal(relevant("프랑스 철도 파업"), false);
  assert.equal(eventKey("철도노조 파업 시 지하철 1·3·4호선 영향"), "철도|파업");   // 먼저 나온 수단
  assert.equal(eventKey("서울시, 철도파업 대비 지하철 증차"), "철도|파업");
  assert.equal(eventKey("부산 시내버스 파업 예고"), "버스|파업|부산");
  assert.equal(eventKey("창원 버스 파업"), "버스|파업|창원");
  assert.equal(eventKey("풍랑에 여객선 결항"), "여객선|결항");
  assert.equal(eventKey("지하철 2호선 운행 중단"), "지하철|운행 중단");
  assert.equal(eventKey("버스 요금 인상"), null);
  assert.equal(eventKey("화성시 전철 1호선 수송 차질 대비 철도 파업 기간 버스 운행 늘린다"), "철도|파업");
  assert.equal(eventKey("부산 도시철도 파업"), "지하철|파업|부산");
});

test("같은 일끼리 묶고 기사 많은 순, 사흘 지난 기사는 뺌", () => {
  const now = Date.parse("2026-12-09T12:00:00Z"), h = (n) => new Date(now - n * 3600000).toUTCString();
  const items = parseRss(rss([
    ["철도노조 10일 파업 예고", "KBS", h(1)], ["코레일 파업 대비 비상수송", "MBC", h(2)], ["철도 파업 D-1", "KBS", h(3)],
    ["부산 버스 파업 예고", "부산일보", h(2)], ["서울 버스 파업", "서울신문", h(5)],
    ["지난주 철도 파업", "옛신문", h(100)], ["의사 파업", "X", h(1)],
  ]));
  const g = groupNews(items, now);
  assert.deepEqual(g.map((x) => [x.key, x.count]), [["철도|파업", 3], ["버스|파업|부산", 1], ["버스|파업|서울", 1]]);
  assert.equal(g[0].title, "철도노조 10일 파업 예고");
  assert.deepEqual(g[0].sources, ["KBS", "MBC"]);
  assert.equal(g[0].items.length, 3);
});

test("공지 후보 길: 관리자만, 두 검색을 합치고 같은 기사는 하나", async () => {
  const no = await handleCandidates(new Request("https://x/w/notices/candidates"), {}, null, { devCheck: async () => false, cache: null });
  assert.equal(no.status, 403);
  const body = rss([["철도노조 10일 파업 예고", "KBS", new Date().toUTCString(), "https://n/1"]]);
  let calls = 0;
  const fetcher = async () => { calls++; return new Response(body); };
  const res = await handleCandidates(new Request("https://x/w/notices/candidates"), {}, null, { devCheck: async () => true, cache: null, fetcher });
  const j = await res.json();
  assert.equal(calls, NEWS_URLS.length + BING_URLS.length);
  assert.equal(j.groups.length, 1);
  assert.equal(j.groups[0].count, 1);
  // 구글이 막혀도(429) 빙이 되면 씀
  const half = await handleCandidates(new Request("https://x/w/notices/candidates"), {}, null, { devCheck: async () => true, cache: null, fetcher: async (u) => (u.includes("google") ? new Response("", { status: 429 }) : new Response(body)) });
  assert.equal(half.status, 200);
  assert.equal((await half.json()).groups.length, 1);
  const bad = await handleCandidates(new Request("https://x/w/notices/candidates"), {}, null, { devCheck: async () => true, cache: null, fetcher: async () => new Response("", { status: 503 }) });
  assert.equal(bad.status, 502);
});
