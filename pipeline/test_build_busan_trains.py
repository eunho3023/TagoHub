"""build_busan_trains.py: 역별 출발 시각을 열차별로 잇기"""
import unittest

import build_busan_trains as b


class Chain(unittest.TestCase):
    def test_links_departures_in_order(self):
        got = b.chain(["A", "B", "C"], {"A": [300, 306], "B": [302, 308], "C": [305, 311]})
        self.assertEqual(sorted(got), [[("A", 300), ("B", 302), ("C", 305)], [("A", 306), ("B", 308), ("C", 311)]])

    def test_train_starting_midway(self):
        got = b.chain(["A", "B", "C"], {"A": [310], "B": [300, 312], "C": [303, 315]})
        self.assertEqual(sorted(got), [[("A", 310), ("B", 312), ("C", 315)], [("B", 300), ("C", 303)]])

    def test_midway_start_right_after_the_through_train(self):
        # A→B 는 4분: B 를 301분에 떠나는 것은 B 에서 시작하는 열차, 304분이 A 에서 온 열차
        got = b.chain(["A", "B"], {"A": [300], "B": [301, 304]}, {("A", "B"): 3})
        self.assertEqual(sorted(got), [[("A", 300), ("B", 304)], [("B", 301)]])

    def test_too_far_is_another_train(self):
        self.assertEqual(sorted(b.chain(["A", "B"], {"A": [300], "B": [330]})), [[("A", 300)], [("B", 330)]])


class Yangsan(unittest.TestCase):
    def test_every_train_runs_to_the_end(self):
        p, t, notes = b.yangsan((b.ROOT / "pipeline/static_times/yangsan_20261231.tsv").read_text(encoding="utf-8").splitlines())
        self.assertEqual(len(p), 7)
        self.assertNotIn("끊김", notes[0])
        day = [l.split("\t") for l in t if l.split("\t")[3] == "8"]
        self.assertEqual(len(day), 196 + 6)      # 하루 202편 (중간 역에서 떠나는 것까지)
        self.assertTrue({l.split("\t")[3] for l in t} == {"8", "7", "9"})
        self.assertTrue(all(c[5].split(";")[-1].split("@")[0] in ("Y1101", "Y1107") for c in day))

    def test_new_end_station(self):
        # 2호선 양산중앙은 역 시각표가 없어도 앞 역 열차가 거기서 떠나고 거기까지 감
        rows = [l for l in (b.ASSETS / "metro_trains.tsv").read_text(encoding="utf-8").splitlines() if l.startswith("T\tBS\t2\t8\t")]
        ends = [(s[0].split("@")[0], s[-1].split("@")[0]) for s in (l.split("\t")[5].split(";") for l in rows)]
        self.assertGreater(sum(a == "20244" for a, _ in ends), 80)
        self.assertGreater(sum(z == "20244" for _, z in ends), 80)
        self.assertFalse(any("20243" in e for e in ends))


class Times(unittest.TestCase):
    def test_after_ten_and_past_midnight(self):
        # 분은 두 글자 또는 세 글자(밤 9시 36분부터), 끝 글자는 종점 순번 (대문자는 그 역에 도착해 끝나는 열차)
        self.assertEqual(b.times("9da 9mB 100a 14ka"), [(337, 0), (346, 1), (1296, 0), (1460, 0)])

    def test_smooth_stays_in_the_minute_and_moves_forward(self):
        out = b.smooth([("A", 300), ("B", 301), ("C", 301), ("D", 304)], {("A", "B"): 1.5, ("B", "C"): 1.5, ("C", "D"): 1.5})
        self.assertEqual([d // 60 for _, _, d in out], [300, 301, 301, 304])
        for (_, _, d), (_, a, d2) in zip(out, out[1:]):
            self.assertTrue(d < a <= d2)


if __name__ == "__main__":
    unittest.main()
