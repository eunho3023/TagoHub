#!/usr/bin/env python3
"""build_subway_official.py 확인 (인터넷 없이): python pipeline/test_build_subway_official.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_subway_official as b  # noqa: E402

ST = b.stations("S\tG1\t용답\t2호선\t2\nS\tG2\t성수\t2호선\t2\nS\tN1\t샛강\t9호선\t9\nS\tN2\t개화\t9호선\t9\nS\tMTRDG1\t용답\t2호선\t2\n")
R = lambda no, n, d, u, a, t, e, x="0": {"급행여부": x, "호선": no, "역사명": n, "주중주말": d, "방향": u, "열차도착시간": a, "열차출발시간": t, "도착역": e}
lines, miss = b.build([
    R("2", "용답", "DAY", "UP", "05:35:30", "05:36:00", "성수"),
    R("2", "용답", "DAY", "UP", "24:10:30", "24:11:00", "성수"),
    R("2", "성수", "DAY", "UP", "05:38:00", "", "성수"),        # 본선 역은 그대로 둠
    R("9", "샛강", "END", "DOWN", "00:20:00", "00:20:30", "개화"),
    R("9", "샛강", "SAT", "DOWN", "00:20:00", "00:20:30", "개화"),   # 휴일과 같은 토요일은 뺌
    R("9", "샛강", "DAY", "DOWN", "00:20:00", "00:20:30", "개화"),   # 9호선 평일은 그대로 둠
    R("9", "여의도", "END", "DOWN", "", "06:00:00", "개화", "1"),     # 급행이 서는 역은 그대로 둠
    R("9", "개화", "END", "UP", "06:01:00", "", "개화"),        # 종착: 도착 시각, 대문자
], ST)
assert not miss and lines == ["T\tG1\t01\tU\tG2~성수\t9ca 14ba", "T\tN1\t03\tD\tN2~개화\t14ka", "T\tN2\t03\tU\tN2~개화\ta1A"], lines
got = b.merge(["S\tN1\t샛강\t9호선\t9", "T\tN1\t03\tD\told\tx", "T\tN1\t01\tD\tkeep\tx"], lines)
assert got[1] == lines[1] and got[2].endswith("keep\tx") and got[3:] == [lines[0], lines[2]], got
assert b.build([R("9", "없는역", "END", "UP", "", "06:00:00", "개화")], ST)[1] == {"9호선 없는"}

# 저장소에 든 파일: 2호선 지선 8역과 급행이 안 서는 9호선 22역이 있고, 급행이 안 서는 역의 휴일 편수가 급행 서는 역보다 훨씬 적음
own = b.official_lines()
st = b.stations(open(os.path.join(b.ASSETS, "subway_schedule.tsv"), encoding="utf-8").read())
n = {tuple(l.split("\t")[1:4]): len(l.split("\t")[5].split(" ")) for l in own}
for s in b.BRANCH:
    assert n[(st[("2호선", s)][0], "01", "U")] > 90, s
nine = {name for (l, name), (i, _) in st.items() if l == "9호선" and (i, "03", "U") in n}
assert "샛강" in nine and not nine & {"여의도", "당산", "고속터미널", "김포공항"}, nine
assert 18 <= len(nine) <= 24 and all(80 < n[(st[("9호선", s)][0], "03", "U")] < 110 for s in nine if s != "개화"), nine
print("9호선", len(nine), sorted(nine))
print("ALL PASSED")
