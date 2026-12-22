"""유료 구간 찾기: 표준노드링크 링크 가운데 통행료를 내야 지나는 것 (무료도로 길찾기용, 2026-12-22).

표준노드링크에는 유료 여부가 없어서 요금소 위치 세 가지를 합쳐 찾음 (모두 공공 자료).
  1) 국토지리정보원 연속수치지도 요금징수소 (N3P_C0540000, 전국 660여 곳. 민자 터널·다리도 있음)
  2) 표준노드링크 노드 이름 (…TG, …요금소)
  3) 한국도로공사 영업소 위치 (ex_places.json 의 ex_toll)
요금소에 닿는 링크는 유료. 요금소 없이 번호판으로 걷는 길은 이름으로 넣음 (ROADS, NODES).

고속국도 본선은 요금소 없이 타고 내릴 수 있는 구간만 무료:
  요금소를 안 지나고 타는 곳·내리는 곳까지의 거리가, 요금소로 타고 내리는 곳까지의 거리보다 가까울 때.
  (폐쇄식 고속도로에서 요금소 하나가 자료에 빠져도 그 둘레만 헷갈리고 노선 전체가 무료로 잡히지 않음)
헷갈리면 유료로 둠: 무료라고 하고 돈을 내게 하는 쪽이 더 나쁨.
"""
import collections
import heapq
import json
import math
import os
import re
import struct
import zipfile

import build_incheon_shapes as ic

GATE = re.compile(r"TG|톨게이트|요금소", re.I)
# 요금소 이름이 들어간 다른 곳 (사거리·정류장, 음성군 국도 3호선의 "구리TG"). "…영업소"는 택배·은행·보험이 대부분이라 안 봄
NOT_GATE = re.compile(r"앞|사거리|삼거리|오거리|교차로|입구|정류장|지하도|회차로|방면|역TG|^구리TG$")
# 이제 돈을 안 받는 옛 요금소: 백양터널 2025-01-10, 범안로(삼덕·고모) 2026-09-01, 문학터널 2022-04-01, 그 앞의 황령·구덕터널과 동서고가로
FREED = re.compile(r"^(백양터널|삼덕|고모|문학터널|황령터널|구덕터널|동서고가도로)")
# 요금소 없이 걷는 길 (도로 이름 전체가 유료)
ROADS = {"신월여의지하도로", "만덕센텀고속화도로"}
# 요금소가 자료에 아직 없는 새 폐쇄식 고속도로 (2025-11 개통한 새만금~전주)
CLOSED = {"새만금포항고속도로"}
# 이름 붙은 양 끝 사이가 모두 유료인 다리·터널 (요금소가 떨어져 있거나 자료에 없는 곳). 첫 묶음 = 다리·터널 이름
SPANS = re.compile(r"^(서부간선지하도로|제3연륙교|거가대교|마창대교|울산대교|부산항대교|산성터널|팔용터널|앞산터널|우면산터널|용마터널)(사장교|\(.+측\))?$")
SNAP_M = 150.0


def tm5179(x, y):
    """국토지리정보원 연속수치지도 좌표 (EPSG:5179) → 위경도"""
    return ic.tm_inverse(x, y, lon0=127.5, fe=1000000.0, fn=2000000.0, a=6378137.0, f=1 / 298.257222101, k0=0.9996)


def read_ngi(folder):
    """요금징수소 [(이름, 위도, 경도)]. 시·도 경계 요금소는 두 파일에 다 있어서 한 번만"""
    out = {}
    for f in sorted(os.listdir(folder)):
        if not f.endswith("N3P_C0540000.zip"):
            continue
        with zipfile.ZipFile(os.path.join(folder, f)) as z:
            names = {n.lower()[-4:]: n for n in z.namelist()}
            dbf, shp = z.read(names[".dbf"]), z.read(names[".shp"])
        n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
        o, ln = ic._dbf_fields(dbf, hlen)["NAME"]
        p = 100
        for k in range(n):
            size = struct.unpack(">i", shp[p + 4:p + 8])[0] * 2
            if struct.unpack("<i", shp[p + 8:p + 12])[0] in (1, 11, 21):
                la, lo = tm5179(*struct.unpack("<2d", shp[p + 12:p + 28]))
                nm = dbf[hlen + k * rlen + o:hlen + k * rlen + o + ln].decode("cp949", "replace").strip()
                out[(nm, round(la, 5), round(lo, 5))] = (nm, la, lo)
            p += 8 + size
    return list(out.values())


