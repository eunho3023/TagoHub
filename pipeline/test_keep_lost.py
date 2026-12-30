"""build_subway_schedule.keep_lost: 새로 받은 시간표에서 요일·방향이 사라진 역은 지난 것 그대로"""
from build_subway_schedule import keep_lost

OLD = ["S\tA\t석대\t4호선\t", "S\tB\t신사\t신분당\t", "S\tC\t강남\t2호선\t", "S\tD\t폐역\t1호선\t",
       "T\tA\t01\tU\tx~끝\t9a", "T\tB\t01\tU\tx~끝\t9a", "T\tB\t01\tD\tx~끝\t9b", "T\tC\t01\tU\tx~끝\t9a", "T\tD\t01\tU\tx~끝\t9a"]
NEW = ["S\tA\t석대\t4호선\t", "S\tB\t신사\t신분당\t", "S\tC\t강남\t2호선\t",
       "T\tB\t01\tD\tx~끝\t9a 9b", "T\tC\t01\tU\tx~끝\t9c", "T\tC\t03\tU\tx~끝\t9d"]
got, kept = keep_lost(NEW, OLD)
assert kept == ["A", "B"], kept
rows = [l for l in got if l[0] == "T"]
assert [l for l in rows if l.startswith("T\tA\t")] == [OLD[4]]                       # 통째로 빈 역
assert [l for l in rows if l.startswith("T\tB\t")] == OLD[5:7]                       # 한 방향에 몰린 역은 새 줄을 쓰지 않음
assert [l for l in rows if l.startswith("T\tC\t")] == NEW[4:6]                       # 더 채워진 역은 새것
assert not [l for l in rows if l.startswith("T\tD\t")]                               # 없어진 역은 되살리지 않음
assert keep_lost(NEW, NEW) == (NEW, [])
print("ALL PASSED")
