"""고속·시외 평일 시간표 만들기 시험 (인터넷·GTFS 없이 작은 가짜 자료로): python pipeline/test_build_coach_weekday.py"""
import os
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_coach_weekday as b  # noqa: E402

# 전주: 고속(0m)과 시외(312m 동쪽), 유성: 고속·시외가 727m 떨어진 복합터미널
STOPS = [
    ("stop_id,stop_name,stop_lat,stop_lon", None),
    ("S1,전주<고속>[전주],35.834510,127.129221", None),
    ("S2,전주<시외>[전주],35.834380,127.132672", None),
    ("S3,유성<시외>[대전],36.356300,127.330500", None),
    ("S4,유성<고속>[대전],36.358500,127.337000", None),
    ("S5,청주<시외>[청주],36.626000,127.432000", None),
    ("S9,어딘가,37.0,127.0", None),
]


def write_gtfs(d):
    def w(name, lines):
        with open(os.path.join(d, name), "w", encoding="utf-8-sig", newline="") as f:
            f.write("\n".join(lines) + "\n")
    w("routes.txt", ["route_id,agency_id,route_short_name,route_long_name,route_type",
                     "BR_ACC3_1,A,전주<시외>-청주<시외>,,3", "BR_ACC3_2,A,전주<고속>-서울,,3", "BR_TAGO_9,A,시내 9,,3"])
    w("trips.txt", ["route_id,service_id,trip_id", "BR_ACC3_1,B1,t1", "BR_ACC3_1,B1,t1b", "BR_ACC3_1,B1,t2", "BR_ACC3_2,B1,t3", "BR_TAGO_9,B1,t9"])
    w("stop_times.txt", ["trip_id,arrival_time,departure_time,stop_id,stop_sequence",
                         "t1,07:05:00,07:05:00,S2,1", "t1,08:23:39,08:25:00,S3,2", "t1,09:30:00,09:30:00,S5,3",
                         "t1b,07:05:00,07:05:00,S2,1", "t1b,08:23:39,08:25:00,S3,2", "t1b,09:30:00,09:30:00,S5,3",   # 같은 편 두 번
                         "t2,24:10:00,24:10:00,S2,1", "t2,25:30:00,25:30:00,S5,2",
                         "t3,06:00:00,06:00:00,S1,1",                                    # 정류장 하나 → 빠짐
                         "t9,06:00:00,06:00:00,S9,1", "t9,06:10:00,06:10:00,S1,2"])     # 시내버스 → 빠짐
    w("stops.txt", [s for s, _ in STOPS])


TERMINALS = [
    ("NAEK600", "전주", 35.834510, 127.129221),
    ("NAEK609", "전주시외", 35.834380, 127.132672),
    ("NAI5493301", "전주시외터미널", 35.834380, 127.132672),
    ("NAI3417501", "유성복합", 36.355539, 127.330335),
    ("NAI0000001", "먼곳", 33.0, 126.0),
]


def test_minute():
    assert b.minute("07:05:00") == 425
    assert b.minute("08:23:39") == 504
    assert b.minute("25:30:00") == 1530


def test_exact():
    """build_coach_stops.py 가 채운 줄은 적힌 GTFS 정류장과 바로 이어지고, 자리로 고르는 줄에는 들지 않음"""
    with tempfile.TemporaryDirectory() as d:
        write_gtfs(d)
        p = os.path.join(d, "t.tsv")
        with open(p, "w", encoding="utf-8") as f:
            f.write("NAI5493301\t전주시외\t전북\t35.834380\t127.132672\nNAG1\t청주\t충북\t36.626000\t127.432000\tS5;S9\n")
        assert [t[0] for t in b.read_terminals(p)] == ["NAI5493301"]
        assert b.read_exact(p) == {"NAG1": ["S5", "S9"]}
        groups, _, _ = b.build(d, b.read_terminals(p), b.read_exact(p))
        assert groups["NAG1"] == [3]                          # 운행이 없는 S9 는 빠짐


def test_build_and_write():
    with tempfile.TemporaryDirectory() as d:
        write_gtfs(d)
        groups, trips, spots = b.build(d, TERMINALS)
        names = {i: n for i, n in enumerate(["S1", "S2", "S3", "S5"])}   # 고속·시외 운행에 나온 정류장만, stop_id 순
        assert {k: [names[i] for i in v] for k, v in groups.items()} == {
            "NAEK600": ["S1"], "NAI5493301": ["S2"], "NAEK609": ["S2"],   # 이름에 "시외" → 시외 터미널
            "NAI3417501": ["S3"],                            # 복합: 800m 안 모두 (고속 S4 는 운행이 없어 정류장 목록에 없음)
        }
        assert trips == [("전주<시외>-청주<시외>", [(1, 425, 425), (2, 505, 504), (3, 570, 570)]),
                         ("전주<시외>-청주<시외>", [(1, 1450, 1450), (3, 1530, 1530)])]
        out = os.path.join(d, "out.tsv")
        assert sorted(spots) == [1, 2, 3]   # 서는 곳 모두 (운행이 빠진 S1 은 없음)
        assert spots[2] == (36.3563, 127.3305, False, "유성<시외>[대전]")
        b.write(out, groups, trips, {**spots, 9: (36.5703, 127.11505, True, "정안휴게소")})
        text = open(out, encoding="utf-8").read().split("\n")
        assert text[0] == "V\t202503"
        assert "M\tNAI5493301\t1" in text
        assert "S\t2\t36.35630,127.33050\t\t유성<시외>[대전]" in text and "S\t9\t36.57030,127.11505\tR\t정안휴게소" in text
        assert "T\t전주<시외>-청주<시외>\t1@425@425;2@505@504;3@570@570" in text


def test_express_prefers_express():
    stops = [(0, "전주<고속>[전주]", 35.834510, 127.129221), (1, "전주<시외>[전주]", 35.834380, 127.132672)]
    assert b.match([("NAEK600", "전주", 35.834380, 127.132672)], stops) == {"NAEK600": [0]}   # 시외 쪽 좌표여도 고속
    assert b.match([("NAI1", "전주", 35.834510, 127.129221)], stops) == {"NAI1": [1]}


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
    print("ALL PASSED")
