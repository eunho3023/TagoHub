"""국도·지방도 소통 링크 모양 만들기 시험 (인터넷 없이): python pipeline/test_build_road_links.py
빈 링크 잇기(bridges)가 너무 많이·잘못 잇지 않는지 본다 (2026-12-21 진단 "도로 연결 알고리즘 테스트 보강")"""
import pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_road_links as br


def link(fn, tn, rank="103", name="국도1호선"):
    # build_car_tiles.read_links 꼴: (시작, 끝, 제한속도, 등급, 연결로, 이름, x들, y들)
    return (fn, tn, 60, rank, False, name, [0.0, 1.0], [0.0, 1.0])


def chain(n, **kw):
    """1→2→…→n+1 한 줄 링크 L1..Ln"""
    return {f"L{i}": link(str(i), str(i + 1), **kw) for i in range(1, n + 1)}


def test_bridges_needs_data_both_sides():
    cand = chain(7)
    # L1, L7 에 자료 → 가운데 L2~L6 (5개)는 앞뒤 5링크 안에 둘 다 있음
    assert br.bridges(cand, {"L1", "L7"}, hops=5) == {"L2", "L3", "L4", "L5", "L6"}
    # 3링크로는 앞뒤 둘 다 3 안인 가운데 L4 만
    assert br.bridges(cand, {"L1", "L7"}, hops=3) == {"L4"}
    # 한쪽에만 자료 → 잇지 않음 (끝없이 칠하지 않게)
    assert br.bridges(cand, {"L1"}, hops=5) == set()


def test_bridges_too_long_gap_not_filled():
    cand = chain(13)
    # 빈 링크 11개: 어느 링크도 앞뒤 5링크 안에 자료가 둘 다 있지 않음 → 하나도 잇지 않음
    assert br.bridges(cand, {"L1", "L13"}, hops=5) == set()


def test_bridges_same_road_only():
    cand = chain(3)
    cand["L2"] = link("2", "3", name="지방도7호선")   # 가운데만 다른 길
    assert br.bridges(cand, {"L1", "L3"}, hops=5) == set()
    cand = chain(3)
    cand["L2"] = link("2", "3", rank="106")           # 등급이 다름
    assert br.bridges(cand, {"L1", "L3"}, hops=5) == set()


def test_bridges_skip_city_and_uturn():
    cand = chain(3, rank=br.CITY, name="큰길")
    assert br.bridges(cand, {"L1", "L3"}, hops=5) == set()   # 광역시 큰길은 잇지 않음
    # 되돌아가는 반대 방향 링크(3→2)는 따라가지 않음: L2 뒤엔 반대 방향 R 만 있고 자료는 R 에만
    cand = {"L1": link("1", "2"), "L2": link("2", "3"), "R": link("3", "2")}
    assert br.bridges(cand, {"L1", "R"}, hops=5) == set()


def test_town_tiles_and_ids():
    import json, os, tempfile
    links = {"3050000001": link("1", "2", rank="107"), "3050000002": link("2", "3", rank="107"),
             "1210000001": link("5", "6", rank="107"), "3050000003": link("3", "4", rank="103")}
    links = {k: (*v[:6], [200000.0, 200100.0], [500000.0, 500100.0]) for k, v in links.items()}
    t = br.build_town(links, {"3050000001", "1210000001", "3050000003"})   # 자료 없는 것·서울·국도는 뺌
    assert [r[0] for v in t.values() for r in v] == ["3050000001"] and next(iter(t.values()))[0][4] == 1
    slow = {"3050000001": (*links["3050000001"][:2], 30, *links["3050000001"][3:])}
    assert next(iter(br.build_town(slow, {"3050000001"}).values()))[0][4] == 2   # 제한 30 이하인 좁은 길
    with tempfile.TemporaryDirectory() as d:
        br.write_town({"1271_358": [["A", "1", "2", "", 1]], "1274_359": [["B", "2", "3", "", 1]], "1275_358": [["C", "3", "4", "", 1]]}, d)
        assert open(os.path.join(d, "ids.tsv"), encoding="utf-8").read() == "254_71\tA,B\n255_71\tC\n"
        assert json.load(open(os.path.join(d, "index.json"), encoding="utf-8")) == {"T": 0.1, "tiles": ["1271_358", "1274_359", "1275_358"]}


def test_nearest_sido_and_counts():
    near = br.NearestSido([(36.35, 127.38, "대전"), (36.60, 127.00, "충남")])
    assert near(36.36, 127.40) == "대전" and near(36.58, 127.02) == "충남"
    tiles = {"254_72": [["A", "1", "2", "", 0], ["B", "2", "3", "", 0], ["C", "3", "4", "", 0]]}
    assert br.sido_counts(tiles, {"A", "B"}, {"A": "대전", "B": "충남"}) == {"254_72": {"대전": 1, "충남": 1}}


if __name__ == "__main__":
    n = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f(); n += 1
    print(f"ok {n}")
