// 공지 후보 (/w/notices/candidates, 관리자만): 구글·빙 뉴스 RSS 에서 최근 3일 교통 파업·운행 중단 기사를 찾아 같은 사건끼리 묶음.
// 자동으로 공지하지 않음 (오보·지난 기사·다른 나라 기사가 섞일 수 있어 관리자가 웹 공지 화면에서 보고 "공지로 쓰기").
// 2026-12-09 사용자 요청: "철도노조가 파업을 한다고 하면 예고해 주잖아, 무슨 일 생기면 예고해 주는 기능". 키 없음 (네이버 검색 API 는 새 앱에 없음)
import { isAdmin } from "./edits.js";
import { isDevRequest } from "./auth.js";

// 검색어를 길게 이으면(OR 8개) 구글이 0건을 줌 (2026-12-09 잰 것) → 짧은 두 가지로 나눠 받아 합침. 두 번째는 넓어서 MODE 로 거름
const QUERIES = ["철도 파업 OR 지하철 파업 OR 버스 파업", "파업 OR 결항 OR 운행중단 OR 무정차"];
export const NEWS_URLS = QUERIES.map((q) => "https://news.google.com/rss/search?q=" + encodeURIComponent(q) + "+when:3d&hl=ko&gl=KR&ceid=KR:ko");
// 구글은 Cloudflare 에서 부르면 429 (2026-12-09 배포 뒤) → 빙 뉴스 RSS 도 같이 받음 (검색마다 12건, OR 는 0건이라 하나씩). 하나라도 되면 씀
const BING_QUERIES = ["철도 파업", "지하철 파업", "버스 파업", "여객선 결항", "항공 결항", "열차 운행 중단"];
export const BING_URLS = BING_QUERIES.map((q) => "https://www.bing.com/news/search?q=" + encodeURIComponent(q) + "&format=rss&setlang=ko&cc=KR");
const TTL = 1800;
/** 교통 수단이 나오고 + 멈춤·줄임 말이 나오고 + 다른 나라 이야기가 아닌 기사만 */
const MODE = /철도|지하철|전철|버스|코레일|KTX|SRT|열차|여객선|항공|공항|택시|도시철도|경전철/;
const STOP = /파업|운행\s?중단|운휴|결항|무정차|감축\s?운행|비상\s?수송|태업|준법\s?투쟁|운행\s?차질|멈춰/;
const ABROAD = /미국|일본|중국|프랑스|영국|독일|캐나다|호주|이탈리아|스페인|인도|대만|홍콩|유럽|해외|뉴욕|런던|파리|도쿄|[日美中英佛獨]/;
const DAY_MS = 86400000;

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

/** 공지 후보가 될 만한 기사인지 */
export const relevant = (t) => MODE.test(t) && STOP.test(t) && !ABROAD.test(t);


/** 수단 묶음: 제목에 처음 나오는 수단 낱말 → 철도·지하철·버스·택시·여객선·항공 */
const RAIL = /(?<!도시)철도|코레일|KTX|SRT|새마을|무궁화/;
const FAMILY = [["철도", /(?<!도시)철도|코레일|KTX|SRT|열차|새마을|무궁화/], ["지하철", /지하철|전철|도시철도|경전철/], ["버스", /버스/], ["택시", /택시/], ["여객선", /여객선/], ["항공", /항공|공항/]];
const KIND = [["파업", /파업|태업|준법\s?투쟁|비상\s?수송/], ["결항", /결항|운휴/], ["운행 중단", /운행\s?중단|무정차|멈춰|운행\s?차질|감축\s?운행/]];
const CITY = /서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|창원|청주|전주|천안|수원|성남|고양|용인|포항|김해|진주|원주|춘천|목포|여수|순천/;
/**
 * 같은 일인지 가르는 열쇠: "철도|파업", "버스|파업|부산" (버스·지하철·택시는 도시마다 다른 일이라 도시도). 수단은 제목에서 가장 먼저 나오는 것
 * (2026-12-09: 제목 낱말 겹침으로 묶었더니 같은 철도 파업이 8묶음으로 쪼개졌음)
 */
