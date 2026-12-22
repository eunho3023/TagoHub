// D1 읽은 줄 수를 직접 셈 (2026-12-02). D1 은 질의마다 meta.rows_read 를 주니, 서버가 D1 에 묻는 길을 감싸 더해 두고
// 1분에 한 번(또는 5만 줄 넘게 쌓이면) poll_meta 의 "d1read:날짜(UTC)" 에 더함 → /w/health 의 "서버 저장소 오늘 읽기".
// D1 하루 무료 한도(읽기 500만 줄)는 UTC 0시(한국 오전 9시)에 풀림. 2026-12-02 아침 한도를 넘어 D1 이 막혔는데 미리 알 길이 없었음.
// Cloudflare 사용량 API(토큰에 Account Analytics 권한 필요) 없이 셈. first() 는 D1 이 meta 를 안 줘서 all() 로 물어 첫 줄을 줌

let pending = 0, lastFlush = 0, ready = false;
export const D1_DAILY_READS = 5_000_000;

// 쓴 줄 수도 셈 (2026-12-23). 하루 무료 한도 10만 줄을 넘기자 중계 주소가 안 적혀, 켜져 있는 중계를 9시간 동안 못 썼음
// (버스 위치를 한 번 볼 때마다 운행 기록·노선 모양·관심도가 20~40줄). 부가 기록은 WRITE_ROOM 까지만 쓰고 나머지는 중계·로그인·연동 몫으로 남김
export const D1_DAILY_WRITES = 100_000, WRITE_ROOM = 60_000;
let wPending = 0, wDay = "", wTotal = 0;
export const writeKey = (now = Date.now()) => "d1write:" + new Date(now).toISOString().slice(0, 10);
/** 운행 기록·노선 모양처럼 없어도 되는 기록을 더 써도 되는지 (다른 서버가 쓴 것은 1분마다 셈을 더할 때 앎) */
export function roomToWrite(now = Date.now()) { return (wDay === writeKey(now) ? wTotal : 0) + wPending < WRITE_ROOM; }

/** 오늘(UTC) 열쇠 */
export const readKey = (now = Date.now()) => "d1read:" + new Date(now).toISOString().slice(0, 10);

function add(meta) {
  const n = meta && Number(meta.rows_read);
  if (n > 0) pending += n;
  const w = meta && Number(meta.rows_written);
  if (w > 0) wPending += w;
}

function wrapStmt(s) {
  return {
    __inner: s,
    bind: (...a) => wrapStmt(s.bind(...a)),
    async first(col) {
      if (typeof s.all !== "function") return s.first(col);
      const r = await s.all();
      if (!r || !r.meta) return s.first(col);   // 진짜 D1 이 아니면(시험 흉내) 원래대로
      add(r.meta);
      const row = (r.results || [])[0];
      if (row === undefined) return null;
      return col ? (row[col] ?? null) : row;
    },
    async all() { const r = await s.all(); add(r && r.meta); return r; },
    async run() { const r = await s.run(); add(r && r.meta); return r; },
    raw: (...a) => s.raw(...a),
  };
}

/** env.DB 를 감싼 것 (읽은 줄 수를 셈). 이미 감쌌거나 없으면 그대로 */
export function countingDb(db) {
  if (!db || db.__counted) return db;
  return {
    __counted: true,
    __raw: db,
    prepare: (sql) => wrapStmt(db.prepare(sql)),
    async batch(list) {
      const r = await db.batch(list.map((x) => (x && x.__inner) || x));
      for (const x of r || []) add(x && x.meta);
      return r;
    },
    exec: (...a) => db.exec(...a),
  };
}

/** 쌓인 줄 수를 D1 에 더함 (1분에 한 번 또는 5만 줄 넘으면). 실패해도 조용히 */
export async function flushReads(db, now = Date.now()) {
  if (!db || (pending < 1 && wPending < 1)) return 0;
  if (now - lastFlush < 60000 && pending < 50000 && wPending < 2000) return 0;
  const n = pending, w = wPending + 2;   // 세는 줄 두 개도 쓰기
  pending = 0; wPending = 0;
  lastFlush = now;
  const raw = db.__raw || db;
  try {
    if (!ready) {
      await raw.prepare("CREATE TABLE IF NOT EXISTS poll_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID").run();
      ready = true;
    }
    await raw.prepare("INSERT INTO poll_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = v + excluded.v").bind(readKey(now), n).run();
    const key = writeKey(now);
    const row = await raw.prepare("INSERT INTO poll_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = v + excluded.v RETURNING v").bind(key, w).first();
    wDay = key; wTotal = Number(row && row.v) || w;
    return n;
  } catch (e) {
    // 이미 한도를 넘겨 막혔으면 오늘은 부가 기록을 쓰지 않음
    if (/daily row write limit/i.test(String(e && e.message))) { wDay = writeKey(now); wTotal = D1_DAILY_WRITES; }
    return 0;
  }
}

/** 시험용 */
export function _resetCount() { pending = 0; lastFlush = 0; ready = false; wPending = 0; wDay = ""; wTotal = 0; }
export const _pending = () => pending;
