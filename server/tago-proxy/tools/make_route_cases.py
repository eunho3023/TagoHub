"""전국 길찾기 점검(route_check.mjs) 구간을 시·군마다 하나씩 자동으로 고름 → tools/route_cases.json (2026-12-21 "길찾기 점검 구간 늘려줘").

시·군마다
  출발: 이름에 시청·군청·구청이 든 정류장 중 노선이 가장 많은 곳 (없으면 그 시·군에서 노선이 가장 많은 정류장)
  도착: 출발에서 2~15km 떨어진 정류장 중 노선이 가장 많은 곳 (터미널·역이 이름에 있으면 노선 5개 더 쳐 줌)
  단, 둘을 바로 잇는 노선 중 아침~낮(첫차 09:00 전, 막차 12:00 뒤)에 다니는 것이 있어야 함
  (그런 짝이 없으면 양 끝 모두 낮 노선이 서는 짝: 갈아타서 가는 길)
  → 점검 시각(평일 10시)에 "경로 없음"이면 자료·길찾기 고장 (하루 한두 번 다니는 시골 노선만 있는 짝은 고르지 않음)

쓰기: python -I tools/make_route_cases.py <bus_stops.db>
"""
import json
import math
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "route_cases.json")
SIDO = {"11": "서울", "21": "부산", "22": "대구", "23": "인천", "24": "광주", "25": "대전", "26": "울산", "12": "세종", "31": "경기", "32": "강원",
        "33": "충북", "34": "충남", "35": "전북", "36": "전남", "37": "경북", "38": "경남", "39": "제주"}
HALL = ("시청", "군청", "구청")
HUB = ("터미널", "역")
SKIP = ("미정차", "가상", "회차", "차고지")


def km(a, b):
    dy = (a[0] - b[0]) * 110.574
    dx = (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0]))
    return math.hypot(dx, dy)


def pick(stops, routes_of=None, daytime=None):
    """stops: [(id, name, lat, lng, 노선 수)] → (출발, 도착) 또는 None.
    routes_of: 정류장 id → 노선 id 집합, daytime: 아침~낮에 다니는 노선 id 집합 (주면 둘을 바로 잇는 그런 노선이 있어야 함)"""
    busy = [s for s in stops if s[4] >= 2 and not any(w in s[1] for w in SKIP)]
    if len(busy) < 2:
        return None
    halls = [s for s in busy if any(h in s[1] for h in HALL)]
    day = (lambda s: routes_of.get(s[0], set()) & daytime) if routes_of is not None else (lambda s: {1})
    # 1차: 둘을 바로 잇는 낮 노선이 있는 짝 / 2차: 양 끝 모두 낮 노선이 서는 짝 (갈아타서 가는 길)
    for direct in (True, False):
        for a in sorted([s for s in (halls or busy) if day(s)], key=lambda s: -s[4])[:5]:
            far = [s for s in busy if 2 <= km(a[2:4], s[2:4]) <= 15 and day(s) and (not direct or day(s) & day(a))]
            if far:
                return a, max(far, key=lambda s: s[4] + (5 if any(h in s[1] for h in HUB) else 0))
    return None


def main(db_path):
    db = sqlite3.connect(db_path)
    names = dict(db.execute("SELECT code, name FROM cities"))
    rows = db.execute("""SELECT s.city, s.id, s.name, s.lat, s.lng, COUNT(DISTINCT rs.route_id)
                         FROM stops s JOIN route_stops rs ON rs.stop_id = s.id GROUP BY s.id""").fetchall()
    routes_of = {}
    for rid, sid in db.execute("SELECT route_id, stop_id FROM route_stops"):
        routes_of.setdefault(sid, set()).add(rid)
    # 낮에 다니는 노선: 첫차·막차를 모르는 노선(경기 등)도 넣음. 아는데 낮을 비껴가는(하루 한두 번 등) 노선만 뺌
    off = {rid for rid, f, l in db.execute("SELECT id, first, last FROM route_info")
           if f and l and not (f.replace(":", "").zfill(4) < "0900" and (l.replace(":", "").zfill(4) > "1200" or l < f))}
    daytime = {rid for ids in routes_of.values() for rid in ids} - off
    by = {}
    for city, *s in rows:
        by.setdefault(city, []).append(tuple(s))
    out = []
    for city in sorted(by):
        sido = SIDO.get(city[:2])
        if not sido or len(city) < 5 or city in ("11", "21", "22", "23", "24", "25", "26", "12", "39"):
            continue   # 특별·광역시·세종·제주는 route_check.mjs 의 손으로 고른 구간이 있음
        p = pick(by[city], routes_of, daytime)
        if not p:
            continue
        a, b = p
        town = (names.get(city) or "").split(" ")[-1] or city
        out.append([sido, f"{town} {a[1]} → {b[1]}", [round(a[2], 5), round(a[3], 5)], [round(b[2], 5), round(b[3], 5)]])
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    print(f"시·군 {len(out)}곳 → {OUT}")


if __name__ == "__main__":
    main(sys.argv[1])
