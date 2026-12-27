"""고속·시외버스가 서는데 터미널 목록(coach_terminals.tsv)에 없던 정류소를 채운다. (사용자 보고 2026-12-27 "이런 증상이 한두군데가 아닌 거 같아")

국토교통부(TAGO) 시외 터미널 목록에는 빠진 곳이 많고(양평·무극·동서울 등은 아예 없음) 때에 따라 줄기도 해서(2026-12-22 3,064곳 → 12-27 2,620곳),
시간표(coach_weekday.tsv, 국가교통DB 2025-03)에 버스가 서는데도 고를 수 없는 정류소가 976곳 있었다. 그 시간표를 기준으로 채운다.

  python pipeline/build_coach_stops.py [--dry]        # coach_terminals.tsv 뒤쪽(여섯째 칸이 있는 줄)만 다시 씀

그다음 build_coach_weekday.py 를 다시 돌려 M 줄(터미널 ↔ 정류장)을 만든다. 여러 번 돌려도 같은 결과.

출력 줄: ID  이름  시·도  위도  경도  GTFS정류장ID;…
  ID 는 TAGO 시외 번호(NAI…)가 이름·시군까지 맞으면 그것(요금·그날 시간표를 물을 수 있음), 없으면 "NAG" + GTFS 번호 (평일 기준표로만 보여 줌)
"""
import collections
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_terminal_geo as g  # noqa: E402

A = g.ROOT / "app" / "src" / "main" / "assets"
WEEK = A / "coach_weekday.tsv"
WRONG = {"NAI2594901", "NAI1645502"}   # 강원대(도계) ≠ 강원대(삼척), 수원역(공항) 은 공항버스 전용
NAMES = {"서울호남": "센트럴시티(서울)"}    # 같은 곳을 고속 목록과 같은 이름으로
NEAR_M = 800                      # 같은 이름이면 길 양쪽·상하행으로 보고 한 곳으로 묶음
METRO = {"서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종"}


def parts(name):
    """ "장유(장유농협)<시외>[김해]" → ("장유(장유농협)", "김해") """
    m = re.search(r"\[(.*?)\]\s*$", name)
    name = name.replace("<리무진>", " 리무진")                  # "전주<리무진>" 은 전주 터미널과 다른 곳
    return re.sub(r"<.*?>|\[.*?\]", "", name).strip(), re.sub(r"\(.*", "", m.group(1)).strip() if m else ""


def base(name):
    """상·하행, 하차 같은 꼬리를 뗀 이름"""
    return re.sub(r"\((상행|하행|하차|승차)\)", "", name).strip()


def label(name, city, sido):
    """어느 고장인지 모를 이름에는 시·군을 붙임: 원지(산청). 광역시이거나 이름에 이미 들어 있으면 그대로"""
    if not city or city == sido or sido in METRO or name.startswith(city) or f"({city}" in name:
        return name
    return f"{name[:-1]}, {city})" if name.endswith(")") else f"{name}({city})"


def sido_of(city, lat):
    """시군 → 시·도. 강원·경남 고성, 경기 광주는 위도로 가림"""
    if city == "고성":
        return "강원" if lat > 37 else "경남"
    if city == "광주" and lat > 36:
        return "경기"
    return g.CITY.get(city, "")


def zone(tid):
    try:
        return g.zip_region(tid)
    except StopIteration:                                      # 우편번호가 아닌 번호 (NAI99…)
        return ""


def zip_cities(rows, stops):
    """우편번호 앞 세 자리(시·군·구) → 시군들. 자리를 아는 시외 터미널에서 가장 가까운 GTFS 정류장의 시군으로 배움"""
    out = collections.defaultdict(set)
    for r in rows:
        if r[0].startswith("NAI") and len(r) >= 5 and r[3]:
            at = (float(r[3]), float(r[4]))
            d, city = min((g.meters(at, s[2:4]), s[5]) for s in stops)
            if d < 1500:
                out[r[0][3:6]].add(city)
    return out


def learn(groups, names, zips):
    """우편번호 앞 세 자리의 시군을 더 배움: 그 시·도에 하나뿐인 이름끼리 이어 보고, 두 번 이상·셋 중 하나 이상 나온 시군만.
    한 번뿐인 것은 다른 고장의 동명 정류소일 수 있음 (문경 지동 → 포항 번호 375)"""
    votes = collections.defaultdict(collections.Counter)
    for x in groups:
        same = [t for t in names.get(g.norm(x["name"]), []) if zone(t[0]) == sido_of(x["city"] or x["name"], x["at"][0])]
        if len(same) == 1:
            votes[same[0][0][3:6]][x["city"]] += 1
    out = collections.defaultdict(set, {z: set(c) for z, c in zips.items()})
    for z, c in votes.items():
        out[z] |= {k for k, n in c.items() if n >= 2 and n * 3 >= sum(c.values())}
    return out


def tago_id(name, city, sido, names, used, zips):
    """이름과 시군이 맞는 TAGO 시외 번호"""
    same = [t for t in names.get(g.norm(name), []) if t[0] not in used and t[0] not in WRONG and zone(t[0]) == sido]
    sure = [t for t in same if city in zips.get(t[0][3:6], ())]
    sure.sort(key=lambda t: (t[1] != name, "완행" in t[1] or "시내" in t[1], t[0]))
    return sure[0][0] if sure else None


