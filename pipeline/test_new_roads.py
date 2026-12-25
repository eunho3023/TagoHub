"""새 도로 선·끊긴 본선 잇기·검지기 자리 시험 (인터넷 없이): python pipeline/test_new_roads.py"""
import pathlib
import sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_ex_links as ex
import build_ex_vds as vds
import build_new_roads as nr


def link(a, b, spd=100, conn=False, name="새길", x=(0.0, 1000.0)):
    return (a, b, spd, "101", conn, name, list(x), [0.0, 0.0])


# 1→2 본선, 2→3 나들목 안 본선(연결로로 표시), 3→4 본선, 2→9 나가는 길(40), 5→6 끝이 본선에 안 닿는 빠른 연결로
L = {"a": link(1, 2), "b": link(2, 3, conn=True, x=(1000.0, 2000.0)), "c": link(3, 4, x=(2000.0, 3000.0)),
     "r": link(2, 9, 40, True), "z": link(4, 6, 100, True)}
assert ex.through(L) == {"b"}
assert ex.through({**L, "b": link(2, 3, 100, True, "다른길")}) == set()      # 다른 도로로 갈아타는 길은 아님
# 연결로 둘로 나뉘어 있어도
assert ex.through({**L, "b": link(2, 7, conn=True), "b2": link(7, 3, conn=True)}) == {"b", "b2"}

got = nr.chains([(1, 2, [0, 1]), (3, 4, [2, 3]), (2, 3, [1, 2]), (2, 9, [1, 8])])
assert sorted(got) == [[0, 1], [1, 2, 3], [1, 8]], got

# 검지기 자리: E 는 0km 쪽부터, S 는 반대로 달리는 줄 위에
pts = vds.along([(0.0, 0.0), (1000.0, 0.0), (1000.0, 1000.0)], 0.75)
assert pts == (1000.0, 500.0), pts
rows = [{"vdsId": "9990VDE00100", "routeNo": "9990", "routeName": "새선", "shift": "1.00km", "vdsStartShift": "0.00km", "vdsEndShift": "4.00km"},
        {"vdsId": "9990VDS00100", "routeNo": "9990", "routeName": "새선", "shift": "1.00km", "vdsStartShift": "4.00km", "vdsEndShift": "0.00km"}]
M = {"a": ("1", "2", 100, "101", False, "새길", [200000.0, 200000.0], [600000.0, 604000.0]),
     "b": ("3", "4", 100, "101", False, "새길", [200010.0, 200010.0], [604000.0, 600000.0])}
out = vds.place_by_shift(rows, M, {"9990": ("새길", "북")})
assert abs(out["9990VDE00100"][0] - out["9990VDS00100"][0]) < 0.0001 and 38.0085 < out["9990VDE00100"][0] < 38.0095, out
assert out["9990VDS00100"][1] > out["9990VDE00100"][1]
import build_car_tiles as ct
# 1→2 큰길, 2→3 작은 길(1000m 이라 아님 / 40m 면 이음), 3→4 큰길. 5→6 처럼 큰길에 안 닿는 짧은 길은 아님
J = {"a": link(1, 2), "s": link(2, 3, x=(0.0, 40.0)), "c": link(3, 4), "t": link(5, 6, x=(0.0, 40.0))}
assert ct.short_joins(J, {"a", "c"}) == {"s"}
assert ct.short_joins({**J, "s": link(2, 3)}, {"a", "c"}) == set()
# 큰길이 이미 이어져 있으면 넣지 않음
assert ct.short_joins({**J, "m": link(2, 3), "a2": link(2, 1), "c2": link(4, 3), "m2": link(3, 2)}, {"a", "c", "m", "a2", "c2", "m2"}) == set()

# 아직 안 연 길: 이름이 맞고 양 끝이 상자 안인 것만. 익산평택은 연결로만 (본선은 이미 다님)
def at(la, ln, name, conn=False, d=0.001):
    pts = [(200000 + (ln + k * d - 127) * 88800, 600000 + (la - 38) * 110980) for k in (0, 1)]
    return (1, 2, 100, "101", conn, name, [p[0] for p in pts], [p[1] for p in pts])
Q = {"new": at(36.84, 126.94, "아산청주고속도로"), "old": at(36.81, 127.05, "아산청주고속도로"), "jc": at(36.862, 126.914, "익산평택고속도로", True),
     "run": at(36.862, 126.914, "익산평택고속도로"), "road": at(36.84, 126.94, "아산로")}
assert ct.not_open(Q) == {"new", "jc"}, ct.not_open(Q)
A = {"new": ("아산청주고속도로", "32", "20261217"), "old": ("아산청주고속도로", "32", "20250519")}
assert set(nr.picked(Q, A, [("아산청주고속도로", "32", "20261217", None)])) == {"new"}
assert set(nr.picked(Q, A, [("아산청주고속도로", "32", None, (36.8, 127.0, 36.9, 127.1))])) == {"old"}
print("ALL PASSED")
