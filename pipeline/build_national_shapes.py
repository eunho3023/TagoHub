"""전국 버스 노선이 다니는 길을 공공 도로 자료로 미리 만들기 (2026-12-01).

    python pipeline/build_national_shapes.py --nodelink NODELINKDATA.zip [--db bus_stops.db] [--out 파일] [--only 지역,지역]

쓰는 자료 (키 없이 받음):
  국가교통정보센터 전국 표준노드링크 (NODELINKDATA.zip, its.go.kr/nodelink/nodelinkRef, 매달): 방향 있는 도로망과 도로 모양
  노선 정류장 순서: 자료 새로고침이 만든 bus_stops.db (국토부 TAGO·교통안전공단 등)

서울·경기·전주(공식 경로 API), 인천·대구(build_incheon_shapes·build_daegu_shapes), 시외·고속(F…)을 뺀 전국 노선을
대구와 같은 방법으로: 정류장 차례대로 두 정류장 사이를 표준 도로망의 가장 짧은 길로 잇되(고속국도는 1.5배 멀게 침),
직선의 1.4배+80m(못 찾으면 1.8배+150m)보다 길거나 많이 벗어나면 버림. 정류장 사이 90% 이상을 도로로 이었고,
직선으로 남은 조각이 도로 밖을 60m 넘게 가로지르지 않고, 정류장이 모두 선 가까이 있는 노선만 저장 (나머지는 build_fix_shapes 의 선).
표준노드링크로 못 이은 정류장 사이는 국토지리정보원 연속수치지형도 도로중심선(--centerlines, 시도별 N3L_A0020000.zip)으로 이음 (마을길).
결과: TSV (줄 모양은 인천 파일과 같음, 첫 칸이 앱 노선 id). 서버·웹은 자료 조각 shapes/ 로 씀
"""
import argparse
import gc
import gzip
import math
import os
import pathlib
import sqlite3
import struct
import sys
import time
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_incheon_shapes as ic  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
# 공식 경로가 따로 있는 지역, 시외·고속·공항.
# 인천·대구는 전용 자료(build_incheon_shapes·build_daegu_shapes)가 있지만 인천 136개·대구 20개 노선만 들어 있어서
# 나머지는 지도에 짐작한 선으로 나왔음 (2026-12-21 시도별 점검: 대구 경로 9%, 인천 38%) → 여기서도 만들고, 전용 자료가 있으면 그것을 씀.
# 경기도 GBIS 경로이력(gbis_shapes)이 2026-10 것이라 지금 노선 3,035개 중 995개는 경로가 없었음 → gbis_shapes 가 없는 경기 노선만 여기서
SKIP = ("SEB", "JUB", "F")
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


# ── 연속수치지형도 도로중심선 (국토지리정보원, 시도마다 N3L_A0020000, 2026-12-08) ──
# 표준노드링크는 국도·지방도·큰 시군도 위주라 마을버스·농어촌버스가 다니는 마을길이 없어 절반쯤 노선을 못 그렸음
# (태안: 못 이은 구간 818곳 중 688곳은 정류장 300m 안에 표준 도로가 없음). 도로중심선은 1:5000 지도의 모든 도로라,
# 표준노드링크로 못 이은 정류장 사이만 이것으로 이음 (전북 4개 시군 시험: 노선 893개 중 359개 → 795개).
# 폭 CENTER_MIN_W m 넘는 길만, 4m 안 되는 길과 고속국도는 멀게 쳐서 큰길을 먼저 고름. 일방통행 표시는 거의 없어 양방향으로 봄
CENTER_MIN_W = 3.0
CENTER_NARROW_W, CENTER_NARROW_COST, CENTER_HIGHWAY_COST = 4.0, 1.6, 1.5
CENTER_CACHE_VER = 1
CENTER_MARGIN_DEG = (0.075, 0.095)   # 지역 정류장 범위 바깥으로 약 8km


def utmk_to_wgs84(x, y):
    """연속수치지형도 좌표(UTM-K, EPSG:5179: 원점 38°·127.5°, 가산 1000000·2000000, 축척 0.9996) → 위경도"""
    return ic.tm_inverse(x, y, lon0=127.5, lat0=38.0, fe=1_000_000.0, fn=2_000_000.0, a=6378137.0, f=1 / 298.257222101, k0=0.9996)


def _read_exact(f, n):
    b = f.read(n)
    if len(b) != n:
        raise EOFError
    return b


def read_centerlines(shp, dbf, min_w=CENTER_MIN_W):
    """도로중심선 shp·dbf(열린 파일, 앞에서부터 차례로 읽음) → 줄인 자료 {box, lb, start, lat, lng, flag}.
    좌표는 위경도 × 1e6 정수, flag 1 = 좁은 길(4m 안), 2 = 고속국도"""
    import array
    _read_exact(shp, 100)
    head = _read_exact(dbf, 32)
    n, hlen, rlen = struct.unpack("<IHH", head[4:12])
    fields = ic._dbf_fields(head + _read_exact(dbf, hlen - 32), hlen)
    fw, fd = fields["RVWD"], fields["RDDV"]
    lb, start, lat, lng, flag = array.array("i"), array.array("i"), array.array("i"), array.array("i"), array.array("b")
    for _ in range(n):
        rec = _read_exact(dbf, rlen)
        _, clen = struct.unpack(">ii", _read_exact(shp, 8))
        content = _read_exact(shp, clen * 2)
        try:
            w = float(rec[fw[0]:fw[0] + fw[1]])
        except ValueError:
            w = 0.0
        if w < min_w or struct.unpack("<i", content[:4])[0] not in (3, 13, 23):
            continue
        rddv = rec[fd[0]:fd[0] + fd[1]].decode("ascii", "replace").strip()
        nparts, npts = struct.unpack("<ii", content[36:44])
        parts = list(struct.unpack(f"<{nparts}i", content[44:44 + 4 * nparts])) + [npts]
        o = 44 + 4 * nparts
        for a, b in zip(parts, parts[1:]):
            if b - a < 2:
                continue
            pts = [utmk_to_wgs84(*struct.unpack("<dd", content[o + 16 * j:o + 16 * j + 16])) for j in range(a, b)]
            start.append(len(lat))
            for la, ln in pts:
                lat.append(round(la * 1e6))
                lng.append(round(ln * 1e6))
            las, lns = [p[0] for p in pts], [p[1] for p in pts]
            lb.extend((round(min(las) * 1e6), round(max(las) * 1e6), round(min(lns) * 1e6), round(max(lns) * 1e6)))
            flag.append((1 if w < CENTER_NARROW_W else 0) | (2 if rddv == "RDD001" else 0))
    start.append(len(lat))
    box = (min(lb[0::4]), max(lb[1::4]), min(lb[2::4]), max(lb[3::4])) if flag else (0, 0, 0, 0)
    return {"ver": CENTER_CACHE_VER, "box": box, "lb": lb, "start": start, "lat": lat, "lng": lng, "flag": flag}


