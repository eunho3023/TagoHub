import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { parseRss, relevant, eventKey, groupNews, handleCandidates, newsCron, newsDue, alertText, NEWS_URLS, BING_URLS, RENOTIFY_MS } from "../src/newsalert.js";

/** D1 흉내 (node:sqlite) */
function d1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: (sql) => stmt(sql) };
}

const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([t, s, d, l]) =>
  `<item><title>${t} - ${s}</title><link>${l || "https://n/" + encodeURIComponent(t)}</link><pubDate>${d}</pubDate><source url="https://s">${s}</source></item>`).join("")}</channel></rss>`;

test("뉴스 RSS 읽기: 제목 끝 언론사는 떼고, 글자 바꿈 풀기 (구글·빙)", () => {
  const out = parseRss(rss([["철도노조 10일 파업 &amp; 비상수송", "연합뉴스", "Wed, 09 Dec 2026 07:58:00 GMT"]]));
  assert.deepEqual(out, [{ title: "철도노조 10일 파업 & 비상수송", source: "연합뉴스", link: "https://n/" + encodeURIComponent("철도노조 10일 파업 &amp; 비상수송"), at: Date.parse("2026-12-09T07:58:00Z") }]);
  assert.ok(NEWS_URLS.every((u) => u.startsWith("https://news.google.com/rss/search?q=") && u.includes("when:7d")));
  // 빙: 언론사는 News:Source, 가운뎃점은 "&amp;#183;" 로 두 번 감싸 옴
  const bing = parseRss('<rss><channel><item><title>KTX&amp;#183;전철 감축 운행</title><link>https://b/1</link><pubDate>Wed, 09 Dec 2026 00:29:12 GMT</pubDate><News:Source>연합뉴스 on MSN</News:Source></item></channel></rss>');
  assert.equal(bing[0].title, "KTX·전철 감축 운행");
  assert.equal(bing[0].source, "연합뉴스");
  assert.ok(BING_URLS.every((u) => u.startsWith("https://www.bing.com/news/search?q=") && u.includes("format=rss")));
});

test("공지 후보 거르기와 같은 일 열쇠 (긴급·안내)", () => {
  assert.equal(relevant("철도노조 내일 총파업"), true);
  assert.equal(relevant("의사 파업 장기화"), false);            // 교통이 아님
  assert.equal(relevant("日 JAL·ANA 항공편 결항"), false);       // 다른 나라
  assert.equal(relevant("프랑스 철도 파업"), false);
  assert.equal(relevant("서울버스 막차 새벽 1시 연장"), true);
  assert.equal(relevant("버스 위치 초 단위로 본다"), false);     // 일 종류 없음
  assert.equal(eventKey("철도노조 파업 시 지하철 1·3·4호선 영향"), "철도|파업");
  assert.equal(eventKey("서울시, 철도파업 대비 지하철 증차"), "철도|파업");
  assert.equal(eventKey("화성시 전철 1호선 수송 차질 대비 철도 파업 기간 버스 운행 늘린다"), "철도|파업");
  assert.equal(eventKey("“철도 총파업 대비”…경기도, 버스 증회 운행·경전철 막차 연장 추진"), "철도|파업");   // 파업이 먼저
  assert.equal(eventKey("부산 시내버스 파업 예고"), "버스|파업|부산");
  assert.equal(eventKey("부산 도시철도 파업"), "지하철|파업|부산");
  assert.equal(eventKey("풍랑에 여객선 결항"), "여객선|결항");
  assert.equal(eventKey("지하철 2호선 운행 중단"), "지하철|운행 중단|2호선");
  // 2026-12-18: 파리 RER 기사와 국내 전철 사고가 한 묶음, 제주공항 결항과 다른 항공사 기사가 한 묶음이었음
  assert.equal(relevant("지하철, RER, 트랜실리앙: 9월 14일부터 20일까지의 운행 차질"), false);
  assert.equal(relevant("지하철 운행 차질 안내", "Sortir à Paris"), false);
  assert.notEqual(eventKey("사다리차 쓰러져 퇴근길 전철 운행 중단"), eventKey("지하철 운행 차질 안내"));
  assert.equal(eventKey("제주공항 7편 결항…전국 17편 멈춰서"), "항공|결항|제주");
  assert.equal(eventKey("파라타항공, 기령 17년 이상 80%…잦은 '결항·지연' 잇따라"), "항공|결항");
  assert.equal(eventKey("양산도시철도 9년 공사 끝에 개통…31일부터 본격 운행"), "지하철|개통|양산");
  assert.equal(eventKey("홍천군, 용문~홍천 철도 개통 대비 역세권 개발"), "철도|개통");
  assert.equal(eventKey("여수시, 시내버스 노선 개편 추진"), "버스|노선 개편|여수");
  assert.equal(eventKey("서울버스 막차 새벽 1시 연장"), "버스|운행 시간|서울");
  assert.equal(eventKey("대구시 카퍼레이드 시내버스 우회 운행"), "버스|우회 운행|대구");
  assert.equal(eventKey("버스 요금 인상 검토"), "버스|요금");
  assert.equal(eventKey("버스 위치 서비스"), null);
});

test("같은 일끼리 묶고 긴급 먼저, 긴급은 3일·안내는 7일 지난 기사를 뺌", () => {
  const now = Date.parse("2026-12-09T12:00:00Z"), h = (n) => new Date(now - n * 3600000).toUTCString();
  const items = parseRss(rss([
    ["철도노조 10일 파업 예고", "KBS", h(1)], ["코레일 파업 대비 비상수송", "MBC", h(2)], ["철도 파업 D-1", "KBS", h(3)],
    ["부산 버스 파업 예고", "부산일보", h(2)],
    ["서울버스 막차 새벽 1시 연장", "서울신문", h(100)], ["서울버스 막차 연장 시행", "연합", h(120)],   // 안내: 4~5일 전이라 남음
    ["지난주 철도 파업", "옛신문", h(100)],                                                         // 긴급: 3일 지나 뺌
    ["여수 시내버스 노선 개편", "여수신문", h(200)],                                                 // 안내: 7일 지나 뺌
    ["의사 파업", "X", h(1)],
  ]));
  const g = groupNews(items, now);
  assert.deepEqual(g.map((x) => [x.key, x.count, x.urgent]), [["철도|파업", 3, true], ["버스|파업|부산", 1, true], ["버스|운행 시간|서울", 2, false]]);
  assert.equal(g[0].title, "철도노조 10일 파업 예고");
  assert.equal(g[0].kind, "파업");
  assert.deepEqual(g[0].sources, ["KBS", "MBC"]);
  assert.equal(g[0].items.length, 3);
  const text = alertText(g.slice(0, 1));
  assert.match(text, /\[긴급\] 철도 · 파업 \(기사 3건\)/);
  assert.match(text, /#notices/);
});

test("공지 후보 길: 관리자만, 검색을 합치고 같은 기사는 하나, 구글이 막혀도 빙으로", async () => {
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
  assert.deepEqual(j.alerts, { telegram: false, last: null });
  const half = await handleCandidates(new Request("https://x/w/notices/candidates"), {}, null, { devCheck: async () => true, cache: null, fetcher: async (u) => (u.includes("google") ? new Response("", { status: 429 }) : new Response(body)) });
  assert.equal(half.status, 200);
  const bad = await handleCandidates(new Request("https://x/w/notices/candidates"), {}, null, { devCheck: async () => true, cache: null, fetcher: async () => new Response("", { status: 503 }) });
  assert.equal(bad.status, 502);
});

test("관리자 알림: 기사 2건 넘은 새 일만 텔레그램으로 한 번, 7일 뒤 다시 나오면 또", async () => {
  const env = { DB: d1(), TELEGRAM_BOT_TOKEN: "T", TELEGRAM_CHAT_ID: "42" };
  const now = Date.parse("2026-12-09T12:00:00Z"), h = (n, t = now) => new Date(t - n * 3600000).toUTCString();
  const news = (t) => rss([["철도노조 10일 파업 예고", "KBS", h(1, t)], ["코레일 파업 비상수송", "MBC", h(2, t)], ["부산 버스 파업 예고", "부산일보", h(1, t)]]);
  const sent = [];
  const fetcher = (t) => async (u, init) => {
    if (u.startsWith("https://api.telegram.org/")) { sent.push({ u, body: JSON.parse(init.body) }); return new Response("{}"); }
    return new Response(news(t));
  };
  assert.equal(await newsDue(env, now), true);
  const r1 = await newsCron(env, fetcher(now), now);
  assert.deepEqual(r1, { groups: 2, fresh: 1, sent: true });   // 부산 버스는 1건이라 안 알림
  assert.equal(sent.length, 1);
  assert.equal(sent[0].u, "https://api.telegram.org/botT/sendMessage");
  assert.equal(sent[0].body.chat_id, "42");
  assert.match(sent[0].body.text, /철도 · 파업/);
  assert.equal(await newsDue(env, now + 10 * 60000), false);
  assert.equal(await newsDue(env, now + 30 * 60000), true);
  // 30분 뒤: 같은 일이라 다시 안 알림
  const r2 = await newsCron(env, fetcher(now + 1800000), now + 1800000);
  assert.equal(r2.fresh, 0);
  assert.equal(sent.length, 1);
  // 8일 동안 안 보였다가 다시 나오면 새 일
  const later = now + 1800000 + RENOTIFY_MS + 86400000;
  const r3 = await newsCron(env, fetcher(later), later);
  assert.equal(r3.fresh, 1);
  assert.equal(sent.length, 2);
  // 텔레그램 설정이 없으면 보내지 않음
  const r4 = await newsCron({ DB: d1() }, fetcher(now), now);
  assert.deepEqual(r4, { groups: 2, fresh: 1, sent: false });
});
