"""소통 선을 실제 차로 자리로 옮기는 시험 (인터넷 없이): python pipeline/test_lane_side.py"""
import math
import pathlib
import sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import lane_side as ls


def link(xs, ys, conn=False):
    return (1, 2, 60, "106", conn, "길", xs, ys)


def pair(gap):
    """동쪽으로 가는 A(길 남쪽)와 서쪽으로 가는 B(길 북쪽)"""
    return {"A": link([0, 100, 200], [0, 0, 0]), "B": link([200, 100, 0], [gap, gap, gap])}


def test_two_lane_road_pulled_to_lane():
    L = pair(12.0)
    s = ls.LaneSide(L, L, {"A": 1, "B": 1})
    a, b = s.shape("A"), s.shape("B")
    # 길 가운데(y=6)에서 1.6m 씩: 서로 엇갈리지 않고 제 차로에
    assert all(abs(y - 4.4) < 0.01 for y in a[1]) and all(abs(y - 7.6) < 0.01 for y in b[1])


def test_wide_or_divided_road_kept():
    L = pair(12.0)
    assert ls.LaneSide(L, L, {"A": 4, "B": 4}).pull("A") == 0      # 편도 4차로는 6m 가 제자리
    L = pair(25.0)
    assert ls.LaneSide(L, L, {"A": 2, "B": 2}).pull("A") == 0      # 실제로 갈라진 길
    L = {"A": pair(12.0)["A"]}
    assert ls.LaneSide(L, L, {"A": 1}).pull("A") == 0              # 일방통행


def test_same_direction_side_road_ignored():
    L = pair(12.0)
    L["B"] = link([0, 200], [12.0, 12.0])     # 나란한 같은 방향 길
    assert ls.LaneSide(L, L, {"A": 1, "B": 1}).pull("A") == 0


def test_curve_stays_close():
    xs = [100 * math.sin(t / 20) for t in range(32)]
    ys = [100 * math.cos(t / 20) for t in range(32)]
    L = {"A": link(xs, ys)}
    sx, sy = ls.LaneSide(L, L, {}).shape("A")
    assert len(sx) < len(xs) and all(abs(math.hypot(x, y) - 100) < 0.01 for x, y in zip(sx, sy))
    ox, oy = ls.shift_left(xs, ys, 4.0)       # 시계 방향으로 도는 선의 왼쪽은 바깥
    assert all(abs(math.hypot(x, y) - 104) < 0.1 for x, y in zip(ox, oy))


if __name__ == "__main__":
    n = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f(); n += 1
    print(f"ok {n}")
