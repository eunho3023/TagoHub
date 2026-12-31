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

    def test_by_weekday_fixes_only_the_days_that_two_recent_runs_agree_on(self):
        def run(no, d, start=5 * 60 + 15):
            at = lambda m: f"{d} {m // 60:02d}:{m % 60:02d}:00.0"
            return [row(no, 1, "서울", None, at(start)), row(no, 2, "부산", at(start + 160), None)]
        fri1, fri2, wed1, wed2 = (dt.date(2026, 12, n) for n in (11, 18, 16, 23))
        runs = [(fri1, run("00001", fri1) + run("00151", fri1, 900) + run("00009", fri1)),
                (wed1, run("00001", wed1) + run("00010", wed1)),
                (fri2, run("00001", fri2, 318) + run("00151", fri2, 897)),
                (wed2, run("00001", wed2) + run("00010", wed2))]
        lines = ["1\tKTX\t실적월화수목\t서울@315;부산@475", "1\tKTX\t실적토\t서울@314;부산@474\t314;474",
                 "10\tKTX\t실적평일\t서울@315;부산@475"]
        out, count, new = b.by_weekday(lines, runs)
        self.assertEqual(out, ["1\tKTX\t실적월화수목\t서울@315;부산@475",
                               "1\tKTX\t실적금토\t서울@314;부산@474\t314;474",        # 금요일: 계획 시각이 있는 줄에
                               "10\tKTX\t실적월화수목\t서울@315;부산@475",             # 두 금요일 모두 안 다님
                               "151\t\t실적금\t서울@897;부산@1057"])                    # 금요일에만: 이른 시각으로. 9번은 한 번뿐이라 안 넣음
        self.assertEqual((count, new), ({"수": [0, 0], "금": [2, 1]}, 1))

    def test_couples_recorded_on_different_days_get_the_same_times(self):
        """KTX-산천 388·398: 두 줄이 서로 다른 날 기록이라 동대구 출발이 4분 달라 지도에 따로 그려졌음 (2026-12-27)"""
        def run(no, day, *stops):
            return [{"trn_no": no, "stn_nm": n, "trn_run_sn": str(i),
                     "trn_arvl_dt": a and f"{day} {a}:00", "trn_dptre_dt": d and f"{day} {d}:00"} for i, (n, a, d) in enumerate(stops)]
        runs = []
        for d, m in ((18, 0), (25, 3)):
            day, tail = f"2026-12-{d}", [("동대구", "10:00", f"10:0{m + 1}"), ("대전", f"10:4{m}", f"10:4{m + 2}"), ("S수서", f"11:3{m}", "")]
            runs.append((dt.date(2026, 12, d), run("388", day, ("진주", "", "09:00"), *tail) + run("398", day, ("포항", "", "09:20"), *tail)
                         + run("400", day, ("서울", "", "09:00"), ("대전", "10:00", ""))))
        lines = ["388\tKTX-산천\t실적금토\t진주@540;동대구@607;대전@646;S수서@696",
                 "398\tKTX-산천\t실적금\t포항@560;동대구@603;대전@642;S수서@692",
                 "400\tKTX\t실적금\t서울@540;대전@600"]
        out, fixed = b.align_couples(lines, runs)
        self.assertEqual(fixed, [(("388", "398"), "금")])
        self.assertEqual(out, ["388\tKTX-산천\t실적토\t진주@540;동대구@607;대전@646;S수서@696",
                               "388\tKTX-산천\t실적금\t진주@540;동대구@601;대전@642;S수서@690\t540;600;640;690",
                               "398\tKTX-산천\t실적금\t포항@560;동대구@601;대전@642;S수서@690\t560;600;640;690",
                               "400\tKTX\t실적금\t서울@540;대전@600"])
        self.assertEqual(b.align_couples(out, runs), (out, []))      # 두 번 돌려도 그대로

    def test_temporary_stops_end_after_the_last_day(self):
        lines = ["2007\tITX-청춘\t실적평일\t가평@590;백양리@595;춘천@608\t589;594;608", "2008\tITX-청춘\t실적평일\t춘천@600;가평@620"]
        self.assertEqual(b.end_temp_stops(lines, dt.date(2027, 2, 14)), (lines, 0))
        out, n = b.end_temp_stops(lines, dt.date(2027, 2, 15))
        self.assertEqual((out, n), (["2007\tITX-청춘\t실적평일\t가평@590;춘천@608\t589;608", lines[1]], 1))

    def test_dated_trains_are_kept_when_days_are_fixed(self):
        lines = ["101\tKTX\t실적금\t서울@540;대전@600", "4003\tKTX\t날짜20261231\t서울@618;대전@684\t618;682", "4301\t무궁화호\t실적평일\t대전@600;영주@700"]
        old, dated = b.split_dates(lines)
        self.assertEqual([l.split("\t")[0] for l in old], ["101", "4301"])
        self.assertEqual(b.join_dates(old, dated), lines)
        self.assertEqual(b.join_dates(old, []), old)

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
