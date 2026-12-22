// 주소(IP)마다 분당 요청 한도를 메모리로 (Cloudflare Rate Limiting 바인딩 WEB_LIMIT 과 같은 꼴: limit({key}) → {success}).
// 타볼까(Cloudflare Pages)는 그 바인딩을 쓸 수 없어서, 코드엔 한도가 있는데 실제로는 한 번도 막지 않았음 (2026-12-21 진단).
// 서버 인스턴스(isolate)마다 따로 셈. 모든 인스턴스를 합친 한도는 globallimit.js 가 이것 위에 더함

/** 화면 자료 한도 (분당). wrangler.toml 의 WEB_LIMIT 과 같은 값 */
export const BASE_LIMIT = 3000;
export function memLimiter({ limit = BASE_LIMIT, periodMs = 60_000, maxKeys = 20_000, now = () => Date.now() } = {}) {
  let start = now();
  let counts = new Map();
  return {
    async limit({ key }) {
      const t = now();
      if (t - start >= periodMs || counts.size > maxKeys) { start = t; counts = new Map(); }
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      return { success: n <= limit };
    },
  };
}

/**
 * 할 일마다 분당 한도 (열쇠 앞머리로 가름, 2026-12-22). 화면 자료는 한 번에 수십 개씩 물어 [limit] 이 커야 하지만,
 * AI 검색(하루 300번을 모두가 나눠 씀)·글 보내기는 사람이 1분에 몇 번 못 하므로 훨씬 작게.
 * app: 앱 토큰으로 공공데이터를 그대로 부르는 길 (토큰이 새어 나가도 우리 하루 한도를 한 곳에서 다 쓰지 못하게)
 */
export const KIND_LIMITS = { "ai:": 10, "report:": 10, "timefix:": 20, "notice:": 30, "edit:": 120, "log:": 300, "app:": 1000 };
/** 먼저 할 일마다 한도를 보고, 통과하면 [base] 한도도 봄 */
export function kindLimiter(base, limits = KIND_LIMITS, opts = {}) {
  const by = Object.entries(limits).map(([k, limit]) => [k, memLimiter({ ...opts, limit })]);
  return {
    async limit({ key }) {
      const own = by.find(([k]) => String(key).startsWith(k));
      if (own && !(await own[1].limit({ key })).success) return { success: false };
      return base.limit({ key });
    },
  };
}

/** wrangler.deploy.toml 의 WEB_LIMIT 과 같은 값 (분당 3000번) */
export const MEM_LIMIT = kindLimiter(memLimiter());
