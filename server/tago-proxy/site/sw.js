// 타볼까 서비스 워커: 화면 파일을 이 기기에 저장해 두고 바로 씀 (2026-12-10 "느리게 열린다" 사용자 보고).
// - a/* (내용 해시가 붙은 자바스크립트·CSS, deploy.ps1 → tools/hash_assets.py)·vendor/* (Leaflet): 저장본 먼저. 이름이 바뀌어야 내용이 바뀌므로 안전
// - 첫 화면(HTML): 서버 먼저, 2.5초 안에 답이 없거나 인터넷이 끊기면 저장본 → 배포하면 다음에 열 때 바로 새 판, 느린 곳에서도 열림
// - 그 밖(/w/ 실시간 정보, data/ 자료 조각)은 건드리지 않음: 실시간 정보는 저장본을 보여 주면 안 되고, 자료 조각은 화면이 따로 저장함(core.js)
// v2 (2026-12-10): 배포가 퍼지는 사이 받은 HTML(없는 파일 대신 온 첫 화면)을 a/*.js 로 저장해 화면이 멈춘 일이 있어 버전을 올려 지움
const SHELL = "tabolkka-shell-v2";
const ASSETS = "tabolkka-assets-v2";
const KEEP = new Set([SHELL, ASSETS]);
const MAX_ASSETS = 300;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (!KEEP.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

/** 파일 이름에 맞는 내용인지 (없는 파일이면 서버가 200 으로 첫 화면 HTML 을 줌: 그건 저장하지도 쓰지도 않음) */
function rightType(url, res) {
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html")) return false;
  if (/\.m?js$/.test(url.pathname)) return ct.includes("javascript");
  if (/\.css$/.test(url.pathname)) return ct.includes("css");
  return true;
}

/** 저장본 먼저, 없으면 받아서 저장 (예전 해시 파일이 쌓이면 오래된 것부터 지움). 내용이 맞지 않으면 한 번 더 받아 봄 */
async function assetFirst(req) {
  const c = await caches.open(ASSETS), url = new URL(req.url);
  const hit = await c.match(req);
  if (hit && rightType(url, hit)) return hit;
  if (hit) await c.delete(req);
  let res = await fetch(req);
  if (res.ok && !rightType(url, res)) {
    await new Promise((r) => setTimeout(r, 800));
    res = await fetch(req, { cache: "reload" });
  }
  if (res.ok && res.type === "basic" && rightType(url, res)) {
    await c.put(req, res.clone());
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await c.delete(k);
  }
  return res;
}

/** 서버 먼저 (2.5초), 안 되면 저장본 */
async function pageNetworkFirst(req) {
  const c = await caches.open(SHELL);
  const url = new URL(req.url);
  const key = url.origin + url.pathname;   // ?lat= 같은 것은 빼고 저장
  const net = fetch(req).then(async (res) => {
    if (res.ok && res.type === "basic") await c.put(key, res.clone());
    return res;
  });
  const timeout = new Promise((r) => setTimeout(r, 2500, null));
  try {
    const res = await Promise.race([net, timeout]);
    if (res) return res;
  } catch (e) { /* 인터넷 끊김 → 저장본 */ }
  const saved = await c.match(key);
  return saved || net;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/a/") || url.pathname.startsWith("/vendor/")) { e.respondWith(assetFirst(req)); return; }
  if (req.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html")) e.respondWith(pageNetworkFirst(req));
});
