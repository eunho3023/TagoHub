"""표준노드링크 선을 실제 차로 자리로 (도로 소통 선이 길을 벗어나 보이지 않게, 2026-12-22 사용자 "교통상황이 도로를 벗어나는데").

표준노드링크는 도로 폭과 상관없이 상·하행 선을 거의 늘 12m 벌려 놓음 (국도·지방도·시내 모두 가운데값 12.0m, 길 가운데에서 6m씩).
편도 1차로 길은 한쪽 폭이 3.5m 남짓이라 선이 길 밖에 놓임 → 그렇게 벌려 놓은 링크만 차로 수(LANES)에 맞춰 길 가운데 쪽으로 당김.
실제로 갈라진 길(중앙분리대가 넓은 고속도로 등, 간격 GAP 밖)과 일방통행은 원래 선 그대로 둠.
"""
import math
import statistics
import struct
import zipfile

LANE_M = 3.2
GAP = (9.0, 14.0)
SIMPLIFY_M = 1.0
CELL = 40.0


def read_lanes(zpath):
    """링크 → 한쪽 차로 수"""
    import build_incheon_shapes as ic
    with zipfile.ZipFile(zpath) as z:
        dbf = z.read("MOCT_LINK.dbf")
    n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
    f = ic._dbf_fields(dbf, hlen)
    (io, il), (lo, ll) = f["LINK_ID"], f["LANES"]
    out = {}
    for s in range(hlen, hlen + n * rlen, rlen):
        v = dbf[s + lo:s + lo + ll].strip()
        if v.isdigit():
            out[dbf[s + io:s + io + il].decode("ascii").strip()] = int(v)
    return out


def _steps(xs, ys):
    """선을 CELL 보다 촘촘히 지나는 칸들 (조각 번호, 칸)"""
    for i in range(len(xs) - 1):
        n = int(math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i]) / (CELL / 2)) + 1
        for t in range(n + 1):
            yield i, (int((xs[i] + (xs[i + 1] - xs[i]) * t / n) // CELL), int((ys[i] + (ys[i + 1] - ys[i]) * t / n) // CELL))


class LaneSide:
    """[links]: read_links 꼴 (모든 방향 링크), [use]: 선을 만들 링크, [lanes]: 링크 → 한쪽 차로 수"""

    def __init__(self, links, use, lanes):
        self.links, self.lanes, self.grid = links, lanes, {}
        for k in use:
            for _, c in _steps(links[k][6], links[k][7]):
                self.grid.setdefault(c, set())
        for k, v in links.items():
            if v[4]:
                continue
            for i, c in _steps(v[6], v[7]):
                if c in self.grid:
                    self.grid[c].add((k, i))

    def gap(self, lid):
        """길 건너(왼쪽) 반대 방향 선까지 m (가운데값). 반 넘는 자리에서 못 찾으면 None"""
        xs, ys = self.links[lid][6], self.links[lid][7]
        found, tried = [], 0
        seg = [i for i in range(len(xs) - 1) if math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i]) >= 3]
        for i in seg[::max(1, len(seg) // 5)]:
            dx, dy = xs[i + 1] - xs[i], ys[i + 1] - ys[i]
            n = math.hypot(dx, dy)
            mx, my = (xs[i] + xs[i + 1]) / 2, (ys[i] + ys[i + 1]) / 2
            cx, cy = int(mx // CELL), int(my // CELL)
            best = None
            for gx in (cx - 1, cx, cx + 1):
                for gy in (cy - 1, cy, cy + 1):
                    for o, j in self.grid.get((gx, gy), ()):
                        if o == lid:
                            continue
                        ox, oy = self.links[o][6], self.links[o][7]
                        ex, ey = ox[j + 1] - ox[j], oy[j + 1] - oy[j]
                        m = math.hypot(ex, ey)
                        if m < 1 or (ex * dx + ey * dy) / m / n > -0.94:
                            continue
                        t = ((mx - ox[j]) * ex + (my - oy[j]) * ey) / m
                        if not -3 <= t <= m + 3:
                            continue
                        left = (dx * (oy[j] - my) - dy * (ox[j] - mx)) / n
                        if left > 1 and (best is None or left < best):
                            best = left
            tried += 1
            if best is not None:
                found.append(best)
        return statistics.median(found) if found and len(found) * 2 >= tried else None

    def pull(self, lid):
        """길 가운데(왼쪽)로 당길 m"""
        g, n = self.gap(lid), self.lanes.get(lid)
        if not n or g is None or not GAP[0] <= g <= GAP[1]:
            return 0.0
        return max(0.0, g / 2 - n * LANE_M / 2)

    def shape(self, lid):
        """→ 당기고 점을 줄인 (x들, y들)"""
        from build_walk_tiles import simplify
        xs, ys = self.links[lid][6], self.links[lid][7]
        xs, ys = shift_left(xs, ys, self.pull(lid))
        keep = simplify(xs, ys, SIMPLIFY_M)
        return [xs[k] for k in keep], [ys[k] for k in keep]


def shift_left(xs, ys, m):
    """선을 진행 방향 왼쪽으로 m 평행 이동 (꺾이는 점은 양쪽 조각의 평균 방향, 뾰족한 곳은 2배까지)"""
    if m <= 0:
        return list(xs), list(ys)
    nrm = []
    for i in range(len(xs) - 1):
        dx, dy = xs[i + 1] - xs[i], ys[i + 1] - ys[i]
        n = math.hypot(dx, dy)
        nrm.append((-dy / n, dx / n) if n > 1e-3 else None)
    good = [v for v in nrm if v]
    if not good:
        return list(xs), list(ys)
    last = good[0]
    for i, v in enumerate(nrm):
        last = nrm[i] = v or last
    ox, oy = [], []
    for i in range(len(xs)):
        a, b = nrm[max(0, i - 1)], nrm[min(i, len(nrm) - 1)]
        sx, sy = a[0] + b[0], a[1] + b[1]
        n = math.hypot(sx, sy)
        sx, sy = (sx / n, sy / n) if n > 1e-3 else b
        k = m / max(0.5, sx * b[0] + sy * b[1])
        ox.append(xs[i] + sx * k)
        oy.append(ys[i] + sy * k)
    return ox, oy
