// 분당 요청 한도를 모든 서버가 함께 셈 (2026-12-22). memlimit.js 는 서버 인스턴스마다 따로 세서, 여러 인스턴스로 나뉘면 한도의 몇 배까지 지나갔음.
// 요청마다 저장소(D1)에 쓰면 무료 한도(하루 10만 번 쓰기)를 넘으므로:
// - 한도가 작은 일(AI 검색·제보 등)은 할 때마다 저장소에서 셈
// - 화면 자료처럼 한도가 큰 것은 한 인스턴스에서 [chunk] 번 모일 때마다 한 번에 더함 → 보통 사람은 저장소를 아예 안 씀
// 저장소가 안 되면 예전처럼 인스턴스 안에서만 셈. 주소(IP)는 해시로만 저장하고 몇 분 뒤 지움
import { MEM_LIMIT, KIND_LIMITS, BASE_LIMIT } from "./memlimit.js";

const PERIOD_MS = 60_000;
/** 한 인스턴스가 하루에 저장소에 쓰는 최대 횟수 (마구 불러도 무료 한도를 다 쓰지 못하게) */
const DAY_WRITES = 5000;

export const limitOf = (key) => Object.entries(KIND_LIMITS).find(([k]) => key.startsWith(k))?.[1] ?? BASE_LIMIT;
/** 몇 번 모아서 저장소에 더할지 */
export const chunkOf = (limit) => (limit <= 120 ? 1 : Math.round(limit / 12));

const made = new WeakSet();

export function globalLimiter({ mem = MEM_LIMIT, now = () => Date.now(), dayWrites = DAY_WRITES } = {}) {
  let win = -1, counts = new Map(), blocked = new Set(), day = -1, writes = 0;
  return (db) => ({
    async limit({ key }) {
      key = String(key);
      const local = await mem.limit({ key });
      if (!local.success || !db) return local;
      const t = now(), w = Math.floor(t / PERIOD_MS), d = Math.floor(t / 86400_000);
      if (w !== win) { win = w; counts = new Map(); blocked = new Set(); }
      if (d !== day) { day = d; writes = 0; }
      if (blocked.has(key)) return { success: false };
      const max = limitOf(key), chunk = chunkOf(max), n = (counts.get(key) || 0) + 1;
      if (n < chunk) { counts.set(key, n); return local; }
      counts.set(key, 0);
      if (writes >= dayWrites) return local;
      writes++;
      try {
        if (!made.has(db.__raw || db)) {
          await db.prepare("CREATE TABLE IF NOT EXISTS rate_hits (key TEXT PRIMARY KEY, win INTEGER NOT NULL, n INTEGER NOT NULL) WITHOUT ROWID").run();
          made.add(db.__raw || db);
        }
        const id = await hash(key);
        const row = await db.prepare("INSERT INTO rate_hits (key, win, n) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN win = excluded.win THEN n + excluded.n ELSE excluded.n END, win = excluded.win RETURNING n")
          .bind(id, w, n).first();
        if (row && row.n > max) { if (w === win) blocked.add(key); return { success: false }; }
      } catch (e) { /* 저장소가 막히면 인스턴스 안 한도만 */ }
      return local;
    },
  });
}

async function hash(key) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("tabolkka-rate:" + key));
  return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** 지난 기록 지우기 (예약 작업에서) */
export async function cleanHits(db, t = Date.now()) {
  try { await db.prepare("DELETE FROM rate_hits WHERE win < ?").bind(Math.floor(t / PERIOD_MS) - 5).run(); } catch (e) { /* 아직 표가 없음 */ }
}

export const GLOBAL_LIMIT = globalLimiter();