def build(rows, week, stops, tago):
    """rows 터미널 줄들, week 시간표 줄들, stops [(GTFS ID, 이름, 위도, 경도)], tago [[ID, 이름, …]] → 새 줄들"""
    key = {(s[1], f"{s[2]:.5f},{s[3]:.5f}"): s[0] for s in stops}
    old = [r for r in rows if len(r) < 6]
    mine = {r[0] for r in rows if len(r) >= 6}
    named = collections.defaultdict(set)                       # 정류장 → 이미 이어진 터미널 종류
    ends = collections.defaultdict(set)                        # 정류장 → 같은 편의 다른 정류장들
    spot = {}
    for w in week:
        if w[0] == "M" and w[1] not in mine:
            for n in w[2].split(","):
                named[int(n)].add(w[1][:4] if w[1].startswith("NAEK") else "NAI")
        elif w[0] == "S":
            spot[int(w[1])] = w
        elif w[0] == "T":
            s = [int(x.split("@")[0]) for x in w[2].split(";")]
            for n in s:
                ends[n].update(s)
    # 시외로 고를 수 없는 곳: 휴게소가 아니고, 시외 번호가 없고, 고속 번호만 있으면 시외로만 갈 수 있는 상대가 있을 때
    want = []
    for n, w in spot.items():
        if w[3] == "R" or "NAI" in named[n]:
            continue
        if named[n] and not any(m != n and "NAEK" not in named[m] and spot[m][3] != "R" for m in ends[n]):
            continue
        want.append(n)
    groups = []
    for n in sorted(want):
        w = spot[n]
        name, city = parts(w[4])
        lat, lng = map(float, w[2].split(","))
        b = base(name) or name
        b = NAMES.get(b, b)
        fast = "<고속>" in w[4]
        if fast:                                               # 시외 목록에서 옆의 시외 정류소와 가려지게
            b += "(고속 승강장)"
        hit = next((x for x in groups if x["name"] == b and x["city"] == city and g.meters((lat, lng), x["at"]) < NEAR_M), None)
        sid = key.get((" ".join(w[4].split()), w[2]))
        if hit:
            hit["ids"].append(sid)
        else:
            groups.append({"name": b, "fast": fast, "city": city, "at": (lat, lng), "ids": [sid]})
    names = collections.defaultdict(list)
    for t in tago:
        if t[0].startswith("NAI"):
            names[g.norm(t[1])].append(t)
    used = {r[0] for r in old}
    zips = zip_cities(old, [(None, None, s[2], s[3], None, parts(s[1])[1] or parts(s[1])[0]) for s in stops])
    inter = [r for r in old if not r[0].startswith("NAEK")]    # 고속과는 고르는 목록이 달라 이름이 겹쳐도 됨
    taken = {(r[1], r[2]) for r in inter}
    zips = learn(groups, names, zips)
    out = []
    for x in groups:
        ids = sorted({i for i in x["ids"] if i})
        sido = sido_of(x["city"] or x["name"], x["at"][0])
        if not ids or not sido:
            print("건너뜀 (시군을 모름)", x)
            continue
        # 같은 이름의 시외 터미널이 바로 옆에 있으면 그 터미널의 고속 승강장 같은 곳: 따로 넣지 않음
        if any((x["fast"] or r[1] == x["name"]) and r[2] == sido and r[3] and g.meters((float(r[3]), float(r[4])), x["at"]) < 500 for r in inter):
            print("건너뜀 (같은 터미널)", x["name"], ids)
            continue
        tid = tago_id(x["name"], x["city"], sido, names, used, zips) or "NAG" + ids[0].rsplit("_", 1)[1]
        used.add(tid)
        show = label(x["name"], x["city"], sido)
        if (show, sido) in taken:                              # 같은 시·도에 같은 이름이 이미 있음
            show = f"{x['name']}({x['city']})" if (f"{x['name']}({x['city']})", sido) not in taken else f"{show} 정류소"
        k = 2
        while (show, sido) in taken:
            show = f"{x['name']}({x['city']}) {k}"
            k += 1
        taken.add((show, sido))
        out.append([tid, show, sido, f"{x['at'][0]:.6f}", f"{x['at'][1]:.6f}", ";".join(ids)])
    return old, sorted(out, key=lambda r: (r[2], r[1], r[0]))


def main():
    rows = [l.split("\t") for l in g.OUT.read_text(encoding="utf-8").splitlines() if l]
    week = [l.split("\t") for l in WEEK.read_text(encoding="utf-8").splitlines()]
    g.gtfs_stops()                                             # 없으면 만들어 둠
    stops = [(i, " ".join(n.split()), float(a), float(b)) for i, n, a, b in (l.split("\t") for l in g.STOPS.read_text(encoding="utf-8").splitlines())]
    old, new = build(rows, week, stops, g.terminals())
    if "--dry" not in sys.argv:
        g.OUT.write_text("\n".join("\t".join(r) for r in old + new) + "\n", encoding="utf-8", newline="\n")
    print(f"원래 {len(old)}곳, 채움 {len(new)}곳 (국토교통부 번호 {sum(r[0].startswith('NAI') for r in new)}, 평일 기준표만 {sum(r[0].startswith('NAG') for r in new)})")


if __name__ == "__main__":
    main()
