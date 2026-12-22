// AI 장소 검색 (2026-12-17 사용자 요청 "검색창에 AI 기능을 넣어서 원하는 장소 검색되게").
// "조용한 카페", "주차 되는 국밥집", "전주역 근처 약국" 같은 말을 AI 가 장소 검색어 1~3개로 바꾸고,
// 실제 장소는 지금 쓰는 공공 장소 검색(/w/pub/place: 브이월드)으로 찾는다. AI 가 장소를 지어내지 않게.
// AI 는 Cloudflare Workers AI (서버와 같은 곳, 열쇠 없음, 하루 1만 뉴런 무료 — 사용자 "무료 AI", "클라우드플레어로 바꿔줘").
// 무료량을 넘지 않게 하루(UTC, Workers AI 무료량이 UTC 0시에 초기화) AI_PER_DAY 번까지만 묻고,
// 넘거나 AI 가 실패하면 AI 없이 꾸밈말을 뺀 규칙 검색어로 찾는다 (ruleQueries). 같은 말·같은 동네는 하루 저장.

/** JSON 응답을 지원하는 Workers AI 모델 중 한국어를 가장 잘 알아듣는 것 (한 번에 약 25뉴런: 입력 ~600토큰, 출력 ~60토큰) */
export const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
/** 하루 1만 무료 뉴런 안에 넉넉히 (300 × 약 25 = 7,500) */
export const AI_PER_DAY = 300;
const MAX_Q = 80;

const SYSTEM = `당신은 한국 지도 앱의 장소 검색 도우미입니다.
사용자가 원하는 곳을 말하면, 한국 장소 검색 엔진에 넣을 짧은 검색어로 바꿉니다.
규칙:
- queries: 검색어 1~3개, 각각 2~15자. 업종·가게 종류·장소 이름·지명처럼 장소 이름이나 분류에 실제로 들어가는 한국어 낱말만 씁니다.
- 가게 이름에는 "빵집"보다 "베이커리"·"제과"가, "국밥집"보다 "국밥"이 들어갑니다. 업종이면 가게 이름에 실제로 쓰이는 비슷한 말을 2~3개 씁니다.
- "조용한", "맛있는", "분위기 좋은", "싼" 같은 꾸밈말은 검색어에서 뺍니다.
- 지명이 나오면 검색어 앞에 붙입니다. 지명이 없으면 지명 없이 씁니다.
- near: 지명이 없거나 "근처·주변·가까운"이 있으면 true, 아니면 false.
- explain: 무엇을 찾는지 한국어 한 문장(40자 안). 꾸밈말 조건이 있었으면 그건 직접 확인해야 한다고 덧붙입니다.
- 장소를 찾는 말이 아니면 queries 는 빈 목록.
예:
"조용한 빵집" → {"queries":["베이커리","제과","빵"],"near":true,"explain":"가까운 빵집을 찾아요. 조용한지는 직접 확인해 주세요"}
"조용한 카페" → {"queries":["카페","북카페"],"near":true,"explain":"가까운 카페를 찾아요. 조용한지는 직접 확인해 주세요"}
"전주역 근처 24시 약국" → {"queries":["전주역 약국"],"near":false,"explain":"전주역 근처 약국을 찾아요. 24시간인지는 직접 확인해 주세요"}
"아이랑 갈 만한 곳" → {"queries":["키즈카페","놀이터","어린이공원"],"near":true,"explain":"아이와 갈 만한 곳을 찾아요"}`;

const SCHEMA = {
  type: "object",
  properties: {
    queries: { type: "array", items: { type: "string" } },
    near: { type: "boolean" },
    explain: { type: "string" },
  },
  required: ["queries", "near", "explain"],
};

/** AI 응답(객체 또는 JSON 글) → {queries, near, explain}. 모양이 틀리면 null */
export function parsePlan(raw) {
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch (_) { return null; } }
  if (!o || typeof o !== "object" || !Array.isArray(o.queries)) return null;
  const queries = [...new Set(o.queries.map((q) => String(q || "").trim()).filter((q) => q.length >= 1 && q.length <= 30))].slice(0, 3);
  return { queries, near: o.near !== false, explain: String(o.explain || "").slice(0, 80) };
}

/** Workers AI 에 검색어로 바꿔 달라고 함 → {queries, near, explain} 또는 {error} */
export async function askPlan(q, ai) {
  if (!ai) return { error: "no_ai" };
  const out = await ai.run(AI_MODEL, {
    messages: [{ role: "system", content: SYSTEM }, { role: "user", content: q }],
    response_format: { type: "json_schema", json_schema: SCHEMA },
    max_tokens: 200,
  });
  const plan = parsePlan(out?.response);
  if (!plan) return { error: "ai_shape" };
  // 작은 모델이 가끔 영어 검색어를 지어 붙임 ("When in Seoul"): 한글이 없는 말은 사용자가 쓴 말에 든 것만
  const hangul = /[가-힣]/.test(q);
  plan.queries = plan.queries.filter((s) => !hangul || /[가-힣]/.test(s) || q.toLowerCase().includes(s.toLowerCase()));
  return plan;
}

