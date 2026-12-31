"""대중교통 길찾기 노선망 (국가교통DB 전국 GTFS, pipeline/cache/gtfs) → 기기에서 쓰는 작은 자료.

1단계 (parse): stop_times.txt(1.4GB)를 한 번 훑어 노선마다 정류장 차례가 같은 운행끼리 묶음(pattern).
  묶음마다 정류장 목록, 첫 정류장부터 걸리는 초(운행들의 가운데 값), 운행 수, 첫·마지막 출발 시각을 남김
  → pipeline/cache/transit/patterns.pkl.gz
2단계 (write): 묶음을 지역 꾸러미로 나눠 웹(site data)·앱 자료로 씀 (아래 write)

trip_id = route_id + "_OrdNNN" (trips.txt 없음). 정류장 BS_TAGO_<TAGO 정류장 번호>, 노선 BR_TAGO_<TAGO 노선 번호> 는
앱·웹이 쓰는 번호와 같아 실시간 도착을 바로 붙일 수 있음.

GTFS 는 2025-03 것이라 그 뒤 없어지거나 새로 생긴 노선이 많음 (전주 541·542, 광주는 거의 모든 노선, 2026-12-22 "왜이래").
write 는 지금 노선표(live 로 받아 둔 사이트 자료 조각 data/routes = 매주 새로 받는 국토부 TAGO 노선)로 고쳐서 씀 (아래 refresh)

쓰기: python -I pipeline/build_transit.py parse | live [사이트 주소 | data/routes 폴더] | stats | write
"""
import json
import math
import re
import csv
import gzip
import zipfile
import os
import pickle
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import openings  # noqa: E402
import transit_days  # noqa: E402
GTFS = os.path.join(HERE, "cache", "gtfs")
OUT = os.path.join(HERE, "cache", "transit")

# 길찾기에 쓰는 노선: 버스(BR_), 도시·광역철도(RR_ACC1). 배(SR_)·비행기(AR_)·일반철도(RR_ACC4·6)는 뺌
def wanted(route_id):
    return route_id.startswith("BR_") or route_id.startswith("RR_ACC1_")


def secs(t):
    h, m, s = t.split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def route_of(trip_id):
    i = trip_id.rfind("_Ord")
    return trip_id[:i] if i > 0 else trip_id