def read_ex(path):
    """도로공사 영업소 [(이름, 위도, 경도, True)]. True = 고속국도 요금소"""
    out = []
    with open(path, encoding="utf-8") as f:
        for e in json.load(f).get("ex_toll", []):
            try:
                la, lo = float(e["yValue"]), float(e["xValue"])
            except (KeyError, TypeError, ValueError):
                continue
            if 32 < la < 39 and 124 < lo < 132:
                out.append((e.get("unitName", "").strip(), la, lo, True))
    return out


def read_node_names(zpath):
    with zipfile.ZipFile(zpath) as z:
        dbf = z.read("MOCT_NODE.dbf")
    n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
    f = ic._dbf_fields(dbf, hlen)
    (a, al), (b, bl) = f["NODE_ID"], f["NODE_NAME"]
    out = {}
    for k in range(n):
        s = hlen + k * rlen
        nm = dbf[s + b:s + b + bl].decode("cp949", "replace").strip()
        if nm:
            out[int(dbf[s + a:s + a + al])] = nm
    return out


def _seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    ll = dx * dx + dy * dy
    t = 0.0 if ll == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / ll))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def _ground(links, hw, least=300):
    """고속국도·연결로와 일반 도로가 만나는 노드 (타고 내리는 곳).
    휴게소 안길처럼 바깥 도로와 이어지지 않은 작은 덩어리와, 본선 한가운데에 마을길이 바로 닿은 점(긴급·공사용 출입구)은 뺌"""
    near = collections.defaultdict(list)
    for l, x in links.items():
        if l not in hw:
            near[x[0]].append(x[1])
            near[x[1]].append(x[0])
    touch = {v for l in hw for v in links[l][:2] if v in near}
    seen, ground = set(), set()
    for v in near:
        if v in seen:
            continue
        seen.add(v)
        part, i = [v], 0
        while i < len(part):
            for w in near[part[i]]:
                if w not in seen:
                    seen.add(w)
                    part.append(w)
            i += 1
        if len(part) >= least:
            ground.update(part)
    main = [links[l] for l in hw if links[l][3] == "101" and not links[l][4]]
    through = {x[0] for x in main} & {x[1] for x in main} & touch
    return ground - through


def _spans(links, geo, node_names, most=14):
    """이름 붙은 한쪽 끝에서 같은 다리·터널의 다른 쪽 끝까지 가는 링크 (바깥 길은 빼려고 양 끝 사이만).
    바깥으로 나갔다가 유턴해 들어오는 길은 두 끝의 직선거리보다 훨씬 길어서 뺌"""
    def line_m(pts):
        return sum(math.hypot((a[0] - b[0]) * 1.11, (a[1] - b[1]) * 0.9) for a, b in zip(pts, pts[1:]))
    ends = collections.defaultdict(dict)
    for v, nm in node_names.items():
        m = SPANS.match(nm)
        if m:
            ends[m[1]][v] = nm
    at = {v for d in ends.values() for v in d}
    if not at:
        return set()
    outs = collections.defaultdict(list)
    for l, x in links.items():
        outs[x[0]].append(l)
    got = set()
    for d in ends.values():
        for s, nm in d.items():
            # 링크 수가 가장 적은 길로 이름이 다른(또는 이름이 하나뿐이면 다른 번호의) 끝까지
            many = len(set(d.values())) > 1
            prev, line = {s: None}, [s]
            for v in line:
                if v != s and v in d and (d[v] != nm or not many):
                    way, w = [], v
                    while prev[w] is not None:
                        way.append(prev[w])
                        w = links[prev[w]][0]
                    straight = line_m([geo[way[-1]][0], geo[way[0]][-1]])
                    if straight > 200 and sum(line_m(geo[l]) for l in way) < straight * 1.3:
                        got.update(way)
                    break
                hops, w = 0, v
                while prev[w] is not None:
                    hops, w = hops + 1, links[prev[w]][0]
                if hops < most:
                    for l in outs[v]:
                        # 되돌아가는 링크(반대 방향)로는 안 감
                        back = prev[v] is not None and links[l][1] == links[prev[v]][0]
                        if links[l][1] not in prev and not back:
                            prev[links[l][1]] = l
                            line.append(links[l][1])
    return got


