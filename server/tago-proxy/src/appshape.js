// 앱이 쓰는 노선 모양: 웹(/w/shape)과 같은 선이 되게
// GET  /appshape/<노선 id>          (앱 토큰) → {poly} | 404
// PUT  /appshape/<노선 id> {poly}   (앱 토큰) → 예전 앱이 올리는 것. 저장하지 않음 (kept:false)

import { regionOfficial, OFFICIAL_FIRST, oldKakao } from "./shape.js";
// 앱이 올린 모양은 받지도 주지도 않음 (2026-12-08: 대부분 앱이 카카오 길찾기로 만든 것이었음. 만드는 코드는 2026-12-22 에 지움).
// 앱·웹은 자료 조각의 공공 자료 길(shapes/)과 버스가 실제로 지나간 자리로 만든 길을 씀

const HEAD = { "Content-Type": "application/json; charset=utf-8" };

export async function handleAppShape(request, url, env, fetcher = fetch) {
  const id = decodeURIComponent(url.pathname.slice("/appshape/".length));
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) return new Response("not allowed", { status: 404, headers: HEAD });
  if (!env.DB) return new Response("no db", { status: 503, headers: HEAD });
  if (request.method === "GET") {
    // 버스가 실제로 지나간 자리로 만든 모양(src/gps.js, shapes 표 sig 끝 ":g")이 있으면 그것을 먼저 → 앱·웹 모두 같은 실제 길
    const g = await env.DB.prepare("SELECT sig, poly FROM shapes WHERE route_id = ?").bind(id).first().catch(() => null);
    if (g && String(g.sig).endsWith(":g") && !oldKakao(g)) return new Response(JSON.stringify({ poly: g.poly, src: "gps" }), { headers: HEAD });
    // 서울·경기 노선은 공식 경로 (앱이 올린 모양보다 먼저: 서울 API 401 때 올라간 엉뚱한 모양을 덮음).
    // 공식 경로를 못 받아도 앱이 올린 모양은 주지 않음 → 앱이 스스로 공식 경로로 만듦
    if (OFFICIAL_FIRST.test(id)) {
      const official = await regionOfficial(env, id, fetcher).catch(() => null);
      return official ? new Response(JSON.stringify({ poly: official, src: "official" }), { headers: HEAD }) : new Response("none", { status: 404, headers: HEAD });
    }
    return new Response("none", { status: 404, headers: HEAD });
  }
  if (request.method !== "PUT" && request.method !== "POST") return new Response("GET, PUT only", { status: 405, headers: HEAD });
  // 서울·경기 노선은 공식 경로가 있어 앱 모양을 받지 않음 (한 번 잘못 올라가면 모두에게 퍼졌음)
  if (OFFICIAL_FIRST.test(id)) return new Response(JSON.stringify({ ok: true, kept: false, why: "official" }), { headers: HEAD });
  return new Response(JSON.stringify({ ok: true, kept: false, why: "off" }), { headers: HEAD });
}