def parse():
    routes = {}
    with open(os.path.join(GTFS, "routes.txt"), encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            routes[r["route_id"]] = (r["route_short_name"], r["route_long_name"], int(r["route_type"]))
    # pats[route][stops tuple] = {"n": 운행 수, "dep": [첫 정류장 출발 초], "off": [[정류장마다 첫 정류장부터 초] …]}
    pats = defaultdict(dict)
    # 배차·첫차·막차는 묶음이 아니라 "노선"의 정류장 구간마다 지나는 운행을 모두 세어 냄 (2026-12-18).
    # 지하철은 운행마다 출발·종착역이 달라 묶음이 잘게 쪼개져(서울 2호선 53묶음) 묶음마다 세면 "배차 21분", "새벽에만 다님"이 됐음.
    # 노선 = 지하철은 호선 이름(서울4호선 등, route_id 가 여럿), 버스는 route_id. edges[(노선, 정류장, 다음 정류장)] = [운행 수, 첫 출발, 마지막 출발]
    edges = {}
    cur, stops, times = None, [], []

    def flush():
        if cur is None or len(stops) < 2:
            return
        rid = route_of(cur)
        if not wanted(rid):
            return
        key = tuple(stops)
        p = pats[rid].get(key)
        if p is None:
            p = pats[rid][key] = {"n": 0, "dep": [], "off": []}
        p["n"] += 1
        t0 = times[0]
        p["dep"].append(t0)
        if len(p["off"]) < 7:  # 가운데 값을 잡을 만큼만
            p["off"].append([t - t0 for t in times])
        lk = line_key(rid, routes.get(rid))
        for i in range(len(stops) - 1):
            k = (lk, stops[i], stops[i + 1])
            e = edges.get(k)
            if e is None:
                edges[k] = [1, times[i], times[i]]
            else:
                e[0] += 1
                if times[i] < e[1]:
                    e[1] = times[i]
                if times[i] > e[2]:
                    e[2] = times[i]

    with open(os.path.join(GTFS, "stop_times.txt"), encoding="utf-8-sig") as f:
        next(f)
        for n, line in enumerate(f):
            trip, arr, dep, stop, seq = line.split(",", 5)[:5]
            if trip != cur:
                flush()
                cur, stops, times = trip, [], []
            stops.append(stop)
            times.append(secs(dep))
            if n % 5_000_000 == 0:
                print(f"{n:,}줄 · 노선 {len(pats):,}", flush=True)
        flush()
    out = []
    for rid, ps in pats.items():
        lk = line_key(rid, routes.get(rid))
        for key, p in ps.items():
            offs = p["off"]
            med = [sorted(o[i] for o in offs)[len(offs) // 2] for i in range(len(key))]
            heads, firsts, lasts = [], [], []
            for i in once_legs(key):
                n, a, b = edges[(lk, key[i], key[i + 1])]
                if n > 1:
                    heads.append((b - a) / (n - 1))
                firsts.append(a - med[i])
                lasts.append(b - med[i])
            heads.sort()
            first, last = min(firsts), max(lasts)
            ends = {}      # 중간에서 떠나는 차가 첫차·막차인 묶음: 정류장마다의 값도 (ride_times 가 시간을 고칠 때 씀)
            if last - first > 22 * 3600:
                first, last = night_window(p["dep"], first, last)
            elif firsts[0] - first > 60 or last - lasts[0] > 60:
                ends = {"ends": (once_legs(key), firsts, lasts)}
            out.append({"route": rid, "line": lk, "info": routes.get(rid), "stops": list(key), "off": med, "n": p["n"],
                        "head": round(heads[len(heads) // 2]) if heads else 0, "first": first, "last": last, **ends})
    out = drop_contained(out)
    stops = {}
    with open(os.path.join(GTFS, "stops.txt"), encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            stops[r["stop_id"]] = (r["stop_name"], float(r["stop_lat"]), float(r["stop_lon"]))
    used = {s for p in out for s in p["stops"]}
    stops = {k: v for k, v in stops.items() if k in used}
    os.makedirs(OUT, exist_ok=True)
    with gzip.open(os.path.join(OUT, "patterns.pkl.gz"), "wb") as f:
        pickle.dump({"patterns": out, "stops": stops}, f)
    print(f"묶음 {len(out):,} · 노선 {len(pats):,} · 정류장 {len(stops):,}")


def once_legs(stops):
    """첫차·막차를 볼 구간 번호들: 한 바퀴에 두 번 지나는 구간은 뺌. 앞쪽에 뒤쪽 통과 시각이 섞여 막차가 몇 시간 늦게 나왔음 (37-1번 17:40 → 22:31).
    모두 두 번 지나면 다 씀"""
    legs = list(zip(stops, stops[1:]))
    seen = Counter(legs)
    return [i for i, leg in enumerate(legs) if seen[leg] == 1] or list(range(len(legs)))


def night_window(deps, first, last):
    """운행 시간이 하루 내내로 잡힌 묶음(자정을 넘는 심야버스: 23:30~다음 날 04:00 운행이 00:xx 와 23:xx 로 나뉘어 하루 전체가 됨,
    2026-12-18 저녁 7시에 N73 이 나왔음): 첫 정류장 출발을 하루 둘레로 놓고 가장 긴 빈 시간(3시간 넘게)의 뒤를 첫차, 앞을 막차로.
    자정을 넘으면 막차에 하루(86400)를 더함. 빈 시간이 짧으면 그대로"""
    ds = sorted({d % 86400 for d in deps})
    if len(ds) < 2:
        return first, last
    gaps = [(ds[i + 1] - ds[i], i + 1) for i in range(len(ds) - 1)] + [(ds[0] + 86400 - ds[-1], 0)]
    gap, after = max(gaps)
    if gap < 3 * 3600:
        return first, last
    start, end = ds[after], ds[after - 1]
    return start, end + (86400 if end < start else 0)


def line_key(rid, info):
    """배차를 셀 노선: 지하철·광역철도는 호선 이름(route_id 가 구간마다 따로라서), 버스는 route_id"""
    return "RAIL:" + info[0] if rid.startswith("RR_") and info else rid


def drop_contained(ps):
    """같은 노선에서 다른 묶음 안에 그대로 들어가는 짧은 묶음(구간 운행)은 뺌. 배차는 노선 단위라 긴 묶음이 대신함"""
    by = defaultdict(list)
    for p in ps:
        by[p["line"]].append(p)
    out = []
    for group in by.values():
        group.sort(key=lambda p: -len(p["stops"]))
        kept = []
        for p in group:
            s = "," + ",".join(p["stops"]) + ","
            if any(s in k for k in (("," + ",".join(q["stops"]) + ",") for q in kept)):
                continue
            kept.append(p)
        out.extend(kept)
    return out


def rail():
    """지하철·광역철도 열차 시각 (2026-12-18 "지하철 시간표도 맞춰줘"): 역마다 열차 출발 분과 그 열차가 서는 역 차례.
    pipeline/cache/transit/rail.pkl.gz = {"seqs": [역 차례 …], "deps": {역: [(출발 분, 차례 번호) …]}}.
    급행·완행·구간 운행이 섞여도 탄 역 뒤에 내릴 역이 있는 열차만 고를 수 있게. 분은 GTFS 그대로라 자정 넘으면 1440 이상"""
    seqs, seq_idx, deps = [], {}, defaultdict(list)
    cur, stops, times = None, [], []

    def flush():
        if cur is None or len(stops) < 2 or not cur.startswith("RR_ACC1_"):
            return
        key = tuple(stops)
        k = seq_idx.get(key)
        if k is None:
            k = seq_idx[key] = len(seqs)
            seqs.append(key)
        for i in range(len(stops) - 1):
            deps[stops[i]].append((times[i] // 60, k))

    with open(os.path.join(GTFS, "stop_times.txt"), encoding="utf-8-sig") as f:
        next(f)
        for line in f:
            if not line.startswith("RR_ACC1_"):
                if cur is not None:
                    flush()
                    cur, stops, times = None, [], []
                continue
            trip, arr, dep, stop = line.split(",", 5)[:4]
            if trip != cur:
                flush()
                cur, stops, times = trip, [], []
            stops.append(stop)
            times.append(secs(dep))
        flush()
    with gzip.open(os.path.join(OUT, "rail.pkl.gz"), "wb") as f:
        pickle.dump({"seqs": seqs, "deps": dict(deps)}, f)
    print(f"역 {len(deps):,} · 열차 차례 {len(seqs):,} · 열차 출발 {sum(len(v) for v in deps.values()):,}")


def schedule_file():
    """지하철 역 시간표(subway_schedule.tsv) 가운데 T 줄이 가장 많은 것: 배포하려고 만든 사이트 파일 · 매주 만든 것 · 앱 안 파일"""
    root = os.path.dirname(HERE)
    paths = [os.path.join(root, "server", "tago-proxy", "public", "data", "files", "subway_schedule.tsv"),
             os.path.join(HERE, "out", "files", "subway_schedule.tsv"),
             os.path.join(os.path.expanduser("~"), "TagoHub-data", "code", "pipeline", "out", "files", "subway_schedule.tsv"),
             os.path.join(root, "app", "src", "main", "assets", "subway_schedule.tsv")]
    best, most = None, 0
    for p in paths:
        if os.path.exists(p):
            with open(p, encoding="utf-8") as f:
                n = sum(line.startswith("T\t") for line in f)
            if n > most:
                best, most = p, n
    return best if most > 3000 else None


def load():
    with gzip.open(os.path.join(OUT, "patterns.pkl.gz"), "rb") as f:
        return pickle.load(f)


def stats():
    d = load()
    ps = d["patterns"]
    visits = sum(len(p["stops"]) for p in ps)
    by = defaultdict(int)
    for p in ps:
        by[p["route"].split("_")[1] if p["route"].startswith("BR_") else "RAIL"] += 1
    print(f"묶음 {len(ps):,} · 정류장 들름 {visits:,} · 정류장 {len(d['stops']):,}")
    print(sorted(by.items(), key=lambda x: -x[1])[:15])
    per_route = defaultdict(list)
    for p in ps:
        per_route[p["route"]].append(p["n"])
    multi = sum(1 for v in per_route.values() if len(v) > 1)
    print(f"노선 {len(per_route):,} 중 묶음이 둘 이상 {multi:,}")


TILE = 0.5  # 조각 한 변(도). 전국 71조각, 서울 조각이 가장 커서 약 2MB (압축 전)
KIND_BUS, KIND_EXPRESS, KIND_AIRPORT, KIND_SUBWAY = 0, 1, 2, 3


def kind_of(route_id, info):
    if route_id.startswith("RR_"):
        return KIND_SUBWAY
    t = info[2] if info else 0
    return KIND_EXPRESS if t == 3 else KIND_AIRPORT if t == 5 else KIND_BUS


def live_route(route_id):
    """BR_TAGO_SEB104000014(_U|_D) → SEB104000014 (앱·웹 노선 번호, 실시간 도착용). 아니면 빈 문자열"""
    m = re.match(r"^BR_TAGO_([A-Z]{3}\d+)(?:_[UD])?$", route_id)
    return m.group(1) if m else ""


def stop_key(sid):
    """BS_TAGO_SEB102000158 → SEB102000158 (앱·웹 정류장 번호와 같음). 다른 것은 그대로"""
    return sid[8:] if sid.startswith("BS_TAGO_") else sid


def display_name(info, kind):
    short = (info[0] if info else "") or ""
    if kind == KIND_SUBWAY:
        return short
    return re.sub(r"\(.*\)$|\[.*\]$", "", short).strip() or short


def route_cates():
    """노선분류 (국가교통DB GTFS 부속 202503_GTFS_route세부정보.xlsx 의 route_cate, 요금 계산용, 2026-12-18):
    route_id → "지역코드_분류번호" (예: 1100_1 = 서울 간선, 3100_03 = 경기 직행좌석). 엑셀은 압축된 XML 이라 표준 라이브러리로 읽음"""
    path = os.path.join(GTFS, "202503_GTFS_route세부정보.xlsx")
    if not os.path.exists(path):
        return {}
    z = zipfile.ZipFile(path)
    strs = [re.sub(r"<[^>]+>", "", m) for m in re.findall(r"<si>(.*?)</si>", z.read("xl/sharedStrings.xml").decode("utf-8"), re.S)]
    out = {}
    for row in re.findall(r"<row [^>]*>(.*?)</row>", z.read("xl/worksheets/sheet1.xml").decode("utf-8"), re.S):
        cells = [strs[int(v)] if 't="s"' in a and v else v for a, v in re.findall(r'<c ([^>]*?)(?:/>|>(?:<v>(.*?)</v>)?</c>)', row)]
        if len(cells) >= 7 and cells[0] and cells[0].startswith("BR_") and cells[6]:
            c = cells[6]
            out[cells[0]] = c[2:] if c.startswith("0_") else c
    return out


def live(base="https://tabolkka.pages.dev"):
    """지금 노선표(사이트 자료 조각 data/routes/0~1023.json, base 가 폴더면 그 폴더의 것)를 pipeline/cache/transit/live.json.gz 로. 하나라도 못 받으면 멈춤 (반만 받아 노선을 지우지 않게)"""
    import urllib.request
    from concurrent.futures import ThreadPoolExecutor

    def get(i):
        if os.path.isdir(base):
            with open(os.path.join(base, f"{i}.json"), encoding="utf-8") as f:
                return json.load(f)
        for _ in range(4):
            try:
                req = urllib.request.Request(f"{base}/data/routes/{i}.json", headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    return json.loads(r.read())
            except Exception as e:  # noqa: BLE001
                err = e
        raise SystemExit(f"노선 조각 {i} 를 못 받음: {err}")
    out = {}
    with ThreadPoolExecutor(12) as ex:
        for d in ex.map(get, range(1024)):
            for rid, r in d.items():
                stops = [[s[1], s[2], s[3], s[4]] for s in r.get("stops") or [] if s[3] and s[4]]
                out[rid] = {"no": r["no"], "start": r.get("start"), "end": r.get("end"), "type": r.get("rtype"), "info": r.get("info") or [],
                            "all": len(r.get("stops") or []), "stops": stops}
    if len(out) < 15000:
        raise SystemExit(f"지금 노선이 {len(out)}개뿐이라 쓰지 않음")
    os.makedirs(OUT, exist_ok=True)
    with gzip.open(os.path.join(OUT, "live.json.gz"), "wt", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print(f"지금 노선 {len(out):,}")


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111000 * math.cos(math.radians(a[0])))


def clock(t):
    m = re.match(r"^(\d{1,2}):(\d{2})$", t or "")
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 if m else None


def plain_no(no):
    return re.sub(r"\(.*\)$", "", str(no or "")).strip()


def tidy_stops(stops, st):
    """지금 노선의 정류장 차례에서 자리가 틀린 것을 뺌 (2026-12-22): 같은 번호를 다른 정류장이 물려받아 GTFS 와 자리가 다른 것
    (청양·부여 CNB296…, 그대로 두면 그 번호를 쓰는 다른 노선까지 틀어짐), 앞뒤 정류장과 5km 넘게 떨어져 혼자 튀는 것"""
    out = []
    for s in stops:
        g = st.get("BS_TAGO_" + s[0])
        d = metres(g[1:], s[2:4]) if g else 0
        if not (d > 1000 or (d > 300 and g[0] != s[1])):
            out.append(s)
    far = lambda a, b: metres(a[2:4], b[2:4])  # noqa: E731
    return [s for i, s in enumerate(out) if not (0 < i < len(out) - 1 and min(far(out[i - 1], s), far(s, out[i + 1])) > 5000
                                                 and far(out[i - 1], out[i + 1]) < min(far(out[i - 1], s), far(s, out[i + 1])) * 0.5)]


def service(info, p):
    """지금 노선표의 [첫차, 막차, 배차(분), 토 배차, 일 배차] 로 GTFS 묶음의 운행 시각을 고침 → (바꿀 값, 바뀌었는지).
    GTFS 첫차는 중간에서 떠나는 차를 기점까지 거꾸로 늘려 잡아 한 시간 넘게 이르게 나온 노선이 4천 개였음 (2026-12-30).
    믿지 않는 값: 00:00 첫차(모름을 뜻하는 곳이 많음), 22시간 넘는 운행, GTFS 는 여러 번인데 하루 한 번이라는 것"""
    info = (list(info) + [None] * 5)[:5]
    a, b = clock(info[0]), clock(info[1])
    out, once = {}, False
    if a and b is not None:
        if b < a:
            b += 86400
        once = a == b and p["last"] - p["first"] > 3600 and p["n"] > 1
        if b - a <= 22 * 3600 and not once:
            out["first"], out["last"] = a, b
    span = out.get("last", p["last"]) - out.get("first", p["first"])
    ok = lambda m: not once and isinstance(m, (int, float)) and 3 <= m <= 300 and m * 60 <= span * 1.2  # noqa: E731
    if ok(info[2]):
        out["head"] = round(info[2] * 60)
    elif p["head"] > span:
        out["head"] = 0
    week = [round(m * 60) if ok(m) else 0 for m in info[3:5]]
    head = out.get("head", p["head"])
    if any(w and w != head for w in week):
        out["week"] = week
    return out, any(abs(out.get(k, p[k]) - p[k]) > 900 for k in ("first", "last"))


def refresh(ps, st, now, cates):
    """GTFS 묶음을 지금 노선표로 고침 → (묶음, 정류장, 분류, 센 것).
    - 뺌: 지금 노선표가 있는 지역인데 거기 없는 노선. 번호가 없는(TAGO 아닌) 노선은 같은 번호의 지금 노선이 그 정류장들을 지날 때만
    - 넣음: GTFS 에 없는 지금 노선, 정류장이 10% 넘게 바뀐 노선
    - 번호만 바뀐 노선은 지금 번호로
    정류장 사이 시간은 GTFS 의 같은 두 정류장 값(가운데 값), 없으면 거리 (길은 직선의 1.3배, 시속 20km, 2km 넘으면 시속 40km + 멈춤 15초)"""
    old_st, st, cates = st, dict(st), dict(cates)
    have, count, heads = defaultdict(set), defaultdict(int), {}
    gaps = defaultdict(list)
    for p in ps:
        if kind_of(p["route"], p["info"]) == KIND_SUBWAY:
            continue
        for i in range(1, len(p["stops"])):
            gaps[(p["stops"][i - 1], p["stops"][i])].append(p["off"][i] - p["off"][i - 1])
        rid = live_route(p["route"])
        if rid:
            if rid not in have:
                count[rid[:3]] += 1
            have[rid].update(stop_key(s) for s in p["stops"])
            if p["head"]:
                heads[rid] = min(p["head"], heads.get(rid, p["head"]))
    region = defaultdict(int)
    for rid in now:
        region[rid[:3]] += 1
    # 지금 노선표가 그 지역을 제대로 담고 있을 때만 "없음 = 없어진 노선"으로 봄 (경기 GGB 처럼 따로 받는 지역은 그대로)
    covered = {k for k, n in count.items() if region[k] >= n * 0.5}
    use = {rid: r for rid, r in now.items() if len(r["stops"]) >= 2 and len(r["stops"]) >= r["all"] * 0.9 and re.match(r"^[A-Z]{3}\d+$", rid)}
    moved = {rid for rid, r in use.items() if rid in have and sum(s[0] not in have[rid] for s in r["stops"]) > len(r["stops"]) * 0.1}
    new = {rid for rid in use if rid not in have and region[rid[:3]]}
    # 넣을 노선이 지나는 자리 (약 110m 칸): 번호 없는 GTFS 노선과 같은 노선인지 볼 때
    cell = lambda la, lo: (round(la * 1000), round(lo * 1000))  # noqa: E731
    by_no = defaultdict(list)
    for rid in new | moved:
        by_no[plain_no(use[rid]["no"])].append({cell(s[2], s[3]) for s in use[rid]["stops"]})

    def same_now(p):
        cs = [cell(st[s][1], st[s][2]) for s in p["stops"]]
        for spots in by_no.get(plain_no(p["info"][0] if p["info"] else ""), []):
            hit = sum(any((y + dy, x + dx) in spots for dy in (-1, 0, 1) for dx in (-1, 0, 1)) for y, x in cs)
            if hit >= len(cs) * 0.7:
                return True
        return False
    out, dropped, replaced, renamed, hours = [], set(), set(), set(), set()
    for p in ps:
        kind, rid = kind_of(p["route"], p["info"]), live_route(p["route"])
        if kind == KIND_BUS and p["route"].startswith("BR_"):
            if rid and rid not in now and rid[:3] in covered:
                dropped.add(p["route"])
                continue
            if rid in moved or (not rid and same_now(p)):
                replaced.add(p["route"])
                continue
        elif rid in moved or rid in new:
            moved.discard(rid)   # 고속·공항버스는 GTFS 것을 그대로
        # 정류장은 그대로인데 번호만 바뀐 노선 (전주 535 → 530, 사용자 신고 2026-12-24 "535번이 없는데")
        no = display_name((now[rid]["no"],), KIND_BUS) if kind == KIND_BUS and rid in now else ""
        if no and no != display_name(p["info"], KIND_BUS):
            p = {**p, "info": (now[rid]["no"], *p["info"][1:])}
            renamed.add(rid)
        if kind == KIND_BUS and rid in now:
            # 노선표의 첫차·막차는 기점을 떠나는 시각: 반대쪽 종점이나 중간에서 떠나는 묶음(공항버스의 공항 출발 등)은 GTFS 시각 그대로, 배차만
            info, head = now[rid]["info"], now[rid]["stops"][:1]
            if not head or metres(st[p["stops"][0]][1:], head[0][2:4]) > 1000:
                info = [None, None, *(list(info) + [None] * 5)[2:5]]
            fix, big = service(info, p)
            p = {**p, **fix}
            if big:
                hours.add(rid)
        out.append(p)
    kinds = defaultdict(lambda: defaultdict(int))
    for p in ps:
        rid, c = live_route(p["route"]), cates.get(p["route"])
        if rid in now and c:
            kinds[(rid[:3], now[rid]["type"])][c] += 1
            kinds[rid[:3]][c] += 1
    for rid in sorted(new | moved):
        r = use[rid]
        ids, off = [], []
        for sid, name, la, lo in tidy_stops(r["stops"], old_st):
            k = "BS_TAGO_" + sid
            st[k] = (name, la, lo)
            if ids and ids[-1] == k:
                continue
            if ids:
                g = gaps.get((ids[-1], k))
                if g:
                    sec = sorted(g)[len(g) // 2]
                else:
                    m = metres(st[ids[-1]][1:], (la, lo)) * 1.3
                    sec = round(m / (40 if m > 2000 else 20) * 3.6 + 15)
                off.append(off[-1] + max(1, sec))
            else:
                off.append(0)
            ids.append(k)
        if len(ids) < 2:
            continue
        info = r["info"] + [None] * 5
        first, last = clock(info[0]), clock(info[1])
        if first is None or last is None:
            first, last = (5 * 3600 + 1800, 22 * 3600) if first is None and last is None else (first or last, last or first)
        if last < first:
            last += 86400
        head = round(info[2] * 60) if isinstance(info[2], (int, float)) and 0 < info[2] < 600 and last > first else heads.get(rid, 0)
        route = "BR_TAGO_" + rid
        long = f"{r['start']}->{r['end']}" if r["start"] and r["end"] else ""
        p = {"route": route, "line": route, "info": (r["no"], long, 0), "stops": ids, "off": off, "n": 0, "head": head, "first": first, "last": last}
        week = service(r["info"], p)[0].get("week")
        out.append({**p, "week": week} if week else p)
        ks = kinds.get((rid[:3], r["type"])) or kinds.get(rid[:3])
        if ks and route not in cates:
            cates[route] = max(ks, key=ks.get)
    return out, st, cates, {"뺀 노선": len(dropped), "바꾼 GTFS 노선": len(replaced), "새 노선": len(new), "정류장이 바뀐 노선": len(moved), "번호가 바뀐 노선": len(renamed), "운행 시각을 고친 노선": len(hours)}


# 시내버스 정류장 사이 시간 (2026-12-31): GTFS 값이 실제보다 짧은 곳이 많음 (전주역→시청 530번 3.7km 를 4분 35초, 전주는 실제의 0.43배).
# 버스 자취 1,371개(16개 시, 2026-12-22 저녁·24 낮)로 재서, 거리 어림과 섞으면 나아진 지역(RIDE_FIX)의 간격 800m 안 구간에만 씀.
# 부산·창원·세종·춘천·청주·제주는 GTFS 가 비슷하거나 더 맞고(제주는 공식 시간표와도 4% 차이), 800m 넘는 구간도 GTFS 가 더 맞아 그대로.
# 군 지역(TSB)은 2026-12-31 아침 자취 41개에서 GTFS 오차 0.16, 섞으면 0.63 이라 그대로. 재지 않은 지역도 그대로. 도구: 사용자 PC arrival-fit/gtfs_cmp2.mjs · gap_rule.mjs
RIDE_K, RIDE_EST, RIDE_MAX_M = 1.05, 0.6, 800
RIDE_FIX = {"SEB", "GGB", "DGB", "KJB", "DJB", "USB", "CAB", "JUB", "MPB", "PHB"}
PASS_ONLY = re.compile(r"^\((가상|미정차|무정차)\)|\((가상|미정차|무정차)\)$")      # 서지 않고 지나는 지점 (transitroute.js passOnly 와 같음)
COACH_TIMES = os.path.join(HERE, "coach_times.tsv")


def bus_gap(sec, m):
    """GTFS 의 정류장 사이 초와 직선거리 m → 보정한 초. 어림 = 멈춤 18초 + 초속 5m. 먼 구간은 그대로"""
    return max(1, round(RIDE_K * (RIDE_EST * (18 + m / 5) + (1 - RIDE_EST) * max(0, sec)))) if m < RIDE_MAX_M else max(1, sec)


def bus_off(off, spots):
    """걸리는 시간 목록을 보정. spots: [(이름, 위도, 경도)…]. 지나기만 하는 지점은 앞뒤 정류장 사이 한 구간으로 보고 나눔"""
    real = [i for i, s in enumerate(spots) if i in (0, len(spots) - 1) or not PASS_ONLY.search(s[0] or "")]
    new = [0] * len(off)
    for a, b in zip(real, real[1:]):
        sec, m = off[b] - off[a], sum(metres(spots[j - 1][1:], spots[j][1:]) for j in range(a + 1, b + 1))
        want = bus_gap(sec, m)
        for j in range(a + 1, b + 1):
            new[j] = new[a] + round(want * ((off[j] - off[a]) / sec if sec > 0 else (j - a) / (b - a)))
    return new


def coach_times(path=COACH_TIMES):
    """고속버스 걸리는 시간 (국토교통부 시각표): (출발 정류장, 도착 정류장) → 초. 줄 = 출발 \t 도착 \t 분"""
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        rows = [ln.rstrip("\r\n").split("\t") for ln in f if ln.strip() and not ln.startswith("#")]
    return {(r[0], r[1]): int(r[2]) * 60 for r in rows}


def with_off(p, new):
    """걸리는 시간을 new 로 바꾼 묶음. GTFS 첫차·막차는 중간에서 떠나는 차를 기점까지 거꾸로 셈한 값이라, 시간이 늘면 그 정류장의
    첫차·막차가 늘어난 만큼 밀림 (330번 금정역 막차 23:23 → 24:01): 정류장마다의 값(ends)으로 다시 셈. 지금 노선표로 고친 시각은 그대로"""
    q, off = {**p, "off": new}, p["off"]
    if not p.get("ends"):
        return q
    legs, firsts, lasts = p["ends"]
    move = [0, *(off[i] - new[i] for i in legs[1:])]      # 맨 앞 값은 기점을 떠나는 시각
    if p["first"] == min(firsts):
        i = next(k for k, v in enumerate(firsts) if v <= p["first"] + 300)      # 처음 이르게 나온 정류장 = 그 차가 떠나는 곳
        q["first"] = min(firsts[0], firsts[i] + move[i]) if i else p["first"]
    if p["last"] == max(lasts):
        q["last"] = max(v + m for v, m in zip(lasts, move))
    return q


def ride_times(ps, st, coach):
    """묶음마다 걸리는 시간(off)을 보정한 새 목록 → (묶음들, 센 것). 지하철·공항버스와 RIDE_FIX 아닌 지역은 그대로"""
    out, n = [], {"시내버스 시간 보정": 0, "고속버스 공식 시간": 0}
    for p in ps:
        kind, off, ids = kind_of(p["route"], p["info"]), p["off"], p["stops"]
        if kind == KIND_BUS and live_route(p["route"])[:3] in RIDE_FIX:
            p = with_off(p, bus_off(off, [st[i] for i in ids]))
            n["시내버스 시간 보정"] += 1
        elif kind == KIND_EXPRESS and "<고속>" in (p["info"][0] or ""):      # 중간에 서는 시외버스(광주-목포)에는 고속버스 시간을 쓰지 않음
            want, had = coach.get((stop_key(ids[0]), stop_key(ids[-1]))), off[-1] - off[0]
            if want and had > 0 and 0.5 <= want / had <= 2:
                p = with_off(p, [round((x - off[0]) * want / had) for x in off])
                n["고속버스 공식 시간"] += 1
        out.append(p)
    return out, n


def tile_of(lat, lng):
    return (math.floor(lat / TILE), math.floor(lng / TILE))


def gap_table(path):
    """갈아탈 때 직선보다 많이 돌아가야 하는 정류장 짝 {번호: [(짝 번호, 실제로 걷는 m)]} (build_transfer_gaps.mjs). 파일이 없으면 빈 표"""
    out = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                c = line.rstrip("\n").split("\t")
                if len(c) == 3:
                    out.setdefault(c[0], []).append((c[1], int(c[2])))
    return out


def far_pairs(stops, gaps):
    """조각의 정류장들(stops: [[번호, …]]) 안에 둘 다 있는 짝 → [자리, 자리, m, …]"""
    at, flat = {s[0]: i for i, s in enumerate(stops)}, []
    for i, s in enumerate(stops):
        for b, m in gaps.get(s[0], ()):
            if b in at:
                flat += [i, at[b], m]
    return flat


def write():
    """지역 조각: pipeline/cache/transit/tiles/<위도칸>_<경도칸>.json + index.json
    조각 = 그 칸에 정류장이 하나라도 있는 묶음 전부(묶음은 통째로) + 그 묶음들의 정류장.
    stops: [[번호, 이름, 위도×1e5, 경도×1e5]], pats: [[실시간 노선 번호, 종류, 이름, 긴 이름, 배차 초(모르면 0), 첫 출발 초, 마지막 출발 초, [정류장 차례], [앞 정류장에서 걸리는 초], 요금 분류,
    [토요일 배차 초, 일·공휴일 배차 초] (평일과 다를 때만, 모르면 0)]]
    far: [정류장 차례, 정류장 차례, 실제로 걷는 m, …] 300m 안이지만 많이 돌아가야 하는 짝 (build_transfer_gaps.mjs)"""
    d = load()
    ps, st = d["patterns"], d["stops"]
    cates = route_cates()
    source = "국가교통DB 전국 GTFS 2025-03"
    lp = os.path.join(OUT, "live.json.gz")
    if os.path.exists(lp):
        with gzip.open(lp, "rt", encoding="utf-8") as f:
            ps, st, cates, n = refresh(ps, st, json.load(f), cates)
        source += " + 국토교통부 TAGO 지금 노선"
        print(" · ".join(f"{k} {v:,}" for k, v in n.items()))
    ps, n = ride_times(ps, st, coach_times())
    source += " + 버스 시간 보정"
    print(" · ".join(f"{k} {v:,}" for k, v in n.items()))
    before = ps
    ps, st = openings.transit(ps, st)      # 새로 연 역·옮긴 터미널 (켠 것만, openings.json)
    gaps, far_n = gap_table(os.path.join(OUT, "transfer_gaps.tsv")), 0
    tiles = {}
    for i, p in enumerate(ps):
        for s in p["stops"]:
            _, la, lo = st[s]
            tiles.setdefault(tile_of(la, lo), set()).add(i)
    out = os.path.join(OUT, "tiles")
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        os.remove(os.path.join(out, f))
    index, total = [], 0
    for (ty, tx), pis in sorted(tiles.items()):
        local, stops, pats = {}, [], []
        for i in sorted(pis):
            p = ps[i]
            idx = []
            for s in p["stops"]:
                if s not in local:
                    name, la, lo = st[s]
                    local[s] = len(stops)
                    stops.append([stop_key(s), name, round(la * 1e5), round(lo * 1e5)])
                idx.append(local[s])
            kind = kind_of(p["route"], p["info"])
            off = p["off"]
            legs = [max(0, off[j] - off[j - 1]) for j in range(1, len(off))]
            head = p["head"]
            info = p["info"]
            pats.append([live_route(p["route"]), kind, display_name(info, kind), (info[1] if info and info[1] != "-" else ""), head, p["first"], p["last"], idx, legs,
                         cates.get(p["route"], ""), *([p["week"]] if p.get("week") else [])])
        name = f"{ty}_{tx}"
        far = far_pairs(stops, gaps)
        far_n += len(far) // 3
        body = json.dumps({"v": 1, "tile": [ty, tx, TILE], "stops": stops, "pats": pats, **({"far": far} if far else {})}, ensure_ascii=False, separators=(",", ":"))
        with open(os.path.join(out, name + ".json"), "w", encoding="utf-8") as f:
            f.write(body)
        total += len(body.encode("utf-8"))
        index.append(name)
    # 지하철 시간표 조각 sub_<칸>.json: 그 칸에 있는 역의 열차 출발.
    # {"v":2, "ids":[역…], "seqs":[[역 번호…] 열차가 서는 역 차례], "d":{"역":[출발 분, 차례 번호, …]}} (출발 분 차례)
    # sat_<칸>.json · sun_<칸>.json 은 토요일 · 일요일과 공휴일 (index.json 의 days 가 참일 때만 있음). wk: 그날 시간표가 없어 평일 것을 넣은 역
    subs, sub_total, week_days = [], 0, False
    rp = os.path.join(OUT, "rail.pkl.gz")
    if os.path.exists(rp):
        with gzip.open(rp, "rb") as f:
            week, kept = {"sub": pickle.load(f)}, set()
        # 매주 받는 역 시간표가 있으면 평일도 지금 것으로, 토·일은 sat_·sun_ 조각으로 (없으면 전처럼 평일 GTFS 만)
        sp = schedule_file()
        if sp:
            days, cnt = transit_days.build(week["sub"], d["stops"], transit_days.lines(d["patterns"]), sp)
            if cnt["matched"] >= cnt["stations"] * 0.9:
                kept = {stop_key(a) for a in days["kept"]}
                week = {"sub": days["wk"], "sat": days["sat"], "sun": days["sun"]}
                print(f"  지하철 요일 시간표 {sp}: 평일 {cnt['wk 출발']:,} · 토 {cnt['sat 출발']:,} · 일 {cnt['sun 출발']:,}, 원래 것을 쓰는 역 {len(days['kept'])}")
            else:
                print(f"  지하철 요일 시간표를 못 이음 ({cnt['matched']}/{cnt['stations']}역): 평일 GTFS 로")
        by = defaultdict(dict)
        for day, raw in week.items():
            rd = openings.rail(raw, before)
            for a, dl in rd["deps"].items():
                if a not in st or not dl:
                    continue
                _, la, lo = st[a]
                by[(day, *tile_of(la, lo))][a] = (dl, rd["seqs"])
        for (day, ty, tx), ds in sorted(by.items()):
            ids, iidx, seqs, sidx, d = [], {}, [], {}, {}

            def sid(x):
                if x not in iidx:
                    iidx[x] = len(ids)
                    ids.append(stop_key(x))
                return iidx[x]
            for a, (dl, all_seqs) in sorted(ds.items()):
                flat = []
                for m, k in sorted(set(dl)):
                    if k not in sidx:
                        sidx[k] = len(seqs)
                        seqs.append([sid(x) for x in all_seqs[k]])
                    flat += [m, sidx[k]]
                d[stop_key(a)] = flat
            name = f"{day}_{ty}_{tx}"
            body = json.dumps({"v": 2, "ids": ids, "seqs": seqs, "d": d, **({"wk": sorted(kept & set(d))} if day != "sub" and kept & set(d) else {})}, ensure_ascii=False, separators=(",", ":"))
            with open(os.path.join(out, name + ".json"), "w", encoding="utf-8") as f:
                f.write(body)
            sub_total += len(body.encode("utf-8"))
            if day == "sub":
                subs.append(f"{ty}_{tx}")
        week_days = "sat" in week
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"v": 1, "tile": TILE, "tiles": index, "sub": subs, "days": week_days, "source": source}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"돌아가야 하는 환승 짝 {far_n:,}" if gaps else "돌아가야 하는 환승 짝 자료(transfer_gaps.tsv)가 없음: node pipeline/build_transfer_gaps.mjs")
    print(f"조각 {len(index)}개 · 모두 {total / 1e6:.1f}MB · 지하철 시간표 {len(subs)}개 {sub_total / 1e6:.1f}MB")


if __name__ == "__main__":
    {"parse": parse, "live": live, "rail": rail, "stats": stats, "write": write}[sys.argv[1]](*sys.argv[2:])
