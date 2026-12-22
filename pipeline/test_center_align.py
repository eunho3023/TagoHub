"""교통 선을 도로중심선에 맞추는 시험 (인터넷 없이): python pipeline/test_center_align.py"""
import math, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import center_align as ca

LA, LN = 35.8, 127.1
KX = 111320 * math.cos(math.radians(LA))


def ll(*pts):
    return [(LA + y / ca.MY, LN + x / KX) for x, y in pts]


def xy(line):
    return [((b - LN) * KX, (a - LA) * ca.MY) for a, b in line]


def run(lines, roads):
    c = ca.Centers(ca.cells_near(v[2] for v in lines.values()))
    for r in roads:
        c.add(ll(*r))
    m = ca.measure(lines, c)
    out = ca.align(lines, m)
    return {k: xy(v) for k, v in out.items()}, m


def test_bent_link_goes_back_on_straight_road():
    # 곧은 길(x=0)인데 북쪽으로 갈수록 동쪽으로 14m 휜 링크 (전주 거마평로): 오른쪽 3m 자리에 곧게
    lines = {"A": ("1", "2", ll((6, 0), (20, 300)), 12.0, 3.0), "B": ("3", "4", ll((8, 300), (-6, 0)), 12.0, 3.0)}
    out, m = run(lines, [[(0, -20), (0, 320)]])
    assert set(m) == {"A", "B"}
    assert all(abs(x - 3) < 1.2 for x, _ in out["A"]), out["A"]
    assert all(abs(x + 3) < 1.2 for x, _ in out["B"]), out["B"]


def test_no_center_keeps_lane_pull():
    out, m = run({"A": ("1", "2", ll((6, 0), (6, 200)), 12.0, 3.0)}, [])
    assert not m and all(abs(x - 3) < 0.2 for x, _ in out["A"])


def test_far_or_crossing_road_ignored():
    lines = {"A": ("1", "2", ll((0, 0), (0, 200)), None, 0.0)}
    out, m = run(lines, [[(12, 0), (12, 200)], [(-50, 100), (50, 100)]])    # 12m 옆길, 가로지르는 길
    assert not m and all(abs(x) < 0.1 for x, _ in out["A"])


def test_cross_street_end_follows():
    # 큰길이 14m 옮겨 가면 만나는 골목 끝도 따라가 닿음
    lines = {"A": ("1", "2", ll((14, -200), (14, 0)), 12.0, 6.0), "A2": ("2", "3", ll((14, 0), (14, 200)), 12.0, 6.0),
             "C": ("2", "9", ll((14, 0), (150, 0)), None, 0.0)}
    out, m = run(lines, [[(0, -200), (0, 200)]])
    assert {"A", "A2"} <= set(m)
    assert math.dist(out["A"][-1], out["C"][0]) < 0.6 and math.dist(out["A"][-1], out["A2"][0]) < 0.6
    assert abs(out["C"][-1][0] - 150) < 0.1


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
