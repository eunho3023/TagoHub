"""새로 개통했는데 브이월드 배경 지도 그림에 아직 없는 길 → server/tago-proxy/site/new_roads.json

2026-12-25 사용자 "어제 광주강진고속도로가 개통했는데 우리한테는 안 떠". 브이월드 그림은 몇 달 뒤에야 바뀌어서,
국토교통부 표준노드링크(2026-12-17 판부터 있음)의 선을 웹(map.js)과 앱(VWorldCanvas)이 배경 지도 바로 위에 직접 그림.
브이월드 그림에 그 길이 나오면 ROADS 에서 빼고 다시 만들면 됨 (웹·앱이 같은 파일을 받아 앱을 새로 낼 필요 없음).

  python pipeline/build_new_roads.py --nodelink <NODELINKDATA.zip>

{"roads": [{"name", "no", "main": [폴리라인…], "ramp": [폴리라인…], "ic": [[이름, 위도, 경도]…]}]}
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
import car_tolls  # noqa: E402
from build_car_tiles import read_links  # noqa: E402
from build_ex_links import through  # noqa: E402
from build_walk_tiles import simplify  # noqa: E402
from build_web_data import encode_polyline  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server", "tago-proxy", "site", "new_roads.json")
# 도로 이름: (노선 번호, {노드 이름 앞부분: 지도에 쓸 이름}). 나들목 이름은 노드링크가 공사 때 이름이라 국토교통부 개통 발표(2026-12-22)의 것으로
ROADS = {
    "강진광주고속도로": ("255", {
        "강진JC": "강진JC", "동영암IC": "영암IC", "월출산하이패스IC": "월출산하이패스IC", "금정IC": "북영암IC",
        "남나주IC": "봉황·남나주IC", "동나주IC": "동나주IC", "대촌IC": "대촌IC", "벽진IC": "남광주IC"}),
}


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


def build(links, node_names, roads=ROADS):
    out = []
    fast = through(links)
    for name, (no, ics) in roads.items():
        mine = {k: v for k, v in links.items() if v[5] == name}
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
        out.append({"name": name, "no": no, "main": lines(main), "ramp": lines([k for k in mine if k not in set(main)]), "ic": sorted(marks, key=lambda m: m[1])})
    return {"roads": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    links, _ = read_links(a.nodelink)
    data = build(links, car_tolls.read_node_names(a.nodelink))
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    for r in data["roads"]:
        print(f"{r['name']}: 본선 {len(r['main'])}줄 · 연결로 {len(r['ramp'])}줄 · 나들목 {[m[0] for m in r['ic']]} ({os.path.getsize(a.out) // 1024}KB)")


if __name__ == "__main__":
    main()
