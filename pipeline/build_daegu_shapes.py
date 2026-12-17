"""대구 버스 노선이 실제로 다니는 길 (공공 자료, 2026-12-01).

    python pipeline/build_daegu_shapes.py --nodelink NODELINKDATA.zip [--folder 대구_SHP_폴더] [--db bus_stops.db]

쓰는 자료 (키 없이 받음):
  대구광역시_버스 노선 공간정보 (공공데이터포털 15070487, 이용허락범위 제한 없음): 버스가 다니는 도로(link_*.shp)
  국가교통정보센터 전국 표준노드링크 (NODELINKDATA.zip, its.go.kr/nodelink/nodelinkRef): 방향 있는 도로망과 도로 모양

대구 파일에는 노선별로 어느 도로를 지나는지가 없어 인천처럼 잇지 못함. 대신
  1) 표준노드링크 도로 중 대구 버스 도로와 겹치지 않는 것은 3배 멀게 쳐서 버스가 다니는 도로를 먼저 고르고 (골목으로 새지 않게)
  2) 앱 노선 정류장 차례대로 두 정류장 사이를 그 도로망의 가장 짧은 길로 잇되, 직선의 1.4배+80m(못 찾으면 1.8배+150m) 보다 길거나 많이 벗어나면 버림
  3) 정류장 사이 90% 이상을 도로로 이었고 정류장이 모두 선 가까이 있는 노선만 저장 (나머지는 지금처럼 카카오 모양)
결과: app/src/main/assets/bus_route_shapes_dg.tsv (줄 모양은 인천 파일과 같음, 첫 칸이 앱 id DGB…)
"""
import argparse
import io
import math
import pathlib
import sqlite3
import struct
import sys
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_incheon_shapes as ic  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
OUT = ASSETS / "bus_route_shapes_dg.tsv"
DAEGU_PK = "15070487"
# 표준노드링크 TM(중부원점) 좌표로 대구·경산·칠곡 언저리
BBOX = (300_000, 400_000, 310_000, 420_000)
BUS_ROAD_M = 20.0      # 대구 버스 도로에서 이만큼 안이면 버스 도로
MATCHED_SHARE = 0.9    # 정류장 사이 이만큼 이상을 도로로 이어야 저장
NON_BUS_COST = 3.0     # 대구 버스 도로가 아닌 표준 도로는 이만큼 멀게 침


def kgd_east_to_wgs84(x, y):
    """대구 SHP 좌표(KGD2002 동부원점 2010: GRS80, 원점 38°·129°, 가산 200000·600000) → 위경도"""
    return ic.tm_inverse(x, y, lon0=129.0, fn=600000.0, a=6378137.0, f=1 / 298.257222101)


def read_shp_lines(shp: bytes):
    """polyline SHP → [[(x, y)...] ...] (부분은 이어 붙임)"""
    pos, out = 100, []
    while pos < len(shp):
        clen = struct.unpack(">i", shp[pos + 4:pos + 8])[0]
        rec = shp[pos + 8:pos + 8 + clen * 2]
        pos += 8 + clen * 2
        if struct.unpack("<i", rec[:4])[0] not in (3, 13, 23):
            continue
        nparts, npts = struct.unpack("<ii", rec[36:44])
        o = 44 + 4 * nparts
        out.append([struct.unpack("<dd", rec[o + 16 * j:o + 16 * j + 16]) for j in range(npts)])
    return out


