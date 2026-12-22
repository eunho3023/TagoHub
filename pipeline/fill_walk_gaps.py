"""걷기·자전거 도로망 조각의 빈 곳을 표준노드링크로 채움 (2026-12-22, 카카오 도보 길찾기를 빼면서).

국토지리정보원 도로중심선에는 접경 지역(파주 문산·연천·철원·고성 거진 …)의 길이 통째로 없고, 한강 다리 몇 곳은 양 끝이
옆 길과 떨어져 있어 길이 끊긴다. build_walk_tiles.py 로 만든 조각(walk/*.bin)에 국토교통부 표준노드링크
(build_car_tiles.py 가 만든 car/2/*.bin, 모든 길)의 길을 더해 채운다:
  1) 길이의 절반 넘게 도로중심선이 없는 곳(약 40m 안)을 지나는 링크는 모두
  2) 도로중심선이 있는 곳은, 서로 이어지지 않은 두 도로망을 잇는 링크만 (다리)
고속국도·도시고속도로와 통행료 내는 길은 걸을 수 없으므로 넣지 않는다. 더한 길에는 표시 2 를 붙여, 다시 돌리면 빼고 새로 넣는다.

  python pipeline/fill_walk_gaps.py [--walk pipeline/cache/walk/walk] [--car pipeline/cache/car/2] [--jobs 4]
"""
import argparse
import array
import bisect
import math
import multiprocessing
import os
import pathlib
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_walk_tiles import MAGIC, TILE_E5, _gap, _pk, _unpk, encode_link  # noqa: E402

FILL = 2             # 표시: 표준노드링크로 채운 길
CELL_E5 = 40         # 도로중심선이 있는지 보는 칸 (1e-5°, 약 44×35m)
SIDE = TILE_E5 // CELL_E5
SNAP_M = 60.0        # 표준노드링크 교차점을 이만큼 안의 도로중심선 끝점과 이음
EMPTY_SHARE = 0.5
EXPRESS = {1, 2}


def _uv(b, o):
    v = s = 0
    while True:
        c = b[o]
        o += 1
        v |= (c & 0x7F) << s
        if c < 0x80:
            return v, o
        s += 7


def _zz(b, o):
    v, o = _uv(b, o)
    return (-((v + 1) >> 1) if v & 1 else v >> 1), o


def read_walk(b, ty, tx):
    """걷기 조각 → [(표시, [(위도e5, 경도e5)…], 원래 바이트)…]"""
    if b[:3] != MAGIC:
        return []
    n, o, out = struct.unpack("<I", b[3:7])[0], 7, []
    for _ in range(n):
        start = o
        cnt, o = _uv(b, o)
        flag = b[o]
        o += 1
        la, ln, pts = ty * TILE_E5, tx * TILE_E5, []
        for _ in range(cnt):
            d, o = _zz(b, o)
            la += d
            d, o = _zz(b, o)
            ln += d
            pts.append((la, ln))
        out.append((flag, pts, b[start:o]))
    return out


def read_car(b):
    """자동차 조각(2층) → [(시작 노드, 끝 노드, 등급, 유료, [(위도e5, 경도e5)…])…]"""
    if b[:3] != b"CR1":
        return []
    o = 3
    n = struct.unpack("<I", b[o:o + 4])[0]
    o += 4
    for _ in range(n):
        k, o = _uv(b, o)
        o += k
    n = struct.unpack("<I", b[o:o + 4])[0]
    o += 4
    ids, at, i, la, ln = [], [], 0, 0, 0
    for _ in range(n):
        d, o = _uv(b, o)
        i += d
        d, o = _zz(b, o)
        la += d
        d, o = _zz(b, o)
        ln += d
        ids.append(i)
        at.append((la, ln))
    n = struct.unpack("<I", b[o:o + 4])[0]
    o += 4
    out = []
    for _ in range(n):
        a, o = _uv(b, o)
        z, o = _uv(b, o)
        info = b[o + 1]
        o += 2
        _, o = _uv(b, o)
        cnt, o = _uv(b, o)
        y, x = at[a]
        pts = [(y, x)]
        for _ in range(cnt):
            d, o = _zz(b, o)
            y += d
            d, o = _zz(b, o)
            x += d
            pts.append((y, x))
        pts.append(at[z])
        out.append((ids[a], ids[z], info & 7, bool(info & 16), pts))
    return out


