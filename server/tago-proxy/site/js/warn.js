// 기상특보 (기상청 기상특보 조회서비스 getPwnStatus, 공공데이터포털 /w/dg/…, 서버 5분 저장).
// 특보는 "o 대설경보 : 강원도(삼척산지, 고성산지), 경상북도(봉화산지)" 같은 글로만 오고 구역 경계 모양은 없어서,
// 시·도와 바다 구역(서해중부·남해동부 …)마다 대표 자리 하나에 모아 지도 점으로 보여 줌 (topis.js "기상특보" 레이어).
// 화면 코드 없음 (테스트가 바로 불러옴)

/** 구역 [열쇠, 이름, 위도, 경도, 이름 규칙]. 바다는 "바다·해상"이 들어간 것만, 순서대로 처음 맞는 것 */
const SEA = [
  ["sea-wc", "서해중부 바다", 36.75, 125.55, /^서해중부/], ["sea-ws", "서해남부 바다", 35.1, 125.35, /^서해남부/],
  ["sea-sw", "남해서부 바다", 34.05, 126.05, /^남해서부/], ["sea-se", "남해동부 바다", 34.55, 128.65, /^남해동부/],
  ["sea-ec", "동해중부 바다", 37.95, 129.55, /^동해중부/], ["sea-es", "동해남부 바다", 36.3, 129.75, /^동해남부/],
  ["sea-jj", "제주도 바다", 32.95, 126.45, /^제주도/],
];
/** "동해전해상" 처럼 바다 전체를 말하면 그 바다의 구역 모두 */
const SEA_ALL = { 서해: ["sea-wc", "sea-ws"], 남해: ["sea-sw", "sea-se"], 동해: ["sea-ec", "sea-es"] };
const LAND = [
  ["seoul", "서울", 37.56, 126.98, /^서울/], ["incheon", "인천", 37.46, 126.7, /^인천/], ["w5", "서해5도", 37.85, 124.85, /^서해5도/],
  ["gyeonggi", "경기도", 37.42, 127.35, /^경기/], ["gangwon", "강원도", 37.75, 128.3, /^강원/],
  ["chungbuk", "충청북도", 36.8, 127.7, /^충청북도|^충북/], ["chungnam", "충청남도", 36.55, 126.85, /^충청남도|^충남/],
  ["daejeon", "대전", 36.35, 127.38, /^대전/], ["sejong", "세종", 36.48, 127.29, /^세종/],
  ["jeonbuk", "전북", 35.72, 127.15, /^전북|^전라북도/], ["jeonnam", "전남·광주", 34.9, 126.9, /^전남|^전라남도|^광주/],
  ["gyeongbuk", "경상북도", 36.35, 128.75, /^경상북도|^경북/], ["gyeongnam", "경상남도", 35.35, 128.25, /^경상남도|^경남/],
  ["daegu", "대구", 35.87, 128.6, /^대구/], ["ulsan", "울산", 35.54, 129.31, /^울산/], ["busan", "부산", 35.18, 129.07, /^부산/],
  ["jeju", "제주도", 33.38, 126.55, /^제주/], ["ulleung", "울릉도·독도", 37.5, 130.87, /^울릉도/],
];
const ZONES = new Map([...SEA, ...LAND].map(([key, name, lat, lng]) => [key, { key, name, lat, lng }]));

/** 구역 이름 하나("남해동부앞바다", "강원도") → 열쇠 목록 (모르면 빈 목록) */
export function zoneKeys(name) {
  const n = String(name || "").replace(/\s+/g, "");
  if (/바다|해상/.test(n)) {
    const all = /^(서해|남해|동해)전해상/.exec(n);
    if (all) return SEA_ALL[all[1]];
    const z = SEA.find((s) => s[4].test(n));
    return z ? [z[0]] : [];
  }
  const z = LAND.find((s) => s[4].test(n));
  return z ? [z[0]] : [];
}

