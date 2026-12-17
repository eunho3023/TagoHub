// 공지 후보 (/w/notices/candidates, 관리자만)와 관리자 알림 (예약 작업 newsCron → 텔레그램).
// 구글·빙 뉴스 RSS 에서 대중교통 기사를 찾아 같은 일끼리 묶음:
//  - 긴급: 파업·결항·운행 중단 (최근 3일)
//  - 안내: 요금·노선 개편·개통·막차/첫차·우회 운행 (최근 7일)
// 자동으로 공지하지 않음 (오보·지난 기사·다른 나라 기사가 섞일 수 있어 관리자가 웹 공지 화면에서 보고 "공지로 쓰기").
// 2026-12-09 사용자 요청: "철도노조가 파업을 한다고 하면 예고해 주잖아, 무슨 일 생기면 예고해 주는 기능", 이어서 "관리자 알림 + 주제 넓히기".
// 키 없음 (네이버 검색 API 는 새 앱에 없음). 텔레그램은 서버 비밀 값 TELEGRAM_BOT_TOKEN·TELEGRAM_CHAT_ID 가 있을 때만
import { isAdmin } from "./edits.js";
import { isDevRequest } from "./auth.js";

// 검색어를 길게 이으면(OR 8개) 구글이 0건을 줌 (2026-12-09 잰 것) → 짧게 나눠 받아 합침. 넓은 검색은 MODE 로 거름
const QUERIES = ["철도 파업 OR 지하철 파업 OR 버스 파업", "파업 OR 결항 OR 운행중단 OR 무정차", "버스 노선 개편 OR 지하철 개통 OR 대중교통 요금 OR 막차 연장"];
export const NEWS_URLS = QUERIES.map((q) => "https://news.google.com/rss/search?q=" + encodeURIComponent(q) + "+when:7d&hl=ko&gl=KR&ceid=KR:ko");
// 구글은 Cloudflare 에서 부르면 429 (2026-12-09 배포 뒤) → 빙 뉴스 RSS 도 같이 받음 (검색마다 12건, OR 는 0건이라 하나씩). 하나라도 되면 씀
const BING_QUERIES = ["철도 파업", "지하철 파업", "버스 파업", "여객선 결항", "항공 결항", "열차 운행 중단",
  "버스 노선 개편", "지하철 개통", "대중교통 요금 인상", "막차 연장", "우회 운행 버스"];
export const BING_URLS = BING_QUERIES.map((q) => "https://www.bing.com/news/search?q=" + encodeURIComponent(q) + "&format=rss&setlang=ko&cc=KR");
const TTL = 1800;
/** 교통 수단 낱말 */
const MODE = /철도|지하철|전철|버스|코레일|KTX|SRT|GTX|열차|여객선|항공|공항|택시|도시철도|경전철|트램/;
/** 다른 나라 이야기 (日 JAL 처럼 한자 줄임 포함) */
// 파리 RER·트랜실리앙처럼 나라 이름 없이 나오는 것과 "Sortir à Paris" 같은 외국 언론사도 (2026-12-18)
const ABROAD = /미국|일본|중국|프랑스|영국|독일|캐나다|호주|이탈리아|스페인|인도|대만|홍콩|유럽|해외|뉴욕|런던|파리|도쿄|오사카|베트남|태국|필리핀|RER|트랜실리앙|Paris|London|Tokyo|[日美中英佛獨]/;
const DAY_MS = 86400000;

/** 일 종류 [이름, 규칙, 긴급]. 앞에서부터 처음 맞는 것 (파업 기사에 "막차 연장"이 같이 나와도 파업) */
const KIND = [
  ["파업", /파업|태업|준법\s?투쟁|비상\s?수송/, true], ["결항", /결항|운휴/, true],
  ["운행 중단", /운행\s?중단|무정차|멈춰|운행\s?차질|감축\s?운행/, true],
  ["요금", /요금\s?(인상|인하|조정|동결)|운임\s?(인상|인하|조정)/, false],
  ["노선 개편", /노선\s?(개편|변경|조정|신설|폐지|연장)|폐선|버스\s?개편|연장\s?운행/, false],
  ["개통", /개통|개장/, false],
  ["운행 시간", /막차|첫차|심야\s?(버스|운행)|운행\s?시간\s?(변경|조정|연장)/, false],
  ["우회 운행", /우회\s?운행|우회|임시\s?정류|정류장\s?(이전|폐쇄)|교통\s?통제/, false],
];
const kindOf = (t) => KIND.find(([, re]) => re.test(t)) || null;
/** 기사를 볼 기간 (긴급 3일, 안내 7일) */
const keepDays = (urgent) => (urgent ? 3 : 7);

