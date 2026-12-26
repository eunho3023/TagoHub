"""고속버스 실시간 위치 이름 → 좌표 표 (app/src/main/assets/coach_places.tsv, 웹은 data/files 로 그대로).

국토교통부 고속버스도착정보(ExpBusArrInfo)는 버스가 지금 있는 곳을 좌표 없이 이름으로만 준다("정안IC", "둔내IC1교", "신갈JC남측").
이름을 대 보니 표준노드링크의 노드 이름(MOCT_NODE.NODE_NAME)이다 (2026-12-26 확인). 고속국도에 닿은 노드만 뽑는다.

  python pipeline/build_coach_places.py --nodelink <NODELINKDATA.zip>

줄: 이름<TAB>위도,경도;위도,경도;…   (이름은 key() 로 다듬은 것. 같은 이름 노드가 MERGE_M 안에 있으면 가운데 한 점, 먼 곳에 또 있으면 따로)
다듬는 법은 앱 data/CoachPos.kt · 웹 site/js/coachpos.js 의 placeKey 와 같아야 한다.
"""
import argparse
import collections
import math
import os
import pathlib
import re
import struct
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402

OUT = pathlib.Path(__file__).resolve().parent.parent / "app/src/main/assets/coach_places.tsv"
MERGE_M = 1500
MIN_NAMES = 5000


def key(name):
    """ "신갈JC남측" → "신갈JC", "낙동Jct"·"낙동분기점" → "낙동JC" """
    t = re.sub(r"\s+", "", re.sub(r"\(.*?\)", "", name or ""))
    t = re.sub(r"(?i)jct|분기점", "JC", t).replace("나들목", "IC")
    return re.sub(r"(?<=.)[동서남북]측$", "", t)


def dist(a, b):
    return math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def merge(points, most=MERGE_M):
    """가까운 점끼리 묶어 가운데 자리로"""
    groups = []
    for p in sorted(points):
        g = next((g for g in groups if dist(g[0], p) <= most), None)
        if g:
            g.append(p)
        else:
            groups.append([p])
    return [(sum(p[0] for p in g) / len(g), sum(p[1] for p in g) / len(g)) for g in groups]


def table(names, on_highway):
    """names: [(노드 번호, 이름, 위도, 경도)], on_highway: 고속국도에 닿은 노드 번호들 → 줄들"""
    by = collections.defaultdict(list)
    for i, name, la, ln in names:
        k = key(name)
        if i in on_highway and len(k) >= 2 and not k.isdigit():
            by[k].append((la, ln))
    return [k + "\t" + ";".join(f"{la:.4f},{ln:.4f}" for la, ln in merge(v)) for k, v in sorted(by.items())]


def read(zpath):
    with zipfile.ZipFile(zpath) as z:
        db = z.read("MOCT_LINK.dbf")
        n, h, r = struct.unpack("<IHH", db[4:12])
        f = ic._dbf_fields(db, h)

        def g(s, k, enc="ascii"):
            return db[s + f[k][0]:s + f[k][0] + f[k][1]].decode(enc, "replace").strip()

        hw = set()
        for k in range(n):
            s = h + k * r
            if g(s, "ROAD_RANK") == "101" and g(s, "ROAD_USE") != "1":
                hw |= {g(s, "F_NODE"), g(s, "T_NODE")}
        db, shp, shx = z.read("MOCT_NODE.dbf"), z.read("MOCT_NODE.shp"), z.read("MOCT_NODE.shx")
        n, h, r = struct.unpack("<IHH", db[4:12])
        f = ic._dbf_fields(db, h)
        out = []
        for k in range(n):
            s = h + k * r
            i = g(s, "NODE_ID")
            if i in hw:
                pos = struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8
                out.append((i, g(s, "NODE_NAME", "cp949"), *ic.grs80_to_wgs84(*struct.unpack("<2d", shp[pos + 4:pos + 20]))))
    return out, hw


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args()
    lines = table(*read(a.nodelink))
    if len(lines) < MIN_NAMES:
        sys.exit(f"이름이 {len(lines)}개뿐이라 저장하지 않음")
    pathlib.Path(a.out).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"고속도로 지점 이름 {len(lines)}개 → {a.out}")


if __name__ == "__main__":
    main()
