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


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
    print("ALL PASSED")
