"""전국 버스 노선이 다니는 길을 공공 도로 자료로 미리 만들기 (2026-12-01).

    python pipeline/build_national_shapes.py --nodelink NODELINKDATA.zip [--db bus_stops.db] [--out 파일] [--only 지역,지역]

쓰는 자료 (키 없이 받음):
  국가교통정보센터 전국 표준노드링크 (NODELINKDATA.zip, its.go.kr/nodelink/nodelinkRef, 매달): 방향 있는 도로망과 도로 모양
  노선 정류장 순서: 자료 새로고침이 만든 bus_stops.db (국토부 TAGO·교통안전공단 등)

서울·경기·전주(공식 경로 API), 인천·대구(build_incheon_shapes·build_daegu_shapes), 시외·고속(F…)을 뺀 전국 노선을
대구와 같은 방법으로: 정류장 차례대로 두 정류장 사이를 표준 도로망의 가장 짧은 길로 잇되(고속국도는 1.5배 멀게 침),
직선의 1.4배+80m(못 찾으면 1.8배+150m)보다 길거나 많이 벗어나면 버림. 정류장 사이 90% 이상을 도로로 이었고,
직선으로 남은 조각이 도로 밖을 60m 넘게 가로지르지 않고, 정류장이 모두 선 가까이 있는 노선만 저장 (나머지는 지금처럼 서버가 카카오로).
결과: TSV (줄 모양은 인천 파일과 같음, 첫 칸이 앱 노선 id). 서버·웹은 자료 조각 shapes/ 로 씀
"""
import argparse
import math
import pathlib
import sqlite3
import struct
import sys
import time
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_incheon_shapes as ic  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
# 공식 경로가 따로 있거나 이미 공공 자료로 만드는 지역, 시외·고속·공항
SKIP = ("SEB", "GGB", "JUB", "ICB", "DGB", "F")
MATCHED_SHARE = 0.9
MARGIN_M = 8000.0       # 지역 정류장 범위 바깥으로 이만큼 도로망을 더 읽음
RANK_WEIGHT = {"101": 1.5}   # 고속국도: 시내버스는 잘 안 다님 (지름길로 쓰지 않게)


def tm_box(pts):
    """위경도 점들 → 표준노드링크 TM(GRS80 중부원점, 127°·38°, 가산 200000·600000) 대략 범위 (MARGIN_M 넉넉히)"""
    xs, ys = [], []
    for la, ln in pts:
        xs.append(200_000 + (ln - 127.0) * 111_320 * math.cos(math.radians(la)))
        ys.append(600_000 + (la - 38.0) * 110_950)
    return min(xs) - MARGIN_M, max(xs) + MARGIN_M, min(ys) - MARGIN_M, max(ys) + MARGIN_M


class Network:
    """전국 표준노드링크를 한 번만 읽어 두고, 지역마다 그 범위의 ic.Roads 를 만듦 (지역마다 zip 을 다시 읽으면 몇 시간)"""

    def __init__(self, zip_path):
        with zipfile.ZipFile(zip_path) as z:
            dbf = z.read("MOCT_NODE.dbf")
            n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
            fid = ic._dbf_fields(dbf, hlen)["NODE_ID"]
            shp, shx = z.read("MOCT_NODE.shp"), z.read("MOCT_NODE.shx")
            self.node_xy = {}
            for k in range(n):
                pos = struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8
                s = hlen + k * rlen + fid[0]
                self.node_xy[dbf[s:s + fid[1]].decode("ascii", "replace").strip()] = struct.unpack("<dd", shp[pos + 4:pos + 20])
            del dbf, shp, shx
            dbf = z.read("MOCT_LINK.dbf")
            n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
            fl = ic._dbf_fields(dbf, hlen)
            ff, ft, fr = fl["F_NODE"], fl["T_NODE"], fl["ROAD_RANK"]
            shx = z.read("MOCT_LINK.shx")
            self.link_shp = z.read("MOCT_LINK.shp")
            self.link_f, self.link_t, self.link_rank, self.link_pos = [], [], [], []
            for k in range(n):
                s = hlen + k * rlen
                self.link_f.append(dbf[s + ff[0]:s + ff[0] + ff[1]].decode("ascii", "replace").strip())
                self.link_t.append(dbf[s + ft[0]:s + ft[0] + ft[1]].decode("ascii", "replace").strip())
                self.link_rank.append(dbf[s + fr[0]:s + fr[0] + fr[1]].decode("ascii", "replace").strip())
                self.link_pos.append(struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8)
            del dbf, shx

    def roads(self, box):
        """box(TM x0, x1, y0, y1) 안의 도로망 → ic.Roads (ic.Roads.__init__ 와 같은 모양으로 채움)"""
        x0, x1, y0, y1 = box
        nodes = {nid for nid, (x, y) in self.node_xy.items() if x0 < x < x1 and y0 < y < y1}
        r = object.__new__(ic.Roads)
        r.links, r.out, r.maxw, r.nodes = [], {}, max([1.0] + list(RANK_WEIGHT.values())), nodes
        shp = self.link_shp
        for k, f in enumerate(self.link_f):
            if f not in nodes or self.link_t[k] not in nodes:
                continue
            pos = self.link_pos[k]
            nparts, npts = struct.unpack("<ii", shp[pos + 36:pos + 44])
            o = pos + 44 + 4 * nparts
            geom = [ic.grs80_to_wgs84(*struct.unpack("<dd", shp[o + 16 * j:o + 16 * j + 16])) for j in range(npts)]
            if len(geom) < 2:
                continue
            length = sum(ic.meters(p, q) for p, q in zip(geom, geom[1:]))
            r.out.setdefault(f, []).append(len(r.links))
            r.links.append((f, self.link_t[k], length * RANK_WEIGHT.get(self.link_rank[k], 1.0), geom, length))
        cy, cx = r.CELL
        r.grid = {}
        for li, (_, _, _, geom, _) in enumerate(r.links):
            for si, (p, q) in enumerate(zip(geom, geom[1:])):
                for gy in range(int(min(p[0], q[0]) / cy), int(max(p[0], q[0]) / cy) + 1):
                    for gx in range(int(min(p[1], q[1]) / cx), int(max(p[1], q[1]) / cx) + 1):
                        r.grid.setdefault((gy, gx), []).append((li, si))
        r.cache, r.trees = {}, {}
        return r