class Centerlines:
    """폴더의 시도별 도로중심선(N3L_A0020000 .zip 또는 풀어 둔 .shp)을 읽어 지역마다 ic.Roads 를 만듦.
    처음 한 번 시도마다 줄인 자료(.cl, 같은 폴더)를 만들어 두고 다음부터는 그것만 읽음 (전국 shp 를 매번 읽으면 너무 오래)"""

    KEEP = 3   # 한꺼번에 들고 있는 시도 수 (지역이 시도 경계를 넘을 때 둘·셋)

    def __init__(self, folder, log=print):
        import pickle
        self.pickle, self.loaded, self.meta = pickle, {}, []
        folder = pathlib.Path(folder)
        srcs = sorted(p for p in folder.iterdir() if p.suffix.lower() == ".zip" and "A0020000" in p.name) + \
            sorted(p for p in folder.iterdir() if p.suffix.lower() == ".shp" and "A0020000" in p.name)
        for src in srcs:
            cache = src.with_suffix(".cl")
            st = src.stat()
            stamp = (st.st_size, int(st.st_mtime))
            data = None
            if cache.exists():
                with open(cache, "rb") as f:
                    head = pickle.load(f)
                if head.get("ver") == CENTER_CACHE_VER and tuple(head.get("stamp", ())) == stamp:
                    data = head
            if data is None:
                t0 = time.time()
                data = self._build(src)
                data["stamp"] = stamp
                with open(cache, "wb") as f:
                    pickle.dump({"ver": CENTER_CACHE_VER, "stamp": stamp, "box": data["box"]}, f)
                    pickle.dump(data, f)
                log(f"도로중심선 줄이기: {src.name} → 길 {len(data['flag'])}개 ({time.time() - t0:.0f}초)")
            self.meta.append((cache, tuple(data["box"])))

    @staticmethod
    def _build(src):
        if src.suffix.lower() == ".zip":
            with zipfile.ZipFile(src) as z:
                names = {pathlib.PurePath(nm).suffix.lower(): nm for nm in z.namelist() if "A0020000" in nm}
                with z.open(names[".shp"]) as shp, z.open(names[".dbf"]) as dbf:
                    return read_centerlines(shp, dbf)
        with open(src, "rb") as shp, open(src.with_suffix(".dbf"), "rb") as dbf:
            return read_centerlines(shp, dbf)

    def _data(self, cache):
        if cache not in self.loaded:
            while len(self.loaded) >= self.KEEP:
                self.loaded.pop(next(iter(self.loaded)))
            with open(cache, "rb") as f:
                self.pickle.load(f)
                self.loaded[cache] = self.pickle.load(f)
        return self.loaded[cache]

    @staticmethod
    def box_of(pts):
        dy, dx = CENTER_MARGIN_DEG
        return (round((min(p[0] for p in pts) - dy) * 1e6), round((max(p[0] for p in pts) + dy) * 1e6),
                round((min(p[1] for p in pts) - dx) * 1e6), round((max(p[1] for p in pts) + dx) * 1e6))

    def roads(self, pts):
        """정류장 점들 둘레(약 8km 더)의 도로중심선 → ic.Roads (양방향 링크). 겹치는 시도가 없으면 None"""
        y0, y1, x0, x1 = self.box_of(pts)
        r = object.__new__(ic.Roads)
        r.links, r.out, r.nodes = [], {}, set()
        r.maxw = max(CENTER_NARROW_COST, CENTER_HIGHWAY_COST)
        for cache, (a0, a1, b0, b1) in self.meta:
            if a1 < y0 or a0 > y1 or b1 < x0 or b0 > x1:
                continue
            d = self._data(cache)
            lb, start, lat, lng, flag = d["lb"], d["start"], d["lat"], d["lng"], d["flag"]
            for k in range(len(flag)):
                if lb[4 * k + 1] < y0 or lb[4 * k] > y1 or lb[4 * k + 3] < x0 or lb[4 * k + 2] > x1:
                    continue
                s, e = start[k], start[k + 1]
                geom = [(lat[j] / 1e6, lng[j] / 1e6) for j in range(s, e)]
                length = sum(ic.meters(p, q) for p, q in zip(geom, geom[1:]))
                cost = length * (CENTER_NARROW_COST if flag[k] & 1 else 1.0) * (CENTER_HIGHWAY_COST if flag[k] & 2 else 1.0)
                # 끝점이 1m 안이면 같은 교차점 (시도 파일 경계에서도 이어지게)
                f, t = f"{round(lat[s] / 10)}_{round(lng[s] / 10)}", f"{round(lat[e - 1] / 10)}_{round(lng[e - 1] / 10)}"
                for ff, tt, g in ((f, t, geom), (t, f, geom[::-1])):
                    r.out.setdefault(ff, []).append(len(r.links))
                    r.links.append((ff, tt, cost, g, length))
                r.nodes.update((f, t))
        if not r.links:
            return None
        cy, cx = r.CELL
        r.grid = {}
        for li, (_, _, _, geom, _) in enumerate(r.links):
            for si, (p, q) in enumerate(zip(geom, geom[1:])):
                for gy in range(int(min(p[0], q[0]) / cy), int(max(p[0], q[0]) / cy) + 1):
                    for gx in range(int(min(p[1], q[1]) / cx), int(max(p[1], q[1]) / cx) + 1):
                        r.grid.setdefault((gy, gx), []).append((li, si))
        r.cache, r.trees = {}, {}
        return r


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


FAR_SNAP_M = 300       # 역 광장·터미널·병원·공항 안 정류장(오송역 버스 승강장 110~120m, 남원의료원 203m, 제주국제공항 승강장 270m:
                       # 공항 안 도로가 표준노드링크·도로중심선 모두에 없어 제주 노선 72개가 빠졌음, 2026-12-09): 마지막에만 이만큼까지
FAR_LIMITS = (1.0, 1000.0, 2.0)  # 그때는 광장을 돌아 나오는 길도: 직선보다 1km 더까지 (오송역 → 오송역북문삼거리: 직선 341m, 실제 약 1.26km).
# 배수로 주면 긴 구간에서 엉뚱하게 크게 도는 길이 들어옴 (세종 430: 직선 1.6km → 5.8km)


