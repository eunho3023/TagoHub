"""김해 시내버스 운행시간표 엑셀(공공데이터포털 15180112, 이용허락범위 제한 없음) → pipeline/static_routes/gimhae/deps.csv

쓰는 법: python pipeline/build_gimhae_deps.py <받은 xlsx>
- 시트 이름이 회사(요일): "(평일)" 은 평일·토요일로, "(일,공휴일)" 은 일요일로 적음 (토요일 시트가 따로 없음)
- 노선 머리줄 "1-1번  (코드 6)" 의 코드 = TAGO 노선 ID (GHB6). 첫차·막차도 TAGO 와 맞음 (2026-12-26 확인)
- 한 줄은 버스 한 번 왕복: 상행시간 = 기점 출발(1), 하행시간 = 그 버스가 종점에서 돌아 나오는 시각.
  둘 다 있으면 상행만 적음 (돌아오는 쪽 정류장은 기점 출발 + 걸리는 시간으로 계산하므로, 하행까지 적으면 같은 버스가 두 번 나옴).
  상행이 비고 하행만 있는 줄만 종점 출발(2)로 적음
"""
import csv
import pathlib
import re
import sys

import build_data

OUT = build_data.STATIC_ROUTES / "gimhae" / "deps.csv"


def clock(v):
    """엑셀 하루 비율("0.2083…") → "05:00". 시각이 아니면 None"""
    try:
        m = round(float(v) * 1440)
    except (TypeError, ValueError):
        return None
    return f"{m // 60:02d}:{m % 60:02d}" if 0 < m < 1440 else None


def rows(sheets):
    """[(시트 이름, 줄들)] → [(노선번호, 노선ID, 방향코드, 출발시간, 적용운행일)]"""
    out = set()
    for name, lines in sheets:
        days = "일요일" if "공휴일" in name else "평일, 토요일" if "평일" in name else None
        if not days:
            raise ValueError(f"요일을 모르는 시트: {name}")
        cur = None
        for line in lines:
            c = [str(x or "").strip() for x in line] + [""] * 4
            head = re.match(r"^(.+?)번\s*\(코드\s*(\d+)\)", c[0])
            if head:
                cur = (head[1], head[2])
                continue
            up, down = clock(c[2]), clock(c[3])
            if cur and (up or down):
                out.add((*cur, "1" if up else "2", up or down, days))
    return sorted(out, key=lambda r: (int(r[1]), r[4] == "일요일", r[2], r[3]))


def main():
    got = rows(build_data.read_xlsx(pathlib.Path(sys.argv[1]).read_bytes()))
    n = len({r[1] for r in got})
    if n < 50:
        sys.exit(f"노선이 {n}개뿐이라 멈춤")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["노선번호", "노선ID", "방향코드", "출발시간", "적용운행일"])
        w.writerows(got)
    print(f"김해 노선 {n}개, 출발 {len(got)}줄")


if __name__ == "__main__":
    main()
