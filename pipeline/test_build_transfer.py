"""환승 안내 만들기 시험: 종착역 이름 → 앞 역, 급행, 2호선 고리, 다른 자료와 다른 값 빼기"""
import unittest

import build_transfer as B

PATS = {"서울4호선": {tuple("가나다라마"), tuple("마라다나가"), tuple("가다마")},
        B.LOOP: {("시청", "을지로입구", "다", "신촌", "충정로", "시청"), ("시청", "충정로", "신촌", "다", "을지로입구", "시청")}}


def row(line, at, end, line2, nxt, end2, car, door):
    return {"철도운영기관명": "서울교통공사", "노선명": line, "역명": at, "종착역명": end, "환승철도운영기관": "서울교통공사", "환승선명": line2,
            "환승이후역명": nxt, "환승기점역명": end2, "차량순서": car, "차량출입문번호": door}


class Transfer(unittest.TestCase):
    def setUp(self):
        self.order = B.loop_order(PATS)

    def build(self, *rows):
        return B.build(rows, [], PATS, self.order)[0]

    def test_loop_order(self):
        self.assertEqual(self.order, ["시청", "을지로입구", "다", "신촌", "충정로"])

    def test_direction_and_express(self):
        d = self.build(row("4호선", "다", "마", "2호선", "신촌", "", "6", "1"), row("4호선", "다", "가", "2호선", "", "", "2", "3"))
        self.assertEqual(d["서울4호선|다"], [[["라"], "서울2호선", [], ["2-3"]], [["가", "나"], "서울2호선", ["신촌"], ["6-1"]]])

    def test_loop_terminus(self):
        d = self.build(row("2호선", "다", "충정로", "4호선", "라", "", "1", "1"), row("2호선", "다", "시청", "4호선", "라", "", "9", "4"))
        self.assertEqual({tuple(x[0]): x[3] for x in d["서울2호선|다"]}, {("을지로입구",): ["1-1"], ("신촌",): ["9-4"]})

    def test_drop_conflicts(self):
        d = self.build(row("4호선", "다", "마", "2호선", "신촌", "", "6", "1"))
        lines = {k: B.Line(v) for k, v in PATS.items()}
        self.assertEqual(B.drop_conflicts(d, lines, [("서울4호선", "다", "라", "서울2호선", "신촌", 6, 3)]), (1, 0))
        self.assertEqual(B.drop_conflicts(d, lines, [("서울4호선", "다", "라", "서울2호선", "신촌", 2, 3)]), (1, 1))
        self.assertEqual(d, {})


if __name__ == "__main__":
    unittest.main()
