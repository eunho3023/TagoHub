"""
고속·시외버스 평일 시간표를 국가교통DB 대중교통 GTFS 에서 뽑아 앱·웹이 읽는 파일로 만든다.

  python pipeline/build_coach_weekday.py [GTFS 폴더]      # 기본: pipeline/cache/gtfs (압축을 푼 폴더)

- 자료: 한국교통연구원 국가교통DB(KTDB) "대중교통 GTFS 기반정보 (2025년 3월 평일 1일)", 정보공개 > 자료신청 > 교통분석자료로 받음.
  기관이 밝힌 대로 ID 체계가 표준화되지 않은 파일럿 자료이고, 평일 하루치다. 도착 시각은 일부 계산한 값(초 단위가 붙음)이라 "약"으로 쓴다.
- 국토교통부 고속·시외버스 API 는 고속은 오늘부터 3일, 시외는 당일만 주고 전주시외터미널 출발편 등은 빠져 있다 (2026-12-08 확인).
  앱·웹은 그 API 가 0편일 때만 이 파일을 "평일 기준 시간표"로 보여 준다.
- 고속·시외 노선: routes.txt 의 route_id 가 BR_ACC3_ 로 시작 (route_type 3).
- 우리 터미널(app/src/main/assets/coach_terminals.tsv, 국토교통부 터미널 ID)과 GTFS 정류장은 좌표로 잇는다:
  MATCH_M 안에서, 고속 터미널(NAEK…)은 "<시외>" 가 아닌 곳, 시외 터미널(NAI…)은 "<고속>" 이 아닌 곳 중 가장 가까운 곳
  (우리 이름에 "시외"/"고속" 이 들어 있으면 그쪽을 따른다: NAEK609 전주시외 = 전주<시외>)
  (전주 고속·시외 터미널은 312m 떨어진 다른 터미널). 이름에 "복합" 이 들어간 터미널은 MATCH_M 안 모두 (유성복합 = 유성 고속·시외).
  고른 곳에서 SAME_M 안의 다른 정류장도 같은 곳으로 본다.
  build_coach_stops.py 가 채운 줄(여섯째 칸이 있음)은 그 칸의 GTFS 정류장과 바로 잇는다.

결과 (app/src/main/assets/coach_weekday.tsv, 웹은 data/files 로 그대로):
  V	202503
  M	터미널ID	정류장번호,…	+ 또는 없음      (+ 는 build_coach_stops.py 가 채운 것: 고속 터미널과 겹치면 고속·시외를 가릴 때 세지 않음)
  T	노선 이름	정류장번호@출발분@도착분;…      (분은 그날 0시부터, 자정 넘으면 1440 이상)
  S	정류장번호	위도,경도	R 또는 빈칸	이름      (서는 곳 모두의 자리. R 은 고속도로 휴게소. 버스 위치 지도가 실제로 거치는 곳으로 길을 그리고, 달리는 버스를 모두 그릴 때 이름을 씀, 2026-12-27)

다시 만든 뒤에는 node pipeline/build_coach_paths.mjs 로 정류장 사이 길 모양도 다시 만든다 (정류장번호가 바뀜).
"""
import csv
import math
import os
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_GTFS = os.path.join(ROOT, "pipeline", "cache", "gtfs")
TERMINALS = os.path.join(ROOT, "app", "src", "main", "assets", "coach_terminals.tsv")
OUT = os.path.join(ROOT, "app", "src", "main", "assets", "coach_weekday.tsv")
VERSION = "202503"
PREFIX = "BR_ACC3_"
MATCH_M = 800
SAME_M = 100


def meters(a, b):
    x = (b[1] - a[1]) * 111320 * math.cos(math.radians((a[0] + b[0]) / 2))
    y = (b[0] - a[0]) * 110540
    return math.hypot(x, y)


def minute(t):
    """ "25:10:39" → 1510.65 → 반올림 1511 """
    h, m, s = (int(x) for x in t.split(":"))
    return round(h * 60 + m + s / 60)


