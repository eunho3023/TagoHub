"""고속도로 소통 선 모양 (2026-12-18): 국가교통정보센터 소통(링크 번호마다 속도)을 그릴 고속국도 링크 모양.

국토교통부 표준노드링크에서 고속국도·도시고속도로(ROAD_RANK 101·102) 본선 링크만 골라 (나들목 연결로는 뺌: 짧고 느려서 주황 점이 어지러움)
{"l": [[링크 번호, 시작 노드, 끝 노드, 선(구글 폴리라인 1e-5)], …]} 로 씀 (웹 exflow.js 가 링크 번호로 속도를 붙여 칠함).
링크는 한 방향씩이라 상·하행이 따로 있음 → 웹이 진행 방향 오른쪽으로 조금 비켜 그림.

  python pipeline/build_ex_links.py --nodelink <NODELINKDATA.zip> --out pipeline/cache/ex_links.json
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
from build_car_tiles import read_links  # noqa: E402
from build_walk_tiles import simplify  # noqa: E402
from build_web_data import encode_polyline  # noqa: E402

RANKS = {"101", "102"}
SIMPLIFY_M = 8.0


def build(links):
    out = []
    for lid, (fn, tn, spd, rank, conn, name, xs, ys) in links.items():
        if rank not in RANKS or conn:
            continue
        keep = simplify(xs, ys, SIMPLIFY_M)
        pts = [ic.grs80_to_wgs84(xs[k], ys[k]) for k in keep]
        out.append([lid, fn, tn, encode_polyline(pts, 5)])
    out.sort()
    return {"l": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    links, _ = read_links(a.nodelink)
    data = build(links)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"고속도로 링크 {len(data['l']):,}개 → {a.out} ({os.path.getsize(a.out) / 1e6:.1f}MB)")


if __name__ == "__main__":
    main()