class BusRoads:
    """대구 버스 도로 위 점들(10m 간격)의 칸 묶음: 어느 점이 버스 도로 가까이인지"""
    CELL = (0.0005, 0.0006)   # 약 55m

    def __init__(self, lines_wgs):
        self.grid = {}
        for line in lines_wgs:
            for p, q in zip(line, line[1:]):
                n = max(1, int(ic.meters(p, q) / 10))
                for k in range(n + 1):
                    t = k / n
                    pt = (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
                    self.grid.setdefault((int(pt[0] / self.CELL[0]), int(pt[1] / self.CELL[1])), []).append(pt)

    def near(self, pt, lim=BUS_ROAD_M):
        gy, gx = int(pt[0] / self.CELL[0]), int(pt[1] / self.CELL[1])
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for q in self.grid.get((gy + dy, gx + dx), ()):
                    if ic.meters(pt, q) <= lim:
                        return True
        return False

    def covers(self, geom, share=0.7):
        """표준 도로 모양의 점(20m 간격) 중 share 이상이 버스 도로 가까이인지"""
        pts = []
        for p, q in zip(geom, geom[1:]):
            n = max(1, int(ic.meters(p, q) / 20))
            pts += [(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n) for k in range(n)]
        pts.append(geom[-1])
        return sum(1 for pt in pts if self.near(pt)) >= len(pts) * share


def route_line(stops, roads):
    """정류장 차례대로 도로로 이은 선과, 도로로 이은 칸의 몫, 도로를 못 찾아 직선으로 남은 가장 긴 조각(m)"""
    pts, matched, gap = [], 0, 0.0
    for a, b in zip(stops, stops[1:]):
        # 먼저 빠듯하게, 못 찾으면 조금 넉넉하게 (버스 도로가 크게 돌아가는 곳: 버스 도로가 아니면 3배 멀게 치므로 골목으로는 잘 안 샘)
        seg = (roads.between(a, b, factor=1.4, slack=80.0, dev=0.35) or roads.between(a, b, factor=1.8, slack=150.0, dev=0.5)) if ic.meters(a, b) > 30 else [a, b]
        if seg and len(seg) >= 2 and ic.meters(a, b) > 30:
            matched += 1
        elif ic.meters(a, b) <= 30:
            matched += 1
        else:
            gap = max(gap, roads.off_road(a, b))
        seg = seg or [a, b]
        for p in seg:
            if not pts or ic.meters(pts[-1], p) > 1:
                pts.append(p)
    return pts, (matched / max(1, len(stops) - 1)), gap


def daegu_lines(folder=None):
    if folder:
        shp = next(pathlib.Path(folder).glob("link_*.shp")).read_bytes()
    else:
        raw = ic.fetch(DAEGU_PK)
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            name = next(n for n in z.namelist() if n.startswith("link_") and n.endswith(".shp"))
            shp = z.read(name)
    return [[kgd_east_to_wgs84(x, y) for x, y in line] for line in read_shp_lines(shp)]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True, help="국가교통정보센터 전국 표준노드링크 NODELINKDATA.zip")
    ap.add_argument("--folder", help="대구 노선 공간정보 SHP 를 푼 폴더 (없으면 공공데이터포털에서 받음)")
    ap.add_argument("--db", default=str(ASSETS / "bus_stops.db"))
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args(argv)
    bus = BusRoads(daegu_lines(a.folder))
    # 모든 도로를 쓰되 버스가 안 다니는 도로는 NON_BUS_COST 배 멀게 (버스 도로만 남기면 교차로가 끊겨 길을 못 찾았음)
    roads = ic.Roads(a.nodelink, bbox=BBOX, weight=lambda g: 1.0 if bus.covers(g) else NON_BUS_COST)
    print(f"대구 버스 도로망: 표준 링크 {len(roads.links)}개")
    db = sqlite3.connect(a.db)
    per = {}
    for rid, la, ln in db.execute("""SELECT rs.route_id, COALESCE(s.lat, rs.lat), COALESCE(s.lng, rs.lng) FROM route_stops rs
                                     LEFT JOIN stops s ON s.id = rs.stop_id WHERE rs.route_id LIKE 'DGB%' ORDER BY rs.route_id, rs.seq"""):
        if la is not None and ln is not None:
            per.setdefault(rid, []).append((la, ln))
    db.close()
    ok, tried = {}, 0
    for rid, stops in sorted(per.items()):
        if len(stops) < 2:
            continue
        tried += 1
        line, share, gap = route_line(stops, roads)
        # 직선으로 남은 조각이 길면(공원·단지를 가로지름) 쓰지 않음 → 카카오 모양
        if share >= MATCHED_SHARE and gap <= ic.MAX_GAP_M and ic.fits(line, stops, 40, 0.95):
            ok[rid] = line
    pathlib.Path(a.out).write_text("".join(ic.tsv_line(rid, pts) + "\n" for rid, pts in sorted(ok.items())), encoding="utf-8")
    print(f"대구 노선 길: 정류장 있는 노선 {tried}개 중 저장 {len(ok)}개 → {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
