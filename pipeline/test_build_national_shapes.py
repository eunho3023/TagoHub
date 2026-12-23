"""전국 노선 길 만들기 시험 (인터넷 없이): python pipeline/test_build_national_shapes.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_national_shapes as n  # noqa: E402

m = n.ic.meters


def test_tm_box_center():
    # 중부원점(38°, 127°) 은 TM (200000, 600000) 언저리, 범위는 MARGIN_M 넉넉히
    x0, x1, y0, y1 = n.tm_box([(38.0, 127.0)])
    assert abs((x0 + x1) / 2 - 200_000) < 1 and abs((y0 + y1) / 2 - 600_000) < 1
    assert abs((x1 - x0) / 2 - n.MARGIN_M) < 1


def test_simplify_drops_points_on_straight_road():
    line = [(35.0, 128.0 + k * 0.0001) for k in range(50)] + [(35.001, 128.0049)]
    s = n.simplify(line)
    assert s[0] == line[0] and s[-1] == line[-1] and len(s) == 3


class FakeRoads:
    """첫 구간은 한 블록 돌아야만(넉넉한 기준) 찾고, 둘째 구간은 정류장이 도로에서 멀어 100m 로 넓혀야 찾음"""
    CELL = (0.002, 0.0025)
    SNAP_M = 35

    def snaps(self, q, k=4):
        return [] if q == (35.004, 128.0) and self.SNAP_M == 35 else [(0, 0, 0, q, 0)]

    def between(self, a, b, factor=1.25, slack=60.0, dev=0.3):
        if a == (35.0, 128.0):
            return [a, (35.001, 128.001), b] if factor >= 2.5 else None
        if b == (35.004, 128.0):
            return [(35.002, 128.0), (35.0039, 128.0)] if self.SNAP_M == 100 else None
        return None

    def off_road(self, p, q):
        return m(p, q)


def test_route_line_detour_and_wide_snap():
    stops = [(35.0, 128.0), (35.002, 128.0), (35.004, 128.0), (35.006, 128.0)]
    line, share, gap = n.route_line(stops, FakeRoads())
    assert (35.001, 128.001) in line            # 한 블록 돌아가는 길
    assert (35.0039, 128.0) in line and (35.004, 128.0) in line   # 도로에서 정류장까지 짧게
    assert abs(share - 2 / 3) < 1e-9           # 셋째 구간은 못 찾음
    assert 200 < gap < 250
    assert not n.accept(line, share, gap, stops)


class PlazaRoads(FakeRoads):
    """역 광장 정류장(35.004, 128.0): 150m 로 넓히고 광장을 돌아 나오는 넉넉한 기준이어야만 찾음"""

    def snaps(self, q, k=4):
        return [(0, 0, 0, q, 0)]

    def between(self, a, b, factor=1.25, slack=60.0, dev=0.3):
        if self.SNAP_M == n.FAR_SNAP_M and factor >= n.FAR_LIMITS[0] and dev >= n.FAR_LIMITS[2]:
            return [(35.0025, 128.001), (35.0035, 128.001)]
        return None


def test_far_line_only_when_everything_else_fails():
    stops = [(35.0, 128.0), (35.004, 128.0)]
    line, share, gap = n.route_line(stops, PlazaRoads())
    assert share == 1.0 and gap == 0
    assert line == [stops[0], (35.0025, 128.001), (35.0035, 128.001), stops[1]]
    # 보통 기준으로 찾히는 구간은 그 길 그대로 (넉넉한 기준을 쓰지 않음)
    line, share, _ = n.route_line([(35.0, 128.0), (35.002, 128.0)], FakeRoads())
    assert share == 1.0 and (35.001, 128.001) in line
    assert not hasattr(PlazaRoads(), "SNAP_M") or PlazaRoads().SNAP_M == 35   # 넓힌 기준은 끝나면 되돌림


# ── 도로중심선 (연속수치지형도 N3L_A0020000, UTM-K) ──
def _shp_dbf(lines):
    """[(UTM-K 점들, 폭 m, 도로 구분)] → (shp 바이트, dbf 바이트): 실제 파일과 같은 모양의 작은 가짜"""
    import struct
    recs = []
    for k, (pts, _, _) in enumerate(lines, 1):
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        c = struct.pack("<i4dii", 3, min(xs), min(ys), max(xs), max(ys), 1, len(pts)) + struct.pack("<i", 0)
        c += b"".join(struct.pack("<dd", *p) for p in pts)
        recs.append(struct.pack(">ii", k, len(c) // 2) + c)
    shp = bytes(100) + b"".join(recs)
    fields = [("UFID", 34), ("RDDV", 6), ("RVWD", 13)]
    rlen = 1 + sum(w for _, w in fields)
    hlen = 32 + 32 * len(fields) + 1
    head = struct.pack("<B3BIHH20x", 3, 126, 12, 8, len(lines), hlen, rlen)
    for name, w in fields:
        head += name.encode().ljust(11, b"\0") + b"C" + bytes(4) + bytes([w, 0]) + bytes(14)
    head += b"\r"
    body = b"".join(b" " + b"x".ljust(34) + rd.encode().ljust(6) + f"{wd:.5e}".encode().rjust(13) for _, wd, rd in lines)
    return shp, head + body


# 전북 임실 언저리 UTM-K: A(0,0) → B(300m 동) → C(300m 동, 400m 북). 2m 길(농로)은 버림
X0, Y0 = 960_000.0, 1_730_000.0
ROADS = [([(X0, Y0), (X0 + 150, Y0), (X0 + 300, Y0)], 6.0, "RDD000"),
         ([(X0 + 300, Y0), (X0 + 300, Y0 + 400)], 3.5, "RDD000"),
         ([(X0, Y0), (X0 + 300, Y0 + 400)], 2.0, "RDD000")]


def test_read_centerlines_keeps_wide_roads():
    import io
    shp, dbf = _shp_dbf(ROADS)
    d = n.read_centerlines(io.BytesIO(shp), io.BytesIO(dbf))
    assert len(d["flag"]) == 2 and list(d["flag"]) == [0, 1]          # 2m 길은 빠지고, 3.5m 는 "좁은 길"
    a = n.utmk_to_wgs84(X0, Y0)
    assert abs(d["lat"][0] / 1e6 - a[0]) < 1e-6 and abs(d["lng"][0] / 1e6 - a[1]) < 1e-6
    assert 35.4 < a[0] < 35.8 and 127.0 < a[1] < 127.3


class NoRoads:
    """표준노드링크에 길이 없는 곳 (정류장 근처에 도로가 없음)"""
    CELL = (0.002, 0.0025)
    SNAP_M = 35

    def snaps(self, q, k=4):
        return []

    def between(self, a, b, factor=1.25, slack=60.0, dev=0.3):
        return None

    def off_road(self, p, q):
        return m(p, q)


def test_centerlines_fill_gaps_left_by_nodelink():
    import tempfile, zipfile
    shp, dbf = _shp_dbf(ROADS)
    with tempfile.TemporaryDirectory() as d:
        with zipfile.ZipFile(pathlib.Path(d) / "(B021)연속수치지도(전북특별자치도)_N3L_A0020000.zip", "w") as z:
            z.writestr("N3L_A0020000.shp", shp)
            z.writestr("N3L_A0020000.dbf", dbf)
        c = n.Centerlines(d, log=lambda _m: None)
        assert len(c.meta) == 1 and (pathlib.Path(d) / "(B021)연속수치지도(전북특별자치도)_N3L_A0020000.cl").exists()
        a, b, cc = n.utmk_to_wgs84(X0 + 10, Y0 + 5), n.utmk_to_wgs84(X0 + 300, Y0 + 100), n.utmk_to_wgs84(X0 + 295, Y0 + 390)
        stops = [a, b, cc]
        roads = c.roads(stops)
        assert len(roads.links) == 4                     # 두 길 × 양방향
        assert n.route_line(stops, NoRoads())[1] == 0     # 표준노드링크만으로는 못 이음
        line, share, gap = n.route_line(stops, NoRoads(), roads)
        assert share == 1.0 and gap == 0.0
        corner = n.utmk_to_wgs84(X0 + 300, Y0)
        assert any(m(p, corner) < 3 for p in line)       # 대각선(2m 농로)이 아니라 모퉁이를 돌아감
        assert n.accept(line, share, gap, stops)
        # 다시 열면 줄인 자료(.cl)를 그대로 씀
        c2 = n.Centerlines(d, log=lambda _m: (_ for _ in ()).throw(AssertionError("다시 줄이면 안 됨")))
        assert len(c2.roads(stops).links) == 4
        c2.loaded.clear(); c.loaded.clear()


def test_keep_reads_previous_shapes():
    """--keep: 지난 노선 길 TSV(.gz)를 읽고, 한 줄을 점으로 되돌리면 tsv_line 과 같은 점 (주간 갱신이 도로중심선 길을 잃지 않게)"""
    import gzip, tempfile
    pts = [(35.81491, 127.15137), (35.81502, 127.15201), (35.81388, 127.15333)]
    line = n.ic.tsv_line("JJB1", pts)
    assert n.line_points(line) == pts
    with tempfile.TemporaryDirectory() as d:
        p = pathlib.Path(d) / "prev.tsv.gz"
        with gzip.open(p, "wt", encoding="utf-8") as f:
            f.write(line + "\n" + "잘못된 줄\n")
        got = n.read_shapes(p)
        assert got == {"JJB1": line}
        assert n.ic.fits(n.line_points(got["JJB1"]), pts, 40, 0.95)
        assert n.read_shapes(pathlib.Path(d) / "없음.tsv") == {}


# ── 전주 공식 그림 고치기: 회전교차로 한가운데를 가로지르는 구간만 도로로 ──
C0 = (35.8135, 127.1476)            # 풍남문 언저리


def _off(dx, dy):
    """C0 에서 동쪽 dx m, 북쪽 dy m"""
    return (C0[0] + dy / 111_000, C0[1] + dx / 88_000)


RING = [_off(30 * n.math.cos(t * n.math.pi / 12), 30 * n.math.sin(t * n.math.pi / 12)) for t in range(25)]   # 반지름 30m


class RingRoads:
    """서쪽·동쪽 길 + 반지름 30m 회전교차로. detour: between 이 돌려줄 길 (None 이면 링 북쪽 반 바퀴)"""
    CELL = (0.002, 0.0025)
    SNAP_M = 35

    def __init__(self, detour=None):
        self.detour = detour
        self.lines = [[_off(-300, 0), _off(-30, 0)], [_off(30, 0), _off(300, 0)], RING]

    def snaps(self, q, k=4):
        d = min(n.ic.dist_to_path(q, ln) for ln in self.lines)
        return [(d, 0, 0, q, 0)] if d <= self.SNAP_M else []

    def between(self, a, b, factor=1.25, slack=60.0, dev=0.3):
        if self.detour is not None:
            return self.detour
        north = [p for p in reversed(RING[:13])]      # 서쪽(180도) → 북쪽 → 동쪽(0도)
        return [a] + north + [b]


def test_fix_cuts_goes_round_the_roundabout():
    line = [_off(-200, 0), _off(200, 0)]            # 공식 그림: 섬 한가운데를 곧게
    new, fixed = n.fix_cuts(line, RingRoads())
    assert fixed == 1
    assert min(n.ic.dist_to_path(C0, [p, q]) for p, q in zip(new, new[1:])) > 25     # 섬을 가로지르지 않음
    assert m(new[0], line[0]) < 1 and m(new[-1], line[-1]) < 1                      # 앞뒤는 공식 그림 그대로
    # 이쪽저쪽 오가는 길(지그재그)이면 고치지 않고 공식 그림 그대로
    zig = [_off(-60, 0), _off(-20, 25), _off(20, -25), _off(60, 0)]
    assert n.fix_cuts(line, RingRoads(detour=zig)) == (line, 0)
    # 도로 위만 지나는 선은 그대로
    on = [_off(-300, 0), _off(-40, 0)]
    assert n.fix_cuts(on, RingRoads()) == (on, 0)


def test_turns_back_and_jeonju_drawing():
    assert n.turns_back([_off(0, 0), _off(100, 0), _off(100, 5), _off(0, 5)])          # U턴
    assert not n.turns_back(RING[:19])                                                 # 회전교차로 3/4 바퀴
    xml = ('<RFC30><routeList class="array"><list class="object"><linkId>1</linkId><vtxx type="string">127.1</vtxx>'
           '<vtxy type="string">35.8</vtxy></list><list><vtxx>127.2</vtxx><vtxy>35.9</vtxy></list><list><vtxx>x</vtxx></list></routeList></RFC30>')
    assert n.jeonju_drawing(xml) == [(35.8, 127.1), (35.9, 127.2)]
    assert n.jeonju_drawing("<RFC30/>") is None


def test_jeonju_lines_keeps_previous_without_centerlines():
    """도로중심선이 없으면(노트북 러너) 고치지 않고, 지난 파일의 전주 줄을 지금 있는 노선만 그대로"""
    import sqlite3, tempfile
    with tempfile.TemporaryDirectory() as d:
        db = pathlib.Path(d) / "s.db"
        c = sqlite3.connect(db)
        c.executescript("CREATE TABLE stops (id TEXT, lat REAL, lng REAL); CREATE TABLE route_stops (route_id TEXT, seq INT, stop_id TEXT, lat REAL, lng REAL);"
                        "INSERT INTO route_stops VALUES ('JUB305001814', 1, 's1', 35.81, 127.14), ('JUB305001814', 2, 's2', 35.82, 127.15);")
        c.commit(); c.close()
        prev = {"JUB305001814": "JUB305001814\tx\ty", "JUB305009999": "JUB305009999\tx\ty", "TSB1": "TSB1\tx\ty"}
        got = n.jeonju_lines(None, None, db, "key", prev, log=lambda _m: None)
        assert got == {"JUB305001814": prev["JUB305001814"]}


def test_jeonju_lines_falls_back_to_roads_when_drawing_misses_stops():
    """전주 그림이 정류장과 안 맞으면 정류장 사이를 도로로 이은 선, 맞으면 고칠 곳이 없어도 그림 그대로 넣음"""
    import sqlite3, tempfile
    with tempfile.TemporaryDirectory() as d:
        db = pathlib.Path(d) / "s.db"
        c = sqlite3.connect(db)
        c.executescript("CREATE TABLE stops (id TEXT, lat REAL, lng REAL); CREATE TABLE route_stops (route_id TEXT, seq INT, stop_id TEXT, lat REAL, lng REAL);"
                        "INSERT INTO route_stops VALUES ('JUB1', 1, 'a', 35.80, 127.10), ('JUB1', 2, 'b', 35.81, 127.10),"
                        "('JUB2', 1, 'a', 35.80, 127.10), ('JUB2', 2, 'b', 35.81, 127.10);")
        c.commit(); c.close()

        class Fake:
            def roads(self, _box):
                return self
        far = [(35.90, 127.30), (35.91, 127.30)]           # JUB1 그림: 정류장에서 멀리
        near = [(35.80, 127.10), (35.81, 127.10)]          # JUB2 그림: 정류장 위
        draws = {"JUB1": far, "JUB2": near}
        road = [(35.80, 127.10), (35.805, 127.1001), (35.81, 127.10)]
        saved = n.fix_cuts, n.route_line, n.follow_roads, n.bridge_gaps, n.better_line
        try:
            n.fix_cuts = lambda line, roads, extra=None: (line, 0)
            n.follow_roads = lambda line, roads, extra=None: (line, 0)
            n.bridge_gaps = lambda line, stops, roads, extra=None: (line, 0)
            n.better_line = lambda *a: False
            n.route_line = lambda stops, roads, extra=None: (list(road), 1.0, 0.0)
            got = n.jeonju_lines(Fake(), Fake(), db, "key", {}, log=lambda _m: None, fetch=draws.get)
        finally:
            n.fix_cuts, n.route_line, n.follow_roads, n.bridge_gaps, n.better_line = saved
        assert sorted(got) == ["JUB1", "JUB2"]
        assert got["JUB1"] == n.ic.tsv_line("JUB1", n.simplify(road))                                                # 도로선
        assert got["JUB2"] == n.ic.tsv_line("JUB2", near)                                                              # 그림


def test_known_lines_lend_jeonju_path_in_the_same_direction():
    """전주 공식 길이 있는 정류장 사이는 골목 지름길 대신 그 길. 갔다 돌아오는 노선도 제 방향 조각, 반대 방향으로는 안 빌림"""
    a, b, c = (35.820, 127.150), (35.822, 127.150), (35.822, 127.152)
    # a → b 는 옆길(127.1512)로 돌고, b → c 로 갔다가 같은 길을 되돌아 b 를 다시 지남
    line = [a, (35.820, 127.1512), (35.822, 127.1512), b, c, b]
    known = n.KnownLines({"JUB1": [a, b, c]}, {"JUB1": line})
    seg = known.between((35.82001, 127.15001), b)
    assert seg and any(abs(p[1] - 127.1512) < 1e-6 for p in seg)            # 옆길 그대로
    assert known.between(b, c) and known.between(b, a) is None                 # 반대 방향은 없음
    assert known.between(a, (35.8225, 127.150)) is None                         # 55m 떨어진 다른 정류장
    got = n.route_line([a, b], FakeRoads(), None, known)
    assert got[1] == 1.0 and any(abs(p[1] - 127.1512) < 1e-6 for p in got[0])
    # 직선보다 너무 멀리 도는 그림(222m 를 1.3km 로)은 안 빌림
    far = [a, (35.820, 127.156), (35.822, 127.156), b]
    assert n.KnownLines({"JUB1": [a, b]}, {"JUB1": far}).segs == {}


def test_bridge_gaps_follows_road_between_stops():
    """그림이 1km 넘게 들판을 곧게 지나면 그 사이 정류장을 지나는 도로로 (전주 56번 서당리~운곡마을, 2026-12-23 사용자)"""
    real = n.pair_line, n.off_flags
    a, b = (35.900, 127.150), (35.910, 127.150)
    corner, stop = (35.905, 127.154), (35.905, 127.1541)
    try:
        # 도로는 동쪽으로 꺾어 정류장을 지남. 그림은 곧은 선이고 가운데 90% 가 도로 밖
        n.off_flags = lambda d, roads, extra=None: [35.9005 < p[0] < 35.9095 for p in d]
        n.pair_line = lambda x, y, roads, *r, **k: [x, corner, y] if roads else None
        line, k = n.bridge_gaps([a, b], [a, stop, b], None)
        assert (line, k) == ([a, b], 0)                       # 이을 도로가 없으면 그대로
        n.pair_line = lambda x, y, roads, *r, **k: [x, y]
        line, k = n.bridge_gaps([a, b], [a, b], object())
        assert k == 1 and n.ic.meters(line[0], a) < 1 and n.ic.meters(line[-1], b) < 1   # 양 끝은 그대로
        # 직선보다 훨씬 멀리 도는 길은 쓰지 않음
        n.pair_line = lambda x, y, roads, *r, **k: [x, (35.905, 127.200), y]
        assert n.bridge_gaps([a, b], [a, b], object())[1] == 0
    finally:
        n.pair_line, n.off_flags = real


def test_better_line_only_when_it_helps():
    real = n.off_length
    a, m, b = (35.900, 127.150), (35.905, 127.1502), (35.910, 127.150)
    try:
        off = {2: 900.0, 3: 100.0}
        n.off_length = lambda g, roads, extra=None: off[len(g)]
        assert n.better_line([a, b], [a, m, b], [a, b], None)
        off[3] = 890.0
        assert not n.better_line([a, b], [a, m, b], [a, b], None)          # 거의 안 줄면 그대로
        off[3] = 0.0
        assert not n.better_line([a, b], [a, (35.905, 127.160), b], [a, b], None)   # 길이가 크게 늘면 그대로
        assert not n.better_line([a, b], [a, m, (35.9099, 127.1510)], [a, b], None)  # 정류장에서 멀어지면 그대로
    finally:
        n.off_length = real


def test_resume_keeps_only_finished_regions():
    """중간에 멈춘 뒤 --resume: 끝낸 지역의 줄만 남기고, 쓰다 만 지역·쓰다 만 줄은 버림"""
    import tempfile
    groups = {"남원": {"NWB1": [(35.4, 127.4)], "NWB2": [(35.4, 127.4)]}, "제주": {"JEB1": [(33.5, 126.5)]}}
    with tempfile.TemporaryDirectory() as d:
        out, done = pathlib.Path(d) / "o.tsv", pathlib.Path(d) / "o.tsv.done"
        assert n.resume_state(out, done, groups) == (set(), [])          # 처음이면 아무것도 없음
        out.write_text("NWB1\t35.4,127.4\t1,1\nNWB2\t35.4,127.4\t2,2\nJEB1\t33.5,126.5\t3,3\nJEB2\t33.5,126", encoding="utf-8")
        done.write_text("남원\n", encoding="utf-8")
        regs, lines = n.resume_state(out, done, groups)
        assert regs == {"남원"}
        assert [ln.split("\t")[0] for ln in lines] == ["NWB1", "NWB2"]
        # 전주 공식 그림을 끝냈으면 전주(JUB) 줄도 남김
        out.write_text("JUB9\t35.8,127.1\t1,1\nNWB1\t35.4,127.4\t1,1\n", encoding="utf-8")
        done.write_text("남원\n" + n.JEONJU_DONE + "\n", encoding="utf-8")
        assert [ln.split("\t")[0] for ln in n.resume_state(out, done, groups)[1]] == ["JUB9", "NWB1"]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
    print("ALL PASSED")