// 빙 제목은 "&amp;#183;" 처럼 두 번 감싸 와서 &amp; 를 먼저 풀고 숫자 글자를 풂
const unesc = (s) => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).trim();
const tag = (x, t) => { const m = new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(x); return m ? unesc(m[1]) : ""; };

/** RSS 글 → [{title, source, link, at(ms)}] ("제목 - 언론사" 의 언론사는 떼어 source 로) */
export function parseRss(xml) {
  const out = [];
  for (const m of String(xml || "").matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const x = m[1];
    const source = (tag(x, "source") || tag(x, "News:Source")).replace(/\s+on MSN$/i, "");   // 빙은 News:Source, "연합뉴스 on MSN"
    let title = tag(x, "title");
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3)).trim();
    const at = Date.parse(tag(x, "pubDate"));
    if (title) out.push({ title, source: source || null, link: tag(x, "link") || null, at: Number.isFinite(at) ? at : null });
  }
  return out;
}

/** 공지 후보가 될 만한 기사인지 (교통 수단 + 일 종류, 다른 나라 아님) */
export const relevant = (t, source = "") => MODE.test(t) && !!kindOf(t) && !ABROAD.test(t) && !ABROAD.test(source || "");

/** 수단 묶음: 제목에 처음 나오는 수단 낱말 → 철도·지하철·버스·택시·여객선·항공 */
const RAIL = /(?<!도시)철도|코레일|KTX|SRT|GTX|새마을|무궁화/;
const FAMILY = [["철도", /(?<!도시)철도|코레일|KTX|SRT|GTX|열차|새마을|무궁화/], ["지하철", /지하철|전철|도시철도|경전철|트램/], ["버스", /버스/], ["택시", /택시/], ["여객선", /여객선/], ["항공", /항공|공항/]];
const CITY = /서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|창원|청주|전주|천안|수원|성남|고양|용인|포항|김해|진주|원주|춘천|목포|여수|순천|양산|하남|화성|김포|파주|의정부|남양주|안산|안양|부천|평택|시흥|구미|경산|거제|익산|군산|울릉|백령|연평|흑산|완도|통영/;
/** 노선 이름 ("2호선", "신분당선") — 도시가 없는 운행 중단을 가를 때 */
const LINE = /\d+호선|[가-힣]{2,4}선(?=\s|$|[·,…])/;
/**
 * 같은 일인지 가르는 열쇠: "철도|파업", "버스|파업|부산", "지하철|개통|양산" (버스·지하철·택시는 도시마다 다른 일이라 도시도).
 * 수단은 제목에서 가장 먼저 나오는 것, 단 파업·운행 중단은 철도 낱말이 있으면 철도 (철도 파업이면 전철도 같이 멈춤)
 * (2026-12-09: 제목 낱말 겹침으로 묶었더니 같은 철도 파업이 8묶음으로 쪼개졌음)
 */
export function eventKey(t) {
  let fam = null, pos = Infinity;
  for (const [name, re] of FAMILY) { const m = re.exec(t); if (m && m.index < pos) { fam = name; pos = m.index; } }
  const k = kindOf(t);
  if (!fam || !k) return null;
  // "화성시 전철 1호선 … 철도 파업 기간" 은 철도 파업 (2026-12-09). 개통·노선은 먼저 나온 수단 그대로 ("용문~홍천 철도 개통" ≠ 지하철 개통)
  if (k[2] && RAIL.test(t)) fam = "철도";
  // 항공·여객선도 지역이 있으면 지역별 ("제주공항 결항" ≠ 다른 항공사 결항, 2026-12-18)
  const city = /^(버스|지하철|택시|항공|여객선)$/.test(fam) ? (CITY.exec(t) || [])[0] : null;
  // 도시 없는 운행 중단은 노선, 그것도 없으면 기사 하나씩 (파리 RER 과 퇴근길 전철 사고가 한 묶음이 됐음, 2026-12-18)
  const where = city || (k[0] === "운행 중단" && fam !== "철도" ? ((LINE.exec(t) || [])[0] || t.replace(/\s+/g, "")) : null);
  return [fam, k[0], where].filter(Boolean).join("|");
}