export function eventKey(t) {
  let fam = null, pos = Infinity;
  for (const [name, re] of FAMILY) { const m = re.exec(t); if (m && m.index < pos) { fam = name; pos = m.index; } }
  // 철도 파업이면 수도권 전철·지하철도 같이 멈추므로 철도 낱말이 있으면 철도 ("화성시 전철 1호선 … 철도 파업 기간", 2026-12-09). 도시철도는 지하철
  if (RAIL.test(t)) fam = "철도";
  const kind = (KIND.find(([, re]) => re.test(t)) || [])[0];
  if (!fam || !kind) return null;
  const city = /^(버스|지하철|택시)$/.test(fam) ? (CITY.exec(t) || [])[0] : null;
  return [fam, kind, city].filter(Boolean).join("|");
}

/**
 * 최근 [days]일 관련 기사를 같은 일(eventKey)끼리 묶음 → [{key, title, count, sources, latest, items:[{title, source, link}] (3개)}].
 * 제목은 그 묶음의 가장 최근 기사. 기사 많은 순 [max]개
 */
export function groupNews(items, now = Date.now(), { days = 3, max = 8 } = {}) {
  const fresh = items.filter((x) => relevant(x.title) && (x.at == null || now - x.at <= days * DAY_MS)).sort((a, b) => (b.at || 0) - (a.at || 0));
  const groups = new Map();
  for (const x of fresh) {
    const k = eventKey(x.title);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, { key: k, list: [] });
    groups.get(k).list.push(x);
  }
  return [...groups.values()].sort((a, b) => b.list.length - a.list.length || (b.list[0].at || 0) - (a.list[0].at || 0)).slice(0, max).map((g) => {
    const first = g.list[0];
    return { key: g.key, title: first.title, count: g.list.length,
      sources: [...new Set(g.list.map((x) => x.source).filter(Boolean))].slice(0, 4), latest: first.at,
      items: g.list.slice(0, 3).map((x) => ({ title: x.title, source: x.source, link: x.link })) };
  });
}

const HEAD = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "X-TagoHub-Admin, Authorization", "Cache-Control": "no-store" };

/** GET /w/notices/candidates: 관리자만. RSS 는 30분 저장 (여러 관리자가 열어도 구글에 한 번) */
export async function handleCandidates(request, env, ctx, { fetcher = fetch, devCheck = isDevRequest, cache = globalThis.caches?.default } = {}) {
  if (!isAdmin(request, env) && !(await devCheck(request, env).catch(() => false))) return new Response(JSON.stringify({ error: "admin only" }), { status: 403, headers: HEAD });
  const key = new Request("https://cache.tagohub/news/rss");
  let xml = null;
  const hit = cache ? await cache.match(key) : null;
  if (hit) xml = await hit.text();
  else {
    // 구글·빙 검색을 모두 보내고 된 것만 씀. 하나도 안 되면 502
    let lastErr = null;
    const got = await Promise.all([...NEWS_URLS, ...BING_URLS].map(async (u) => {
      try { const r = await fetcher(u, { headers: { "User-Agent": "Mozilla/5.0 (tabolkka)" } }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.text(); }
      catch (e) { lastErr = e; return null; }
    }));
    const ok = got.filter((t) => t && /<item>/.test(t));
    if (!ok.length) return new Response(JSON.stringify({ at: null, groups: [], message: String(lastErr?.message || lastErr || "no news").slice(0, 80) }), { status: 502, headers: HEAD });
    xml = ok.join("\n");
    if (cache && ctx) ctx.waitUntil(cache.put(key, new Response(xml, { headers: { "Cache-Control": "public, max-age=" + TTL } })));
  }
  // 여러 검색에 같은 기사가 나오면 하나만 (구글·빙은 주소가 달라서 띄어쓰기 뺀 제목으로)
  const seen = new Set(), items = parseRss(xml).filter((x) => { const k = x.title.replace(/\s+/g, ""); if (seen.has(k)) return false; seen.add(k); return true; });
  return new Response(JSON.stringify({ at: Date.now(), groups: groupNews(items) }), { status: 200, headers: HEAD });
}
