"""고속도로 소통 선 모양 (2026-12-18): 국가교통정보센터 소통(링크 번호마다 속도)을 그릴 고속국도 링크 모양.

국토교통부 표준노드링크에서 고속국도·도시고속도로(ROAD_RANK 101·102) 본선 링크만 골라 (나들목 연결로는 뺌: 짧고 느려서 주황 점이 어지러움)
{"l": [[링크 번호, 시작 노드, 끝 노드, 선(구글 폴리라인 1e-5)], …]} 로 씀 (웹 exflow.js 가 링크 번호로 속도를 붙여 칠함).
링크는 한 방향씩이라 상·하행이 따로 있음 → 웹이 진행 방향 오른쪽으로 조금 비켜 그림.

국가교통정보센터는 고속도로 본선 길이의 42% 남짓만 속도를 줌 (2026-12-21 전국 점검: 경부 33%, 서해안 21%) →
링크마다 같은 방향으로 달리는 가장 가까운 한국도로공사 검지기(VDS, ex_vds.json)를 다섯째 값으로 붙여, 국가교통정보센터 자료가 없으면
웹이 그 검지기의 실시간 소통 등급으로 칠함. 검지기 번호 일곱째 글자 E 는 번호가 커지는 쪽(종점 방향), S 는 반대.

  python pipeline/build_ex_links.py --nodelink <NODELINKDATA.zip> [--vds pipeline/ex_vds.json] --out pipeline/cache/ex_links.json
"""
import argparse
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
from build_car_tiles import read_links  # noqa: E402
from build_web_data import encode_polyline  # noqa: E402
from lane_side import LaneSide, read_lanes  # noqa: E402

RANKS = {"101", "102"}
# 링크 가운데에서 이 거리 안, 진행 방향이 이만큼 맞는(코사인) 검지기만
VDS_NEAR_M = 1500.0
VDS_COS = 0.5
VDS_GAP_M = 6000.0
THROUGH_KMH = 90


def _xy(lat, lng, lat0=36.5):
    return (lng * 111320.0 * math.cos(math.radians(lat0)), lat * 110540.0)


def vds_heading(vds):
    """검지기 → (x, y, 진행 방향 단위 벡터). 같은 줄(번호 끝 다섯 자리 앞까지)에서 번호 순 앞뒤 검지기로 방향을 잼, S 는 뒤집음"""
    by = {}
    for k in sorted(vds):
        by.setdefault(k[:-5], []).append(k)
    out = {}
    for ids in by.values():
        xy = [_xy(*vds[k]) for k in ids]
        for i, k in enumerate(ids):
            a = xy[i - 1] if i > 0 and math.dist(xy[i - 1], xy[i]) <= VDS_GAP_M else xy[i]
            b = xy[i + 1] if i + 1 < len(ids) and math.dist(xy[i], xy[i + 1]) <= VDS_GAP_M else xy[i]
            dx, dy = b[0] - a[0], b[1] - a[1]
            n = math.hypot(dx, dy)
            if n < 1:
                continue
            sgn = -1 if len(k) > 6 and k[6] == "S" else 1
            out[k] = (xy[i][0], xy[i][1], sgn * dx / n, sgn * dy / n)
    return out


def nearest_vds(pts, heads, grid, cell=VDS_NEAR_M):
    """링크 점들(위경도) → 같은 방향으로 달리는 가장 가까운 검지기 번호 (없으면 "")"""
    a, b = _xy(*pts[0]), _xy(*pts[-1])
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy)
    if n < 1:
        return ""
    ux, uy = dx / n, dy / n
    m = _xy(*pts[len(pts) // 2])
    cx, cy = int(m[0] // cell), int(m[1] // cell)
    best, bd = "", VDS_NEAR_M
    for gx in (cx - 1, cx, cx + 1):
        for gy in (cy - 1, cy, cy + 1):
            for k in grid.get((gx, gy), ()):
                x, y, hx, hy = heads[k]
                if hx * ux + hy * uy < VDS_COS:
                    continue
                d = math.hypot(x - m[0], y - m[1])
                if d < bd:
                    best, bd = k, d
    return best


def through(links):
    """나들목 안쪽 본선인데 연결로(CONNECT 1)로 표시된 링크 (2026-12-25: 강진광주선이 나들목마다 끊겨 보임, 새만금포항선·함양울산선도).
    같은 이름·같은 등급에 제한속도 90 이상인 연결로만 따라가, 앞뒤로 본선에 닿는 것만"""
    main_from, main_to, out, back = set(), set(), {}, {}
    for l, v in links.items():
        if v[3] not in RANKS or not v[5]:
            continue
        if not v[4]:
            main_from.add((v[5], v[0]))
            main_to.add((v[5], v[1]))
        elif v[2] >= THROUGH_KMH:
            out.setdefault((v[5], v[0]), []).append(l)
            back.setdefault((v[5], v[1]), []).append(l)

    def spread(seeds, adj, end):
        got, line = set(), [k for k in adj if k in seeds]
        while line:
            for l in adj.get(line.pop(), ()):
                if l not in got:
                    got.add(l)
                    line.append((links[l][5], links[l][end]))
        return got
    return spread(main_to, out, 1) & spread(main_from, back, 0)


def build(links, vds=None, lanes=None):
    heads = vds_heading(vds) if vds else {}
    grid = {}
    for k, (x, y, _, _) in heads.items():
        grid.setdefault((int(x // VDS_NEAR_M), int(y // VDS_NEAR_M)), []).append(k)
    out = []
    fast = through(links)
    use = [k for k, v in links.items() if v[3] in RANKS and (not v[4] or k in fast)]
    side = LaneSide(links, use, lanes or {})
    for lid in use:
        pts = [ic.grs80_to_wgs84(x, y) for x, y in zip(*side.shape(lid))]
        row = [lid, links[lid][0], links[lid][1], encode_polyline(pts, 5)]
        if heads:
            row.append(nearest_vds(pts, heads, grid))
        out.append(row)
    out.sort()
    return {"l": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--vds", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "ex_vds.json"))
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    links, _ = read_links(a.nodelink)
    vds = None
    if a.vds and os.path.exists(a.vds):
        with open(a.vds, encoding="utf-8") as f:
            vds = {k: (float(v[0]), float(v[1])) for k, v in json.load(f).items()}
    data = build(links, vds, read_lanes(a.nodelink))
    if vds:
        n = sum(1 for r in data["l"] if len(r) > 4 and r[4])
        print(f"검지기를 붙인 링크 {n:,}개 / {len(data['l']):,}")
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"고속도로 링크 {len(data['l']):,}개 → {a.out} ({os.path.getsize(a.out) / 1e6:.1f}MB)")


if __name__ == "__main__":
    main()
