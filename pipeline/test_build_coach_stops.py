"""목록에 없던 고속·시외 정류소 채우기 시험 (인터넷·GTFS 없이): python pipeline/test_build_coach_stops.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_coach_stops as b  # noqa: E402

STOPS = [("X_1", "진주[진주]", 35.19, 128.09), ("X_2", "원지[산청]", 35.29, 127.98), ("X_3", "옥산휴게소[청주]", 36.65, 127.37),
         ("X_4", "양평[양평]", 37.49, 127.50), ("X_5", "비아(상행)<간이>[광주]", 35.222, 126.82), ("X_6", "비아(하행)<간이>[광주]", 35.223, 126.821),
         ("X_7", "고성[고성]", 38.38, 128.47), ("X_8", "서울[서울]", 37.5, 127.0), ("X_9", "법원[울산]", 35.53, 129.28)]
WEEK = [["S", str(i), f"{s[2]:.5f},{s[3]:.5f}", "R" if "휴게소" in s[1] else "", s[1]] for i, s in enumerate(STOPS)] + [
    ["M", "NAI5275901", "0"], ["M", "NAEK010", "7"], ["T", "", ";".join(f"{i}@{i}@{i}" for i in range(9))]]
ROWS = [["NAI5275901", "진주", "경남", "35.19", "128.09"], ["NAEK010", "서울", "서울", "37.5", "127.0"], ["NAG9", "옛 줄", "경남", "35", "128", "X_0"]]
TAGO = [["NAI5224901", "원지", "", "시외"], ["NAI5080903", "원지", "", "시외"], ["NAI9999901", "법원", "", "시외"], ["NAI4660001", "법원", "", "시외"]]


def test_build():
    old, new = b.build(ROWS, WEEK, STOPS, TAGO)
    assert [r[0] for r in old] == ["NAI5275901", "NAEK010"]                          # 예전에 채운 줄은 버리고 새로
    by = {r[1]: r for r in new}
    assert set(by) == {"원지(산청)", "양평", "비아", "고성", "법원", "서울"}, set(by)
    assert by["양평"][0] == "NAG4" and by["양평"][2] == "경기"
    assert by["비아"][5] == "X_5;X_6"                                                  # 상·하행은 한 곳
    assert by["고성"][2] == "강원"                                                     # 위도로 경남 고성과 가림
    assert by["법원"][0] == "NAG9"                                                     # 부산(466..)·모르는 번호는 울산이 아님
    assert not any("휴게소" in n for n in by)
    assert b.build(ROWS[:2] + new, WEEK, STOPS, TAGO)[1] == new                        # 다시 돌려도 같음


def test_label():
    assert b.label("장유(장유농협)", "김해", "경남") == "장유(장유농협, 김해)"
    assert b.label("창녕", "창녕", "경남") == "창녕" and b.label("법원", "울산", "울산") == "법원"
    assert b.sido_of("고성", 34.9) == "경남" and b.sido_of("광주", 37.4) == "경기" and b.sido_of("광주", 35.1) == "광주"


if __name__ == "__main__":
    test_build()
    test_label()
    print("ALL PASSED")
