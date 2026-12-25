"""새로 개통했는데 브이월드 배경 지도 그림에 아직 없는 길 → server/tago-proxy/site/new_roads.json

2026-12-25 사용자 "어제 광주강진고속도로가 개통했는데 우리한테는 안 떠". 브이월드 그림은 몇 달 뒤에야 바뀌어서,
국토교통부 표준노드링크(2026-12-17 판부터 있음)의 선을 웹(map.js)과 앱(VWorldCanvas)이 배경 지도 바로 위에 직접 그림.
브이월드 그림에 그 길이 나오면 ROADS 에서 빼고 다시 만들면 됨 (웹·앱이 같은 파일을 받아 앱을 새로 낼 필요 없음).

  python pipeline/build_new_roads.py --nodelink <NODELINKDATA.zip>

{"roads": [{"name", "no", ("kind": 103 이면 국도), ("open": 여는 때), "main": [폴리라인…], "ramp": [폴리라인…], "ic": [[이름, 위도, 경도]…]}]}
"""
import argparse
import json
import os
import struct
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
import car_tolls  # noqa: E402
from build_car_tiles import read_links  # noqa: E402
from build_ex_links import through  # noqa: E402
from build_walk_tiles import simplify  # noqa: E402
from build_web_data import encode_polyline  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server", "tago-proxy", "site", "new_roads.json")
# 지도에 그릴 길. pick = [(도로 이름 또는 None, 노선 번호, 고친 날, 상자 (남, 서, 북, 동) 또는 None)] 에 맞는 링크를 모음 (고친 날 = 노드링크 UPDATEDATE).
# kind 101 고속국도 · 103 일반국도(색이 옅음). open = 여는 때 (서버 src/soon.js 가 그 전에는 빼고 줌).
# ic = {노드 이름 앞부분: 지도에 쓸 이름}. 강진광주 나들목 이름은 노드링크가 공사 때 이름이라 국토교통부 개통 발표(2026-12-22)의 것으로.
# 강진광주 말고는 2026-12-25 전국 점검에서 찾음: 2026년에 고친 큰길 링크 자리를 브이월드 그림과 하나씩 맞대 보니 빈 땅이었던 곳
ROADS = [
    {"name": "강진광주고속도로", "no": "255", "pick": [("강진광주고속도로", "255", None, None)], "ic": {
        "강진JC": "강진JC", "동영암IC": "영암IC", "월출산하이패스IC": "월출산하이패스IC", "금정IC": "북영암IC",
        "남나주IC": "봉황·남나주IC", "동나주IC": "동나주IC", "대촌IC": "대촌IC", "벽진IC": "남광주IC"}},
    # 2026-12-02 개통. 합천호~합천 나들목 15.7km 는 2027년에 열어 노드링크에도 없음
    {"name": "함양울산고속도로", "no": "14", "pick": [("함양울산고속도로", "14", "20261201", None), ("통영대전고속도로", "35", "20261201", (35.58, 127.76, 35.61, 127.78)),
        ("광주대구고속도로", "12", "20261201", (35.59, 127.86, 35.61, 127.89)), ("중부내륙고속도로", "45", "20261201", (35.455, 128.495, 35.475, 128.52))],
     "ic": {"북함양JC": "북함양JC", "거창JC": "거창JC", "신원IC": "신원IC", "합천호IC": "합천호IC", "합천호TG": "합천호IC", "합천IC2교": "합천IC", "의령IC": "의령IC", "창녕JC": "창녕JC"}},
    {"name": "아산청주고속도로", "no": "32", "open": "2026-12-31T10:00:00+09:00", "pick": [("아산청주고속도로", "32", "20261217", (36.823, 126.900, 36.8650, 126.9709)),
        ("익산평택고속도로", "17", "20261217", (36.858, 126.905, 36.8670, 126.9215))], "ic": {"아산JC": "인주JC"}},
    # 2025-12-23 개통
    {"name": "세종포천고속도로 남용인IC", "no": "", "pick": [("세종포천고속도로", "29", "20260914", (37.14, 127.27, 37.16, 127.30))], "ic": {}},
    # 충청내륙고속화도로 음성~충주 (2025-09·11)
    {"name": "국도 36호선 음성~충주", "no": "36", "kind": 103, "pick": [("충청대로", "36", "20260716", (36.905, 127.69, 36.976, 127.85))], "ic": {}},
    # 김해 무계~삼계 국도대체우회도로 (2025-12-29)
    {"name": "국도 58호선 김해", "no": "58", "kind": 103, "pick": [("-", "58", "20261111", None), ("웅장로", "58", "20261111", (35.17, 128.825, 35.19, 128.84))], "ic": {}},
    {"name": "국도 1호선 논산~계룡", "no": "1", "kind": 103, "pick": [("-", "1", "20260716", (36.21, 127.21, 36.27, 127.28))], "ic": {}},
    # 안동~영덕 도로 개량 (2025-12-31)
    {"name": "국도 34호선 안동~영덕", "no": "34", "kind": 103, "pick": [("경동로", "34", "20260812", (36.42, 129.14, 36.50, 129.31)), ("-", "34", "20260812", (36.53, 128.80, 36.545, 128.82))], "ic": {}},
    {"name": "국도 20호선 산청", "no": "20", "kind": 103, "pick": [("-", "20", "20260113", (35.26, 127.92, 35.28, 127.95))], "ic": {}},
    {"name": "국도 3호선 연천", "no": "3", "kind": 103, "pick": [("-", "3", "20260914", (38.15, 127.07, 38.21, 127.12)), ("도신로", "3", "20260914", (38.18, 127.09, 38.186, 127.098))], "ic": {}},
    # 지방도 (번호 표지 모양이 국도와 달라 no 는 비움)
    {"name": "지방도 57호선 용인 원삼", "no": "", "kind": 103, "pick": [("보개원삼로", "57", "20260812", (37.140, 127.300, 37.165, 127.325))], "ic": {}},
    {"name": "지방도 903호선 거창·성주", "no": "", "kind": 103, "pick": [("-", "903", "20261111", (35.845, 128.050, 35.875, 128.090))], "ic": {}},
    {"name": "지방도 60호선 김해", "no": "", "kind": 103, "pick": [("-", "60", "20261111", (35.300, 128.930, 35.320, 128.955))], "ic": {}},
    {"name": "지방도 463호선 철원", "no": "", "kind": 103, "pick": [("동주로", "463", "20260914", (38.185, 127.255, 38.202, 127.290))], "ic": {}},
    {"name": "지방도 55호선 나주", "no": "", "kind": 103, "pick": [("남화로", "55", "20260914", (35.040, 126.850, 35.065, 126.915))], "ic": {}},
]