def samples(pts, step=25.0):
    for p, q in zip(pts, pts[1:]):
        n = max(1, int(_gap(p, q) / step))
        for i in range(n):
            yield p[0] + (q[0] - p[0]) * i // n, p[1] + (q[1] - p[1]) * i // n
    yield pts[-1]


def scan(path):
    """걷기 조각 하나 → (칸, 끝점 쌍 배열, 길이 있는 칸 비트맵(둘레 한 칸 넓힘), 칸 밖에 찍힌 (위도칸, 경도칸))"""
    path = pathlib.Path(path)
    ty, tx = map(int, path.stem.split("_"))
    ends, on, outside = array.array("q"), bytearray(SIDE * SIDE), set()
    for flag, pts, _ in read_walk(path.read_bytes(), ty, tx):
        if flag & FILL:
            continue
        ends.append(_pk(pts[0]))
        ends.append(_pk(pts[-1]))
        for la, ln in samples(pts):
            cy, cx = la // CELL_E5, ln // CELL_E5
            for y in (cy - 1, cy, cy + 1):
                for x in (cx - 1, cx, cx + 1):
                    yy, xx = y - ty * SIDE, x - tx * SIDE
                    if 0 <= yy < SIDE and 0 <= xx < SIDE:
                        on[yy * SIDE + xx] = 1
                    else:
                        outside.add((y, x))
    return (ty, tx), ends, bytes(on), list(outside)


class Sets:
    """이어진 묶음 (합집합 찾기). 열쇠는 아무 정수"""
    def __init__(self):
        self.up = {}

    def root(self, k):
        up = self.up
        r = k
        while up.setdefault(r, r) != r:
            r = up[r]
        while up[k] != r:
            up[k], k = r, up[k]
        return r

    def join(self, a, b):
        a, b = self.root(a), self.root(b)
        if a == b:
            return False
        self.up[a] = b
        return True


