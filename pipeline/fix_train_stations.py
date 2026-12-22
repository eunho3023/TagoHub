#!/usr/bin/env python3
"""
기차역 좌표 바로잡기: app/src/main/assets/train_stations.tsv 의 역을 브이월드(국토교통부) 장소의 철도역 자리와 견준다.

  python pipeline/fix_train_stations.py [--dry]     # local.properties 의 VWORLD_KEY 사용

  - 이름이 똑같고 시·도가 같은 철도역만. 소수 둘째 자리에서 잘린 좌표가 1km 넘게 떨어졌으면 바꿈
    (다른 역은 선로에 맞춰 둔 값이고, 경주·원주·안강처럼 옮긴 역은 장소에 옛 자리가 남아 있어 건드리지 않음).
  - OURS: 2026-12-07 에 다른 지도 서비스에서 찾아 넣었던 31곳. 2026-12-22 에 공공 자료로만 채우려고 거리와 상관없이 브이월드 자리로 바꿈.
  - 바꾼 뒤에는 node pipeline/build_rail_paths.mjs 로 선로 모양을 다시 만듦.
"""
import math
import re
import sys
from pathlib import Path

import vworld
from build_terminal_geo import region_of

FILE = Path(__file__).resolve().parent.parent / "app/src/main/assets/train_stations.tsv"
OURS = set("""NAT280212 NAT300733 NAT041285 NAT012546 NATH12383 NAT031998 NAT880345 NAT032273 NAT880766 NAT031486 NAT882034 NAT012016 NAT300200
NAT012968 NAT300669 NAT300600 NAT882141 NAT880408 NAT880179 NAT880310 NAT880281 NAT012355 NAT650978 NAT250007 NAT022053 NAT880520 NAT300558
NAT110147 NAT080622 NAT881386 TB0001""".split())
NAME = {"판교(경기)": "판교역", "평택지제": "평택지제역", "김천구미": "김천구미역"}
KIND = ("고속철도역", "일반철도역", "철도정거장", "철도/지하철 공용", "지하철역", "철도/지하철", "승강장", "두점의 교차점(PSEUDO)")   # 앞일수록 먼저


def km(a, b, c, d):
    return math.hypot((a - c) * 111, (b - d) * 89)


def spot(name: str, sido: str):
    """→ (위도, 경도) 또는 None"""
    q = NAME.get(name, re.sub(r"[()\s]", "", name) + "역")
    found = []
    for p in vworld.places(q):
        kind = p["category"].split(">")[-1].strip()
        if kind in KIND and re.sub(r"\(.*|\s", "", p["title"]) == q and region_of(p["addr"])[:2] == region(sido):
            found.append((KIND.index(kind), p["lat"], p["lng"]))
    return min(found)[1:] if found else None


def region(sido: str) -> str:
    return {"충청북도": "충북", "충청남도": "충남", "전라남도": "전남", "전라북도": "전북", "전북특별자치도": "전북", "경상북도": "경북", "경상남도": "경남"}.get(sido, sido[:2])


def main():
    rows = [l.split("\t") for l in FILE.read_text(encoding="utf-8").splitlines() if l]
    fixed = 0
    for r in rows:
        if not r[3] or r[5] != "1" and r[0] not in OURS:
            continue
        got = spot(r[1], r[2])
        if not got:
            if r[0] in OURS:
                print("못 찾음", r)
            continue
        off = km(float(r[3]), float(r[4]), *got)
        if r[0] in OURS or off > 1 and r[3].endswith("0000") and r[4].endswith("0000"):
            print(f"{r[1]} {r[3]},{r[4]} → {got[0]:.6f},{got[1]:.6f} ({off:.2f}km)")
            r[3], r[4] = f"{got[0]:.6f}", f"{got[1]:.6f}"
            fixed += 1
    if "--dry" not in sys.argv:
        FILE.write_text("\n".join("\t".join(r) for r in rows) + "\n", encoding="utf-8", newline="\n")
    print("바꾼 역", fixed)


if __name__ == "__main__":
    main()
