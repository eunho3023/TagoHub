"""전국졸음쉼터표준데이터에 없는 졸음쉼터(국도·복합쉼터) → pipeline/drowsy_extra.json

표준데이터(15028203)는 한국도로공사 고속도로 쉼터뿐이라 국도 쉼터가 하나도 없음 (2026-12-24 사용자: 전미졸음쉼터가 주소만 나옴).
환경부(한국환경공단) 전기자동차 충전소 정보(B552584/EvCharger)에서 이름이 "…졸음쉼터"·"…복합쉼터"인 충전소의 자리를 씀.
충전기가 없는 국도 쉼터는 여기에도 없음. 키는 local.properties 의 TAGO_SERVICE_KEY.

    python pipeline/build_drowsy_extra.py      그다음  node pipeline/build_amenities.mjs drowsy
"""
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
# 전남·광주는 통합 뒤 12 하나로 옴
ZONES = "11 26 27 28 30 31 36 41 43 44 47 48 50 51 52 12".split()
NAME = re.compile(r"졸음\s*쉼터|복합\s*쉼터")
SAME_M = 150


def meters(a, b):
    return math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def tidy(name):
    """ "대구시_외곽순환도로 칠곡졸음쉼터" → "칠곡졸음쉼터", 띄어쓰기는 표준데이터처럼 "칠곡 졸음쉼터" """
    s = re.sub(r"\s+", " ", str(name)).strip()
    s = re.sub(r"^[^_]*_\S*\s+", "", s)
    return re.sub(r"\s*(졸음)\s*쉼터\s*", r" \1쉼터", s).strip()


def way(name):
    m = re.search(r"(상행|하행|상|하|[가-힣]+방향)\)?$", name)
    return m.group(1)[0] if m and m.group(1)[0] in "상하" else (m.group(1) if m else "")


def merge(rows):
    """충전소 줄 [{statNm, addr, lat, lng, delYn}] → [[이름, 위도, 경도, "전기차 충전기", ""]] (같은 자리는 하나로)"""
    out = []
    for r in rows:
        name = str(r.get("statNm") or "")
        if not NAME.search(name) or r.get("delYn") == "Y":
            continue
        try:
            lat, lng = round(float(r["lat"]), 6), round(float(r["lng"]), 6)
        except (KeyError, TypeError, ValueError):
            continue
        if not (33 < lat < 39 and 124 < lng < 132):
            continue
        name = tidy(name)
        same = next((o for o in out if meters((lat, lng), (o[1], o[2])) <= SAME_M and (way(o[0]) == way(name) or not way(name) or not way(o[0]))), None)
        if same is None:
            out.append([name, lat, lng, "전기차 충전기", ""])   # 주소는 카드에 이미 있음
    return sorted(out, key=lambda o: (o[1], o[2]))


def main():
    key = next((l.split("=", 1)[1].strip() for l in open(os.path.join(HERE, "..", "local.properties"), encoding="utf-8") if l.startswith("TAGO_SERVICE_KEY=")), None)
    if not key:
        sys.exit("local.properties 에 TAGO_SERVICE_KEY 가 없음")
    key = urllib.parse.quote(urllib.parse.unquote(key), safe="")

    def page(zone, no):
        url = f"https://apis.data.go.kr/B552584/EvCharger/getChargerInfo?serviceKey={key}&numOfRows=9999&pageNo={no}&zcode={zone}&dataType=JSON"
        for _ in range(3):
            try:
                return json.loads(urllib.request.urlopen(url, timeout=60).read())
            except Exception:
                time.sleep(2)
        sys.exit(f"{zone} 지역 {no}쪽을 받지 못함 (있던 파일은 그대로 둠)")

    def zone(z):
        first = page(z, 1)
        rows = list((first.get("items") or {}).get("item") or [])
        for no in range(2, int(first.get("totalCount") or 0) // 9999 + 2):
            rows += (page(z, no).get("items") or {}).get("item") or []
        if not rows:
            sys.exit(f"{z} 지역이 비어 있음 (있던 파일은 그대로 둠)")
        return [r for r in rows if NAME.search(str(r.get("statNm") or ""))]

    with ThreadPoolExecutor(6) as ex:
        got = merge([r for rows in ex.map(zone, ZONES) for r in rows])
    got = got + [o for o in BY_HAND if all(o[0] != g[0] for g in got)]
    with open(os.path.join(HERE, "drowsy_extra.json"), "w", encoding="utf-8", newline="\n") as f:
        f.write("[\n" + ",\n".join(json.dumps(o, ensure_ascii=False) for o in got) + "\n]\n")
    print(f"쉼터 {len(got)}곳")


# 2026-12-24 개통한 강진광주선의 쉼터 (표준노드링크 2026-12-17 판의 노드 이름·자리. 작천 말고는 이름이 "졸음쉼터"뿐)
BY_HAND = [
    ["작천 졸음쉼터", 34.7221, 126.7544, "강진광주고속도로", ""],
    ["강진광주선 졸음쉼터(나주 봉황)", 34.95345, 126.76845, "강진광주고속도로", ""],
    ["강진광주선 졸음쉼터(나주 남평)", 35.05925, 126.82742, "강진광주고속도로", ""],
    # 2026-07-01 문을 연 서울 올림픽대로 쉼터 (송파구 풍납동 386)
    ["올림픽대로 졸음쉼터(김포 방향)", 37.530646, 127.109224, "올림픽대로 김포 방향", ""],
]


if __name__ == "__main__":
    main()
