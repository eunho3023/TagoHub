// 찾는 말이 없을 때 비슷한 이름 추천: 영어 자판으로 친 한글("rkdska" → "강남"), 한두 글자 틀린 이름("강남억" → "강남역").
// 앱 data/Suggest.kt 와 같은 규칙. 모두 기기 안에서 (검색어를 보내지 않음)

const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONG = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
const SPLIT = { ㅘ: "ㅗㅏ", ㅙ: "ㅗㅐ", ㅚ: "ㅗㅣ", ㅝ: "ㅜㅓ", ㅞ: "ㅜㅔ", ㅟ: "ㅜㅣ", ㅢ: "ㅡㅣ", ㄳ: "ㄱㅅ", ㄵ: "ㄴㅈ", ㄶ: "ㄴㅎ", ㄺ: "ㄹㄱ", ㄻ: "ㄹㅁ", ㄼ: "ㄹㅂ", ㄽ: "ㄹㅅ", ㄾ: "ㄹㅌ", ㄿ: "ㄹㅍ", ㅀ: "ㄹㅎ", ㅄ: "ㅂㅅ" };
const JOIN = Object.fromEntries(Object.entries(SPLIT).map(([k, v]) => [v, k]));
const KEYS = "rRseEfaqQtTdwWczxvgkoiOjpuPhynbml", LETTERS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎㅏㅐㅑㅒㅓㅔㅕㅖㅗㅛㅜㅠㅡㅣ";
const KEY = new Map([...KEYS].map((k, i) => [k, LETTERS[i]]));

/** 영어 자판으로 친 글자를 한글로. 두 글자 넘게 모두 온전한 한글 글자가 될 때만 (영어 이름은 그대로 두게 null) */
export function toKorean(query) {
  const q = String(query || "").trim();
  if (!/^[A-Za-z ]{4,}$/.test(q)) return null;
  const caps = q === q.toUpperCase();   // 대문자 잠금이면 쌍자음이 아님
  const words = (caps ? q.toLowerCase() : q).split(/ +/).map((w) => {
    const js = [...w].map((c) => KEY.get(c) || KEY.get(c.toLowerCase()));
    let out = "", i = 0;
    while (i < js.length) {
      const c = CHO.indexOf(js[i]);
      if (c < 0 || !js[i + 1] || !JUNG.includes(js[i + 1])) return null;
      let v = js[i + 1];
      i += 2;
      if (js[i] && JUNG.includes(js[i]) && JOIN[v + js[i]]) v = JOIN[v + js[i++]];
      let t = "";
      const free = (k) => js[k] && !JUNG.includes(js[k]) && !(js[k + 1] && JUNG.includes(js[k + 1]));   // 다음 글자의 첫소리가 아님
      if (free(i) && JONG.includes(js[i])) {
        t = js[i++];
        if (free(i) && JOIN[t + js[i]]) t = JOIN[t + js[i++]];
      }
      out += String.fromCharCode(0xac00 + (c * 21 + JUNG.indexOf(v)) * 28 + (t ? JONG.indexOf(t) : 0));
    }
    return out;
  });
  return words.some((w) => !w) || words.join("").length < 2 ? null : words.join(" ");
}

/** 낱자로 풀기 (빈칸 빼고, 겹모음·겹받침도 하나씩): 한 글자를 잘못 치면 낱자 하나만 다름 */
export function jamo(s) {
  let out = "";
  for (const ch of String(s || "").replace(/\s/g, "").toLowerCase()) {
    const n = ch.charCodeAt(0) - 0xac00;
    if (n < 0 || n >= 11172) { out += SPLIT[ch] || ch; continue; }
    const v = JUNG[Math.floor((n % 588) / 28)], t = n % 28 ? JONG[n % 28] : "";
    out += CHO[Math.floor(n / 588)] + (SPLIT[v] || v) + (SPLIT[t] || t);
  }
  return out;
}

/** a 를 b 로 (또는 b 의 앞부분으로, prefix) 바꾸는 데 고칠 낱자 수. max 를 넘으면 max + 1 */
export function distance(a, b, max, prefix = false) {
  if (a.length - b.length > max || (!prefix && b.length - a.length > max)) return max + 1;
  const n = Math.min(b.length, a.length + max);
  let row = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let low = i;
    for (let j = 1; j <= n; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (next[j] < low) low = next[j];
    }
    if (low > max) return max + 1;
    row = next;
  }
  return Math.min(max + 1, prefix ? Math.min(...row) : row[n]);
}

/**
 * 비슷한 이름을 권할 만큼 결과가 시원찮은지: 역·정류장·노선(others)이 없고 장소도 세 곳 이하인데 이름이 꼭 맞는 곳이 없음.
 * "전주욕"(전주역)에 「전주욕실타일」 하나가 잡혀 추천이 안 나오던 것 (2026-12-24, 앱 Suggest.weak 와 같음)
 */
export function weak(query, places, others = 0) {
  const q = String(query || "").replace(/\s/g, "").toLowerCase();
  return !others && places.length <= 3 && !places.some((n) => String(n).replace(/\s/g, "").toLowerCase() === q);
}
/** 아무것도 못 찾았을 때 (앱 Suggest.TIP 과 같은 말) */
export const TIP = "이름을 짧게 줄이거나, 정류장 번호·버스 번호·도로명 주소로도 찾아보세요.";

/** 이름들 중 검색어와 비슷한 것 (많아야 n개): 낱자 5개까지는 하나, 더 길면 둘까지 틀린 것. 이미 든 이름(부분 일치)은 뺌 */
export function similar(query, names, n = 4) {
  const q = jamo(query);
  if (q.length < 4) return [];
  const max = q.length <= 5 ? 1 : 2, plain = String(query).replace(/\s/g, "").toLowerCase(), seen = new Set(), out = [];
  for (const name of names) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const bare = name.replace(/\s/g, "").toLowerCase();
    if (bare.includes(plain)) continue;
    const j = jamo(name), whole = distance(q, j, max), d = whole <= max ? whole : distance(q, j, max, true) + 0.5;   // 통째로 비슷한 것 먼저, 그다음 앞부분이 비슷한 긴 이름
    if (d < max + 1) out.push({ name, d });
  }
  return out.sort((a, b) => a.d - b.d || a.name.length - b.name.length || (a.name < b.name ? -1 : 1)).slice(0, n).map((x) => x.name);
}
