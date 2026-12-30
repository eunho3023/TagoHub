"""
길찾기(국가교통DB) 지하철 구간에 쓰는 자료 → app/src/main/assets/transit_sub.json (웹은 build_web_data.py 가 data/files/ 로 그대로 복사)

 - names : 역 ID → 역 이름 (시간표의 종착역이 지역 조각 밖이어도 "○○행"을 쓰려고)
 - tracks: 이어 서는 두 역 "작은 ID|큰 ID" → 선로 모양 (polyline5, 작은 ID → 큰 ID 차례). 예전엔 역끼리 직선이었음
 - exits : 역 ID → [[출구 번호, 위도, 경도], …] (같은 역의 다른 노선은 같은 목록)

선로·출구: OpenStreetMap (© OpenStreetMap contributors, ODbL). 출구는 railway=subway_entrance 의 ref(출구 번호), 설명글의 역 이름으로 역에 붙이고
이름이 없는 것은 가장 가까운 역에. 같은 역 같은 번호가 멀리 떨어져 둘이면 어느 쪽인지 몰라 뺌.
받은 것은 pipeline/cache/ 에 저장해 두고 씀 (osm_rail.json, osm_subway.json, osm_rail_south.json, osm_metro.json, osm_exits.json)

쓰는 법: python pipeline/build_transit_sub.py   (먼저 build_transit.py write 로 pipeline/cache/transit/tiles 가 있어야 함)
"""
import collections
import json
import pathlib
import re
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from build_subway_lines import OVERPASS, SIMPLIFY_M, Tracks, encode, meters, norm, simplify  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline/cache"
OUT = ROOT / "app/src/main/assets/transit_sub.json"
RAIL = 'way["railway"~"^(subway|light_rail|rail|monorail)$"]'
QUERIES = {
    "osm_rail.json": f"[out:json][timeout:180];{RAIL}(36.75,126.3,38.15,127.85);out geom qt;",
    "osm_rail_south.json": f"[out:json][timeout:180];({RAIL}(34.95,128.8,35.65,129.45);{RAIL}(35.75,128.25,36.2,128.85););out geom qt;",
    "osm_subway.json": '[out:json][timeout:180];way["railway"~"^(subway|light_rail|monorail)$"](36.75,126.3,38.15,127.85);out geom qt;',
    "osm_metro.json": None,   # build_metro_paths.mjs 가 받음 (광주·대구·대전·김해)
    "osm_exits.json": '[out:json][timeout:120];node["railway"~"^(subway_entrance|train_station_entrance)$"](33,124.5,38.7,131);out;',
}
# 국가교통DB 노선 이름 → OSM 선로 이름에 들어가는 말 (이 선로를 먼저 따라감)
KEYS = {
    "서울1호선": ["1호선", "경부선", "경원선", "경인선", "장항선", "천안직결선", "병점"], "서울3호선": ["3호선", "일산선"], "서울4호선": ["4호선", "안산선", "과천선", "진접선"],
    "서울5호선": ["5호선", "하남선"], "서울8호선": ["8호선", "별내선"], "경의중앙선": ["경의선", "중앙선", "용산선", "경원선", "수색"], "공항철도": ["공항철도", "인천국제공항선"],
    "경춘선": ["경춘선", "망우선"], "수인분당선": ["분당선", "수인선"], "우이신설경전철": ["우이신설"], "GTX-A": ["GTX", "수서평택고속선", "수도권광역급행"],
    "김포도시철도": ["김포"], "용인경전철": ["용인", "에버라인"], "의정부경전철": ["의정부"], "대경선": ["경부선"], "동해선": ["동해선", "동해남부선"], "부산김해경전철": ["부산김해"],
}
SNAP_M = 400
DETOUR = 2.0
GROUP_M = 450       # 이름이 같은 역이 이 안이면 한 역 (환승역). 신촌(2호선)·신촌(경의중앙선)처럼 멀면 다른 역
EXIT_M = 700        # 이름으로 붙일 때 역에서 이보다 멀면 버림
NEAR_M = 250        # 이름이 없는 출구는 이 안의 가장 가까운 역에
SAME_M = 60         # 같은 번호가 둘이어도 이 안이면 같은 출구


def osm(name):
    f = CACHE / name
    if not f.exists():
        if not QUERIES[name]:
            sys.exit(f"{f} 가 없습니다 (먼저 node pipeline/build_metro_paths.mjs)")
        print("OSM 받는 중:", name, flush=True)
        req = urllib.request.Request(OVERPASS, data=urllib.parse.urlencode({"data": QUERIES[name]}).encode(), headers={"User-Agent": "TagoHub-pipeline"})
        f.write_bytes(urllib.request.urlopen(req, timeout=300).read())
    return json.loads(f.read_text(encoding="utf-8"))["elements"]


def network(files):
    """지역 조각들 → (역 {ID: (이름, 위도, 경도)}, 이음 {(작은 ID, 큰 ID): 노선 이름})"""
    st, edges = {}, {}
    for d in files:
        for p in d["pats"]:
            if p[1] != 3:
                continue
            ids = []
            for k in p[7]:
                s = d["stops"][k]
                st[s[0]] = (s[1], s[2] / 1e5, s[3] / 1e5)
                ids.append(s[0])
            for a, b in zip(ids, ids[1:]):
                if a != b:
                    edges.setdefault((min(a, b), max(a, b)), p[2])
    return st, edges


