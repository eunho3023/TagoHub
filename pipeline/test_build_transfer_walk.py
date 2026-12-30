"""build_transfer_walk.py: 환승 시간 표를 역 번호로 잇기"""
import unittest

import build_transfer_walk as b


class T(unittest.TestCase):
    def test_build(self):
        stops = {("서울2호선", "잠실"): "0216", ("서울8호선", "잠실"): "2815", ("서울1호선", "시청"): "0151", ("서울2호선", "시청"): "0201"}
        row = lambda l, s, to, t: {"호선": l, "환승역명": s, "환승노선": to, "환승소요시간": t}
        got, miss = b.build([row("2", "잠실", "8호선", "02:38"), row("8", "잠실", "2호선", "02:30"), row("1", "시청", "2호선", "00:05"),
                             row("2", "없는역", "8호선", "02:00")], {**stops})
        self.assertEqual(got, {("0216", "2815"): 158})   # 양쪽이 다르면 긴 쪽
        self.assertEqual(len(miss), 2)                    # 너무 짧은 것, 모르는 역

    def test_line_names(self):
        self.assertEqual([b.line_of(x) for x in ("2", "8호선", "국철", "경의중앙선")], ["서울2호선", "서울8호선", "서울1호선", "경의중앙선"])


if __name__ == "__main__":
    unittest.main()
