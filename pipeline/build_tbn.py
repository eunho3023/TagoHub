"""TBN 교통방송 주파수 자료 (웹 site/js/tbndata.js, 앱 data/TbnData.kt) 만들기.

자료:
- 방송국 13곳의 대표 주파수: TBN 누리집 첫 화면 지역 목록 (www.tbn.or.kr, 2026-12-18 확인)
- 지역별 중계 주파수: 공공데이터포털 "한국방송통신전파진흥원_지역별 라디오 주파수 정보" (15168214, CSV, 2026-09-28)
  의 방송국명 "교통방송" 줄 (지역명·주파수·경도·위도)

손보는 것:
- 95.1MHz 는 서울·경기 TBS(서울시) 라서 뺌 (TBN 경인은 100.5)
- CSV 가 예전 값인 곳(그 뒤 새로 연 방송국): 울산(94.9 → 104.1), 청주·청원·증평(102.9 → 충북 103.3),
  창원(94.9 → 경남 95.5)은 이름으로 정해 새 방송국 대표 주파수로 (OVERRIDE). 제주는 CSV 에 없어 제주시·서귀포 자리를, 울산은 시내 자리를 더 넣음
- 중계 주파수(어느 대표 주파수와도 다른 것: 93.5·100.1·103.7·105.5 강릉 등)는 가장 가까운 대표 주파수 줄의 방송국으로

쓰기: python pipeline/build_tbn.py <CSV 경로>
"""
import csv
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# 이름, 대표 주파수(MHz), TBN 누리집 area_code, 지역 가운데쯤(위도, 경도: 어느 방송국 줄인지 가리는 데만 씀)
STATIONS = [
    ("경인", 100.5, 6, 37.45, 126.80),
    ("부산", 94.9, 2, 35.18, 129.05),
    ("대구", 103.9, 4, 35.87, 128.60),
    ("전남광주", 97.3, 3, 35.00, 126.90),
    ("대전", 102.9, 5, 36.35, 127.38),
    ("울산", 104.1, 9, 35.54, 129.31),
    ("강원", 105.9, 7, 37.60, 128.30),
    ("충북", 103.3, 13, 36.75, 127.60),
    ("충남", 103.9, 14, 36.55, 126.80),
    ("전북", 102.5, 8, 35.72, 127.10),
    ("경북", 103.5, 11, 36.35, 128.75),
    ("경남", 95.5, 10, 35.30, 128.40),
    ("제주", 105.5, 12, 33.40, 126.55),
]
TBS = 95.1
FAR_KM = 150  # 대표 주파수가 같아도 이보다 먼 방송국이면 중계 주파수로 봄 (강릉 105.5 ≠ 제주)
OVERRIDE = {"울산광역시": "울산", "창원시": "경남", "청주시 상당구": "충북", "청주시 흥덕구": "충북", "청원군": "충북", "증평군": "충북"}
# 중계 주파수인데 가장 가까운 대표 줄이 다른 방송국인 곳 (음성 93.5 는 충주와 같은 충북 중계, 가까운 진천은 대전 102.9)
RELAY_LABEL = {"음성군": "충북"}
# CSV 에 없는 곳: 제주, 울산 시내 (CSV 울산 자리는 남쪽 울주라 시내가 경주 103.5 쪽으로 잡혔음)
EXTRA = [("제주시", 33.4996, 126.5312, "제주"), ("서귀포시", 33.2541, 126.5600, "제주"), ("울산 시내", 35.5384, 129.3114, "울산")]


def km(a, b, c, d):
    x = (d - b) * math.cos(math.radians((a + c) / 2)) * 111.32
    y = (c - a) * 110.57
    return math.hypot(x, y)


