#!/usr/bin/env python3
"""
좌표 없이 주소만 있는 지자체 과속방지턱 CSV 에 브이월드(국토교통부) 주소 검색으로 위도·경도를 붙여, rebuild_bumps.py 가 읽는 CSV 로 바꾼다.

  python pipeline/geocode_bumps.py <입력.csv> <출력.csv>

  - 입력: 열 '시군구'(예: 서울특별시 동작구)와 '위치'(도로명 주소, 예: 강남초등6길 2)가 있는 CSV (UTF-8 또는 CP949).
  - 출력: 열 도로명·시군구명·위도·경도 (UTF-8). 못 찾은 줄은 뺌.
  - 검색 결과는 pipeline/cache/vworld 에 저장해 두고 다시 돌릴 때 재사용. 필요: local.properties 의 VWORLD_KEY
  - 시군구 이름으로 범위를 좁혀 엉뚱한 지역의 같은 도로명을 거름(결과가 그 시군구 이름을 포함해야 함).
"""
import concurrent.futures
import csv
import io
import sys
from pathlib import Path

import vworld

def read_rows(path):
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "cp949"):
        try:
            return list(csv.DictReader(io.StringIO(raw.decode(enc))))
        except UnicodeDecodeError:
            continue
    return list(csv.DictReader(io.StringIO(raw.decode("cp949", errors="replace"))))


def pick(hit, region: str):
    """주소 검색 결과 (위도, 경도, 찾은 주소) 가 그 시군구(예: 동작구) 것일 때만 (위도, 경도)"""
    last = region.split()[-1] if region else ""
    return hit[:2] if hit and last and last in hit[2] else None


def locate(region: str, road: str):
    return pick(vworld.coord(f"{region} {road}"), region)


def main(argv) -> int:
    if len(argv) != 3:
        print(__doc__)
        return 2
    rows = [((r.get("시군구") or "").strip(), (r.get("위치") or "").strip()) for r in read_rows(argv[1])]
    rows = [r for r in rows if r[1]]
    with concurrent.futures.ThreadPoolExecutor(3) as ex:
        hits = list(ex.map(lambda r: locate(*r), rows))
    out = [{"도로명": road, "시군구명": region, "위도": f"{h[0]:.6f}", "경도": f"{h[1]:.6f}"} for (region, road), h in zip(rows, hits) if h]
    with open(argv[2], "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["도로명", "시군구명", "위도", "경도"])
        w.writeheader()
        w.writerows(out)
    print(f"입력 {len(rows):,}줄 → 좌표 {len(out):,}개 (못 찾음 {len(rows) - len(out):,}) → {argv[2]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
