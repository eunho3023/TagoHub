"""인천 버스 노선이 실제로 다니는 길 (인천광역시 버스정보관리시스템 공공데이터, 2026-12-01).

    python pipeline/build_incheon_shapes.py [--folder 내려받은_CSV_폴더] [--db bus_stops.db]

쓰는 자료 (공공데이터포털 파일데이터, 이용허락범위 제한 없음, 키 없이 받음):
  인천광역시_버스정보관리시스템 노드현황 (15117308)          노드아이디 → X·Y좌표 (Bessel 중부원점 TM)
  인천광역시_버스정보관리시스템 링크현황 (15117314)          노선아이디·링크순번·논리링크 시작·종료 노드 (노선이 지나는 도로 구간 차례)

서울 TBIS 경유노드(merge_tbis_data.py build_shapes)와 같은 방법: 노선이 지나는 노드(교차로·정류소)를 차례대로 이은 선.
(노선별경유노드현황 15178256 은 노선 357개 중 79개만 있어 링크현황을 씀)
국가교통정보센터 전국 표준노드링크(NODELINKDATA.zip, its.go.kr/nodelink/nodelinkRef, 매달 갱신, 약 250MB)를 --nodelink 로 주면
교차로 사이를 실제 도로 모양(MOCT_LINK.shp)으로 그림 ([Roads], 번호가 달라 자리로 맞춤). 없으면 교차로·정류소 사이 직선
결과: app/src/main/assets/bus_route_shapes_ic.tsv
  줄: 앱 노선 id(ICB+노선아이디) \\t 첫 점(위도,경도) \\t 이어지는 점들의 변화량(1e-5도, 위도 경도 쌍) — 앱 RouteShapes.parse 와 같음
자료는 1년에 몇 번 바뀜: 노선이 바뀌면 앱·웹·서버가 정류장과 맞는지 보고 안 맞으면 쓰지 않음 (카카오 모양으로)
"""
import argparse
import csv
import io
import math
import struct
import zipfile
import pathlib
import re
import sqlite3
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
OUT = ASSETS / "bus_route_shapes_ic.tsv"
NODE_PK, LINK_PK = "15117308", "15117314"

# ── Bessel 중부원점 TM → WGS84 ──
# 인천 BIS 좌표는 Bessel 타원체, 원점 북위 38°·동경 127°(+10.405″ 보정), 가산 (200000, 500000).
# 우리 정류장 8천여 곳과 비교해 중간값 0.4m 로 맞음 (보정 없는 127° 로는 254m 어긋남)
BES_A, BES_F = 6377397.155, 1 / 299.1528128
LON0, LAT0, FE, FN = 127.0028902777777, 38.0, 200000.0, 500000.0
# Bessel → WGS84 7변수 (서버 pubgeo.js KATEC 과 같은 값, proj4 의 한국 Bessel 값)
TOWGS84 = (-115.80, 474.99, 674.11, 1.16, -2.31, -1.63, 6.43)


def tm_inverse(x, y, lon0=LON0, lat0=LAT0, fe=FE, fn=FN, a=BES_A, f=BES_F, k0=1.0):
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    c0 = 1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256

    def arc(phi):
        return a * (c0 * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * math.sin(2 * phi)
                    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * math.sin(6 * phi))
    mu = (arc(math.radians(lat0)) + (y - fn) / k0) / (a * c0)
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    p1 = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
          + (151 * e1 ** 3 / 96) * math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * math.sin(8 * mu))
    n1 = a / math.sqrt(1 - e2 * math.sin(p1) ** 2)
    t1, c1 = math.tan(p1) ** 2, ep2 * math.cos(p1) ** 2
    r1 = a * (1 - e2) / (1 - e2 * math.sin(p1) ** 2) ** 1.5
    d = (x - fe) / (n1 * k0)
    lat = p1 - (n1 * math.tan(p1) / r1) * (d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * ep2) * d ** 4 / 24
                                          + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * ep2 - 3 * c1 ** 2) * d ** 6 / 720)
    lon = math.radians(lon0) + (d - (1 + 2 * t1 + c1) * d ** 3 / 6
                                + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * ep2 + 24 * t1 ** 2) * d ** 5 / 120) / math.cos(p1)
    return math.degrees(lat), math.degrees(lon)


