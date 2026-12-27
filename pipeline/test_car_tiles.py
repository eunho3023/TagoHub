"""python pipeline/test_car_tiles.py"""
import build_car_tiles as b

row = lambda a, c: (a, c, 50, "104", False, "길", [0, 1], [0, 1])  # noqa: E731
links = {"1": row(1210047403, 1210467100), "2": row(1210467100, 1210045000), "3": row(1210047404, 1210467300), "4": row(1210467100, 1210047403)}
assert b.blocked(links) == {"1", "2"}        # 막힌 쪽 차례로 이어진 링크만 (옆 반포대교는 그대로)
assert b.blocked({"3": links["3"]}) == set()
print("ok")
