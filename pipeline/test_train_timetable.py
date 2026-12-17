"""열차 시간표 만들기의 순수한 부분 시험 (인터넷·키 없이): python pipeline/test_train_timetable.py"""
import datetime as dt
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_train_timetable as b  # noqa: E402


def row(no, sn, stn, arr, dep):
    return {"trn_no": no, "trn_run_sn": str(sn), "stn_nm": stn, "trn_arvl_dt": arr, "trn_dptre_dt": dep}


DAY = dt.date(2026, 10, 15)


class PickDays(unittest.TestCase):
    def test_one_weekday_one_saturday_one_sunday_counting_back_from_yesterday(self):
        days = dict((tag, d) for d, tag in b.pick_days(dt.date(2026, 10, 23)))   # 오늘 금요일
        self.assertEqual(days["평일"], dt.date(2026, 10, 22))   # 어제 목요일
        self.assertEqual(days["토"], dt.date(2026, 10, 17))
        self.assertEqual(days["일"], dt.date(2026, 10, 18))

    def test_mondays_and_fridays_are_not_used_as_the_weekday_sample(self):
        # 오늘 화요일: 어제 월요일은 건너뛰고 지난 목요일
        days = dict((tag, d) for d, tag in b.pick_days(dt.date(2026, 10, 20)))
        self.assertEqual(days["평일"], dt.date(2026, 10, 15))


class BuildLines(unittest.TestCase):
    ROWS = [
        row("00001", 2, "광명", "2026-10-15 05:30:00.0", "2026-10-15 05:32:00.0"),
        row("00001", 1, "서울", None, "2026-10-15 05:14:00.0"),
        row("00001", 3, "부산", "2026-10-15 07:53:00.0", None),
    ]

    def test_stops_are_ordered_by_run_number_and_use_departure_except_the_terminal(self):
        self.assertEqual(b.train_stops(self.ROWS, DAY), {"1": [("서울", 314), ("광명", 332), ("부산", 473)]})

    def test_a_train_running_past_midnight_gets_minutes_above_1440(self):
        rows = [
            row("00099", 1, "부산", None, "2026-10-15 23:50:00.0"),
            row("00099", 2, "울산", "2026-10-16 00:40:00.0", "2026-10-16 00:42:00.0"),
            row("00099", 3, "포항", "2026-10-16 01:30:00.0", None),
        ]
        stops = b.train_stops(rows, DAY)["99"]
        self.assertEqual([m for _, m in stops], [23 * 60 + 50, 24 * 60 + 42, 25 * 60 + 30])

    def test_identical_patterns_across_days_collapse_into_one_line_but_real_differences_stay(self):
        sat = [dict(r, trn_dptre_dt=(r["trn_dptre_dt"] or "").replace("10-15", "10-17"), trn_arvl_dt=(r["trn_arvl_dt"] or "").replace("10-15", "10-17")) for r in self.ROWS]
        sat = [{k: (None if v == "" else v) for k, v in r.items()} for r in sat]
        lines = b.build_lines([(DAY, "평일", self.ROWS), (dt.date(2026, 10, 17), "토", sat)])
        self.assertEqual(len(lines), 1)                       # 같은 정차·같은 시각 → 한 줄
        self.assertTrue(lines[0].startswith("1\t\t실적월화수목금토\t서울@314;광명@332;부산@473"))   # 평일·토 둘 다 다님
        later = [dict(r, trn_dptre_dt=r["trn_dptre_dt"].replace("05:14", "06:30") if r["trn_dptre_dt"] else None) for r in sat]
        two = b.build_lines([(DAY, "평일", self.ROWS), (dt.date(2026, 10, 17), "토", later)])
        self.assertEqual(len(two), 2)                         # 출발이 1시간 넘게 다르면 별개 편

    def test_remark_keeps_single_day_tags_and_spells_out_several(self):
        self.assertEqual(b.remark_of(["평일"]), "실적평일")
        self.assertEqual(b.remark_of(["일"]), "실적일")
        self.assertEqual(b.remark_of(["평일", "토", "일"]), "실적월화수목금토일")
        self.assertEqual(b.remark_of(["토", "일"]), "실적토일")

    def test_widen_moves_days_to_the_line_that_matches_recent_runs(self):
        sun = dt.date(2026, 10, 18)
        on_sun = [dict(r, trn_dptre_dt=r["trn_dptre_dt"] and r["trn_dptre_dt"].replace("10-15", "10-18"),
                       trn_arvl_dt=r["trn_arvl_dt"] and r["trn_arvl_dt"].replace("10-15", "10-18")) for r in self.ROWS]
        lines = [
            "1\tKTX\t실적평일\t서울@315;광명@333;부산@474\t315;331;474",   # 계획 시각 (기록과 1분 차이)
            "1\tKTX\t실적일\t서울@400;광명@420;부산@560",                    # 예전 일요일 줄: 이제 안 맞음
            "7\tKTX\t실적일\t서울@600;부산@760",                             # 그 일요일에 안 다님
        ]
        out, changed, added = b.widen(lines, [(sun, "일", on_sun)])
        self.assertEqual(out, ["1\tKTX\t실적월화수목금일\t서울@315;광명@333;부산@474\t315;331;474"])
        self.assertEqual(added, {"일": 0})

    def test_widen_adds_a_line_when_no_line_of_that_number_runs_that_day(self):
        sun = dt.date(2026, 10, 18)
        late = [row("00001", 1, "서울", None, "2026-10-18 09:00:00.0"), row("00001", 2, "부산", "2026-10-18 11:40:00.0", None)]
        out, _, added = b.widen(["1\tKTX\t실적평일\t서울@314;광명@332;부산@473"], [(sun, "일", late)])
        self.assertEqual(out, ["1\tKTX\t실적평일\t서울@314;광명@332;부산@473", "1\tKTX\t실적일\t서울@540;부산@700"])
        self.assertEqual(added, {"일": 1})

    def test_fetch_day_reads_every_page_until_the_total(self):
        pages = {1: [{"trn_no": "1"}] * 2, 2: [{"trn_no": "2"}]}

        def fake_get(url):
            n = int(url.split("pageNo=")[1].split("&")[0])
            return json.dumps({"response": {"body": {"totalCount": 3, "items": {"item": pages.get(n, [])}}}})

        self.assertEqual(len(b.fetch_day("KEY", DAY, get=fake_get)), 3)

    def test_fetch_day_with_no_records_is_empty(self):
        empty = json.dumps({"response": {"body": {"totalCount": 0, "items": ""}}})
        self.assertEqual(b.fetch_day("KEY", DAY, get=lambda url: empty), [])


if __name__ == "__main__":
    unittest.main()