def bessel_to_wgs84(lat, lon):
    e2 = BES_F * (2 - BES_F)
    la, lo = math.radians(lat), math.radians(lon)
    n = BES_A / math.sqrt(1 - e2 * math.sin(la) ** 2)
    x, y, z = n * math.cos(la) * math.cos(lo), n * math.cos(la) * math.sin(lo), n * (1 - e2) * math.sin(la)
    tx, ty, tz, rxs, rys, rzs, ppm = TOWGS84
    rx, ry, rz = (math.radians(v / 3600) for v in (rxs, rys, rzs))
    s = 1 + ppm * 1e-6
    x2, y2, z2 = tx + s * (x - rz * y + ry * z), ty + s * (rz * x + y - rx * z), tz + s * (-ry * x + rx * y + z)
    a, f = 6378137.0, 1 / 298.257223563
    e2w = f * (2 - f)
    p = math.hypot(x2, y2)
    phi = math.atan2(z2, p * (1 - e2w))
    for _ in range(6):
        nn = a / math.sqrt(1 - e2w * math.sin(phi) ** 2)
        phi = math.atan2(z2 + e2w * nn * math.sin(phi), p)
    return math.degrees(phi), math.degrees(math.atan2(y2, x2))


def to_wgs84(x, y):
    return bessel_to_wgs84(*tm_inverse(x, y))


def grs80_to_wgs84(x, y):
    """표준노드링크 좌표(GRS80 중부원점 TM, EPSG:5186 꼴: 원점 38°·127°, 가산 200000·600000) → 위경도 (GRS80≈WGS84)"""
    return tm_inverse(x, y, lon0=127.0, fn=600000.0, a=6378137.0, f=1 / 298.257222101)


def _dbf_fields(dbf, hlen):
    out, off = {}, 1
    for i in range(32, hlen - 1, 32):
        name = dbf[i:i + 11].split(bytes([0]))[0].decode("ascii")
        ln = dbf[i + 16]
        out[name] = (off, ln)
        off += ln
    return out


def _proj(p, a, b):
    """p 를 a-b 조각에 내린 점: (거리 m, t 0~1, 그 점)"""
    kx, ky = 88_000, 111_000
    ax, ay, bx, by = (a[1] - p[1]) * kx, (a[0] - p[0]) * ky, (b[1] - p[1]) * kx, (b[0] - p[0]) * ky
    dx, dy = bx - ax, by - ay
    ll = dx * dx + dy * dy
    tt = max(0.0, min(1.0, -(ax * dx + ay * dy) / ll)) if ll else 0.0
    return math.hypot(ax + tt * dx, ay + tt * dy), tt, (a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt)