def choose(ends, covered, links):
    """
    ends: 도로중심선 길 끝점 [시작, 끝, 시작, 끝 …] (_pk 값), covered(위도e5, 경도e5) → 도로중심선이 있는 곳인지,
    links: 표준노드링크 [(시작 노드, 끝 노드, 등급, 유료, 점들)…] → 더할 길 [점들…]
    """
    sets = Sets()
    for i in range(0, len(ends), 2):
        sets.join(ends[i], ends[i + 1])
    key_max = 1 << 47   # _pk 값(약 7.7e13)보다 큼
    size = 70   # 1e-5° 칸 (약 78×62m, SNAP_M 보다 큼)
    order = sorted((((k // 20_000_000) // size) * 1_000_000 + (k % 20_000_000) // size) * key_max + k for k in set(ends))

    def nearest(p):
        cy, cx, best, bk = p[0] // size, p[1] // size, SNAP_M, None
        for y in (cy - 1, cy, cy + 1):
            for x in (cx - 1, cx, cx + 1):
                base = (y * 1_000_000 + x) * key_max
                i = bisect.bisect_left(order, base)
                while i < len(order) and order[i] < base + key_max:
                    k = order[i] - base
                    d = _gap(p, _unpk(k))
                    if d < best:
                        best, bk = d, k
                    i += 1
        return bk

    seen, use, node_at, snap = set(), [], {}, {}
    for a, z, rank, toll, pts in links:
        if rank in EXPRESS or toll or a == z:
            continue
        sig = (min(a, z), max(a, z), len(pts))
        if sig in seen:      # 양방향 길은 링크가 둘
            continue
        seen.add(sig)
        node_at.setdefault(a, pts[0])
        node_at.setdefault(z, pts[-1])
        got = [covered(la, ln) for la, ln in samples(pts)]
        use.append((sum(got) / len(got) < 1 - EMPTY_SHARE, sum(_gap(p, q) for p, q in zip(pts, pts[1:])), a, z, pts))
    for n, p in node_at.items():
        snap[n] = nearest(p)
        if snap[n] is not None:
            sets.join(-n, snap[n])
    out, touched = [], set()
    # 빈 곳의 길은 모두 먼저, 그다음 짧은 것부터 끊긴 두 묶음을 잇는 것만
    use.sort(key=lambda u: (not u[0], u[1]))
    for empty, _, a, z, pts in use:
        if sets.join(-a, -z) or empty:
            out.append(pts)
            touched.update((a, z))
    for n in touched:
        if snap[n] is not None and snap[n] != _pk(node_at[n]):
            out.append([node_at[n], _unpk(snap[n])])
    return out


def main():
    here = pathlib.Path(__file__).resolve().parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--walk", default=str(here / "cache/walk/walk"))
    ap.add_argument("--car", default=str(here / "cache/car/2"))
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    walk, t0 = pathlib.Path(a.walk), time.time()
    ends, maps, extra = array.array("q"), {}, set()
    with multiprocessing.Pool(a.jobs) as pool:
        for key, e, on, outside in pool.imap_unordered(scan, [str(p) for p in walk.glob("*.bin")], chunksize=8):
            ends.extend(e)
            maps[key] = on
            extra.update(outside)
        print(f"도로중심선 길 {len(ends) // 2}개 ({time.time() - t0:.0f}초)", flush=True)
        links = [x for got in pool.imap_unordered(_car, [str(p) for p in pathlib.Path(a.car).glob("*.bin")], chunksize=32) for x in got]
    print(f"표준노드링크 {len(links)}개 ({time.time() - t0:.0f}초)", flush=True)

    def covered(la, ln):
        cy, cx = la // CELL_E5, ln // CELL_E5
        on = maps.get((cy // SIDE, cx // SIDE))
        return bool(on and on[cy % SIDE * SIDE + cx % SIDE]) or (cy, cx) in extra

    add = choose(ends, covered, links)
    tiles = {}
    for pts in add:
        mid = pts[len(pts) // 2]
        ty, tx = mid[0] // TILE_E5, mid[1] // TILE_E5
        tiles.setdefault((ty, tx), []).append(encode_link(pts, FILL, ty, tx))
    # 예전에 채운 길(filled.txt 의 칸)은 빼고 다시 넣음
    log, changed = walk.parent / "filled.txt", 0
    before = {tuple(map(int, s.split("_"))) for s in log.read_text(encoding="utf-8").split()} if log.exists() else set()
    for key in set(tiles) | before:
        f = walk / f"{key[0]}_{key[1]}.bin"
        old = f.read_bytes() if f.exists() else b""
        new = [raw for flag, _, raw in read_walk(old, *key) if not flag & FILL]
        new += tiles.get(key, [])
        data = MAGIC + struct.pack("<I", len(new)) + b"".join(new)
        if data != old:
            f.write_bytes(data)
            changed += 1
    log.write_text("\n".join(f"{y}_{x}" for y, x in sorted(tiles)), encoding="utf-8")
    km = sum(_gap(p, q) for pts in add for p, q in zip(pts, pts[1:])) / 1000
    print(f"더한 길 {len(add)}개 {km:.0f}km, 바뀐 칸 {changed} ({time.time() - t0:.0f}초)", flush=True)


def _car(path):
    return [x for x in read_car(pathlib.Path(path).read_bytes()) if x[2] not in EXPRESS and not x[3]]


if __name__ == "__main__":
    main()
