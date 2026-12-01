"""대구 노선 길 만들기 시험 (인터넷 없이): python pipeline/test_build_daegu_shapes.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_daegu_shapes as d  # noqa: E402
ic_meters = d.ic.meters


def test_east_belt_origin():
    # 동부원점(38°, 129°) 은 (200000, 600000)
    la, ln = d.kgd_east_to_wgs84(200000, 600000)
    assert abs(la - 38) < 1e-9 and abs(ln - 129) < 1e-9


def test_east_belt_daegu_stop():
    # 대구 SHP 칠곡시장건너(bs_20260902, 7021005200) 좌표 → 대구 북구 칠곡 언저리
    la, ln = d.kgd_east_to_wgs84(159453.834, 371829.046)
    assert 35.93 < la < 35.96 and 128.54 < ln < 128.57


class FakeRoads:
    def off_road(self, p, q):
        return ic_meters(p, q)   # 모두 도로 밖으로

    def between(self, a, b, factor=1.25, slack=60.0, dev=0.3):
        # 첫 구간만 도로를 찾음 (빠듯한 기준에서)
        if a == (35.0, 128.0) and factor < 1.5:
            return [a, (35.001, 128.0005), b]
        return None


def test_route_line_share_and_fallback():
    stops = [(35.0, 128.0), (35.002, 128.0), (35.004, 128.0)]
    line, share, gap = d.route_line(stops, FakeRoads())
    assert (35.001, 128.0005) in line and line[-1] == (35.004, 128.0)
    assert share == 0.5     # 두 구간 중 하나만 도로
    assert 200 < gap < 250  # 못 찾은 직선 약 222m


def test_bus_roads_covers():
    bus = d.BusRoads([[(35.0, 128.0), (35.0, 128.01)]])
    assert bus.covers([(35.0, 128.002), (35.0, 128.008)])
    assert not bus.covers([(35.01, 128.002), (35.01, 128.008)])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
    print("ALL PASSED")
