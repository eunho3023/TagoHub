// 서울교통공사 공식 시각표에서 온 지하철 시간표 (data/files/subway_official.tsv). 줄 모양은 앱 subway_schedule.tsv 의 T 줄과 같음:
//   T 역id 요일(01 평일·02 토·03 휴일) 방향(U·D) 종착역(id~이름|…) 출발(36진수 분 + 종착역 글자, 대문자 = 종착만)

/** 글 → Map("역id|요일|방향" → [{min, end, arrivalOnly}]) */
export function parseOfficial(text) {
  const out = new Map();
  for (const l of String(text || "").split("\n")) {
    const f = l.replace(/\r$/, "").split("\t");
    if (f[0] !== "T" || f.length < 6) continue;
    const ends = f[4].split("|").map((x) => x.slice(x.indexOf("~") + 1));
    out.set(`${f[1]}|${f[2]}|${f[3]}`, f[5].split(" ").filter((e) => e.length > 1).map((e) => {
      const c = e[e.length - 1], low = c.toLowerCase();
      return { min: parseInt(e.slice(0, -1), 36), end: ends[low.charCodeAt(0) - 97] || "", arrivalOnly: c !== low };
    }));
  }
  return out;
}
