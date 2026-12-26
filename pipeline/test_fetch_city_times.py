import unittest

from fetch_city_times import clock_list, gimhae_all, parse_cheonan_html, parse_jecheon, miryang_lines, parse_miryang, JECHEON


class CheonanTimesTest(unittest.TestCase):
    def test_clock_list(self):
        self.assertEqual(clock_list([" 06:00", "0615", "25:99", "06:00"]), [360, 375])

    def test_parse_sections(self):
        html = "<dl><dt>평일 출발시간</dt><dd>06:00</dd><dd>06:20</dd></dl><dl><dt>주말 출발시간</dt><dd>07:00</dd></dl><dl><dt>공휴일 출발시간</dt></dl>"
        t = parse_cheonan_html(html)
        self.assertEqual((t["weekday"], t["sat"], t["holi"]), ([360, 380], [420], [420]))
        self.assertIsNone(parse_cheonan_html("<html></html>"))


class JecheonTimesTest(unittest.TestCase):
    def test_parse(self):
        rows = [{"DEPARTURE_TIME": "07:25", "BUS_DAY_TYPE": "WEEKDAY"}, {"DEPARTURE_TIME": "13:10", "BUS_DAY_TYPE": "WEEKDAY"},
                {"DEPARTURE_TIME": "09:00", "BUS_DAY_TYPE": "HOLIDAY"}, {"DEPARTURE_TIME": "08:00", "BUS_DAY_TYPE": "VAC_WEEKDAY"},
                {"DEPARTURE_TIME": "18:40"}]
        t = parse_jecheon(rows)
        self.assertEqual((t["weekday"], t["sat"], t["holi"], t["exact"]), ([445, 790, 1120], [540], [540], True))
        # 평일만 다니는 노선: 휴일 칸은 비어 있음 (운행 없음)
        self.assertEqual(parse_jecheon([{"DEPARTURE_TIME": "06:50", "BUS_DAY_TYPE": "WEEKDAY"}])["holi"], [])
        # 방학 시각만 있으면 그것
        self.assertEqual(parse_jecheon([{"DEPARTURE_TIME": "06:50", "BUS_DAY_TYPE": "VAC_WEEKDAY"}])["weekday"], [410])
        self.assertIsNone(parse_jecheon([]))

    def test_address_kept(self):
        # PR 565 에서 주소 줄이 같이 지워져 받기가 늘 실패했음
        self.assertTrue(JECHEON.startswith("https://its.jecheon.go.kr/"))


class MiryangTimesTest(unittest.TestCase):
    def test_lines(self):
        html = "<a href=\"javascript:ShowTimeTable('1', '100', 'A');\">평일</a><a href=\"javascript:ShowTimeTable('1', '100', 'C');\">주말</a>" \
               "<a href=\"javascript:ShowTimeTable('804', '삼남1', 'K');\">장날</a>"
        self.assertEqual(miryang_lines(html), {"1": {"A", "C"}, "804": {"K"}})

    def test_parse(self):
        p = lambda xs: "".join(f"<p style='x'>{x}</p>" for x in xs)
        html = f"<table><thead><tr><th>순번</th><th>기점출발</th><th>회차지출발</th></tr></thead><tbody><tr>" \
               f"<td style='a'>{p(['1', '2'])}</td><td style='b'>{p(['06:40 (밀양역출발)', '11:40'])}</td><td>{p(['07:10', '12:10'])}</td></tr></tbody></table>"
        self.assertEqual(parse_miryang(html), [400, 700])
        self.assertEqual(parse_miryang("<table></table>"), [])

    def test_gimhae(self):
        from build_gimhae_deps import rows
        sheets = [("가야IBS(평일)", [["1-1번  (코드 6)", "", "", ""], ["회차", "순위", "상행시간", "하행시간"],
                                  ["1", "1", "0.25", "0.29166666"], ["1", "2", "", "0.22916666"]]),
                  ("가야IBS(일,공휴일)", [["1-1번  (코드 6)"], ["1", "1", "0.27083333", ""]])]
        # 왕복 한 줄은 상행만, 하행만 있는 줄은 종점 출발
        self.assertEqual(rows(sheets), [("1-1", "6", "1", "06:00", "평일, 토요일"), ("1-1", "6", "2", "05:30", "평일, 토요일"), ("1-1", "6", "1", "06:30", "일요일")])
        got, n = gimhae_all()
        self.assertGreaterEqual(n, 60)
        self.assertEqual(got["6"]["weekday"][-1], 22 * 60 + 30)
        self.assertNotIn("exact", got["6"])
        self.assertTrue(got["164"]["exact"] and got["164"]["holi"] == [])   # 진례버스는 휴일에 안 다님


class CertFallbackTest(unittest.TestCase):
    """인증서 확인 실패(천안·구미)만 curl 로 다시 받음"""
    def test_cert_failed(self):
        import ssl, urllib.error
        from fetch_city_times import _cert_failed
        self.assertTrue(_cert_failed(urllib.error.URLError(ssl.SSLCertVerificationError("self-signed certificate in certificate chain"))))
        self.assertFalse(_cert_failed(urllib.error.URLError(TimeoutError())))
        self.assertFalse(_cert_failed(ValueError()))


if __name__ == "__main__":
    unittest.main()