// AI 없이 찾을 때 빼는 꾸밈말·군말 (낱말 통째로)
const FILLER = /^(조용한|조용하고|맛있는|맛집|분위기|좋은|괜찮은|예쁜|이쁜|싼|저렴한|가성비|넓은|깨끗한|유명한|인기|있는|되는|하는|갈|만한|곳|데|좀|추천|찾아|찾아줘|알려줘|어디|어디야|근처|근처에|주변|주변에|가까운|가까이|내|여기|지금|요즘|24시|24시간|밤늦게|혼자|같이)$/;

/** AI 없이: 꾸밈말을 뺀 나머지 말 하나 (예: "조용한 카페 추천" → "카페", "전주역 근처 약국" → "전주역 약국") */
export function ruleQueries(q) {
  const words = q.replace(/[?!.,~]/g, " ").split(/\s+/).map((w) => w.trim()).filter(Boolean);
  const keep = words.filter((w) => !FILLER.test(w));
  const s = (keep.length ? keep : words).join(" ").slice(0, 30);
  return s ? [s] : [];
}

const dist = (a, b) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
};

/**
 * 검색어 하나로 찾기. 근처면 내 둘레 3km, 없으면 10km 안에서 (브이월드는 위치와 상관없이 전국에서 찾음).
 * 근처가 아니고 "전주역 약국"처럼 낱말이 둘 이상이면 앞말(전주역)을 먼저 찾아 그 둘레 2km 에서 끝말(약국)을 찾고, 없으면 통째로 전국에서
 */
export async function findOne(s, near, here, searchPlace) {
  const byDist = (list, at) => [...list].sort((a, b) => dist(at, a) - dist(at, b));
  if (near && here) {
    for (const r of [3, 10]) {
      const l = await searchPlace(s, here.lng, here.lat, r);
      if (l.length) return byDist(l, here);
    }
    return [];
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const anchor = (await searchPlace(words.slice(0, -1).join(" ")))[0];
    const l = anchor ? await searchPlace(words[words.length - 1], anchor.lng, anchor.lat, 2) : [];
    if (l.length) return byDist(l, anchor);
  }
  return searchPlace(s, here?.lng, here?.lat);
}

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
 * GET /w/ai/place?q=문장&x=경도&y=위도 → {places, queries, explain, ai} (places 는 /w/pub/place 와 같은 모양, ai: AI 로 찾았는지).
 * [searchPlace](q, x, y) 는 공공 장소 검색 결과 places 를 돌려줌 (index.js 가 handlePub 으로 이어 줌)
 */
export async function handleAiPlace(url, env, ctx, searchPlace, { now = Date.now() } = {}) {
  const headers = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };
  const reply = (obj, status = 200, maxAge = 0) => new Response(JSON.stringify(obj), { status, headers: { ...headers, "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store" } });
  const q = (url.searchParams.get("q") || "").trim().slice(0, MAX_Q);
  if (!q) return reply({ error: "no_query" }, 400);
  // 옛 앱이 정확한 자리를 보내도 약 1km 로 뭉뚱그려 씀 (2026-12-22)
  const num = (k) => { const v = parseFloat(url.searchParams.get(k)); return Number.isFinite(v) ? +v.toFixed(2) : null; };
  const x = num("x"), y = num("y");
  // 같은 말·같은 동네(약 1km)면 하루 저장한 것을 씀 (AI 로 찾은 것만 저장)
  const cell = x != null && y != null ? `${x.toFixed(2)},${y.toFixed(2)}` : "-";
  const cacheKey = new Request(`https://cache.tagohub/ai/place/v4?q=${encodeURIComponent(q.toLowerCase())}&c=${cell}`);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const hit = cache && (await cache.match(cacheKey));
  if (hit) return new Response(hit.body, { headers: { ...headers, "Cache-Control": "public, max-age=3600" } });
  const day = new Date(now).toISOString().slice(0, 10);
  const limit = +env.AI_PER_DAY > 0 ? +env.AI_PER_DAY : AI_PER_DAY;
  let plan = { error: "no_ai" };
  if (env.AI) {
    const used = await bumpDay(env.DB, day).catch(() => 0);
    plan = used > limit ? { error: "daily_limit" } : await askPlan(q, env.AI).catch(() => ({ error: "ai_fail" }));
  }
  const ai = !plan.error;
  // AI 가 못 하면 꾸밈말을 뺀 말로 그냥 찾음 (가까운 순)
  if (!ai) plan = { queries: ruleQueries(q), near: true, explain: "" };
  const here = x != null && y != null ? { lat: y, lng: x } : null;
  const lists = await Promise.all(plan.queries.map((s) => findOne(s, plan.near, here, searchPlace).catch(() => [])));
  const out = { places: mergePlaces(lists, plan.near, here), queries: plan.queries, explain: plan.explain, ai, near: !!plan.near };
  const res = reply(out, 200, ai ? 3600 : 0);
  if (cache && ai && out.places.length) ctx?.waitUntil?.(cache.put(cacheKey, new Response(JSON.stringify(out), { headers: { ...headers, "Cache-Control": "public, max-age=86400" } })));
  return res;
}
