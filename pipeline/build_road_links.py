"""국도·지방도 소통 선 모양 (2026-12-21): 국가교통정보센터 소통(링크 번호마다 속도)을 그릴 일반국도·국가지원지방도·지방도 링크.

고속도로(build_ex_links.py)와 같은 방법이지만 링크가 9만 개 넘어 한 파일로는 너무 커서(7MB 남짓) 0.5도 칸으로 나눔.
국토교통부 표준노드링크에서 ROAD_RANK 103(일반국도)·105(국가지원지방도)·106(지방도) 본선 링크만 (연결로 뺌),
--its 로 국가교통정보센터 소통 전국 응답(trafficInfo JSON)을 주면 그 안에 속도가 있는 링크만 남김 (자료 없는 링크는 칠할 게 없음).

나오는 것 (--out 폴더):
  <tx>_<ty>.json  {"l": [[링크, 시작 노드, 끝 노드, 선(구글 폴리라인 1e-5)], …]}   tx = floor(경도 / 0.5), ty = floor(위도 / 0.5), 링크 가운데 점 기준
  index.json      {"T": 0.5, "tiles": ["253_70", …]}
  ids.tsv         칸마다 한 줄 "<칸>\t<링크>,<링크>,…" (국내 중계 relay.mjs 가 받아 소통 76MB 에서 이 링크만 칸별로 골라 줌)

  python pipeline/build_road_links.py --nodelink <NODELINKDATA.zip> --its <trafficInfo.json> --out pipeline/cache/road_links
"""
import argparse
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
from build_car_tiles import read_links  # noqa: E402
from build_walk_tiles import simplify  # noqa: E402
from build_web_data import encode_polyline  # noqa: E402

RANKS = {"103", "105", "106"}
SIMPLIFY_M = 10.0
TILE = 0.5


def tile_of(lat, lng):
    return f"{math.floor(lng / TILE)}_{math.floor(lat / TILE)}"


def build(links, keep_ids=None):
    """→ {칸: [[링크, 시작, 끝, 폴리라인], …]}"""
    tiles = {}
    for lid, (fn, tn, spd, rank, conn, name, xs, ys) in links.items():
        if rank not in RANKS or conn:
            continue
        if keep_ids is not None and lid not in keep_ids:
            continue
        keep = simplify(xs, ys, SIMPLIFY_M)
        pts = [ic.grs80_to_wgs84(xs[k], ys[k]) for k in keep]
        mid = pts[len(pts) // 2]
        tiles.setdefault(tile_of(mid[0], mid[1]), []).append([lid, fn, tn, encode_polyline(pts, 5)])
    for v in tiles.values():
        v.sort()
    return tiles


def its_ids(path):
    with open(path, encoding="utf-8") as f:
        j = json.load(f)
    items = j["body"]["items"] if isinstance(j, dict) and "body" in j else j
    return {str(it.get("linkId")) for it in items if it.get("linkId")}


def write(tiles, out):
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(out):
        if name.endswith(".json") or name == "ids.tsv":
            os.remove(os.path.join(out, name))
    keys = sorted(tiles)
    size = 0
    for k in keys:
        p = os.path.join(out, k + ".json")
        with open(p, "w", encoding="utf-8") as f:
            json.dump({"l": tiles[k]}, f, ensure_ascii=False, separators=(",", ":"))
        size += os.path.getsize(p)
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"T": TILE, "tiles": keys}, f, separators=(",", ":"))
    with open(os.path.join(out, "ids.tsv"), "w", encoding="utf-8", newline="\n") as f:
        for k in keys:
            f.write(k + "\t" + ",".join(l[0] for l in tiles[k]) + "\n")
    return size


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--its", help="국가교통정보센터 소통 전국 응답 (속도 있는 링크만 남김)")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    links, _ = read_links(a.nodelink)
    tiles = build(links, its_ids(a.its) if a.its else None)
    size = write(tiles, a.out)
    n = sum(len(v) for v in tiles.values())
    print(f"국도·지방도 링크 {n:,}개, 칸 {len(tiles)}개 → {a.out} ({size / 1e6:.1f}MB)")


if __name__ == "__main__":
    main()
