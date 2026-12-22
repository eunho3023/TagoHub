"""car_tolls.py 시험: 작은 도로망으로 유료 구간 판정 (python pipeline/test_car_tolls.py)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import car_tolls as ct  # noqa: E402


class Net:
    """노드 좌표(1e-5도)로 링크를 만듦"""

    def __init__(self):
        self.links, self.geo, self.names, self.at = {}, {}, {}, {}
        # 일반 도로 큰 덩어리 (외딴 휴게소 안길과 구별되게 300 노드 넘게)
        for i in range(400):
            self.at[10000 + i] = (3600000 - 3000, 12700000 + 50 * i)
            if i:
                self.add(10000 + i - 1, 10000 + i, "107")

    def add(self, a, b, rank, ramp=False, name=""):
        k = f"L{len(self.links)}"
        self.links[k] = (a, b, 80, rank, ramp, name)
        self.geo[k] = [self.at[a], self.at[b]]
        return k

    def highway(self, gates):
        """본선 1→2→…→6 (10km 마다 나들목). 나들목마다 타는 연결로와 내리는 연결로, gates 에 든 곳은 연결로 가운데가 요금소"""
        main = []
        for i in range(1, 7):
            self.at[i] = (3600000, 12700000 + 10000 * i)
        for i in range(1, 6):
            main.append(self.add(i, i + 1, "101", name="고속도로"))
        for i in range(1, 7):
            g, h = 100 + i, 200 + i                      # 내리는 쪽·타는 쪽 요금소 자리
            self.at[g], self.at[h] = (3599500, 12700000 + 10000 * i + 150), (3599500, 12700000 + 10000 * i - 150)
            self.at[300 + i] = (3599000, 12700000 + 10000 * i)
            self.add(300 + i, 10000 + i, "107")
            self.add(10000 + i, 300 + i, "107")
            self.add(i, g, "101", True); self.add(g, 300 + i, "101", True)
            self.add(300 + i, h, "101", True); self.add(h, i, "101", True)
            if i in gates:
                self.names[g] = self.names[h] = f"{i}번TG"
        return main

    def tolls(self, gates=()):
        return ct.find_tolls(self.links, self.geo, self.names, list(gates))[0]


class CarTolls(unittest.TestCase):
    def test_closed_highway_is_toll(self):
        n = Net(); main = n.highway({1, 2, 3, 4, 5, 6})
        self.assertTrue(set(main) <= n.tolls())

    def test_one_missing_gate_does_not_free_the_line(self):
        n = Net(); main = n.highway({1, 2, 4, 5, 6})
        self.assertTrue(set(main) <= n.tolls())

    def test_open_section_is_free(self):
        n = Net(); main = n.highway({4, 5, 6})
        t = n.tolls()
        self.assertFalse(set(main[:2]) & t)
        self.assertTrue(set(main[3:]) <= t)

    def test_gate_point_marks_the_ramp(self):
        n = Net(); n.highway(set())
        got = n.tolls([("새요금소", 35.995, 127.0 + 0.1 + 0.0015)])
        self.assertTrue(any(n.links[l][4] for l in got))

    def test_village_road_touching_main_is_not_an_entrance(self):
        n = Net(); main = n.highway({1, 2, 3, 4, 5, 6})
        for i in (3, 4):                                   # 본선 노드에 마을길이 바로 닿음
            n.add(10000 + 50 + i, i, "107"); n.add(i, 10000 + 50 + i, "107")
        self.assertTrue(set(main) <= n.tolls())

    def test_tunnel_only_between_its_ends(self):
        n = Net()
        for i, x in enumerate((0, 1000, 2000, 3000, 4000)):
            n.at[i] = (3600000, 12700000 + x)
        out1, a, b, out2 = (n.add(i, i + 1, "104", name="산길") for i in range(4))
        n.names.update({1: "산성터널(서측)", 3: "산성터널(동측)"})
        self.assertEqual({a, b}, n.tolls())

    def test_names(self):
        for nm in ("물왕TG", "용전요금소"):
            self.assertTrue(ct.GATE.search(nm) and not ct.NOT_GATE.search(nm))
        for nm in ("기흥TG앞사거리", "남청라TG정류장", "여천역TG", "구리TG"):
            self.assertTrue(ct.NOT_GATE.search(nm))
        self.assertFalse(ct.GATE.search("KB손해보험동대전영업소"))
        for nm in ("삼덕요금소", "백양터널TG", "고모요금소"):
            self.assertTrue(ct.FREED.match(nm))
        self.assertFalse(ct.FREED.match("수정터널TG"))


if __name__ == "__main__":
    unittest.main()
