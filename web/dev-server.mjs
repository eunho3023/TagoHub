/* TagoHub 편집기용 간이 서버 (Node 만 있으면 실행, 파이썬 불필요)
   - web/static 의 편집기 화면을 서빙한다
   - 노선·정류장은 앱과 같은 bus_stops.db 에서 읽는다 (공공 API 호출 없음)

   실행: node web/dev-server.mjs  →  http://127.0.0.1:8000/layout.html
*/
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATIC = path.join(HERE, 'static');
const DB_PATH = [
  path.join(HERE, '..', 'app', 'src', 'main', 'assets', 'bus_stops.db'),
  path.join(HERE, 'data', 'bus_stops.db'),
].find((p) => existsSync(p));

let db = null;
function getDb() {
  if (!db) db = new DatabaseSync(DB_PATH, { readOnly: true });
  return db;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
  res.end(data);
}

/** 노선 번호로 찾기. city 는 지역 이름 조각(예: 서울)이며 비어 있으면 전국 */
function routesByNo(no, city) {
  if (!DB_PATH) throw new Error('bus_stops.db 를 찾지 못했습니다.');
  const rows = getDb().prepare(`
    SELECT r.id, r.no, r.city, c.name AS cityName, r.start_name, r.end_name, r.realtime
    FROM routes r LEFT JOIN cities c ON c.code = r.city
    WHERE r.no = ? AND (? = '' OR c.name LIKE '%' || ? || '%' OR r.city = ?)
    ORDER BY r.id
    LIMIT 30
  `).all(no, city, city, city);
  return rows.map((r) => ({
    routeId: String(r.id),
    routeNo: String(r.no),
    city: r.cityName || r.city,
    start: r.start_name,
    end: r.end_name,
  }));
}

function routeById(id) {
  if (!DB_PATH) throw new Error('bus_stops.db 를 찾지 못했습니다.');
  const d = getDb();
  const r = d.prepare(`
    SELECT r.id, r.no, r.city, c.name AS cityName, r.start_name, r.end_name
    FROM routes r LEFT JOIN cities c ON c.code = r.city
    WHERE r.id = ?
  `).get(id);
  if (!r) return null;
  const stops = d.prepare(`
    SELECT rs.seq, rs.stop_id,
           COALESCE(NULLIF(rs.name, ''), s.name) AS name,
           COALESCE(rs.lat, s.lat) AS lat,
           COALESCE(rs.lng, s.lng) AS lng
    FROM route_stops rs LEFT JOIN stops s ON s.id = rs.stop_id
    WHERE rs.route_id = ? ORDER BY rs.seq
  `).all(id);
  return {
    info: {
      routeNo: String(r.no), start: r.start_name, end: r.end_name,
      city: r.cityName || r.city,
    },
    stops: stops.map((s) => ({
      id: String(s.stop_id || ''), name: s.name, ord: Number(s.seq),
      lat: s.lat, lng: s.lng,
    })),
    buses: [],
    at: Math.floor(Date.now() / 1000),
  };
}

async function handleApi(url, res) {
  const g = (name, fallback = '') => url.searchParams.get(name) || fallback;
  try {
    if (url.pathname === '/api/config') {
      return sendJson(res, 200, { tago: false, kakao: false, seoul: false, kakaoJs: '', db: !!DB_PATH });
    }
    if (url.pathname === '/api/bus/routes') {
      const no = g('no').trim();
      if (!no) return sendJson(res, 400, { error: '노선 번호를 넣으세요.' });
      return sendJson(res, 200, { routes: routesByNo(no, g('city').trim()) });
    }
    if (url.pathname === '/api/bus/route') {
      const id = g('route').trim();
      if (!id) return sendJson(res, 400, { error: '노선 id 가 필요합니다.' });
      const found = routeById(id);
      if (!found) return sendJson(res, 404, { error: '그 노선을 찾지 못했습니다.' });
      return sendJson(res, 200, found);
    }
    return sendJson(res, 404, { error: '없는 주소입니다.' });
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
}

async function handleStatic(url, res) {
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  const full = path.resolve(STATIC, rel);
  if (!full.startsWith(STATIC + path.sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const info = await stat(full);
    if (!info.isFile()) throw new Error('not a file');
    const data = await readFile(full);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('찾을 수 없습니다.');
  }
}

const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > -1 ? process.argv[portArg + 1] : process.env.PORT || 8000);

createServer((req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (url.pathname.startsWith('/api/')) handleApi(url, res);
  else handleStatic(url, res);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`TagoHub 편집기 서버  http://127.0.0.1:${PORT}`);
  console.log(`  배치도 편집기  http://127.0.0.1:${PORT}/layout.html`);
  console.log(`  노선 선형 편집기  http://127.0.0.1:${PORT}/editor.html`);
  console.log(DB_PATH ? `  DB  ${DB_PATH}` : '  DB 없음 — app/src/main/assets/bus_stops.db 를 확인하세요');
});
