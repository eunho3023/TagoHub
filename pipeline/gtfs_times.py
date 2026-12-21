"""국가교통DB 전국 GTFS 의 노선별 첫차·막차 → static_times/gtfs_routes.csv (2026-12-21 사용자 "첫차·막차 빈 곳 채워줘").

TAGO·시군 누리집에 첫차·막차가 없는 노선을 GTFS 시간표로 채우되, 믿을 만한 도시만:
이미 첫차·막차가 있는 노선에서 GTFS 와 10분 안으로 맞는 비율이 첫차·막차 평균 85% 넘고, 견준 노선이 30개 넘는 도시.
(원주·제주·인천처럼 GTFS 가 자주 어긋나는 곳은 넣지 않음)

GTFS 는 이 PC 의 pipeline/cache (build_transit.py parse 결과) 에만 있어서, 매주 자료 만들기(노트북)는 이 CSV 를 씀.
쓰기: python -I pipeline/gtfs_times.py <지난 bus_stops.db>   (GTFS 를 새로 받으면 다시 돌림)
"""
import collections
import csv
import gzip
import os
import pickle
import re
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PATTERNS = os.path.join(HERE, "cache", "transit", "patterns.pkl.gz")
OUT = os.path.join(HERE, "static_times", "gtfs_routes.csv")
MATCH_MIN = 10      # 이 분 안이면 맞음
GOOD = 0.85         # 도시의 맞는 비율 (첫차·막차 평균)
MIN_COMPARED = 30   # 견준 노선이 이보다 적으면 믿을지 모름


def route_times(patterns):
    """{TAGO 노선 id: (첫 출발 초, 마지막 출발 초)} (양 방향 묶음을 합쳐 가장 이른·늦은)"""
    out = {}
    for p in patterns:
        m = re.match(r"^BR_TAGO_([A-Z]{3}\d+)(?:_[UD])?$", p["route"])
        if not m:
            continue
        rid = m.group(1)
        f, l = out.get(rid, (p["first"], p["last"]))
        out[rid] = (min(f, p["first"]), max(l, p["last"]))
    return out


def to_min(t):
    t = (t or "").replace(":", "")
    return int(t[:-2]) * 60 + int(t[-2:]) if t.isdigit() and len(t) in (3, 4) else None


def hhmm(sec):
    m = int(round(sec / 60)) % 1440
    return f"{m // 60:02d}:{m % 60:02d}"


def good_cities(db, times):
    """GTFS 를 믿을 만한 도시 코드 → (견준 수, 맞는 비율)"""
    stat = collections.defaultdict(lambda: [0, 0, 0])
    for rid, city, f, l in db.execute("SELECT r.id, r.city, i.first, i.last FROM routes r JOIN route_info i ON i.id = r.id"):
        fm, lm = to_min(f), to_min(l)
        if rid not in times or fm is None or lm is None:
            continue
        g = times[rid]
        s = stat[city]
        s[0] += 1
        s[1] += abs(g[0] / 60 - fm) <= MATCH_MIN
        s[2] += abs(g[1] / 60 - lm) <= MATCH_MIN
    return {c: (n, (a + b) / 2 / n) for c, (n, a, b) in stat.items() if n >= MIN_COMPARED and (a + b) / 2 / n >= GOOD}


def main(db_path):
    with gzip.open(PATTERNS, "rb") as f:
        times = route_times(pickle.load(f)["patterns"])
    db = sqlite3.connect(db_path)
    cities = good_cities(db, times)
    names = dict(db.execute("SELECT code, name FROM cities"))
    rows = sorted((city, rid) for rid, city in db.execute("SELECT id, city FROM routes") if city in cities and rid in times)
    with open(OUT, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["노선id", "도시", "평일첫차", "평일막차"])
        for city, rid in rows:
            w.writerow([rid, city, hhmm(times[rid][0]), hhmm(times[rid][1])])
    for c, (n, r) in sorted(cities.items(), key=lambda x: -x[1][1]):
        print(f"{names.get(c, c)}: 견준 {n} · 맞음 {r:.0%}")
    print(f"도시 {len(cities)} · 노선 {len(rows)} → {OUT}")


if __name__ == "__main__":
    main(sys.argv[1])