def build(rows):
    names = [s[0] for s in STATIONS]
    main = {s[0]: s[1] for s in STATIONS}
    pts = []
    for r in rows:
        if r["방송국명"] != "교통방송":
            continue
        f = round(int(r["주파수"]) / 1e6, 1)
        if f == TBS:
            continue
        lat, lng = float(r["위도(CDN)"]), float(r["경도(CDN)"])
        pts.append({"place": r["지역명"], "lat": lat, "lng": lng, "f": f, "st": None})
    # 1) 대표 주파수 줄: 같은 대표 주파수 방송국 중 가까운 곳 (FAR_KM 안)
    for p in pts:
        cands = [s for s in STATIONS if s[1] == p["f"] and km(p["lat"], p["lng"], s[3], s[4]) <= FAR_KM]
        if cands:
            p["st"] = min(cands, key=lambda s: km(p["lat"], p["lng"], s[3], s[4]))[0]
    # 2) 그 뒤 새로 연 방송국 (울산·충북·경남): 정해 둔 곳만 새 대표 주파수로
    for p in pts:
        if p["st"] is not None and p["place"] in OVERRIDE:
            p["st"] = OVERRIDE[p["place"]]
            p["f"] = main[p["st"]]
    # 3) 중계 주파수: 가장 가까운 대표 주파수 줄의 방송국
    known = [p for p in pts if p["st"] is not None]
    for p in pts:
        if p["st"] is None:
            p["st"] = RELAY_LABEL.get(p["place"]) or min(known, key=lambda q: km(p["lat"], p["lng"], q["lat"], q["lng"]))["st"]
    for place, lat, lng, st in EXTRA:
        pts.append({"place": place, "lat": lat, "lng": lng, "f": main[st], "st": st})
    seen, out = set(), []
    for p in pts:
        k = (round(p["lat"], 3), round(p["lng"], 3), p["f"])
        if k in seen:
            continue
        seen.add(k)
        out.append((round(p["lat"], 4), round(p["lng"], 4), p["f"], names.index(p["st"]), p["place"]))
    return out


def write(out):
    st_js = ",\n  ".join(f'["{n}", {f}, {a}]' for n, f, a, _, _ in STATIONS)
    pt_js = ",\n  ".join(f"[{a}, {b}, {f}, {i}]" for a, b, f, i, _ in out)
    head = "// 파이프라인 pipeline/build_tbn.py 가 만듦 (손으로 고치지 않음). TBN 누리집 대표 주파수 + 공공데이터포털 지역별 라디오 주파수(15168214)\n"
    js = head + f"/** 방송국: [이름, 대표 주파수 MHz, TBN 누리집 area_code] */\nexport const TBN_STATIONS = [\n  {st_js},\n];\n" \
        + f"/** 주파수 자리: [위도, 경도, 주파수 MHz, 방송국 번호] */\nexport const TBN_POINTS = [\n  {pt_js},\n];\n"
    with open(os.path.join(ROOT, "server/tago-proxy/site/js/tbndata.js"), "w", encoding="utf-8", newline="\n") as f:
        f.write(js)
    st_kt = ",\r\n        ".join(f'Station("{n}", {f}, {a})' for n, f, a, _, _ in STATIONS)
    pt_kt = ",\r\n        ".join(f"Point({a}, {b}, {f}, {i})" for a, b, f, i, _ in out)
    kt = ("package com.eunho.tagohub.data\r\n\r\n"
          + head.replace("\n", "\r\n")
          + "object TbnData {\r\n"
          + "    data class Station(val name: String, val mhz: Double, val areaCode: Int)\r\n"
          + "    data class Point(val lat: Double, val lng: Double, val mhz: Double, val station: Int)\r\n\r\n"
          + f"    val stations = listOf(\r\n        {st_kt},\r\n    )\r\n\r\n"
          + f"    val points = listOf(\r\n        {pt_kt},\r\n    )\r\n}}\r\n")
    with open(os.path.join(ROOT, "app/src/main/java/com/eunho/tagohub/data/TbnData.kt"), "w", encoding="utf-8", newline="") as f:
        f.write(kt)


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    out = build(rows)
    write(out)
    names = [s[0] for s in STATIONS]
    for a, b, fr, i, place in out:
        print(f"{place}\t{fr}\t{names[i]}")
    print(len(out), "곳")
