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


def test_bis_route_stops_and_write():
    import sqlite3
    import build_data as bd
    node = [
        {"노드아이디": "1690000001", "노드명칭": "교차로", "노드정류소구분": "0", "X좌표": "175322", "Y좌표": "444369"},
        {"노드아이디": "169000010", "노드명칭": "가정역", "노드정류소구분": "2", "X좌표": "175322", "Y좌표": "444369"},
        {"노드아이디": "169000011", "노드명칭": "신현쇼핑", "노드정류소구분": "2", "X좌표": "175400", "Y좌표": "444200"},
        {"노드아이디": "169000012", "노드명칭": "새 정류소", "노드정류소구분": "2", "X좌표": "175500", "Y좌표": "444100"},
    ]
    head = ["노선아이디", "링크순번", "논리링크시작노드아이디", "논리링크종료노드아이디", "상하행구분"]
    link = [dict(zip(head, r)) for r in [("168000033", "1", "169000010", "1690000001", "상행"), ("168000033", "2", "1690000001", "169000011", "상행"),
                                         ("168000033", "3", "169000011", "169000012", "하행")]]
    seqs, stops = b.bis_route_stops(node, link)
    assert seqs["168000033"] == [("169000010", "0"), ("169000011", "1"), ("169000012", "1")]
    db = sqlite3.connect(":memory:")
    db.executescript("""CREATE TABLE routes(id TEXT PRIMARY KEY, start_node TEXT, end_node TEXT);
        CREATE TABLE route_stops(route_id TEXT, seq INTEGER, stop_id TEXT, name TEXT, lat REAL, lng REAL, updown TEXT, PRIMARY KEY(route_id, seq));
        INSERT INTO routes VALUES('ICB168000033', NULL, NULL);
        INSERT INTO route_stops VALUES('ICB168000033', 1, 'ICB000', '', NULL, NULL, '0');""")
    assert bd.write_incheon_bis_stops(db, (seqs, stops), {"ICB169000010", "ICB169000011"}) == 1
    rows = db.execute("SELECT seq, stop_id, name, updown FROM route_stops ORDER BY seq").fetchall()
    assert rows == [(1, "ICB169000010", "", "0"), (2, "ICB169000011", "", "1"), (3, "ICB169000012", "새 정류소", "1")]
    assert db.execute("SELECT start_node, end_node FROM routes").fetchone() == ("ICB169000010", "ICB169000012")
    assert bd.write_incheon_bis_stops(db, None, set()) == 0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
    print("ALL PASSED")
