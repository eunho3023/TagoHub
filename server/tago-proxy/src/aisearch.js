// AI 장소 검색 (2026-12-17 사용자 요청 "검색창에 AI 기능을 넣어서 원하는 장소 검색되게").
// "조용한 카페", "주차 되는 국밥집", "전주역 근처 24시 약국" 같은 말을 Claude 가 장소 검색어 1~3개로 바꾸고,
// 실제 장소는 지금 쓰는 공공 장소 검색(/w/pub/place: 브이월드, 못 찾으면 카카오)으로 찾는다. AI 가 장소를 지어내지 않게.
// Claude API 는 의존성 없이 fetch 로 부름 (이 서버는 npm 패키지를 쓰지 않음). 열쇠: 비밀 값 ANTHROPIC_API_KEY.
// 요금을 지키려고 같은 말·같은 동네는 하루 저장, 하루 AI_PER_DAY(기본 500)번까지만 Claude 에 물음.

export const AI_MODEL = "claude-opus-5-5";
export const AI_PER_DAY = 500;
const API = "https://api.anthropic.com/v1/messages";
const MAX_Q = 80;

const SYSTEM = `당신은 한국 지도 앱의 장소 검색 도우미입니다.
사용자가 원하는 곳을 말하면, 한국 장소 검색 엔진(브이월드·카카오 키워드 검색)에 넣을 짧은 검색어로 바꿉니다.
- 검색어는 1~3개, 각각 2~15자. 업종·가게 종류·장소 이름·지명처럼 장소 이름이나 분류에 실제로 들어가는 낱말만 씁니다 ("카페", "국밥", "약국", "전주역 약국").
- "조용한", "맛있는", "분위기 좋은"처럼 검색 엔진이 알 수 없는 꾸밈말은 검색어에서 빼고, explain 에 그 조건은 직접 확인해야 한다고 짧게 씁니다.
- 지명이 나오면 검색어 앞에 붙입니다 ("전주역 근처 약국" → "전주역 약국"). 지명이 없으면 지명 없이 씁니다 (가까운 곳부터 찾음).
- near: 지명이 없거나 "근처·주변·가까운"이면 true.
- explain: 무엇을 찾는지 한국어 한 문장 (40자 안).
- 장소를 찾는 말이 아니면 queries 를 빈 목록으로 두고 explain 에 그렇게 씁니다.`;

const SCHEMA = {
  type: "object",
  properties: {
    queries: { type: "array", items: { type: "string" } },
    near: { type: "boolean" },
    explain: { type: "string" },
  },
  required: ["queries", "near", "explain"],
  additionalProperties: false,
};

/** Claude 응답(JSON 글) → {queries, near, explain}. 모양이 틀리면 null */
export function parsePlan(text) {
  let o = null;
  try { o = JSON.parse(text); } catch (_) { return null; }
  if (!o || !Array.isArray(o.queries)) return null;
  const queries = [...new Set(o.queries.map((q) => String(q || "").trim()).filter((q) => q.length >= 1 && q.length <= 30))].slice(0, 3);
  return { queries, near: o.near !== false, explain: String(o.explain || "").slice(0, 80) };
}

/** Claude 에 검색어로 바꿔 달라고 함 → {queries, near, explain} 또는 {error} */
export async function askPlan(q, env, fetcher = fetch) {
  const res = await fetcher(API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2026-10-21",
      // 안전 분류기가 거절하면 서버가 다른 모델로 다시 돌림
      "anthropic-beta": "server-side-fallback-2026-07-01",
    },
    body: JSON.stringify({
      model: AI_MODEL,
      max_tokens: 2000,
      // 짧은 말을 검색어로 바꾸는 쉬운 일: 낮은 노력으로 빠르고 싸게
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: q }],
    }),
  });
  if (!res.ok) return { error: "ai_" + res.status };
  const body = await res.json();
  if (body.stop_reason === "refusal") return { error: "refusal" };
  const text = (body.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  return parsePlan(text) || { error: "ai_shape" };
}

const dist = (a, b) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
};

/** 검색어마다 찾은 장소를 합침: 이름·좌표가 같은 곳은 한 번, near 이면 가까운 순 (검색어 순서는 그대로 고르게 섞음) */
export function mergePlaces(lists, near, here) {
  const seen = new Set(), out = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) {
    const p = l[i];
    if (!p || !p.name || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const k = p.name + "|" + p.lat.toFixed(4) + "|" + p.lng.toFixed(4);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  if (near && here) out.sort((a, b) => dist(here, a) - dist(here, b));
  return out.slice(0, 30);
}

async function bumpDay(db, day) {
  if (!db) return 0;
  await db.prepare("CREATE TABLE IF NOT EXISTS poll_meta (k TEXT PRIMARY KEY, v REAL NOT NULL)").run();
  const k = "ai:" + day;
  await db.prepare("INSERT INTO poll_meta (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1").bind(k).run();
  return (await db.prepare("SELECT v FROM poll_meta WHERE k = ?").bind(k).first())?.v || 0;
}

/**
 * GET /w/ai/place?q=문장&x=경도&y=위도 → {places, queries, explain} (places 는 /w/pub/place 와 같은 모양).
 * [searchPlace](q, x, y) 는 공공 장소 검색 결과 places 를 돌려줌 (index.js 가 handlePub 으로 이어 줌)
 */
export async function handleAiPlace(url, env, ctx, searchPlace, { fetcher = fetch, now = Date.now() } = {}) {
  const headers = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };
  const reply = (obj, status = 200, maxAge = 0) => new Response(JSON.stringify(obj), { status, headers: { ...headers, "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store" } });
  const q = (url.searchParams.get("q") || "").trim().slice(0, MAX_Q);
  if (!q) return reply({ error: "no_query" }, 400);
  if (!env.ANTHROPIC_API_KEY) return reply({ error: "no_key" }, 503);
  const num = (k) => { const v = parseFloat(url.searchParams.get(k)); return Number.isFinite(v) ? v : null; };
  const x = num("x"), y = num("y");
  // 같은 말·같은 동네(약 1km)면 하루 저장한 것을 씀
  const cell = x != null && y != null ? `${x.toFixed(2)},${y.toFixed(2)}` : "-";
  const cacheKey = new Request(`https://cache.tagohub/ai/place?q=${encodeURIComponent(q.toLowerCase())}&c=${cell}`);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const hit = cache && (await cache.match(cacheKey));
  if (hit) return new Response(hit.body, { headers: { ...headers, "Cache-Control": "public, max-age=3600" } });
  const day = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  const limit = +env.AI_PER_DAY > 0 ? +env.AI_PER_DAY : AI_PER_DAY;
  const used = await bumpDay(env.DB, day).catch(() => 0);
  if (used > limit) return reply({ error: "daily_limit" }, 429);
  const plan = await askPlan(q, env, fetcher).catch(() => ({ error: "ai_fetch" }));
  if (plan.error) return reply({ error: plan.error }, 502);
  const lists = await Promise.all(plan.queries.map((s) => searchPlace(s, x, y).catch(() => [])));
  const here = x != null && y != null ? { lat: y, lng: x } : null;
  const out = { places: mergePlaces(lists, plan.near, here), queries: plan.queries, explain: plan.explain };
  const res = reply(out, 200, 3600);
  if (cache && out.places.length) ctx?.waitUntil?.(cache.put(cacheKey, new Response(JSON.stringify(out), { headers: { ...headers, "Cache-Control": "public, max-age=86400" } })));
  return res;
}