/** "강원도(삼척산지, 고성산지), 울릉도.독도" → [["강원도", "삼척산지, 고성산지"], ["울릉도.독도", ""]] (괄호 밖 쉼표로만 나눔) */
export function splitAreas(s) {
  const out = [];
  let depth = 0, cur = "";
  for (const ch of String(s || "")) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^([^(]+)\((.*)\)$/.exec(x);
    return m ? [m[1].trim(), m[2].trim()] : [x, ""];
  });
}

/** "202612092200" → "12-09 22:00" */
const when = (t) => { const m = /^\d{4}(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(t || "")); return m ? `${m[1]}-${m[2]} ${m[3]}:${m[4]}` : null; };

/**
 * getPwnStatus 응답 글 → {at, zones:[{key, name, lat, lng, level, now:[{kind, sub}], pre:[{kind, when, sub}]}], unknown:[구역 이름]}.
 * level: 2 경보, 1 주의보, 0 예비특보만. 특보가 없는 구역은 뺌. 못 읽으면 null
 */
export function parseWarn(text) {
  let item;
  try {
    const root = JSON.parse(text)?.response;
    const it = root?.body?.items?.item;
    item = Array.isArray(it) ? it[0] : it;
  } catch { return null; }
  if (!item || typeof item !== "object") return null;
  const zones = new Map(), unknown = new Set();
  const zone = (k) => { if (!zones.has(k)) zones.set(k, { ...ZONES.get(k), level: 0, now: [], pre: [] }); return zones.get(k); };
  // 같은 구역·같은 종류(·같은 때)는 한 줄로: 세부 구역을 쉼표로 이음
  const add = (list, row, same) => { const o = list.find(same); if (!o) list.push(row); else if (row.sub && !o.sub.split(", ").includes(row.sub)) o.sub = o.sub ? o.sub + ", " + row.sub : row.sub; };
  const place = (areas, fn) => {
    for (const [name, sub] of splitAreas(areas)) {
      const keys = zoneKeys(name);
      if (!keys.length) unknown.add(name);
      for (const k of keys) fn(zone(k), sub || (keys.length > 1 || /바다|해상/.test(name) ? name : ""));
    }
  };
  // 지금 발효: "o 대설경보 : 강원도(…), …"
  for (const line of String(item.t6 || "").split(/\r?\n/)) {
    const m = /^\s*o\s*([^:]+?)\s*:\s*(.+)$/.exec(line);
    if (!m) continue;
    const kind = m[1].replace(/\s+/g, "");
    const lv = /경보$/.test(kind) ? 2 : 1;
    place(m[2], (z, sub) => { add(z.now, { kind, sub }, (x) => x.kind === kind); z.level = Math.max(z.level, lv); });
  }
  // 예비특보: "(1) 대설 예비특보" 다음 "o 12월 09일 밤(18시~24시) : 경상북도(봉화산지)"
  let pre = null;
  for (const line of String(item.t7 || "").split(/\r?\n/)) {
    const h = /^\s*\(\d+\)\s*(.+?)\s*$/.exec(line);
    if (h) { pre = h[1].replace(/\s+/g, " "); continue; }
    const m = /^\s*o\s*(.+?)\s+:\s*(.+)$/.exec(line);
    if (!m || !pre) continue;
    const kind = pre, at = m[1].trim();
    place(m[2], (z, sub) => add(z.pre, { kind, when: at, sub }, (x) => x.kind === kind && x.when === at));
  }
  return { at: when(item.tmFc), zones: [...zones.values()], unknown: [...unknown] };
}

/** 지도 점 색: 경보 빨강, 주의보 주황, 예비특보만 회색 */
export const warnColor = (level) => (level >= 2 ? "#dc2626" : level === 1 ? "#f59e0b" : "#64748b");

/** 카드 줄: [제목, 줄…] */
export function warnLines(z, at) {
  const now = z.now.map((x) => x.kind + (x.sub ? ` · ${x.sub}` : ""));
  const pre = z.pre.map((x) => `예비 ${x.kind.replace(/\s*예비특보$/, "")} · ${x.when}${x.sub ? " · " + x.sub : ""}`);
  return [`${z.name} 기상특보`, ...(now.length ? now : ["지금 발효 중인 특보 없음"]), ...pre, at ? at + " 발표" : null].filter(Boolean);
}