def rows(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def match(terminals, stops):
    """terminals [(id, 이름, 위도, 경도)], stops [(번호, 이름, 위도, 경도)] → {터미널ID: [정류장번호…]}"""
    out = {}
    for tid, name, la, lo in terminals:
        near = sorted((meters((la, lo), (s[2], s[3])), s) for s in stops)
        near = [(d, s) for d, s in near if d <= MATCH_M]
        if not near:
            continue
        if "복합" in name:
            picked = [s for _, s in near]
        else:
            if "시외" in name:
                bad = "<고속>"
            elif "고속" in name:
                bad = "<시외>"
            else:
                bad = "<시외>" if tid.startswith("NAEK") else "<고속>"
            ok = [(d, s) for d, s in near if bad not in s[1]] or near
            first = ok[0][1]
            picked = [s for _, s in near if s is first or (meters((first[2], first[3]), (s[2], s[3])) <= SAME_M and bad not in s[1])]
        out[tid] = sorted({s[0] for s in picked})
    return out


def build(gtfs_dir, terminals, exact=None):
    """→ (터미널 묶음, 운행 [(노선 이름, [(정류장번호, 출발분, 도착분)…])…], 정류장 {번호: (위도, 경도, 휴게소인지, 이름)})"""
    routes = {r["route_id"]: r["route_short_name"].strip() for r in rows(os.path.join(gtfs_dir, "routes.txt")) if r["route_id"].startswith(PREFIX)}
    trips = {t["trip_id"]: t["route_id"] for t in rows(os.path.join(gtfs_dir, "trips.txt")) if t["route_id"] in routes}
    times = defaultdict(list)
    used = set()
    with open(os.path.join(gtfs_dir, "stop_times.txt"), encoding="utf-8-sig", newline="") as f:
        r = csv.reader(f)
        head = next(r)
        ti, ai, di, si, qi = (head.index(k) for k in ("trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"))
        for row in r:
            if row[ti] in trips:
                times[row[ti]].append((int(row[qi]), row[si], minute(row[ai]), minute(row[di])))
                used.add(row[si])
    stops = []
    for s in rows(os.path.join(gtfs_dir, "stops.txt")):
        if s["stop_id"] in used:
            stops.append((s["stop_id"], s["stop_name"].strip(), float(s["stop_lat"]), float(s["stop_lon"])))
    stops.sort()
    index = {s[0]: i for i, s in enumerate(stops)}
    numbered = [(index[s[0]], s[1], s[2], s[3]) for s in stops]
    groups = match(terminals, numbered)
    for tid, sids in (exact or {}).items():
        got = sorted({index[s] for s in sids if s in index})
        if got:
            groups[tid] = got
    out = []
    seen = set()
    for tid in sorted(times, key=lambda t: (trips[t], t)):
        seq = sorted(times[tid])
        legs = tuple((index[s], dep, min(arr, dep)) for _, s, arr, dep in seq)
        key = (routes[trips[tid]], legs)
        if len(legs) < 2 or key in seen:
            continue
        seen.add(key)
        out.append((routes[trips[tid]], list(legs)))
    served = {n for _, legs in out for n, _, _ in legs}
    return groups, out, {n: (la, lo, "휴게소" in name, " ".join(name.split())) for n, name, la, lo in numbered if n in served}


def read_terminals(path=TERMINALS):
    out = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split("\t")
            if len(p) == 5 and p[0].startswith("NA"):
                try:
                    out.append((p[0], p[1].strip(), float(p[3]), float(p[4])))
                except ValueError:
                    pass
    return out


def read_exact(path=TERMINALS):
    """build_coach_stops.py 가 채운 줄: 여섯째 칸의 GTFS 정류장과 바로 이음 → {터미널ID: [GTFS 정류장 ID…]}"""
    with open(path, encoding="utf-8") as f:
        return {p[0]: p[5].split(";") for p in (line.rstrip("\n").split("\t") for line in f) if len(p) >= 6 and p[5]}


# GTFS(2025-03) 보다 나중에 생긴 고속버스 노선: 국토교통부 API(ExpBusInfo)에 편이 있는 것만. 화면의 "갈 수 있는 곳" 목록에서 빠지지 않게
# 전주역(첫마중센터) ↔ 부산: 하루 11편 (2026-12-27 확인, 사용자 보고). 새 GTFS 에 들어오면 지울 것
# 나머지: 전국 점검에서 2026-12-28 편이 있었던 구간 (정선·원주의료진흥원·세종2청사·세종아름동·동아방송대·평택굿모닝병원·가톨릭관동대강릉·
# 삼척해변·정선남면환승·천안종합운동장·아산서부 ↔ 서울경부, 청주 ↔ 보령·당진, 광주 ↔ 홍천, 서산 ↔ 전주)
LINKS = {"NAEK606": ["NAEK700"], "NAEK400": ["NAEK312", "NAEK395"], "NAEK500": ["NAEK242"], "NAEK393": ["NAEK602"],
         **{t: ["NAEK010"] for t in ("NAEK163", "NAEK179", "NAEK203", "NAEK221", "NAEK222", "NAEK223", "NAEK248",
                                     "NAEK335", "NAEK341", "NAEK359", "NAEK363")}}


# GTFS(2025-03) 뒤에 옮긴 정류장: 정류장 이름 → 새 자리. 성주 시외버스는 2026-10-01 창의문화센터 버스대합실로 옮김
MOVED = {"성주[성주]": (35.91658, 128.28541)}


def write(path, groups, trips, spots=None, filled=()):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(f"V\t{VERSION}\n")
        for tid in sorted(groups):
            f.write(f"M\t{tid}\t{','.join(map(str, groups[tid]))}{'\t+' if tid in filled else ''}\n")
        for tid, others in sorted(LINKS.items()):
            f.write(f"L\t{tid}\t{','.join(others)}\n")
        for n, (la, lo, rest, name) in sorted((spots or {}).items()):
            la, lo = MOVED.get(name, (la, lo))
            f.write(f"S\t{n}\t{la:.5f},{lo:.5f}\t{'R' if rest else ''}\t{name}\n")
        for name, legs in trips:
            f.write(f"T\t{name}\t{';'.join(f'{s}@{d}@{a}' for s, d, a in legs)}\n")


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    gtfs = argv[0] if argv else DEFAULT_GTFS
    if not os.path.exists(os.path.join(gtfs, "stop_times.txt")):
        raise SystemExit(f"{gtfs} 에 GTFS(stop_times.txt 등)가 없습니다. 국가교통DB 자료 압축을 그 폴더에 풀어 주세요.")
    exact = read_exact()
    groups, trips, spots = build(gtfs, read_terminals(), exact)
    write(OUT, groups, trips, spots, exact)
    print(f"터미널 {len(groups)}곳 연결, 정류장 {len(spots)}곳, 운행 {len(trips)}회 → {OUT} ({os.path.getsize(OUT) // 1024}KB)")


if __name__ == "__main__":
    main()