def far_line(a, b, roads):
    """표준노드링크·도로중심선 둘 다 못 이은 구간만: 정류장을 FAR_SNAP_M 안 도로에 붙이고 넉넉한 기준으로 다시 찾음.
    세종 1003·1005(반석역~오송역)가 오송역 정류장 몇 개 때문에 노선 길을 통째로 못 얻어 앱이 직선으로 그렸음 (2026-12-08).
    다른 방법이 다 실패한 곳에만 써서 이미 그려지던 노선은 그대로"""
    if roads is None:
        return None
    roads.SNAP_M = FAR_SNAP_M
    try:
        f, s, d = FAR_LIMITS
        seg = roads.between(a, b, factor=f, slack=s, dev=d)
    finally:
        del roads.SNAP_M
    return [a] + seg + [b] if seg else None


# ── 전주 시내버스 공식 길 빌려 쓰기 (2026-12-22) ──
# 임실 201~203번처럼 전주 시내로 들어오는 이웃 시군 버스는 정류장 사이를 가장 짧은 도로로 이어서, 병무청 → 동부시장을
# 큰길(기린대로 → 충경로) 대신 골목으로 그렸음. 같은 두 정류장을 잇따라 서는 전주 노선이 있으면 그 공식 길 조각을 씀
KNOWN_STOP_M = 30.0    # 같은 정류장으로 보는 거리 (길 건너편 정류장은 순서가 달라 짝이 안 맞음)
KNOWN_LINE_M = 45.0    # 정류장이 공식 길에서 이보다 멀면 그 구간은 안 씀
KNOWN_LIMITS = (1.6, 150.0)   # 조각 길이는 직선의 1.6배+150m 까지 (공식 그림이 엉뚱하게 도는 곳은 안 씀)


def stop_places(stops, line, lim=KNOWN_LINE_M):
    """정류장마다 촘촘한 선 line 에서 지나는 자리(점 번호). 차례가 뒤로 가지 않으면서 정류장과의 거리 제곱 합이 가장 작게.
    같은 길을 갔다 돌아와도 제 방향 자리를 고름. KNOWN_LINE_M 안에 자리가 없는 정류장은 None"""
    best, back = [(0.0, -1, None)], []     # best: (지금까지 합, 점 번호, 바로 앞 후보) — 점 번호 차례, 합은 줄어듦
    for si, p in enumerate(stops):
        near = [ic.meters(p, q) for q in line]
        cand = [i for i, d in enumerate(near) if d <= lim and (i == 0 or d <= near[i - 1]) and (i + 1 == len(near) or d < near[i + 1])]
        now = []
        for i in cand:
            prev = [b for b in best if b[1] <= i]
            if prev:
                b = min(prev, key=lambda t: t[0])
                back.append((i, si, b[2]))
                now.append((b[0] + near[i] ** 2, i, len(back) - 1))
        if now:
            best = now
    out = [None] * len(stops)
    k = min(best, key=lambda t: t[0])[2]
    while k is not None:
        i, si, k = back[k]
        out[si] = i
    return out