class Roads:
    """전국 표준노드링크(NODELINKDATA.zip)에서 인천 근처 도로망만 읽어, 두 점 사이 실제 도로 모양을 찾음.

    인천 BIS 링크 번호·노드 번호는 표준노드링크 번호와 달라(같은 번호도 다른 지역 도로) 번호로는 못 잇고, 자리로 맞춤:
    BIS 링크의 시작·끝 점 → 가까운 표준 도로(SNAP_M 안, 방향 있음) 위 지점 → 표준 도로를 따라 가장 짧은 길.
    BIS 링크는 교차로 사이 짧은 구간이라 엉뚱한 길로 돌 일이 적고, 직선보다 많이 길거나 많이 벗어나면 쓰지 않음 (직선 그대로)
    """
    SNAP_M = 35
    CELL = (0.002, 0.0025)                          # 약 220m 칸
    BBOX = (150_000, 220_000, 520_000, 580_000)     # 표준노드링크 TM 좌표로 인천·김포·시흥·부천 언저리

    def __init__(self, zip_path, bbox=None, weight=None):
        """bbox: 표준노드링크 TM 좌표 (x0, x1, y0, y1), weight(모양): 이 도로를 몇 배 멀게 칠지 (대구: 버스가 안 다니는 도로는 더 멀게)"""
        x0, x1, y0, y1 = bbox or self.BBOX
        nodes = set()
        with zipfile.ZipFile(zip_path) as z:
            dbf = z.read("MOCT_NODE.dbf")
            n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
            fid = _dbf_fields(dbf, hlen)["NODE_ID"]
            shp, shx = z.read("MOCT_NODE.shp"), z.read("MOCT_NODE.shx")
            for k in range(n):
                pos = struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8
                x, y = struct.unpack("<dd", shp[pos + 4:pos + 20])
                if x0 < x < x1 and y0 < y < y1:
                    s = hlen + k * rlen + fid[0]
                    nodes.add(dbf[s:s + fid[1]].decode("ascii", "replace").strip())
            del dbf, shp, shx
            dbf = z.read("MOCT_LINK.dbf")
            n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
            fl = _dbf_fields(dbf, hlen)
            ff, ft = fl["F_NODE"], fl["T_NODE"]
            shp, shx = z.read("MOCT_LINK.shp"), z.read("MOCT_LINK.shx")
            self.links = []          # (F_NODE, T_NODE, 비용, 모양, 길이 m)
            self.maxw = 1.0
            self.out = {}            # F_NODE → [링크 번호]
            for k in range(n):
                s = hlen + k * rlen
                f = dbf[s + ff[0]:s + ff[0] + ff[1]].decode("ascii", "replace").strip()
                if f not in nodes:
                    continue
                to = dbf[s + ft[0]:s + ft[0] + ft[1]].decode("ascii", "replace").strip()
                if to not in nodes:
                    continue
                pos = struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8
                nparts, npts = struct.unpack("<ii", shp[pos + 36:pos + 44])
                o = pos + 44 + 4 * nparts
                geom = [grs80_to_wgs84(*struct.unpack("<dd", shp[o + 16 * j:o + 16 * j + 16])) for j in range(npts)]
                if len(geom) < 2:
                    continue
                length = sum(meters(p, q) for p, q in zip(geom, geom[1:]))
                self.out.setdefault(f, []).append(len(self.links))
                w = weight(geom) if weight else 1.0
                self.maxw = max(self.maxw, w)
                # (F_NODE, T_NODE, 길 찾기 비용, 모양, 실제 길이 m)
                self.links.append((f, to, length * w, geom, length))
        self.nodes = nodes
        cy, cx = self.CELL
        self.grid = {}
        for li, (_, _, _, geom, _) in enumerate(self.links):
            for si, (p, q) in enumerate(zip(geom, geom[1:])):
                for gy in range(int(min(p[0], q[0]) / cy), int(max(p[0], q[0]) / cy) + 1):
                    for gx in range(int(min(p[1], q[1]) / cx), int(max(p[1], q[1]) / cx) + 1):
                        self.grid.setdefault((gy, gx), []).append((li, si))
        self.cache, self.trees = {}, {}

    def snaps(self, q, k=4):
        """q 에서 SNAP_M 안의 표준 도로 위 지점, 가까운 링크 k 개: [(거리, 링크, 링크 시작부터 m, 그 점, 조각)]"""
        cy, cx = self.CELL
        gy, gx = int(q[0] / cy), int(q[1] / cx)
        best = {}
        # SNAP_M 이 칸(약 220m)보다 넓으면 그만큼 더 둘러봄: 예전엔 늘 이웃 칸까지만 봐서
        # 넓게 붙일 때(build_national_shapes.FAR_SNAP_M) 220m 밖 도로를 놓쳤음 (제주국제공항 승강장 270m, 2026-12-09)
        ry = int(self.SNAP_M / (cy * 111000)) + 1
        rx = int(self.SNAP_M / (cx * 88000)) + 1
        for dy in range(-ry, ry + 1):
            for dx in range(-rx, rx + 1):
                for li, si in self.grid.get((gy + dy, gx + dx), ()):
                    geom = self.links[li][3]
                    d, tt, pt = _proj(q, geom[si], geom[si + 1])
                    if d <= self.SNAP_M and (li not in best or d < best[li][0]):
                        off = sum(meters(a, b) for a, b in zip(geom[:si + 1], geom[1:si + 1])) + meters(geom[si], pt)
                        best[li] = (d, li, off, pt, si)
        return sorted(best.values())[:k]

    def off_road(self, p, q, step=15.0, lim=25.0):
        """p→q 직선 중 표준 도로에서 lim 넘게 떨어진 길이(m): 곧은 도로 위 직선은 0, 공원·단지를 가로지르면 큼"""
        n = max(1, int(meters(p, q) / step))
        off = 0
        for k in range(n + 1):
            t = k / n
            pt = (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
            s = self.snaps(pt, k=1)
            if not s or s[0][0] > lim:
                off += 1
        return off * meters(p, q) / (n + 1)

    def _tree(self, start, limit):
        """start 노드에서 limit m 안 가장 짧은 길 (거리, 앞 링크)"""
        key = (start, int(limit))
        if key in self.trees:
            return self.trees[key]
        import heapq
        dist, prev, heap = {start: 0.0}, {}, [(0.0, start)]
        while heap:
            d, u = heapq.heappop(heap)
            if d > dist.get(u, float("inf")):
                continue
            for li in self.out.get(u, ()):
                v, ln = self.links[li][1], self.links[li][2]
                nd = d + ln
                if nd <= limit and nd < dist.get(v, float("inf")):
                    dist[v], prev[v] = nd, li
                    heapq.heappush(heap, (nd, v))
        if len(self.trees) > 20000:
            self.trees.clear()
        self.trees[key] = (dist, prev)
        return dist, prev

    def between(self, a, b, factor=1.25, slack=60.0, dev=0.3):
        """a→b 도로 모양. 못 찾거나, 직선의 1.25배+60m 보다 길거나, 직선에서 max(40m, 직선 길이의 30%) 넘게 벗어나면 None
        (짧은 구간에서 한 블록을 돌아 나오는 길을 막음)"""
        if a is None or b is None:
            return None
        key = (round(a[0], 6), round(a[1], 6), round(b[0], 6), round(b[1], 6), factor, slack, dev)
        if key in self.cache:
            return self.cache[key]
        straight = meters(a, b)
        limit = straight * factor + slack
        far = max(40.0, straight * dev)
        res, best = None, float("inf")
        for da, la, oa, pa, sa in self.snaps(a):
            ga, lena = self.links[la][3], self.links[la][4]
            for db, lb, ob, pb, sb in self.snaps(b):
                gb = self.links[lb][3]
                if la == lb and oa <= ob:
                    cost = real = ob - oa
                    line = [pa] + ga[sa + 1:sb + 1] + [pb]
                else:
                    # 비용(가중) 으로 가장 싼 길, 한도는 실제 길이로 (비용 한도는 가장 큰 가중만큼 넉넉히)
                    dist, prev = self._tree(self.links[la][1], max(0.0, (limit - (lena - oa)) * self.maxw))
                    mid = dist.get(self.links[lb][0])
                    if mid is None:
                        continue
                    chain, v = [], self.links[lb][0]
                    while v != self.links[la][1]:
                        li = prev[v]
                        chain.append(li)
                        v = self.links[li][0]
                    real = (lena - oa) + sum(self.links[li][4] for li in chain) + ob
                    cost = (lena - oa) + mid + ob
                    line = [pa] + ga[sa + 1:]
                    for li in reversed(chain):
                        line += self.links[li][3][1:]
                    line += gb[1:sb + 1] + [pb]
                cost += da + db
                real += da + db
                if cost < best and real <= limit and all(dist_to_path(q, [a, b]) <= far for q in line):
                    best, res = cost, line
        self.cache[key] = res
        return res


def _nearest(line, p, start=0):
    """선 위 p 에서 가장 가까운 점: (조각 번호, 그 점)"""
    best = (float("inf"), start, line[start])
    kx, ky = 88_000, 111_000
    for i in range(start, len(line) - 1):
        a, b = line[i], line[i + 1]
        ax, ay, bx, by = (a[1] - p[1]) * kx, (a[0] - p[0]) * ky, (b[1] - p[1]) * kx, (b[0] - p[0]) * ky
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        t = max(0.0, min(1.0, -(ax * dx + ay * dy) / ll)) if ll else 0.0
        d = math.hypot(ax + t * dx, ay + t * dy)
        if d < best[0]:
            best = (d, i, (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return best[1], best[2]


def cut(line, a=None, b=None):
    """도로 모양 line 에서 a 근처부터 b 근처까지 (정류소에서 시작·끝나는 구간: 회차·첫 정류소)"""
    ia, pa = _nearest(line, a) if a else (0, line[0])
    ib, pb = _nearest(line, b, ia) if b else (len(line) - 2, line[-1])
    return [pa] + line[ia + 1:ib + 1] + [pb]


def meters(a, b):
    return math.hypot((a[0] - b[0]) * 111_000, (a[1] - b[1]) * 88_000)


# ── 자료 읽기 ──
def read_csv(raw: bytes):
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError("글자 모양을 모름")
    return list(csv.DictReader(io.StringIO(text)))


def bis_route_stops(node_rows, link_rows):
    """인천 BIS 노드현황·링크현황 → ({노선아이디: [(정류소 노드아이디, 상하행 '0'|'1'), ...]}, {노드아이디: (이름, 위도, 경도)})

    링크순번 차례로 논리링크 시작 노드(마지막은 끝 노드)를 따라가며 정류소(노드정류소구분 2)만, 같은 정류소가 잇달면 하나.
    상행 → '0', 하행 → '1' (앱 정류장 순서의 updown 과 같은 뜻). 2026-12-01: 앱 안 옛 인천 정류장 파일 대신 (47번이 바뀐 길을 몰랐음)
    """
    stops = {}
    for r in node_rows:
        if str(r.get("노드정류소구분", "")).strip() != "2":
            continue
        try:
            x, y = float(r["X좌표"]), float(r["Y좌표"])
        except (KeyError, ValueError):
            continue
        if not (100_000 < x < 300_000 and 350_000 < y < 600_000):
            continue
        la, ln = to_wgs84(x, y)
        stops[r["노드아이디"].strip()] = (str(r.get("노드명칭", "")).strip() or "정류장", la, ln)
    per = {}
    for r in link_rows:
        rid = str(r.get("노선아이디", "")).strip()
        try:
            seq = int(r["링크순번"])
        except (KeyError, ValueError):
            continue
        if rid:
            per.setdefault(rid, []).append((seq, r))
    out = {}
    for rid, lst in per.items():
        lst.sort(key=lambda t: t[0])
        seq = []
        for i, (_, r) in enumerate(lst):
            ud = "1" if "하" in str(r.get("상하행구분", "")) else "0"
            nodes = [str(r.get("논리링크시작노드아이디", "")).strip()]
            if i == len(lst) - 1:
                nodes.append(str(r.get("논리링크종료노드아이디", "")).strip())
            for nid in nodes:
                if nid in stops and (not seq or seq[-1][0] != nid):
                    seq.append((nid, ud))
        if len(seq) >= 2:
            out[rid] = seq
    return out, stops


def node_coords(rows):
    """노드현황 → {노드아이디: (위도, 경도)}. 좌표가 없거나 인천 밖이면 뺌"""
    out = {}
    for r in rows:
        try:
            x, y = float(r["X좌표"]), float(r["Y좌표"])
        except (KeyError, ValueError):
            continue
        if not (100_000 < x < 300_000 and 350_000 < y < 600_000):
            continue
        out[r["노드아이디"].strip()] = to_wgs84(x, y)
    return out


# 도로 모양을 못 찾아 직선으로 남은 조각 중 도로 밖(공원·아파트 단지)을 지나는 길이가 이보다 길면 그 노선은 쓰지 않음
# (2026-12-01: 1번이 가정동 공원·아파트를 300m 넘게 가로질렀음 → 카카오 모양으로 둠). 곧은 도로 위 직선은 괜찮음
MAX_GAP_M = 60.0


def route_lines(link_rows, coords, routes=None, roads=None, gaps=None):
    """링크현황 → {ICB+노선아이디: [(위도, 경도)...]}: 링크순번 차례로 논리링크 시작·끝 노드(없으면 링크 시작·끝 노드),
    1m 안 겹친 점은 하나. routes 가 있으면 그 노선만.
    roads([Roads])가 있으면 같은 링크가 이어지는 줄을 묶어, 그 링크 시작·끝 교차로 사이 실제 도로 모양을 정류소 사이만 잘라 씀
    (빠듯하게 못 찾으면 넉넉하게 한 번 더). gaps(dict)를 주면 노선마다 도로를 못 찾아 직선으로 남은 가장 긴 조각(m)을 적음"""
    per = {}
    for r in link_rows:
        rid = r.get("노선아이디", "").strip()
        if not rid:
            continue
        key = "ICB" + rid
        if routes is not None and key not in routes:
            continue
        try:
            seq = int(r["링크순번"])
        except (KeyError, ValueError):
            continue
        a = r.get("논리링크시작노드아이디", "").strip()
        b = r.get("논리링크종료노드아이디", "").strip()
        if a not in coords or b not in coords:
            a, b = r.get("링크시작노드아이디", "").strip(), r.get("링크종료노드아이디", "").strip()
        fa, fb = coords.get(r.get("링크시작노드아이디", "").strip()), coords.get(r.get("링크종료노드아이디", "").strip())
        per.setdefault(key, []).append((seq, r.get("링크아이디", "").strip(), coords.get(a), coords.get(b), fa, fb))
    out = {}
    for key, lst in per.items():
        lst.sort(key=lambda t: t[0])
        # 같은 링크가 이어지는 줄(정류소로 나뉜 논리링크)을 하나로: (링크, 지나는 점들, 링크 시작·끝 교차로)
        runs = []
        for _, lid, a, b, fa, fb in lst:
            if runs and runs[-1][0] == lid and lid:
                runs[-1][1].append(b)
            else:
                runs.append([lid, [a, b], fa, fb])
        pts = []
        for lid, mids, fa, fb in runs:
            g = (roads.between(fa, fb) or roads.between(fa, fb, factor=1.8, slack=150.0, dev=0.5)) if roads else None
            a, b = mids[0], mids[-1]
            # 도로 모양이 있으면 첫 점~끝 점 사이를 도로로, 없으면 정류소를 하나하나 지나는 직선
            seg = cut(g, a, b) if g and a and b else mids
            if gaps is not None and roads and not (g and a and b):
                ms = [p for p in mids if p]
                gaps[key] = max([gaps.get(key, 0.0)] + [roads.off_road(p, q) for p, q in zip(ms, ms[1:])])
            for p in seg:
                if p and (not pts or meters(pts[-1], p) > 1):
                    pts.append(p)
        if len(pts) >= 2:
            out[key] = pts
    return out


def tsv_line(rid, pts):
    deltas, prev = [], (round(pts[0][0] * 1e5), round(pts[0][1] * 1e5))
    for la, ln in pts[1:]:
        cur = (round(la * 1e5), round(ln * 1e5))
        deltas += [cur[0] - prev[0], cur[1] - prev[1]]
        prev = cur
    return f"{rid}\t{pts[0][0]:.5f},{pts[0][1]:.5f}\t{','.join(map(str, deltas))}"


def dist_to_path(p, line):
    best = float("inf")
    kx, ky = 88_000, 111_000
    for a, b in zip(line, line[1:]):
        ax, ay, bx, by = (a[1] - p[1]) * kx, (a[0] - p[0]) * ky, (b[1] - p[1]) * kx, (b[0] - p[0]) * ky
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        t = max(0.0, min(1.0, -(ax * dx + ay * dy) / ll)) if ll else 0.0
        best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best


def fits(line, stops, max_m=100, ratio=0.9):
    """정류장 90% 가 선에서 100m 안 (앱 Shapes.fitsStops·웹 fitsStops 와 같은 기준)"""
    if not stops:
        return True
    return sum(1 for s in stops if dist_to_path(s, line) <= max_m) >= len(stops) * ratio


# ── 받기 ──
def datago_uddi(pk, get):
    html = get(f"https://www.data.go.kr/data/{pk}/fileData.do").decode("utf-8", "replace")
    m = re.search(r"fn_fileDataDown\('" + pk + r"',\s*'(uddi:[0-9a-f-]+)'", html)
    if not m:
        raise RuntimeError(f"{pk} 파일 번호를 못 찾음")
    return m.group(1)


def fetch(pk, get=None):
    sys.path.insert(0, str(pathlib.Path(__file__).parent))
    import build_data
    get = get or build_data._http
    return build_data.fetch_datago_file(pk, datago_uddi(pk, get), get=get)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--folder", help="ic_node.csv·ic_link.csv 가 있는 폴더 (없으면 공공데이터포털에서 받음)")
    ap.add_argument("--db", default=str(ASSETS / "bus_stops.db"))
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--nodelink", help="국가교통정보센터 전국 표준노드링크 NODELINKDATA.zip (도로 모양)")
    a = ap.parse_args(argv)
    if a.folder:
        f = pathlib.Path(a.folder)
        node_raw, link_raw = (f / "ic_node.csv").read_bytes(), (f / "ic_link.csv").read_bytes()
    else:
        node_raw, link_raw = fetch(NODE_PK), fetch(LINK_PK)
    coords = node_coords(read_csv(node_raw))
    db = sqlite3.connect(a.db)
    routes = {r[0] for r in db.execute("SELECT id FROM routes WHERE id LIKE 'ICB%'")}
    stops = {}
    for rid, la, ln in db.execute("""SELECT rs.route_id, COALESCE(s.lat, rs.lat), COALESCE(s.lng, rs.lng) FROM route_stops rs
                                     LEFT JOIN stops s ON s.id = rs.stop_id WHERE rs.route_id LIKE 'ICB%' ORDER BY rs.route_id, rs.seq"""):
        if la is not None and ln is not None:
            stops.setdefault(rid, []).append((la, ln))
    db.close()
    # 자료 새로고침이 인천 정류장 순서를 인천시 자료로 바꾸므로(build_data.write_incheon_bis_stops) 맞음 검사도 그 순서로
    bis, bis_stops = bis_route_stops(read_csv(node_raw), read_csv(link_raw))
    for rid, seq in bis.items():
        if "ICB" + rid in routes:
            stops["ICB" + rid] = [bis_stops[n][1:] for n, _ in seq]
    link_rows = read_csv(link_raw)
    roads = None
    if a.nodelink:
        roads = Roads(a.nodelink)
        print(f"표준노드링크 도로망: 인천 근처 노드 {len(roads.nodes)}개, 링크 {len(roads.links)}개")
    gaps = {}
    lines = route_lines(link_rows, coords, routes, roads, gaps if roads else None)
    if roads:
        got = sum(1 for v in roads.cache.values() if v)
        print(f"도로 모양을 찾은 링크 {got}개 / {len(roads.cache)}개 (나머지는 교차로 사이 직선)")
    ok = {rid: pts for rid, pts in lines.items() if fits(pts, stops.get(rid, [])) and gaps.get(rid, 0.0) <= MAX_GAP_M}
    if roads:
        print(f"도로 밖을 {MAX_GAP_M:.0f}m 넘게 가로지르는 직선이 있는 노선 {sum(1 for v in gaps.values() if v > MAX_GAP_M)}개는 뺌 (카카오 모양으로)")
    pathlib.Path(a.out).write_text("".join(tsv_line(rid, pts) + "\n" for rid, pts in sorted(ok.items())), encoding="utf-8")
    print(f"인천 노선 길: 노드 {len(coords)}개, 앱 인천 노선 {len(routes)}개 중 링크 있음 {len(lines)}개, "
          f"정류장과 맞음 {len(ok)}개 → {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
