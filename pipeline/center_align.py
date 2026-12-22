"""교통 선을 실제 도로 자리로 (2026-12-23 사용자 "직선인데 틀어져있어", 전주 거마평로).

국토교통부 표준노드링크는 곧은 길도 군데군데 10m 넘게 옆으로 휘어 있음 (전주 거마평로·용리로 사이 14m).
국토지리정보원 도로중심선(N3L_A0020000, 1:5000)은 실제 길 가운데라, 링크를 따라 나란한 도로중심선까지 얼마나 벗어났는지 재어 그만큼 옮김.
옮긴 뒤 길 가운데에서 오른쪽으로 떨어지는 거리는 lane_side.py 와 같은 차로 수 기준. 나란한 중심선을 못 찾은 링크는 예전 자리(차로 수만 맞춤)이고,
교차로에서는 만나는 링크들이 옮겨 간 만큼 점도 함께 옮겨 끝이 서로 닿게 함.
"""
import array
import math
import multiprocessing
import pathlib
import pickle

STEP_M = 12.0        # 재는 간격
LIM_M = 18.0         # 두 방향 길: 가운데가 이 안에 있는 중심선만
LIM_ONE_M = 8.0      # 짝이 없는 길(일방통행): 옆길을 잘못 잡지 않게 좁게
PARALLEL = 0.2       # sin(각도 차) 이 안이면 나란함 (약 11도)
JUMP_M = 4.0         # 둘레 가운데값에서 이보다 튀면 버림
SHARE = 0.5          # 잰 곳의 이만큼은 찾아야 믿음
SHORT_M = 40.0       # 이보다 짧고 중심선을 못 찾은 링크는 두 끝만 따라감
FADE_M = 60.0        # 교차로에서 앞뒤로 당긴 것이 사라지는 거리
CELL = 0.0004        # 색인 칸 (약 40m)
MY = 110950.0
ROW = 1_000_000


def _cell(la, ln):
    return int(la / CELL) * ROW + int(ln / CELL)


