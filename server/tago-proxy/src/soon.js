// 곧 여는 길 (2026-12-25 전국 점검: 12-31 10시에 여는 인주~염치 고속도로로 벌써 안내하고 있었음).
// 여는 때(OPEN) 전에는 길찾기 도로망에서 그 길을 뺀 칸(data/car_before, pipeline/build_soon_tiles.py)을 주고 지도에도 안 그림.
// 때가 되면 저절로 바뀌므로 그날 배포하지 않아도 되고, 이미 깔린 앱에도 바로 적용됨. 지난 뒤에는 지워도 됨
export const OPEN = Date.parse("2026-12-31T10:00:00+09:00");
/** 그 길이 지나는 칸 (층/칸). pages/_routes.json 에도 같은 것이 있어야 서버를 거침 */
export const CELLS = ["0/73_253", "1/184_634", "2/736_2538", "2/736_2539", "2/737_2538"];
export const SOON_PATHS = ["/new_roads.json", ...CELLS.map((c) => `/data/car/${c}.bin`)];

const HEAD = { "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" };

/** 이 파일이 맡은 주소면 응답, 아니면 null */
export async function soonFile(url, env, now = Date.now()) {
  if (!SOON_PATHS.includes(url.pathname)) return null;
  const get = (p) => env.ASSETS.fetch(new Request("https://assets.local" + p));
  if (url.pathname === "/new_roads.json") {
    const r = await get(url.pathname);
    if (!r.ok) return r;
    const j = await r.json();
    const roads = (j.roads || []).filter((x) => !x.open || Date.parse(x.open) <= now);
    return new Response(JSON.stringify({ roads }), { headers: { ...HEAD, "Content-Type": "application/json; charset=utf-8" } });
  }
  let r = now < OPEN ? await get(url.pathname.replace("/data/car/", "/data/car_before/")) : null;
  if (!r || !r.ok) r = await get(url.pathname);
  return new Response(r.body, { status: r.status, headers: { ...HEAD, "Content-Type": "application/octet-stream" } });
}
