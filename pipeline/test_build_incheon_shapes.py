"""인천 노선 길 만들기 시험 (인터넷 없이): python pipeline/test_build_incheon_shapes.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_incheon_shapes as b  # noqa: E402


def test_bessel_tm_matches_our_stop():
    # 인천 BIS 노드현황의 백마장입구(166000390) X·Y → 앱 정류장 ICB166000390 (37.5012, 126.721703) 과 1m 안
    la, ln = b.to_wgs84(175322, 444369)
    assert b.meters((la, ln), (37.5012, 126.721703)) < 1


def test_grs80_tm():
    # 표준노드링크 원점(38°, 127°) 은 (200000, 600000)
    la, ln = b.grs80_to_wgs84(200000, 600000)
    assert abs(la - 38) < 1e-9 and abs(ln - 127) < 1e-9


def rows(*items):
    head = ["노선아이디", "링크아이디", "링크시작노드아이디", "링크종료노드아이디", "논리링크시작노드아이디", "논리링크종료노드아이디", "링크순번"]
    return [dict(zip(head, it)) for it in items]


COORDS = {"N1": (37.50, 126.70), "S1": (37.5005, 126.70), "N2": (37.501, 126.70), "N3": (37.501, 126.701)}


def test_route_lines_keeps_stops_without_roads():
    # 같은 링크 L1 이 정류소 S1 로 나뉘어도 직선일 때는 S1 을 지남 (예전엔 묶으면서 빠져 정류장을 건너뛰었음)
    r = rows(("1", "L1", "N1", "N2", "N1", "S1", "1"), ("1", "L1", "N1", "N2", "S1", "N2", "2"), ("1", "L2", "N2", "N3", "N2", "N3", "3"))
    lines = b.route_lines(r, COORDS, {"ICB1"})
    assert lines["ICB1"] == [COORDS["N1"], COORDS["S1"], COORDS["N2"], COORDS["N3"]]


class FakeRoads:
    def off_road(self, p, q):
        return 0.0

    def between(self, a, c, factor=1.25, slack=60.0, dev=0.3):
        # N1→N2 는 조금 굽은 도로
        if a == COORDS["N1"] and c == COORDS["N2"]:
            return [COORDS["N1"], (37.5005, 126.70005), COORDS["N2"]]
        return None


def test_route_lines_uses_road_shape_between_link_ends():
    r = rows(("1", "L1", "N1", "N2", "N1", "S1", "1"), ("1", "L1", "N1", "N2", "S1", "N2", "2"), ("1", "L2", "N2", "N3", "N2", "N3", "3"))
    line = b.route_lines(r, COORDS, None, FakeRoads())["ICB1"]
    assert (37.5005, 126.70005) in line and line[-1] == COORDS["N3"]


def test_cut_trims_to_stops():
    line = [(37.50, 126.70), (37.501, 126.70), (37.502, 126.70)]
    got = b.cut(line, (37.5005, 126.7001), (37.5015, 126.7001))
    assert abs(got[0][0] - 37.5005) < 1e-6 and abs(got[-1][0] - 37.5015) < 1e-6 and (37.501, 126.70) in got


def test_fits():
    line = [(37.50, 126.70), (37.51, 126.70)]
    assert b.fits(line, [(37.505, 126.7005)])          # 약 44m
    assert not b.fits(line, [(37.505, 126.703)])       # 약 260m


def test_tsv_line_round_trip():
    pts = [(37.45, 126.7), (37.4501, 126.6998)]
    assert b.tsv_line("ICB1", pts) == "ICB1\t37.45000,126.70000\t10,-20"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
    print("ALL PASSED")