def find_tolls(links, geo, node_names, gates):
    """유료 링크 번호 모음.
    links {번호: (시작 노드, 끝 노드, 속도, 등급, 연결로, 이름, …)}, geo {번호: [(위도e5, 경도e5)…]},
    node_names {노드: 이름}, gates [(이름, 위도, 경도[, 고속국도 요금소])]"""
    KY = 1.11
    big = {l for l, x in links.items() if x[3] in ("101", "102", "103", "104", "105", "106") or x[4]}
    kx = 1.11 * math.cos(math.radians(36.3))
    CELL = 500.0
    grid = collections.defaultdict(set)
    line = {}
    for l in big:
        pts = [(q[1] * kx, q[0] * KY) for q in geo[l]]
        line[l] = pts
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            n = int(max(abs(ax - bx), abs(ay - by)) // CELL) + 1
            for i in range(n + 1):
                grid[(int((ax + (bx - ax) * i / n) // CELL), int((ay + (by - ay) * i / n) // CELL))].add(l)
    length = {l: sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(p, p[1:])) for l, p in line.items()}

    gate = set()
    for l, x in links.items():
        if x[5] in ROADS:
            gate.add(l)
            continue
        for v in (x[0], x[1]):
            nm = node_names.get(v, "")
            if l in big and GATE.search(nm) and not NOT_GATE.search(nm) and not FREED.match(nm):
                gate.add(l)
    gate |= _spans(links, geo, node_names)
    ex_names = {nm for nm, _, _, *hw in gates if hw}
    lost = []
    for nm, la, lo, *_ in gates:
        if FREED.match(nm):
            continue
        px, py = lo * 1e5 * kx, la * 1e5 * KY
        cx, cy = int(px // CELL), int(py // CELL)
        near = {}
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for l in grid.get((cx + i, cy + j), ()):
                    if l not in near:
                        p = line[l]
                        near[l] = min(_seg(px, py, *a, *b) for a, b in zip(p, p[1:]))
        # 요금소는 연결로나 자동차 전용 길에 있음: 그런 길이 비슷하게 가까우면 그쪽, 아니면 큰길 (민자 터널·다리)
        top = {l: d for l, d in near.items() if links[l][4] or links[l][3] in ("101", "102")}
        # 도로공사 영업소면 언제나 그런 길
        pool = top if top and (nm.removesuffix("요금소") in ex_names or min(top.values()) <= min(near.values()) + 60) else near
        if not pool or min(pool.values()) > SNAP_M:
            lost.append(nm)
            continue
        best = min(pool, key=pool.get)
        kind = (links[best][4], links[best][3] == "101")
        # 들어오는 쪽·나가는 쪽 연결로가 나란하므로 가장 가까운 길과 같은 종류를 조금 넓게
        gate |= {l for l, d in pool.items() if d <= pool[best] + 40 and (links[l][4], links[l][3] == "101") == kind}

    # 고속국도와 연결로만 따라가며: 무료로 타고 내리는 거리(f, b)와 요금소로 타고 내리는 거리(tf, tb)
    hw = {l for l in big if links[l][3] == "101" or links[l][4]}
    ground = _ground(links, hw)
    fwd, back = collections.defaultdict(list), collections.defaultdict(list)
    for l in hw - gate:
        a, b = links[l][0], links[l][1]
        fwd[a].append((b, length[l]))
        back[b].append((a, length[l]))

    def spread(src, adj):
        d = dict.fromkeys(src, 0.0)
        h = [(0.0, v) for v in d]
        heapq.heapify(h)
        while h:
            c, v = heapq.heappop(h)
            if c > d[v]:
                continue
            for w, n in adj[v]:
                if w not in ground and c + n < d.get(w, math.inf):
                    d[w] = c + n
                    heapq.heappush(h, (c + n, w))
        return d
    f, b = spread(ground, fwd), spread(ground, back)
    hg = gate & hw
    tf = spread({links[l][1] for l in hg} - ground, fwd)
    tb = spread({links[l][0] for l in hg} - ground, back)
    out = set(gate)
    inf = math.inf
    for l in hw - gate:
        if links[l][3] != "101" or links[l][4]:
            continue
        u, v = links[l][0], links[l][1]
        free, toll = f.get(u, inf) + b.get(v, inf), tf.get(u, inf) + tb.get(v, inf)
        if free == inf or toll <= free or links[l][5] in CLOSED:
            out.add(l)
    return out, lost