def read_attrs(zpath):
    """링크 → (도로 이름, 노선 번호, 고친 날)"""
    with zipfile.ZipFile(zpath) as z:
        dbf = z.read("MOCT_LINK.dbf")
    n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
    f = ic._dbf_fields(dbf, hlen)

    def col(s, name):
        o, ln = f[name]
        return dbf[s + o:s + o + ln].decode("cp949", "replace").strip()
    return {col(s, "LINK_ID"): (col(s, "ROAD_NAME"), col(s, "ROAD_NO"), col(s, "UPDATEDATE")) for s in range(hlen, hlen + n * rlen, rlen)}


def picked(links, attrs, pick):
    """pick 에 맞는 링크. 상자가 있으면 양 끝이 모두 안에 있는 것만"""
    out = {}
    for lid, v in links.items():
        name, no, day = attrs.get(lid, ("", "", ""))
        for pn, pno, pday, box in pick:
            if name != pn or no != pno or (pday and day != pday):
                continue
            if box and not all(box[0] <= la <= box[2] and box[1] <= ln <= box[3] for la, ln in (ic.grs80_to_wgs84(v[6][i], v[7][i]) for i in (0, -1))):
                continue
            out[lid] = v
    return out


def chains(rows):
    """[(시작 노드, 끝 노드, 점들)] → 이어지는 것끼리 붙인 점 목록 (갈라지거나 모이는 곳에서 끊음)"""
    nxt, prv = {}, {}
    for i, (a, b, _) in enumerate(rows):
        nxt.setdefault(a, []).append(i)
        prv.setdefault(b, []).append(i)
    one = lambda n: len(nxt.get(n, ())) == 1 and len(prv.get(n, ())) == 1  # noqa: E731
    out, used = [], set()
    for i in [k for k, r in enumerate(rows) if not one(r[0])] + list(range(len(rows))):
        if i in used:
            continue
        pts = []
        while i not in used:
            used.add(i)
            pts += rows[i][2][1 if pts else 0:]
            if not one(rows[i][1]):
                break
            i = nxt[rows[i][1]][0]
        out.append(pts)
    return out


def build(links, node_names, attrs, roads=ROADS):
    out = []
    fast = through(links)
    for road in roads:
        name, no, ics = road["name"], road["no"], road["ic"]
        mine = picked(links, attrs, road["pick"])
        if not mine:
            sys.exit(f"{name}: 표준노드링크에 없음")

        def lines(keys):
            res = []
            for pts in chains([(mine[k][0], mine[k][1], list(zip(mine[k][6], mine[k][7]))) for k in keys]):
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                res.append(encode_polyline([ic.grs80_to_wgs84(xs[i], ys[i]) for i in simplify(xs, ys, 2.5)], 5))
            return res
        at = {}
        for v in mine.values():
            for n, i in ((v[0], 0), (v[1], -1)):
                head = node_names.get(n, "").split("(")[0]
                if head in ics:
                    at.setdefault(ics[head], {})[n] = (v[6][i], v[7][i])
        marks = []
        for label, ns in at.items():
            la, ln = ic.grs80_to_wgs84(sum(p[0] for p in ns.values()) / len(ns), sum(p[1] for p in ns.values()) / len(ns))
            marks.append([label, round(la, 5), round(ln, 5)])
        main = [k for k, v in mine.items() if not v[4] or k in fast]
        extra = {k: road[k] for k in ("kind", "open") if k in road}
        out.append({"name": name, "no": no, **extra, "main": lines(main), "ramp": lines([k for k in mine if k not in set(main)]), "ic": sorted(marks, key=lambda m: m[1])})
    return {"roads": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    links, _ = read_links(a.nodelink)
    data = build(links, car_tolls.read_node_names(a.nodelink), read_attrs(a.nodelink))
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    for r in data["roads"]:
        print(f"{r['name']}: 본선 {len(r['main'])}줄 · 연결로 {len(r['ramp'])}줄 · 나들목 {[m[0] for m in r['ic']]} ({os.path.getsize(a.out) // 1024}KB)")


if __name__ == "__main__":
    main()