/**
 * 관련 기사를 같은 일(eventKey)끼리 묶음 → [{key, kind, urgent, title, count, sources, latest, items:[{title, source, link}] (3개)}].
 * 긴급은 최근 3일, 안내는 7일. 긴급 먼저, 그다음 기사 많은 순 [max]개. 제목은 그 묶음의 가장 최근 기사
 */
export function groupNews(items, now = Date.now(), { max = 12 } = {}) {
  const groups = new Map();
  for (const x of [...items].sort((a, b) => (b.at || 0) - (a.at || 0))) {
    if (!relevant(x.title, x.source)) continue;
    const k = eventKey(x.title), kd = kindOf(x.title);
    if (!k || (x.at != null && now - x.at > keepDays(kd[2]) * DAY_MS)) continue;
    if (!groups.has(k)) groups.set(k, { key: k, kind: kd[0], urgent: kd[2], list: [] });
    groups.get(k).list.push(x);
  }
  return [...groups.values()].sort((a, b) => (b.urgent - a.urgent) || b.list.length - a.list.length || (b.list[0].at || 0) - (a.list[0].at || 0)).slice(0, max).map((g) => {
    const first = g.list[0];
    return { key: g.key, kind: g.kind, urgent: g.urgent, title: first.title, count: g.list.length,
      sources: [...new Set(g.list.map((x) => x.source).filter(Boolean))].slice(0, 4), latest: first.at,
      items: g.list.slice(0, 3).map((x) => ({ title: x.title, source: x.source, link: x.link })) };
  });
}