class KnownLines:
    """전주 노선의 공식 길을 잇따른 정류장 짝마다 잘라 둔 것. between(a, b): 그 두 정류장 사이 공식 길, 없으면 None"""

    CELL = 0.0005   # 약 50m (KNOWN_STOP_M 보다 크게)

    def __init__(self, routes, lines):
        """routes {노선 id: [정류장 (위도, 경도)...]}, lines {노선 id: [(위도, 경도)...]}"""
        self.at, self.segs = {}, {}
        for rid, line in sorted(lines.items()):
            stops = routes.get(rid)
            if not stops or len(line) < 2:
                continue
            d = dense(line)
            where = stop_places(stops, d)
            for a, b, i, j in zip(stops, stops[1:], where, where[1:]):
                if i is None or j is None or j <= i:
                    continue
                seg = d[i:j + 1]
                straight = ic.meters(a, b)
                if sum(ic.meters(p, q) for p, q in zip(seg, seg[1:])) > straight * KNOWN_LIMITS[0] + KNOWN_LIMITS[1]:
                    continue
                self.segs.setdefault((a, b), []).append(seg)
        for a, b in self.segs:
            for p in (a, b):
                self.at.setdefault((int(p[0] / self.CELL), int(p[1] / self.CELL)), set()).add(p)
        # 같은 짝을 지나는 노선이 여럿이면 길이가 가운데인 것 (한 노선만 엉뚱하게 도는 그림을 피함)
        for k, v in self.segs.items():
            v.sort(key=lambda g: sum(ic.meters(p, q) for p, q in zip(g, g[1:])))
            self.segs[k] = simplify(v[(len(v) - 1) // 2], 1.0)

    def _near(self, p):
        y, x = int(p[0] / self.CELL), int(p[1] / self.CELL)
        got = [(ic.meters(p, q), q) for dy in (-1, 0, 1) for dx in (-1, 0, 1) for q in self.at.get((y + dy, x + dx), ())]
        return sorted(t for t in got if t[0] <= KNOWN_STOP_M)

    def between(self, a, b):
        near_b = self._near(b)
        got = [(da + db, self.segs[(p, q)]) for da, p in self._near(a) for db, q in near_b if (p, q) in self.segs] if near_b else []
        return list(min(got, key=lambda t: t[0])[1]) if got else None


def route_line(stops, roads, extra=None, known=None):
    """정류장 차례대로 도로로 이은 선, 도로로 이은 칸의 몫, 도로를 못 찾아 직선으로 남은 가장 긴 도로 밖 길이(m) (build_daegu_shapes.route_line 과 같은 모양).
    extra(도로중심선): 표준노드링크로 못 이은 정류장 사이만 이것으로 (도로 밖 길이도 촘촘한 이것으로 잼).
    known(KnownLines): 전주 공식 길이 있는 정류장 사이는 도로를 찾지 않고 그 길 그대로"""
    pts, matched, gap = [], 0, 0.0
    for a, b in zip(stops, stops[1:]):
        seg = known.between(a, b) if known is not None else None
        if not seg:
            seg = pair_line(a, b, roads) if ic.meters(a, b) > 30 else [a, b]
        if not seg and extra is not None:
            seg = pair_line(a, b, extra)
        if not seg:
            seg = far_line(a, b, roads) or far_line(a, b, extra)
        if seg:
            matched += 1
        else:
            gap = max(gap, (extra or roads).off_road(a, b))
            seg = [a, b]
        for p in seg:
            if not pts or ic.meters(pts[-1], p) > 1:
                pts.append(p)
    return pts, matched / max(1, len(stops) - 1), gap


def accept(line, share, gap, stops):
    return share >= MATCHED_SHARE and gap <= ic.MAX_GAP_M and ic.fits(line, stops, 40, 0.95)


def read_shapes(path):
    """노선 길 TSV(.gz 도 됨, ic.tsv_line 모양) → {노선 id: TSV 한 줄}. 파일이 없으면 {}"""
    path = pathlib.Path(path)
    if not path.exists():
        return {}
    op = gzip.open if path.suffix == ".gz" else open
    with op(path, "rt", encoding="utf-8") as f:
        return {ln.split("\t", 1)[0]: ln.rstrip("\n") for ln in f if ln.count("\t") == 2}


def line_points(tsv):
    """TSV 한 줄 → [(위도, 경도)...] (ic.tsv_line 거꾸로)"""
    _, start, deltas = tsv.split("\t")
    la, ln = (round(float(v) * 1e5) for v in start.split(","))
    pts = [(la / 1e5, ln / 1e5)]
    d = [int(v) for v in deltas.split(",") if v]
    for dy, dx in zip(d[0::2], d[1::2]):
        la, ln = la + dy, ln + dx
        pts.append((la / 1e5, ln / 1e5))
    return pts


# ── 전주 공식 노선 그림 고치기 (2026-12-08) ──
# 전주시 노선 그림(bus_nosun_drawing_common)은 점이 듬성듬성하고 예전 도로 모양이라, 풍남문 회전교차로처럼
# 섬 한가운데를 곧게 가로지름 (풍남문을 지나는 29개 노선 모두). 그림은 그대로 두고, 도로(표준노드링크·도로중심선)에서
# CUT_OFF_M 넘게 떨어진 짧은 구간만 표준노드링크의 방향 있는 도로로 바꿈 → 회전교차로를 실제처럼 돎.
# 바꾼 길이 공식 그림에서 많이 벗어나거나 되돌아가거나(지그재그) 다른 차로로 건너뛰면 그 구간은 공식 그림 그대로.
JEONJU_DRAWING = "https://apis.data.go.kr/4641000/nosun/bus_nosun_drawing_common?brtStdid={}&serviceKey={}"
CUT_STEP_M = 10.0     # 공식 그림을 이 간격의 점으로 나눠 도로에서 먼지 봄
CUT_OFF_M = 12.0      # 표준노드링크·도로중심선 모두에서 이만큼 넘게 떨어진 점 = 도로 밖
CUT_PAD = 3           # 도로 밖 구간 앞뒤로 점 3개(30m)씩 넓혀 그 사이를 도로로 다시 이음
CUT_MAX = 20          # 도로 밖 점이 이보다 많이 이어지면(200m) 고치지 않음 (회전교차로·모퉁이만)
CUT_END_M = 20.0      # 다시 이은 길의 끝이 넓힌 점에서 이만큼 넘게 떨어지면(다른 길로 건너뜀) 쓰지 않음


def jeonju_drawing(xml):
    """전주시 노선 그림 XML → [(위도, 경도)...] (응답 차례, 서버 shape.js jeonjuDrawing 과 같음)"""
    import re
    pts = []
    for m in re.finditer(r"<list[^>]*>([\s\S]*?)</list>", xml):
        y = re.search(r"<vtxy[^>]*>([^<]*)</vtxy>", m.group(1))
        x = re.search(r"<vtxx[^>]*>([^<]*)</vtxx>", m.group(1))
        try:
            pts.append((float(y.group(1)), float(x.group(1))))
        except (AttributeError, ValueError):
            continue
    return pts if len(pts) >= 2 else None


def fetch_jeonju(rid, key, opener=None):
    """전주 노선(JUB + 9자리)의 공식 노선 그림, 못 받으면 None"""
    import urllib.parse
    import urllib.request
    opener = opener or (lambda req: urllib.request.urlopen(req, timeout=30))
    k = key if "%" in key else urllib.parse.quote(key, safe="")
    req = urllib.request.Request(JEONJU_DRAWING.format(rid[3:], k), headers={"User-Agent": "TagoHub-build"})
    for _ in range(3):
        try:
            with opener(req) as r:
                return jeonju_drawing(r.read().decode("utf-8", "replace"))
        except Exception:
            time.sleep(2)
    return None


def dense(line, step=CUT_STEP_M):
    """선을 step m 간격 점으로 (원래 점 포함)"""
    out = [line[0]]
    for a, b in zip(line, line[1:]):
        k = max(1, int(ic.meters(a, b) / step))
        out += [(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k) for j in range(1, k + 1)]
    return out


def turns_back(seg, win=50.0, lim=140.0, step=5.0):
    """win m 안에서 lim 도 넘게 꺾여 되돌아가면 True (U턴·지그재그. 반지름 30m 회전교차로는 50m 에 95도쯤)"""
    d = dense(seg, step)
    legs = [(math.degrees(math.atan2((b[0] - a[0]) * 111_000, (b[1] - a[1]) * 88_000)), ic.meters(a, b))
            for a, b in zip(d, d[1:]) if ic.meters(a, b) > 0.5]
    turns = [(((y[0] - x[0] + 180) % 360) - 180, x[1]) for x, y in zip(legs, legs[1:])]   # (꺾인 각, 꺾이기 전 길이)
    for i in range(len(turns)):
        tot, run = 0.0, 0.0
        for t, ln in turns[i:]:
            tot += t
            if abs(tot) > lim:
                return True
            run += ln
            if run > win:
                break
    return False


def both_sides(seg, a, b, lim=10.0):
    """a→b 직선 양쪽으로 lim m 넘게 나가면 True (한쪽으로 도는 회전교차로가 아니라 이쪽저쪽 오가는 길)"""
    bx, by = (b[1] - a[1]) * 88_000, (b[0] - a[0]) * 111_000
    n = math.hypot(bx, by) or 1.0
    side = [((p[1] - a[1]) * 88_000 * by - (p[0] - a[0]) * 111_000 * bx) / n for p in seg]
    return max(side) > lim and min(side) < -lim


def fix_cuts(line, roads, extra=None):
    """공식 그림 line 에서 도로 밖을 가로지르는 짧은 구간을 roads(방향 있는 표준노드링크) 길로 바꿈 → (새 선, 바꾼 구간 수).
    extra(도로중심선)는 '도로 밖'을 가릴 때만 씀 (양방향이라 회전교차로를 거꾸로 돌 수 있어 길 찾기엔 안 씀)"""
    def on_road(p):
        for r in (roads, extra):
            if r is not None:
                s = r.snaps(p, k=1)
                if s and s[0][0] <= CUT_OFF_M:
                    return True
        return False

    d = dense(line)
    off = [not on_road(p) for p in d]
    # 처음·끝이 도로 밖이면(풍남문 섬 한가운데에서 시작하는 노선) 그 점은 버림
    lo, hi = 0, len(d)
    while lo < hi and off[lo]:
        lo += 1
    while hi > lo and off[hi - 1]:
        hi -= 1
    if lo > CUT_MAX or hi == lo:          # 길게 도로 밖(차고지 등)이면 그대로
        lo = 0
    if len(d) - hi > CUT_MAX:
        hi = len(d)
    out, fixed, i, done = [], 0, lo, lo     # done: 여기까지는 다시 이은 길이라 넓히지 않음
    while i < hi:
        if not off[i]:
            out.append(d[i])
            i += 1
            continue
        j = i
        while j < hi and off[j]:
            j += 1
        a, b = max(done, i - CUT_PAD), min(hi - 1, j - 1 + CUT_PAD)
        seg = None
        if j - i <= CUT_MAX and i > done and j < hi:
            seg = roads.between(d[a], d[b], factor=2.0, slack=60.0, dev=0.35)
            if seg and (ic.meters(seg[0], d[a]) > CUT_END_M or ic.meters(seg[-1], d[b]) > CUT_END_M
                        or turns_back(seg) or both_sides(seg, d[a], d[b])):
                seg = None
        if seg:
            del out[len(out) - (i - a):]
            out += seg
            fixed += 1
            i = done = b + 1
        else:
            out += d[i:j]
            i = j
    pts = []
    for p in out:
        if not pts or ic.meters(pts[-1], p) > 0.5:
            pts.append(p)
    fixed += (lo > 0) + (hi < len(d))
    return (simplify(pts) if fixed else line), fixed


# ── 공식 그림을 안내로 삼아 도로를 따라가는 선 (2026-12-23) ──
# 그림의 점이 듬성듬성해 큰 모퉁이를 100m 넘게 잘라 그림 (75번 서원로 → 홍산로). fix_cuts 는 골목 위를 지나면 '도로 위'로 보고
# 200m 넘는 구간은 안 고쳐서 놓침. 그래서 그림은 어느 길로 가는지만 알려 주고, 선은 표준노드링크(방향 있음)를 따라가게 함:
# 그림 위 FOLLOW_STEP_M 마다의 점을 가까운 도로에 붙이고, 이어지는 길이가 그림과 가장 비슷한 차례를 고름(비터비).
# 표준노드링크에 없는 작은 길은 도로중심선으로, 그것도 없으면 그림 그대로.
FOLLOW_STEP_M = 40.0
FOLLOW_SNAP_M = 32.0
FOLLOW_SIGMA_M = 12.0     # 그림이 도로에서 이만큼 떨어지는 것은 흔함
FOLLOW_SKIP_M = 450.0     # 도로에 못 붙은 점이 이만큼 이어지는 것까지는 건너뛰고 이음 (모퉁이)
FOLLOW_FAR_M = 130.0      # 이은 길이 건너뛴 그림에서 이보다 멀면 쓰지 않음


def _angle(a, b):
    return math.degrees(math.atan2((b[0] - a[0]) * 111_000, (b[1] - a[1]) * 88_000))


def _turn(x, y):
    return abs((y - x + 180) % 360 - 180)


def _samples(line, step=FOLLOW_STEP_M):
    """[(점, 그림 방향, 처음부터 m)]"""
    d = dense(line, 10.0)
    at = [0.0]
    for a, b in zip(d, d[1:]):
        at.append(at[-1] + ic.meters(a, b))
    out, nxt = [], 0.0
    for i, p in enumerate(d):
        if at[i] >= nxt or i == len(d) - 1:
            a, b = d[max(0, i - 1)], d[min(len(d) - 1, i + 1)]
            out.append((p, _angle(a, b) if ic.meters(a, b) > 1 else None, at[i]))
            nxt = at[i] + step
    return out


def _near_roads(p, ang, roads, lim, k=6):
    """p 에서 lim m 안, 그림과 같은 쪽으로 가는 도로 자리 [(거리, 링크, 시작부터 m, 점, 조각)]"""
    roads.SNAP_M = lim
    try:
        got = roads.snaps(p, k=14)
    finally:
        del roads.SNAP_M
    out = []
    for c in got:
        g = roads.links[c[1]][3]
        if ang is None or _turn(ang, _angle(g[c[4]], g[c[4] + 1])) <= 65:
            out.append(c)
    return out[:k]


def _road_path(roads, a, b, limit):
    """도로 자리 a → b 를 도로로 (길이, 거치는 링크들). limit m 안에 못 가면 None"""
    if a[1] == b[1] and b[2] >= a[2] - 12:
        return max(0.0, b[2] - a[2]), []
    left = roads.links[a[1]][4] - a[2]
    dist, prev = roads._tree(roads.links[a[1]][1], limit * roads.maxw)
    v = roads.links[b[1]][0]
    if v not in dist:
        return None
    chain, start = [], roads.links[a[1]][1]
    while v != start:
        li = prev[v]
        chain.append(li)
        v = roads.links[li][0]
    real = left + sum(roads.links[li][4] for li in chain) + b[2]
    return (real, chain[::-1]) if real <= limit else None


def _road_points(roads, a, b, chain):
    ga, gb = roads.links[a[1]][3], roads.links[b[1]][3]
    if a[1] == b[1] and not chain and b[2] >= a[2] - 12:
        return [a[3]] + (ga[a[4] + 1:b[4] + 1] if b[2] > a[2] else []) + ([b[3]] if b[2] > a[2] else [])
    out = [a[3]] + ga[a[4] + 1:]
    for li in chain:
        out += roads.links[li][3][1:]
    return out + gb[1:b[4] + 1] + [b[3]]


def _match(smp, roads, usable=None):
    """그림 점들(_samples)을 도로에 붙임 → [(처음 점 번호, 끝 점 번호, 도로 선)...] (이어지는 토막마다)"""
    runs, layer = [], None      # layer: (점 번호, [(비용, 자리, 앞 칸 번호, 거친 길)])
    layers = []

    def close():
        nonlocal layers
        if len(layers) >= 2:
            i, col = layers[-1]
            k = min(range(len(col)), key=lambda t: col[t][0])
            path = []
            for n in range(len(layers) - 1, -1, -1):
                path.append((layers[n][0], layers[n][1][k]))
                k = layers[n][1][k][2]
            path.reverse()
            pts = [path[0][1][1][3]]
            for (_, x), (_, y) in zip(path, path[1:]):
                pts += _road_points(roads, x[1], y[1], y[3])[1:]
            runs.append((path[0][0], path[-1][0], pts))
        layers = []

    for i, (p, ang, at) in enumerate(smp):
        cand = _near_roads(p, ang, roads, FOLLOW_SNAP_M)
        if not cand:
            continue
        if layers:
            gap = at - smp[layers[-1][0]][2]
            if gap > FOLLOW_SKIP_M:
                close()
        if not layers:
            layers = [(i, [(c[0] ** 2 / (2 * FOLLOW_SIGMA_M ** 2), c, None, []) for c in cand])]
            continue
        j, col = layers[-1]
        gap, limit = at - smp[j][2], (at - smp[j][2]) * 1.6 + 90
        now = []
        for c in cand:
            best = None
            for k, (cost, pc, _, _) in enumerate(col):
                r = _road_path(roads, pc, c, limit)
                if r is None:
                    continue
                w = cost + abs(r[0] - gap) / 12.0
                if best is None or w < best[0]:
                    best = (w, k, r[1])
            if best:
                now.append((best[0] + c[0] ** 2 / (2 * FOLLOW_SIGMA_M ** 2), c, best[1], best[2]))
        if now:
            layers.append((i, now))
        elif gap > 160:
            close()
            layers = [(i, [(c[0] ** 2 / (2 * FOLLOW_SIGMA_M ** 2), c, None, []) for c in cand])]
        # 가까운 점 하나가 다른 도로에만 붙은 것이면 그 점은 건너뜀
    close()
    return runs


def on_small_road(smp, i, j, extra):
    """그림 점 i~j 가 도로중심선의 작은 길을 나란히 따라감 (큰길 모퉁이를 자른 것이 아니라 정말 그 길로 감)"""
    seg = smp[i:j + 1]
    if extra is None or not seg:
        return False
    ok = sum(1 for p, a, _ in seg if any(_turn(a or 0, _angle(extra.links[c[1]][3][c[4]], extra.links[c[1]][3][c[4] + 1])) <= 20
                                         for c in _near_roads(p, a, extra, 9.0)))
    return ok >= 0.75 * len(seg)


def follow_roads(line, roads, extra=None):
    """공식 그림 line 이 가는 길을 도로 모양으로 → (선, 도로를 따라간 몫 0~1). 도로에 못 붙은 곳은 그림 그대로"""
    smp = _samples(line)
    if len(smp) < 3:
        return line, 0.0
    # 작은 길로 나란히 가는 곳을 큰길로 끌어가지 않게, 큰길에서 먼 점 토막마다 먼저 가림
    far = [not _near_roads(p, a, roads, FOLLOW_SNAP_M) for p, a, _ in smp]
    cuts, i = [], 0
    while i < len(smp):
        if not far[i]:
            i += 1
            continue
        j = i
        while j + 1 < len(smp) and far[j + 1]:
            j += 1
        if j - i >= 2 and on_small_road(smp, i, j, extra):
            cuts.append((i, j))
        i = j + 1
    runs, s = [], 0
    for a, b in cuts + [(len(smp), len(smp))]:
        if a - s >= 2:
            runs += [(x + s, y + s, g) for x, y, g in _match(smp[s:a], roads)]
        s = b + 1
    d = [p for p, _, _ in smp]
    good = []
    for x, y, g in runs:
        # 이은 길이 그림에서 너무 멀면 버림
        if y - x >= 1 and all(ic.dist_to_path(p, d[x:y + 1]) <= FOLLOW_FAR_M for p in dense(g, 25.0)):
            good.append((x, y, g))
    # 남은 토막은 도로중심선으로
    if extra is not None:
        more, s = [], 0
        for x, y, _ in good + [(len(smp) - 1, len(smp) - 1, None)]:
            if x - s >= 1:
                more += [(p + s, q + s, g) for p, q, g in _match(smp[s:x + 1], extra)
                         if q > p and all(ic.dist_to_path(t, d[s:x + 1]) <= 40 for t in dense(g, 25.0))]
            s = y
        good = sorted(good + more, key=lambda t: t[0])
    out, s, on = [], 0, 0.0
    for x, y, g in good:
        if x < s:
            continue
        out += d[s:x] if s == 0 else d[s + 1:x]
        out += g
        on += smp[y][2] - smp[x][2]
        s = y
    out += d[s + 1:] if s else d
    pts = []
    for p in out:
        if not pts or ic.meters(pts[-1], p) > 0.5:
            pts.append(p)
    return simplify(pts, 1.0), on / max(1.0, smp[-1][2])


# ── 그림이 점 두 개로 1km 넘게 건너뛴 곳 (2026-12-24) ──
# 56번 서당리 → 운곡마을: 도로는 구만리로 휘어 가는데 그림은 1.3km 직선이라 논밭을 가로질렀음. 도로에서 200m 넘게 떨어져 follow_roads 도 못 붙임.
# 그런 토막은 그 사이 정류장(도로 위에 있음)을 차례로 지나는 길로 바꿈
GAP_MIN_M = 120.0
GAP_STOP_M = 350.0
GAP_LIMITS = (1.7, 250.0)


def off_flags(d, roads, extra=None):
    """촘촘한 선 d 의 점마다 도로 밖인지 (가는 쪽이 맞는 표준노드링크 15m, 도로중심선은 방향 상관없이 나란하면 10m)"""
    out = []
    for i, p in enumerate(d):
        a, b = d[max(0, i - 1)], d[min(len(d) - 1, i + 1)]
        ang = _angle(a, b) if ic.meters(a, b) > 0.5 else None
        on = bool(_near_roads(p, ang, roads, 15.0))
        if not on and extra is not None:
            for c in _near_roads(p, None, extra, 10.0):
                g = extra.links[c[1]][3]
                t = _turn(ang, _angle(g[c[4]], g[c[4] + 1])) if ang is not None else 0
                if min(t, 180 - t) <= 25:
                    on = True
                    break
        out.append(not on)
    return out


def off_length(line, roads, extra=None):
    """선에서 도로 밖인 길이(m)"""
    d = dense(line, 10.0)
    off = off_flags(d, roads, extra)
    return sum(ic.meters(a, b) for a, b, x in zip(d, d[1:], off[1:]) if x)


def bridge_gaps(line, stops, roads, extra=None):
    """길게 도로 밖을 지나는 토막을 그 사이 정류장을 지나는 도로로 → (선, 바꾼 수). 못 찾거나 너무 돌면 그대로"""
    d = dense(line, 10.0)
    off = off_flags(d, roads, extra)
    where = stop_places(stops, d, GAP_STOP_M)
    out, i, n = [], 0, 0
    while i < len(d):
        if not off[i]:
            out.append(d[i])
            i += 1
            continue
        j = i
        # 도로를 스쳐 지나는 곳(가로지르는 길 위 몇 점)은 이어진 것으로
        while j < len(d) and (off[j] or any(off[j:j + 8])):
            j += 1
        seg, end = None, j
        run = sum(ic.meters(x, y) for x, y in zip(d[max(0, i - 1):j], d[max(0, i - 1) + 1:j + 1]))
        if i > 0 and j < len(d) and run >= GAP_MIN_M:
            # 토막 끝이 교차로에서 옆 도로에 붙으면 한 바퀴 돌아오므로, 안 되면 끝점을 조금씩 넓혀 다시
            for wa, wb in ((0, 0), (0, 4), (4, 0), (4, 4), (0, 9), (9, 0), (9, 9)):
                a, b = i - 1 - wa, j + wb
                if a < 0 or b >= len(d) or len(out) <= wa:
                    continue
                via = [st for st, w in zip(stops, where) if w is not None and a < w < b and ic.meters(st, d[a]) > 40 and ic.meters(st, d[b]) > 40]
                got, pts = [], [d[a]] + via + [d[b]]
                for x, y in zip(pts, pts[1:]):
                    g = pair_line(x, y, roads) or (pair_line(x, y, extra) if extra is not None else None)
                    if not g:
                        got = None
                        break
                    got += g if not got else g[1:]
                if got and sum(ic.meters(x, y) for x, y in zip(got, got[1:])) <= run * GAP_LIMITS[0] + GAP_LIMITS[1] and not turns_back(got):
                    seg, end = got, b
                    if wa:
                        del out[-wa:]
                    break
        if seg:
            out += seg
            n += 1
        else:
            out += d[i:j]
        i = max(i + 1, end)
    pts = []
    for p in out:
        if not pts or ic.meters(pts[-1], p) > 0.5:
            pts.append(p)
    return (simplify(pts, 1.0) if n else line), n


def better_line(old, new, stops, roads, extra=None):
    """도로를 따라가게 한 선 new 를 쓸지 (아니면 old): 도로 밖 길이가 줄고, 정류장과 덜 맞게 되지 않고, 길이가 크게 달라지지 않을 때만"""
    ln = lambda g: sum(ic.meters(a, b) for a, b in zip(g, g[1:]))
    fit = lambda g: sum(ic.dist_to_path(p, g) <= 40 for p in stops)
    if fit(new) < fit(old) or not 0.9 <= ln(new) / max(1.0, ln(old)) <= 1.15:
        return False
    return off_length(new, roads, extra) < off_length(old, roads, extra) - 20


def jeonju_stops(db_path):
    """{전주 노선 id: [(위도, 경도)...]} (정류장 차례)"""
    db = sqlite3.connect(db_path)
    per = {}
    for rid, la, ln in db.execute("""SELECT rs.route_id, COALESCE(s.lat, rs.lat), COALESCE(s.lng, rs.lng) FROM route_stops rs
                                     LEFT JOIN stops s ON s.id = rs.stop_id WHERE rs.route_id LIKE 'JUB%' ORDER BY rs.route_id, rs.seq"""):
        if la is not None and ln is not None:
            per.setdefault(rid, []).append((la, ln))
    db.close()
    return per


def jeonju_lines(net, centers, db_path, key, prev, log=print, fetch=None):
    """전주 노선마다 공식 그림을 받아 도로 밖 구간을 고친 선 → {노선 id: TSV 한 줄} (정류장과 맞는 그림은 고칠 곳이 없어도 모두).
    그림이 없거나 고쳐도 정류장의 95% 가 120m 안에 없으면, 다른 지역처럼 정류장 사이를 도로로 이은 선.
    그림을 못 받은 노선은 지난 줄(prev)을 그대로. 도로중심선이 없으면(노트북 러너) 고치지 않고 지난 줄만
    (표준노드링크만으로는 작은 길 위 그림도 '도로 밖'으로 보여 잘못 고침)"""
    routes = jeonju_stops(db_path)
    old = {rid: ln for rid, ln in prev.items() if rid.startswith("JUB") and rid in routes}
    if not routes or not key or centers is None:
        log(f"전주 공식 그림 고치기: {'인증키' if not key else '도로중심선' if centers is None else '노선'}가 없어 지난 길 {len(old)}개 그대로")
        return old
    t0 = time.time()
    pts = [p for st in routes.values() for p in st]
    roads, extra = net.roads(tm_box(pts)), centers.roads(pts)
    fetch = fetch or (lambda rid: fetch_jeonju(rid, key))
    out, got, runs = {}, 0, 0
    road_n = 0
    for rid, stops in sorted(routes.items()):
        draw = fetch(rid)
        if draw:
            got += 1
            line, fixed = fix_cuts(draw, roads, extra)
            road = bridge_gaps(follow_roads(draw, roads, extra)[0], stops, roads, extra)[0]
            if better_line(line, road, stops, roads, extra):
                line, fixed = road, fixed + 1
            if ic.fits(line, stops, 120, 0.95):
                # 고칠 곳이 없어도 넣음: 서버가 공식 그림을 못 쓰고(정류장을 달리 앎) 버스 GPS 기록 선을 줘서,
                # 앱·웹이 블록을 대각선으로 가로지르는 선을 그렸음 (420번 월드컵경기장→중인동, 2026-12-16).
                # 자료 조각은 앱·웹이 서버보다 먼저 봄
                out[rid] = ic.tsv_line(rid, line)
                runs += fixed
                continue
        # 그림이 없거나 정류장과 안 맞으면(서버도 공식 그림을 안 씀) 다른 지역처럼 정류장 사이를 도로로 이음.
        # 예전엔 이때 서버가 버스 GPS 기록으로 만든 선을 써서 블록을 대각선으로 가로질렀음 (420번 월드컵경기장→중인동, 2026-12-16)
        if len(stops) >= 2:
            line, share, gap = route_line(stops, roads, extra)
            if accept(line, share, gap, stops):
                out[rid] = ic.tsv_line(rid, simplify(line))
                road_n += 1
                continue
        if rid in old:
            out[rid] = old[rid]
    log(f"전주 공식 그림 고치기: 노선 {len(routes)}개 중 그림 {got}개, 그림을 쓴 노선 {len(out) - road_n}개 (고친 구간 {runs}곳), "
        f"그림을 못 써 도로로 이은 노선 {road_n}개 ({time.time() - t0:.0f}초)")
    return out


def route_groups(db_path, only=None):
    """{지역: {노선 id: [(위도, 경도)...]}} (SKIP 지역 빼고)"""
    db = sqlite3.connect(db_path)
    region = {rid: (reg or city or "?") for rid, reg, city in db.execute("SELECT id, region, city FROM routes")}
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "gbis_routes" in tables:
        official = {r for (r,) in db.execute("SELECT id FROM gbis_shapes")} if "gbis_shapes" in tables else set()
        for (rid,) in db.execute("SELECT id FROM gbis_routes"):
            if rid not in official:
                region.setdefault(rid, "경기")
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


JEONJU_DONE = "#전주 공식 그림"


def resume_state(out_path, done_path, groups):
    """지난번 결과에서 이어 하기: (끝낸 지역, 그 지역 노선 줄들). 끝낸 지역이 아닌 줄(멈출 때 쓰다 만 지역)은 버림"""
    out_path, done_path = pathlib.Path(out_path), pathlib.Path(done_path)
    if not out_path.exists() or not done_path.exists():
        return set(), []
    done = {ln.strip() for ln in done_path.read_text(encoding="utf-8").splitlines() if ln.strip()}
    rid_reg = {rid: reg for reg, routes in groups.items() for rid in routes}
    jeonju = JEONJU_DONE in done
    lines = []
    with open(out_path, encoding="utf-8") as f:
        for ln in f:
            if not ln.endswith("\n") or ln.count("\t") != 2:
                continue  # 멈출 때 쓰다 만 줄
            ln = ln.rstrip("\n")
            rid = ln.split("\t", 1)[0]
            reg = rid_reg.get(rid)
            if (reg is not None and reg in done) or (reg is None and jeonju and rid.startswith("JUB")):
                lines.append(ln)
    return done, lines


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True, help="국가교통정보센터 전국 표준노드링크 NODELINKDATA.zip")
    ap.add_argument("--db", default=str(ROOT / "app/src/main/assets/bus_stops.db"))
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", help="이 지역만 (쉼표로, routes.region 이름)")
    ap.add_argument("--keep", help="지난 노선 길 TSV(.gz 도 됨). 이번에 못 그린 노선은 지난 길이 지금 정류장에 맞으면 그대로 둠 "
                                   "(도로중심선 없이 돌 때 도로중심선으로 그린 길을 잃지 않게)")
    ap.add_argument("--centerlines", help="연속수치지형도 도로중심선(N3L_A0020000 .zip) 시도 파일들이 든 폴더 (없으면 표준노드링크만)")
    ap.add_argument("--jeonju-key", default=os.environ.get("TAGO_SERVICE_KEY", ""),
                    help="공공데이터포털 인증키 (전주 공식 노선 그림, 기본: 환경변수 TAGO_SERVICE_KEY)")
    ap.add_argument("--resume", action="store_true",
                    help="지난번에 중간에 멈췄으면 끝낸 지역은 건너뛰고 이어서 (끝낸 지역은 <out>.done 에 적힘)")
    a = ap.parse_args(argv)
    groups = route_groups(a.db, set(a.only.split(",")) if a.only else None)
    t0 = time.time()
    net = Network(a.nodelink)
    print(f"표준노드링크: 노드 {len(net.node_xy)}개, 링크 {len(net.link_f)}개 ({time.time() - t0:.0f}초)", flush=True)
    centers = Centerlines(a.centerlines, log=lambda m: print(m, flush=True)) if a.centerlines else None
    if centers:
        print(f"도로중심선: 시도 파일 {len(centers.meta)}개", flush=True)
    prev = read_shapes(a.keep) if a.keep else {}
    if a.keep:
        print(f"지난 노선 길: {len(prev)}개 ({a.keep})", flush=True)
    ok, tried, kept = 0, 0, 0
    # 이어 하기: 전국을 한 번에 돌리면 몇 시간 걸리고 중간에 멈출 수 있음 (2026-12-09 이 PC 에서 46/107 지역에서 멈춤).
    # 지역을 끝낼 때마다 <out>.done 에 적고, --resume 이면 끝낸 지역의 줄만 남기고 나머지 지역부터 다시
    done_path = pathlib.Path(str(a.out) + ".done")
    done, carried = resume_state(a.out, done_path, groups) if a.resume else (set(), [])
    if done:
        print(f"이어 하기: 끝낸 지역 {len(done)}개, 노선 길 {len(carried)}개 그대로", flush=True)
    with open(a.out, "w", encoding="utf-8", newline="\n") as out, open(done_path, "w", encoding="utf-8", newline="\n") as mark:
        for ln in carried:
            out.write(ln + "\n")
        for reg in sorted(done):
            mark.write(reg + "\n")
        out.flush()
        mark.flush()
        ok += len(carried)
        # 전주 공식 길을 먼저: 전주 시내로 들어오는 이웃 시군 노선이 그 길을 빌려 씀 (known)
        jj = {ln.split("\t", 1)[0]: ln for ln in carried if ln.startswith("JUB")}
        if JEONJU_DONE not in done:
            if not a.only or "전주" in a.only.split(","):
                jj = jeonju_lines(net, centers, a.db, a.jeonju_key, prev, log=lambda m: print(m, flush=True))
                for ln in jj.values():
                    out.write(ln + "\n")
                ok += len(jj)
                out.flush()
                mark.write(JEONJU_DONE + "\n")
                mark.flush()
            else:
                jj = {rid: ln for rid, ln in prev.items() if rid.startswith("JUB")}   # 다른 지역만 만들 때는 지난 전주 길
        known = KnownLines(jeonju_stops(a.db), {rid: line_points(ln) for rid, ln in jj.items()})
        print(f"전주 공식 길: 노선 {len(jj)}개에서 정류장 사이 {len(known.segs)}칸 (이웃 시군 노선이 빌려 씀)", flush=True)
        for reg, routes in sorted(groups.items(), key=lambda t: -len(t[1])):
            if reg in done:
                continue
            t1 = time.time()
            pts = [p for st in routes.values() for p in st]
            roads = net.roads(tm_box(pts))
            extra = centers.roads(pts) if centers else None
            got = 0
            for rid, stops in sorted(routes.items()):
                if len(stops) < 2:
                    continue
                tried += 1
                line, share, gap = route_line(stops, roads, extra, known)
                if accept(line, share, gap, stops):
                    out.write(ic.tsv_line(rid, simplify(line)) + "\n")
                    got += 1
                elif rid in prev and ic.fits(line_points(prev[rid]), stops, 40, 0.95):
                    out.write(prev[rid] + "\n")
                    got += 1
                    kept += 1
            ok += got
            out.flush()
            mark.write(reg + "\n")
            mark.flush()
            n_roads, n_extra = len(roads.links), len(extra.links) // 2 if extra else 0
            del roads, extra
            gc.collect()
            print(f"{reg}: 노선 {len(routes)}개 중 {got}개 (도로 {n_roads}개, 중심선 {n_extra}개, {time.time() - t1:.0f}초)", flush=True)
    print(f"전국 노선 길: {tried}개 중 저장 {ok}개 (그중 지난 길 그대로 {kept}개) → {a.out}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
