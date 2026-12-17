"""
고속도로 소통 선 모양: 이웃한 차량 검지기(VDS) 사이를 고속도로 위로 이은 선 (웹 data/files/ex_flow_paths.json).
앱 RoadLinkIndex.highwayPath 와 같은 방법: 앱 안 표준노드링크 도로 조각(assets/road_links.bin) 중 고속국도·도시고속(등급 1·2)만,
조각 끝점이 22m(위경도 1e-5 의 20칸) 안이면 같은 점으로 보고 최단 경로. 도로에서 60m 넘게 떨어졌거나,
이어지지 않거나, 직선의 1.6배 + 300m 보다 길면 그 쌍은 뺌 (웹은 1.5km 안만 직선으로 그림).
검지기 위치는 바뀌지 않아 배포 때 한 번 만들면 됨.
"""
import collections, heapq, json, math, struct

MAX_GAP_M = 6000.0
Q = 20


def meters(a, b):
    kx = 111000.0 * math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot((a[0] - b[0]) * 111000.0, (a[1] - b[1]) * kx)


def load_highway(path):
    """road_links.bin → 등급 1·2 조각 [(시작 위도e5, 경도e5, 끝 위도e5, 경도e5)] 과 0.01도 칸 색인"""
    b = open(path, "rb").read()
    magic, n = struct.unpack(">ii", b[:8])
    if magic != 0x4C4E4B31:
        raise ValueError("road_links.bin 형식이 아님")
    segs, grid = [], collections.defaultdict(list)
    for i in range(n):
        la, ln, dla, dln, _spd, _lanes, rank = struct.unpack_from(">iihhBBB", b, 8 + i * 15)
        if rank not in (1, 2):
            continue
        k = len(segs)
        segs.append((la, ln, la + dla, ln + dln))
        grid[(la // 1000, ln // 1000)].append(k)
    return segs, grid


def _key(la, ln):
    return ((la + Q // 2) // Q, (ln + Q // 2) // Q)


def highway_path(segs, grid, a, b):
    """a, b (위도, 경도) 사이 고속도로 위 선 [(위도, 경도)...] 또는 None"""
    pad = 2000
    la0 = int(min(a[0], b[0]) * 1e5) - pad; la1 = int(max(a[0], b[0]) * 1e5) + pad
    ln0 = int(min(a[1], b[1]) * 1e5) - pad; ln1 = int(max(a[1], b[1]) * 1e5) + pad
    pos, adj, edges = {}, collections.defaultdict(list), []
    for cy in range(la0 // 1000, la1 // 1000 + 1):
        for cx in range(ln0 // 1000, ln1 // 1000 + 1):
            for k in grid.get((cy, cx), ()):
                s = segs[k]
                u, v = _key(s[0], s[1]), _key(s[2], s[3])
                if u == v:
                    continue
                pu = pos.setdefault(u, (s[0] / 1e5, s[1] / 1e5))
                pv = pos.setdefault(v, (s[2] / 1e5, s[3] / 1e5))
                w = meters(pu, pv)
                adj[u].append((v, w)); adj[v].append((u, w))
                edges.append((u, v))
    if not edges:
        return None
    kx = 111000.0 * math.cos(math.radians((a[0] + b[0]) / 2))

    def snap(p):
        best = None
        for u, v in edges:
            pu, pv = pos[u], pos[v]
            ax, ay = (pu[1] - p[1]) * kx, (pu[0] - p[0]) * 111000.0
            vx, vy = (pv[1] - pu[1]) * kx, (pv[0] - pu[0]) * 111000.0
            l2 = vx * vx + vy * vy
            t = 0.0 if l2 == 0 else max(0.0, min(1.0, (-ax * vx - ay * vy) / l2))
            d = math.hypot(ax + vx * t, ay + vy * t)
            if best is None or d < best[0]:
                ln = math.sqrt(l2)
                best = (d, u, v, (pu[0] + (pv[0] - pu[0]) * t, pu[1] + (pv[1] - pu[1]) * t), t * ln, (1 - t) * ln)
        return best

    s, t = snap(a), snap(b)
    if s[0] > 60 or t[0] > 60:
        return None
    if {s[1], s[2]} == {t[1], t[2]}:
        return [s[3], t[3]]
    limit = meters(a, b) * 1.6 + 300
    dist = {s[1]: s[4], s[2]: s[5]}
    prev = {}
    pq = [(s[4], s[1]), (s[5], s[2])]
    goal = {t[1]: t[4], t[2]: t[5]}
    best, best_node = float("inf"), None
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, float("inf")) or d >= best or d > limit:
            continue
        if u in goal and d + goal[u] < best:
            best, best_node = d + goal[u], u
        for v, w in adj[u]:
            nd = d + w
            if nd < dist.get(v, float("inf")):
                dist[v] = nd; prev[v] = u; heapq.heappush(pq, (nd, v))
    if best_node is None or best > limit:
        return None
    nodes, cur = [pos[best_node]], best_node
    while cur not in (s[1], s[2]):
        cur = prev.get(cur)
        if cur is None:
            return None
        nodes.append(pos[cur])
    nodes.reverse()
    return [s[3]] + nodes + [t[3]]


def neighbour_pairs(vds):
    """검지기 번호(노선·방향 + 순번 5자리)가 같은 노선·방향끼리 순번대로 이웃한 쌍 (6km 안)"""
    by = collections.defaultdict(list)
    for k in sorted(vds):
        by[k[:-5]].append(k)
    for ids in by.values():
        for x, y in zip(ids, ids[1:]):
            if meters(vds[x][:2], vds[y][:2]) <= MAX_GAP_M:
                yield x, y


def build(road_links, ex_vds, encode):
    """{"a>b": 인코딩한 선} (못 이은 쌍은 없음)"""
    segs, grid = load_highway(road_links)
    vds = {k: (float(v[0]), float(v[1])) for k, v in json.load(open(ex_vds, encoding="utf-8")).items()}
    out = {}
    for x, y in neighbour_pairs(vds):
        p = highway_path(segs, grid, vds[x], vds[y])
        if p and len(p) >= 2:
            # 양 끝은 검지기 자리로 (이웃 구간과 끝이 맞게)
            out[x + ">" + y] = encode([vds[x]] + p[1:-1] + [vds[y]])
    return out
