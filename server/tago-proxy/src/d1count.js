// D1 읽은 줄 수를 직접 셈 (2026-12-02). D1 은 질의마다 meta.rows_read 를 주니, 서버가 D1 에 묻는 길을 감싸 더해 두고
// 1분에 한 번(또는 5만 줄 넘게 쌓이면) poll_meta 의 "d1read:날짜(UTC)" 에 더함 → /w/health 의 "서버 저장소 오늘 읽기".
// D1 하루 무료 한도(읽기 500만 줄)는 UTC 0시(한국 오전 9시)에 풀림. 2026-12-02 아침 한도를 넘어 D1 이 막혔는데 미리 알 길이 없었음.
// Cloudflare 사용량 API(토큰에 Account Analytics 권한 필요) 없이 셈. first() 는 D1 이 meta 를 안 줘서 all() 로 물어 첫 줄을 줌

let pending = 0, lastFlush = 0, ready = false;
export const D1_DAILY_READS = 5_000_000;

/** 오늘(UTC) 열쇠 */
export const readKey = (now = Date.now()) => "d1read:" + new Date(now).toISOString().slice(0, 10);

function add(meta) {
  const n = meta && Number(meta.rows_read);
  if (n > 0) pending += n;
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
  if (!db || pending < 1) return 0;
  if (now - lastFlush < 60000 && pending < 50000) return 0;
  const n = pending;
  pending = 0;
  lastFlush = now;
  const raw = db.__raw || db;
  try {
    if (!ready) {
      await raw.prepare("CREATE TABLE IF NOT EXISTS poll_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID").run();
      ready = true;
    }
    await raw.prepare("INSERT INTO poll_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = v + excluded.v").bind(readKey(now), n).run();
    return n;
  } catch (_) { return 0; }
}

/** 시험용 */
export function _resetCount() { pending = 0; lastFlush = 0; ready = false; }
export const _pending = () => pending;