def simplify(pts, tol=2.0):
    """더글라스-포이커 (tol m): 곧은 도로의 촘촘한 점을 줄여 파일 크기를 줄임"""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, bi = 0.0, -1
        for k in range(i + 1, j):
            d = ic.dist_to_path(pts[k], [pts[i], pts[j]])
            if d > best:
                best, bi = d, k
        if best > tol:
            keep[bi] = True
            stack += [(i, bi), (bi, j)]
    return [p for p, k in zip(pts, keep) if k]


WIDE_SNAP_M = 100      # 정류장이 표준 도로에서 35m 넘게 떨어졌을 때(터미널 안·도로 옆 공터) 이만큼까지 찾아 짧게 이음


def pair_line(a, b, roads):
    """두 정류장 사이 도로 모양 또는 None. 빠듯하게 → 넉넉하게 → 한 블록 돌아가는 길(U턴·일방통행)까지 →
    정류장이 도로에서 멀면 100m 안 도로에 붙여 정류장까지 짧게 이음"""
    for f, s, d in ((1.4, 80.0, 0.35), (1.8, 150.0, 0.5), (2.5, 400.0, 1.0)):
        seg = roads.between(a, b, factor=f, slack=s, dev=d)
        if seg:
            return seg
    if roads.snaps(a) and roads.snaps(b):
        return None
    roads.SNAP_M = WIDE_SNAP_M
    try:
        seg = roads.between(a, b, factor=2.5001, slack=400.0, dev=1.0)
    finally:
        del roads.SNAP_M
    return [a] + seg + [b] if seg else None


def route_line(stops, roads):
    """정류장 차례대로 도로로 이은 선, 도로로 이은 칸의 몫, 도로를 못 찾아 직선으로 남은 가장 긴 도로 밖 길이(m) (build_daegu_shapes.route_line 과 같은 모양)"""
    pts, matched, gap = [], 0, 0.0
    for a, b in zip(stops, stops[1:]):
        seg = pair_line(a, b, roads) if ic.meters(a, b) > 30 else [a, b]
        if seg:
            matched += 1
        else:
            gap = max(gap, roads.off_road(a, b))
            seg = [a, b]
        for p in seg:
            if not pts or ic.meters(pts[-1], p) > 1:
                pts.append(p)
    return pts, matched / max(1, len(stops) - 1), gap


def accept(line, share, gap, stops):
    return share >= MATCHED_SHARE and gap <= ic.MAX_GAP_M and ic.fits(line, stops, 40, 0.95)


def route_groups(db_path, only=None):
    """{지역: {노선 id: [(위도, 경도)...]}} (SKIP 지역 빼고)"""
    db = sqlite3.connect(db_path)
    region = {rid: (reg or city or "?") for rid, reg, city in db.execute("SELECT id, region, city FROM routes")}
    per = {}
    for rid, la, ln in db.execute("""SELECT rs.route_id, COALESCE(s.lat, rs.lat), COALESCE(s.lng, rs.lng) FROM route_stops rs
                                     LEFT JOIN stops s ON s.id = rs.stop_id ORDER BY rs.route_id, rs.seq"""):
        if rid.startswith(SKIP) or rid not in region or la is None or ln is None:
            continue
        reg = region[rid]
        if only and reg not in only:
            continue
        per.setdefault(reg, {}).setdefault(rid, []).append((la, ln))
    db.close()
    return per


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True, help="국가교통정보센터 전국 표준노드링크 NODELINKDATA.zip")
    ap.add_argument("--db", default=str(ROOT / "app/src/main/assets/bus_stops.db"))
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", help="이 지역만 (쉼표로, routes.region 이름)")
    a = ap.parse_args(argv)
    groups = route_groups(a.db, set(a.only.split(",")) if a.only else None)
    t0 = time.time()
    net = Network(a.nodelink)
    print(f"표준노드링크: 노드 {len(net.node_xy)}개, 링크 {len(net.link_f)}개 ({time.time() - t0:.0f}초)", flush=True)
    ok, tried = 0, 0
    with open(a.out, "w", encoding="utf-8", newline="\n") as out:
        for reg, routes in sorted(groups.items(), key=lambda t: -len(t[1])):
            t1 = time.time()
            pts = [p for st in routes.values() for p in st]
            roads = net.roads(tm_box(pts))
            got = 0
            for rid, stops in sorted(routes.items()):
                if len(stops) < 2:
                    continue
                tried += 1
                line, share, gap = route_line(stops, roads)
                if accept(line, share, gap, stops):
                    out.write(ic.tsv_line(rid, simplify(line)) + "\n")
                    got += 1
            ok += got
            out.flush()
            print(f"{reg}: 노선 {len(routes)}개 중 {got}개 (도로 {len(roads.links)}개, {time.time() - t1:.0f}초)", flush=True)
    print(f"전국 노선 길: {tried}개 중 저장 {ok}개 → {a.out}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