def track(tracks, a, b, keys):
    """역 a → b 선로 모양 (못 찾거나 너무 돌면 None).
    먼저 역 바로 곁(가장 가까운 선로 점에서 40m 안)에서 붙이고, 그러면 빙 도는 곳(다른 갈래 선로에 붙음)은 넓혀 봄.
    넓게만 두면 400m 앞에서 역으로 가로질러 가므로, 길이 + 역에서 떨어진 거리 3배가 가장 작은 것"""
    straight = meters(a, b)
    rad = min(SNAP_M, straight * 0.4)
    na, nb = tracks.near(a, keys, rad), tracks.near(b, keys, rad)
    limit = straight * DETOUR + 800
    if not na or not nb:
        return None
    best, cost = None, 1e18
    for wide in (40, 120, 400):
        x, y = ({n: d for n, d in z.items() if d <= min(z.values()) + wide} for z in (na, nb))
        pts = None if set(x) & set(y) else tracks.path(x, y, keys, limit)
        if not pts:
            continue
        m = sum(meters(p, q) for p, q in zip(pts, pts[1:]))
        c = m + 3 * (meters(a, pts[0]) + meters(b, pts[-1]))
        if m <= limit and c < cost:
            best, cost = pts, c
    return best and simplify(best, SIMPLIFY_M)


def groups_of(st):
    """이름이 같고 가까운 역 ID 묶음 [(이름, [ID…])]"""
    by = collections.defaultdict(list)
    for i, (n, la, ln) in st.items():
        by[norm(n)].append(i)
    out = []
    for n, ids in by.items():
        left = set(ids)
        while left:
            g = [left.pop()]
            for x in g:
                for y in [y for y in left if meters(st[x][1:], st[y][1:]) <= GROUP_M]:
                    left.discard(y)
                    g.append(y)
            out.append((n, sorted(g)))
    return sorted(out)


def exit_name(t):
    """출구 설명글의 역 이름 ("잠실역7번출구" → 잠실). 없으면 """""
    s = t.get("description:ko") or t.get("description") or t.get("name") or ""
    m = re.match(r"\s*(.+?)역?\s*(\([^)]*\))?\s*\d+(-\d+)?\s*번?\s*출", s)
    return norm(m[1] + "역") if m and re.search("[가-힣]", m[1]) else ""


def exits_of(st, nodes):
    gs = groups_of(st)
    by = collections.defaultdict(list)
    for g in gs:
        by[g[0]].append(g)
    got = collections.defaultdict(lambda: collections.defaultdict(list))
    for x in nodes:
        t = x.get("tags") or {}
        ref = str(t.get("ref") or "").strip()
        p = (x["lat"], x["lon"])
        if not re.fullmatch(r"\d{1,2}(-\d{1,2})?", ref):
            continue
        far = lambda g: min(meters(p, st[i][1:]) for i in g[1])  # noqa: E731
        n = exit_name(t)
        named = by.get(n)
        if n and not named:
            # 이름이 조금 다른 역(부역명 등)이면 아래에서 가까운 역으로
            named = [g for k, v in by.items() if len(k) > 1 and (k in n or n in k) for g in v]
        cands = named or gs
        g = min(cands, key=far)
        if far(g) <= (EXIT_M if by.get(n) else NEAR_M):
            got[tuple(g[1])][ref].append(p)
    out = {}
    for ids, refs in got.items():
        l = []
        for ref, ps in refs.items():
            if max(meters(ps[0], q) for q in ps) <= SAME_M:
                l.append([ref, round(ps[0][0], 5), round(ps[0][1], 5)])
        l.sort(key=lambda e: [int(v) for v in e[0].split("-")])
        for i in ids:
            if l:
                out[i] = l
    return out


def main():
    files = [json.loads(f.read_text(encoding="utf-8")) for f in sorted((CACHE / "transit/tiles").glob("[0-9]*.json"))]
    st, edges = network(files)
    print(f"역 {len(st)} · 이음 {len(edges)}")
    ways = {w["id"]: w for n in ("osm_rail.json", "osm_subway.json", "osm_rail_south.json", "osm_metro.json") for w in osm(n)}
    tr = Tracks(list(ways.values()))
    tracks, miss = {}, collections.Counter()
    for (a, b), line in sorted(edges.items()):
        keys = KEYS.get(line) or [re.sub(r"^(서울|부산|대구|대전|광주|인천)", "", line)]
        pts = track(tr, st[a][1:], st[b][1:], keys)
        if pts:
            tracks[f"{a}|{b}"] = encode(pts)
        else:
            miss[line] += 1
            print("  직선:", line, st[a][0], st[b][0])
    exits = exits_of(st, osm("osm_exits.json"))
    print(f"선로 {len(tracks)}/{len(edges)} (못 찾음 {dict(miss)}) · 출구 있는 역 {len(exits)}/{len(st)}")
    print("출구 없는 역:", ", ".join(sorted({st[i][0] for i in st if i not in exits}))[:1500])
    OUT.write_text(json.dumps({"names": {i: s[0] for i, s in sorted(st.items())}, "tracks": tracks, "exits": dict(sorted(exits.items()))},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    print(OUT.stat().st_size, "바이트")


if __name__ == "__main__":
    main()
