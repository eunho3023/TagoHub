"""build_train_delays.py 시험 (인터넷·키 없이).  python pipeline/test_build_train_delays.py"""
import datetime as dt
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_train_delays as b  # noqa: E402

# 1527: 익산 17:10 출발 → 전주 17:19 도착·17:21 출발 → 여수EXPO 19:14 도착 (평일)
PLAN = "1527\t무궁화호\t실적평일\t익산@1030;전주@1041;여수엑스포@1154\t1030;1039;1154\n" \
       "1527\t무궁화호\t실적토\t익산@1040;여수엑스포@1200\n"
WED = dt.date(2026, 12, 2)


def row(no, stn, arr, dep, day="2026-12-02"):
    return {"trn_no": no, "stn_nm": stn, "trn_arvl_dt": arr and f"{day} {arr}:00.0", "trn_dptre_dt": dep and f"{day} {dep}:00.0"}


class TrainDelaysTest(unittest.TestCase):
    def test_norm_matches_web(self):
        self.assertEqual(b.key_of("여수엑스포"), "여수EXPO")
        self.assertEqual(b.key_of("S수서"), "수서")
        self.assertEqual(b.key_of("평택지제"), "지제")
        self.assertEqual(b.key_of("서울 "), "서울")

    def test_dated_train_is_compared_with_its_own_row(self):
        plan = b.read_plans("103\tKTX\t실적토\t서울@700;부산@860\n103\tKTX\t날짜20261231\t서울@760;부산@920\n")
        acts = {"103": {"서울": (None, 760), "부산": (922, None)}}
        self.assertEqual(b.day_delays(plan, acts, 4, "20261231"), {"103": {"서울": 0, "부산": 2}})

    def test_read_plans_keeps_arrivals(self):
        p = b.read_plans(PLAN)
        self.assertEqual(p["1527"][0][1], [("익산", 1030, 1030), ("전주", 1041, 1039), ("여수EXPO", 1154, 1154)])
        self.assertEqual(p["1527"][1][1][0], ("익산", 1040, 1040))

    def test_day_delay_uses_departure_at_origin_and_arrival_after(self):
        rows = [row("01527", "익산", None, "17:10"), row("01527", "전주", "17:22", "17:23"), row("01527", "여수엑스포", "19:19", None)]
        got = b.day_delays(b.read_plans(PLAN), b.actuals(rows), WED.isoweekday())
        self.assertEqual(got, {"1527": {"익산": 0, "전주": 3, "여수EXPO": 5}})

    def test_saturday_uses_saturday_line(self):
        rows = [row("01527", "익산", None, "17:25"), row("01527", "여수엑스포", "20:00", None)]
        got = b.day_delays(b.read_plans(PLAN), b.actuals(rows), 6)
        self.assertEqual(got, {"1527": {"익산": 5, "여수EXPO": 0}})

    def test_after_midnight_and_far_off_values(self):
        plan = b.read_plans("9\tKTX\t실적평일\t서울@1430;부산@1445\n")
        rows = [row("00009", "서울", None, "23:52"), row("00009", "부산", "00:07", None, day="2026-12-03")]
        self.assertEqual(b.day_delays(plan, b.actuals(rows), 3), {"9": {"서울": 2, "부산": 2}})
        far = [row("00009", "서울", None, "05:00"), row("00009", "부산", "05:20", None)]
        self.assertEqual(b.day_delays(plan, b.actuals(far), 3), {})

    def test_average_needs_enough_days_and_is_not_negative(self):
        days = [{"1": {"A": 2, "B": -3}}, {"1": {"A": 4, "B": -1}}, {"1": {"A": 3}}]
        self.assertEqual(b.average(days, min_samples=3), {"1": {"A": 3}})
        self.assertEqual(b.average(days, min_samples=2), {"1": {"A": 3, "B": 0}})

    def test_load_days_uses_cache_and_drops_old_files(self):
        calls = []

        def fake(key, day):
            calls.append(day)
            return [row("00001", "서울", None, "05:00", day=day.isoformat())]

        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "20260101.json.gz"), "wb").close()
            today = dt.date(2026, 12, 7)
            first = b.load_days("K", today, d, days=3, fetch=fake)
            self.assertEqual(len(first), 3)
            self.assertEqual(len(calls), 3)
            second = b.load_days("K", today, d, days=3, fetch=fake)
            self.assertEqual(len(calls), 3)   # 저장본만 씀
            self.assertEqual(second[0][1][0]["stn_nm"], "서울")
            self.assertFalse(os.path.exists(os.path.join(d, "20260101.json.gz")))

    def test_build_summary(self):
        rows = [row("01527", "익산", None, "17:10"), row("01527", "전주", "17:22", "17:23"), row("01527", "여수엑스포", "19:19", None)]
        days = [(WED - dt.timedelta(days=7 * i), rows) for i in range(3)]
        out = b.build(b.read_plans(PLAN), days)
        self.assertEqual(out["days"], 3)
        self.assertEqual(out["from"], "20261118")
        self.assertEqual(out["trains"], {"1527": {"익산": 0, "전주": 3, "여수EXPO": 5}})


if __name__ == "__main__":
    unittest.main()
