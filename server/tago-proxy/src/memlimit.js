// 주소(IP)마다 분당 요청 한도를 메모리로 (Cloudflare Rate Limiting 바인딩 WEB_LIMIT 과 같은 꼴: limit({key}) → {success}).
// 타볼까(Cloudflare Pages)는 그 바인딩을 쓸 수 없어서, 코드엔 한도가 있는데 실제로는 한 번도 막지 않았음 (2026-12-21 진단).
// 서버 인스턴스(isolate)마다 따로 세서 정확하진 않지만, 한 곳에서 몰아치는 자동 호출은 막음

export function memLimiter({ limit = 3000, periodMs = 60_000, maxKeys = 20_000, now = () => Date.now() } = {}) {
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

/** wrangler.deploy.toml 의 WEB_LIMIT 과 같은 값 (분당 3000번) */
export const MEM_LIMIT = memLimiter();