class Centers:
    """도로중심선 선분 색인. [cells] 에 든 칸만 담음 (전국은 너무 많음)"""

    def __init__(self, cells):
        self.cells, self.grid = cells, {}

    def add(self, pts):
        """[(위도, 경도), …] 한 줄"""
        g, cells = self.grid, self.cells
        for (a0, b0), (a1, b1) in zip(pts, pts[1:]):
            n = int(max(abs(a1 - a0), abs(b1 - b0)) / CELL) + 1
            seen = set()
            for i in range(n + 1):
                c = _cell(a0 + (a1 - a0) * i / n, b0 + (b1 - b0) * i / n)
                if c in cells and c not in seen:
                    seen.add(c)
                    g.setdefault(c, []).append((a0, b0, a1, b1))

    def load(self, folder):
        """build_national_shapes.Centerlines 가 만들어 둔 시도별 .cl (위경도 1e6)"""
        if not self.cells:
            return self
        ys, xs = {c // ROW for c in self.cells}, {c % ROW for c in self.cells}
        y0, y1, x0, x1 = ((min(ys)) * CELL * 1e6, (max(ys) + 1) * CELL * 1e6, min(xs) * CELL * 1e6, (max(xs) + 1) * CELL * 1e6)
        for p in sorted(pathlib.Path(folder).glob("*A0020000.cl")):
            with open(p, "rb") as f:
                b = pickle.load(f)["box"]
                if b[1] < y0 or b[0] > y1 or b[3] < x0 or b[2] > x1:
                    continue
                d = pickle.load(f)
            lb, start, lat, lng, flag = d["lb"], d["start"], d["lat"], d["lng"], d["flag"]
            for k in range(len(flag)):
                if lb[4 * k + 1] < y0 or lb[4 * k] > y1 or lb[4 * k + 3] < x0 or lb[4 * k + 2] > x1:
                    continue
                self.add([(lat[j] / 1e6, lng[j] / 1e6) for j in range(start[k], start[k + 1])])
        return self

    def off(self, la, ln, ux, uy, kx, lim):
        """점에서 진행 방향 (ux, uy) 과 나란한 가장 가까운 중심선까지 왼쪽으로 m (없으면 None)"""
        best, c = None, _cell(la, ln)
        for gy in (c - ROW, c, c + ROW):
            for gx in (gy - 1, gy, gy + 1):
                for a0, b0, a1, b1 in self.grid.get(gx, ()):
                    ex, ey = (b1 - b0) * kx, (a1 - a0) * MY
                    n = math.hypot(ex, ey)
                    if n < 1 or abs(ux * ey - uy * ex) > PARALLEL * n:
                        continue
                    px, py = (b0 - ln) * kx, (a0 - la) * MY
                    t = -(px * ex + py * ey) / n
                    if not -4 <= t <= n + 4:
                        continue
                    qx, qy = px + ex * t / n, py + ey * t / n
                    d = ux * qy - uy * qx
                    if abs(d) <= lim and (best is None or abs(d) < abs(best)):
                        best = d
        return best


def cells_near(lines):
    out, mid = set(), set()
    for pts in lines:
        for (a0, b0), (a1, b1) in zip(pts, pts[1:]):
            n = int(max(abs(a1 - a0), abs(b1 - b0)) / CELL * 2) + 1
            for i in range(n + 1):
                c = _cell(a0 + (a1 - a0) * i / n, b0 + (b1 - b0) * i / n)
                if c not in mid:
                    mid.add(c)
                    out.update(c + dy + dx for dy in (-ROW, 0, ROW) for dx in (-1, 0, 1))
    return out


def dense(p, step=STEP_M):
    """[(x, y)] m → step 보다 촘촘한 점"""
    out = [p[0]]
    for a, b in zip(p, p[1:]):
        n = int(math.dist(a, b) / step) + 1
        out.extend((a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n + 1))
    return out


def _normals(p):
    """점마다 왼쪽 방향"""
    seg, last = [], None
    for a, b in zip(p, p[1:]):
        n = math.dist(a, b)
        last = (-(b[1] - a[1]) / n, (b[0] - a[0]) / n) if n > 1e-3 else last
        seg.append(last)
    first = next((s for s in seg if s), (0.0, 0.0))
    seg = [s or first for s in seg]
    out = []
    for i in range(len(p)):
        a, b = seg[max(0, i - 1)], seg[min(i, len(seg) - 1)]
        n = math.hypot(a[0] + b[0], a[1] + b[1])
        out.append(((a[0] + b[0]) / n, (a[1] + b[1]) / n) if n > 1e-3 else b)
    return out


def _smooth(found):
    """[벗어난 m 또는 None, …] → 튀는 값을 버리고 사이를 채워 고르게. 믿을 만하지 않으면 None"""
    ok = [(i, v) for i, v in enumerate(found) if v is not None]
    keep = []
    for k, (i, v) in enumerate(ok):
        w = sorted(x for _, x in ok[max(0, k - 3):k + 4])
        if abs(v - w[len(w) // 2]) <= JUMP_M:
            keep.append((i, v))
    if not keep or len(keep) < SHARE * len(found):
        return None
    out, k = [], 0
    for i in range(len(found)):
        while k + 1 < len(keep) and keep[k + 1][0] <= i:
            k += 1
        (i0, v0), (i1, v1) = keep[k], keep[min(k + 1, len(keep) - 1)]
        out.append(v0 if i <= i0 or i1 == i0 else v0 + (v1 - v0) * (i - i0) / (i1 - i0))
    return [sum(out[max(0, i - 2):i + 3]) / len(out[max(0, i - 2):i + 3]) for i in range(len(out))]


def _frame(pts):
    """위경도 선 → (원점 위도, 경도, 경도 1도 m, 촘촘한 m 점들, 왼쪽 방향들, 길이)"""
    la0, ln0 = pts[0]
    kx = 111320.0 * math.cos(math.radians(la0))
    raw = [((b - ln0) * kx, (a - la0) * MY) for a, b in pts]
    # 원본에는 거의 같은 자리 점이 수십 개씩 뭉친 곳이 있어 방향이 엉뚱해짐 → 3m 안 점은 하나로
    q = [raw[0]]
    q.extend(c for c in raw[1:-1] if math.dist(c, q[-1]) >= 3 and math.dist(c, raw[-1]) >= 3)
    p = dense(q + [raw[-1]])
    return la0, ln0, kx, p, _normals(p), sum(math.dist(a, b) for a, b in zip(p, p[1:]))


def measure(lines, centers):
    """→ {링크: 점마다 길 가운데가 중심선에서 벗어난 m (왼쪽 +)} (나란한 중심선을 찾은 링크만)"""
    out = {}
    for k, (_, _, pts, gap, side) in lines.items():
        if side is None:
            continue
        la0, ln0, kx, p, nrm, length = _frame(pts)
        if length < 25:
            continue
        half, lim = (gap / 2, LIM_M) if gap else (0.0, LIM_ONE_M)
        c = _smooth([centers.off(la0 + (y + ny * half) / MY, ln0 + (x + nx * half) / kx, ny, -nx, kx, lim) for (x, y), (nx, ny) in zip(p, nrm)])
        if c:
            out[k] = array.array("f", c)
    return out


def _job(a):
    lines, folder = a
    return measure(lines, Centers(cells_near(v[2] for v in lines.values())).load(folder))


def measure_all(lines, folder, workers=3, tile=0.5, log=print):
    """0.5도 칸씩 나눠 여러 프로세스로 (전국을 한꺼번에 담으면 메모리가 모자람: 16GB PC 에서 7GB 넘게 씀, 2026-12-23)"""
    tiles = {}
    for k, v in lines.items():
        tiles.setdefault((int(v[2][0][0] / tile), int(v[2][0][1] / tile)), {})[k] = v
    todo, out = sorted(tiles.values(), key=len, reverse=True), {}
    with multiprocessing.Pool(workers, maxtasksperchild=4) as pool:
        for i, r in enumerate(pool.imap_unordered(_job, ((t, folder) for t in todo)), 1):
            out.update(r)
            if i % 20 == 0:
                log(f"  칸 {i}/{len(todo)}", flush=True)
    return out


def _tidy(line, p, nrm, la0, ln0, kx):
    """굽은 안쪽에서 점들이 겹쳐 되돌아가는 곳을 없앰: 앞으로 거의 못 나간 점은 뺌 (양 끝은 남김)"""
    q = [((b - ln0) * kx, (a - la0) * MY) for a, b in line]
    keep = [0]

    def ahead(i, j):
        """i → j 가 원래 두 점의 방향으로 나아간 비율"""
        dx, dy = p[j][0] - p[i][0], p[j][1] - p[i][1]
        n = math.hypot(dx, dy)
        return ((q[j][0] - q[i][0]) * dx + (q[j][1] - q[i][1]) * dy) / n / n if n > 0.5 else 0.0
    for i in range(1, len(q) - 1):
        if ahead(keep[-1], i) >= 0.35:
            keep.append(i)
    while len(keep) > 1 and ahead(keep[-1], len(q) - 1) < 0.35:
        keep.pop()
    return [line[i] for i in keep] + [line[-1]]


def align(lines, found):
    """[lines] {링크: (시작 노드, 끝 노드, [(위도, 경도)…], 반대 방향까지 m 또는 None, 가운데에서 떨어질 m)} → {링크: 옮긴 선}. [found] = measure 결과.
    반대 방향까지 m 이 None 이면 짝이 없는 길, 떨어질 m 가 None 이면 재지 않고 이웃만 따라감"""
    nodes = {}

    def moves(k):
        """점마다 왼쪽으로 옮길 m (모르면 None)"""
        _, _, pts, gap, side = lines[k]
        f, c = _frame(pts), found.get(k)
        half = gap / 2 if gap else 0.0
        return f, [half + (c[i] if c else 0.0) - side for i in range(len(f[3]))] if c or gap else None, c

    for k, (fn, tn, *_) in lines.items():
        (_, _, _, _, nrm, _), d, c = moves(k)
        if d:
            w = 1.0 if c else 0.1
            for node, i in ((fn, 0), (tn, -1)):
                (nx, ny), v = nrm[i], d[i]
                s = nodes.setdefault(node, [0.0] * 5)
                for j, q in enumerate((nx * nx, nx * ny, ny * ny, nx * v, ny * v)):
                    s[j] += q * w

    def moved(node):
        """만나는 링크들이 옮겨 간 만큼을 가장 잘 맞추는 이동 (x, y)"""
        s = nodes.get(node)
        if not s:
            return 0.0, 0.0
        r = 0.02 * (s[0] + s[2])
        a, b, c = s[0] + r, s[1], s[2] + r
        det = a * c - b * b
        x, y = (c * s[3] - b * s[4]) / det, (a * s[4] - b * s[3]) / det
        n = math.hypot(x, y)
        return (x, y) if n <= 25 else (x * 25 / n, y * 25 / n)

    out = {}
    for k, (fn, tn, *_) in lines.items():
        (la0, ln0, kx, p, nrm, length), d, _ = moves(k)
        ends = moved(fn), moved(tn)
        if length < SHORT_M and k not in found:
            # 교차로의 짧은 연결 토막: 두 끝만 이웃을 따라 옮김. 뒤집히거나 확 돌아가면 함께 옮김
            (ax, ay), (bx, by), (ex, ey) = *ends, (p[-1][0] - p[0][0], p[-1][1] - p[0][1])
            n = math.hypot(ex, ey) or 1.0
            if ((ex + bx - ax) * ex + (ey + by - ay) * ey) / n < 0.9 * math.hypot(ex + bx - ax, ey + by - ay) or (ex + bx - ax) * ex + (ey + by - ay) * ey < 0.2 * n * n:
                ax = bx = (ax + bx) / 2
                ay = by = (ay + by) / 2
            s, line = 0.0, []
            for i, (x, y) in enumerate(p):
                s += math.dist(p[i - 1], p[i]) if i else 0.0
                w = s / length if length else 0.0
                line.append((la0 + (y + ay + (by - ay) * w) / MY, ln0 + (x + ax + (bx - ax) * w) / kx))
            out[k] = line
            continue
        fade = max(1.0, min(FADE_M, length / 2 if d else length))
        line, s = [], 0.0
        for i, ((x, y), (nx, ny)) in enumerate(zip(p, nrm)):
            if i:
                s += math.dist(p[i - 1], p[i])
            v, t, left = (d[i] if d else 0.0), 0.0, 1.0
            for (ex, ey), far in ((ends[0], s), (ends[1], length - s)):
                w = max(0.0, 1 - far / fade)
                t += max(-0.4 * length, min(0.4 * length, ex * ny - ey * nx)) * w
                e = ex * nx + ey * ny
                if d:
                    v += (e - d[i]) * w
                else:
                    v += e * w
            line.append((la0 + (y + ny * v - nx * t) / MY, ln0 + (x + nx * v + ny * t) / kx))
        out[k] = _tidy(line, p, nrm, la0, ln0, kx)
    return out