/** 구글·빙 검색을 모두 보내고 된 것만 합쳐 기사 목록 (같은 기사는 띄어쓰기 뺀 제목으로 하나). 하나도 안 되면 오류 */
export async function fetchNews(fetcher = fetch) {
  let lastErr = null;
  const got = await Promise.all([...NEWS_URLS, ...BING_URLS].map(async (u) => {
    try { const r = await fetcher(u, { headers: { "User-Agent": "Mozilla/5.0 (tabolkka)" } }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.text(); }
    catch (e) { lastErr = e; return null; }
  }));
  const ok = got.filter((t) => t && /<item>/.test(t));
  if (!ok.length) throw new Error(String(lastErr?.message || lastErr || "no news").slice(0, 80));
  return ok.join("\n");
}
const dedupe = (items) => { const seen = new Set(); return items.filter((x) => { const k = x.title.replace(/\s+/g, ""); if (seen.has(k)) return false; seen.add(k); return true; }); };

// ── 관리자 알림 (텔레그램) ──
/** 같은 일을 다시 알리는 간격: 7일 동안 기사가 안 보였다가 다시 나오면 새 일로 봄 */
export const NEWS_EVERY_MS = 29 * 60 * 1000, RENOTIFY_MS = 7 * DAY_MS;
/** 알릴 만큼 기사가 모였는지 (한 기사만 나온 일은 잘못 묶였거나 작은 일일 때가 많음) */
export const MIN_COUNT = 2;
const made = new WeakSet();
async function ensure(db) {
  if (made.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS news_seen (key TEXT PRIMARY KEY, title TEXT, first INTEGER NOT NULL, last INTEGER NOT NULL, sent INTEGER) WITHOUT ROWID").run();
  made.add(db);
}
/** 뉴스 확인할 때가 됐는지 (마지막 확인이 29분 넘게 지났거나 기록이 없음) */
export async function newsDue(env, now = Date.now()) {
  if (!env.DB) return false;
  await ensure(env.DB);
  const row = await env.DB.prepare("SELECT last FROM news_seen WHERE key = '_run'").first();
  return !row || now - row.last >= NEWS_EVERY_MS;
}
/** 텔레그램 알림 글 (4000자 안) */
export function alertText(groups) {
  const lines = [`🚨 타볼까 공지 후보 ${groups.length}건`];
  for (const g of groups) {
    lines.push("", `${g.urgent ? "[긴급]" : "[안내]"} ${g.key.split("|").join(" · ")} (기사 ${g.count}건)`, g.title);
    if (g.items[0] && g.items[0].link) lines.push(g.items[0].link);
  }
  lines.push("", "공지 화면에서 확인하고 올려 주세요: https://tabolkka.pages.dev/#notices");
  return lines.join("\n").slice(0, 4000);
}
/**
 * 예약 작업 한 번 (src/index.js runCron, 30분에 한 번): 뉴스를 묶어 새로 생긴 일(기사 MIN_COUNT 건 이상)을 텔레그램으로 관리자에게 알림.
 * 돌려주는 것: {groups, fresh, sent}
 */
export async function newsCron(env, fetcher = fetch, now = Date.now()) {
  if (!env.DB) return { error: "no db" };
  await ensure(env.DB);
  const db = env.DB;
  await db.prepare("INSERT INTO news_seen (key, title, first, last) VALUES ('_run', NULL, ?1, ?1) ON CONFLICT(key) DO UPDATE SET last = ?1").bind(now).run();
  const groups = groupNews(dedupe(parseRss(await fetchNews(fetcher))), now, { max: 20 });
  const fresh = [];
  for (const g of groups) {
    if (g.count < MIN_COUNT) continue;
    const row = await db.prepare("SELECT last, sent FROM news_seen WHERE key = ?").bind(g.key).first();
    if (!row || now - row.last > RENOTIFY_MS) fresh.push(g);
    await db.prepare("INSERT INTO news_seen (key, title, first, last) VALUES (?1, ?2, ?3, ?3) ON CONFLICT(key) DO UPDATE SET title = ?2, last = ?3, first = CASE WHEN ?3 - news_seen.last > ?4 THEN ?3 ELSE news_seen.first END")
      .bind(g.key, g.title, now, RENOTIFY_MS).run();
  }
  let sent = false;
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim(), chat = (env.TELEGRAM_CHAT_ID || "").trim();
  if (fresh.length && token && chat) {
    const r = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: alertText(fresh), disable_web_page_preview: true }) }).catch(() => null);
    sent = !!(r && r.ok);
    if (sent) for (const g of fresh) await db.prepare("UPDATE news_seen SET sent = ? WHERE key = ?").bind(now, g.key).run();
  }
  return { groups: groups.length, fresh: fresh.length, sent };
}
/** 알림 상태 (관리자 화면): {telegram: 설정됨, last: 마지막 확인 ms} */
async function alertState(env) {
  const telegram = !!((env.TELEGRAM_BOT_TOKEN || "").trim() && (env.TELEGRAM_CHAT_ID || "").trim());
  if (!env.DB) return { telegram, last: null };
  try { await ensure(env.DB); const row = await env.DB.prepare("SELECT last FROM news_seen WHERE key = '_run'").first(); return { telegram, last: row ? row.last : null }; }
  catch { return { telegram, last: null }; }
}

const HEAD = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "X-TagoHub-Admin, Authorization", "Cache-Control": "no-store" };

/** GET /w/notices/candidates: 관리자만. RSS 는 30분 저장 (여러 관리자가 열어도 한 번) */
export async function handleCandidates(request, env, ctx, { fetcher = fetch, devCheck = isDevRequest, cache = globalThis.caches?.default } = {}) {
  if (!isAdmin(request, env) && !(await devCheck(request, env).catch(() => false))) return new Response(JSON.stringify({ error: "admin only" }), { status: 403, headers: HEAD });
  const key = new Request("https://cache.tagohub/news/rss2");
  let xml = null;
  const hit = cache ? await cache.match(key) : null;
  if (hit) xml = await hit.text();
  else {
    try { xml = await fetchNews(fetcher); }
    catch (e) { return new Response(JSON.stringify({ at: null, groups: [], alerts: await alertState(env), message: String(e.message || e) }), { status: 502, headers: HEAD }); }
    if (cache && ctx) ctx.waitUntil(cache.put(key, new Response(xml, { headers: { "Cache-Control": "public, max-age=" + TTL } })));
  }
  return new Response(JSON.stringify({ at: Date.now(), groups: groupNews(dedupe(parseRss(xml))), alerts: await alertState(env) }), { status: 200, headers: HEAD });
}
