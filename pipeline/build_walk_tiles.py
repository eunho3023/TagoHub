"""걷기·자전거 길찾기용 도로망 조각 (공공 자료만, 2026-12-18).

국토지리정보원 연속수치지형도 도로중심선(N3L_A0020000, 시도마다)의 모든 길(폭 1.5m 골목 포함)을
0.05° 칸(약 5.5×4.4km)마다 작은 이진 파일로 나눔. 앱(WalkRouter.kt)과 웹(site/js/walkroute.js)이
출발·도착 둘레 칸만 받아 직접 가장 짧은 길을 찾음 (Cloudflare 무료 서버는 계산 시간이 짧아 서버에서는 못 함).

빼는 길: 고속국도(도로중심선 RDDV001)와, 국가교통정보센터 표준노드링크의 고속국도·도시고속도로(ROAD_RANK 101·102)와
겹치는 길(올림픽대로 같은 자동차 전용 도시고속도로: 도로중심선에는 따로 표시가 없음).

파일 (walk/<칸 위도>_<칸 경도>.bin, 칸 = floor(위도·경도 × 20)):
  "WK1" + 길 수(u32 LE) + 길마다 [점 수 varint, 표시 1바이트(1 = 폭 3m 안 좁은 길),
  첫 점(칸 남서 모서리에서 1e-5° 단위 zigzag varint 위도·경도), 그다음 점은 앞 점과의 차이(zigzag varint)].
  좌표는 1e-5° 정수라 끝점이 같은 길은 정수가 똑같음 → 끝점이 이어지는 곳이 교차점.
  다른 길 끝이 닿는 가운데 점(T자 교차)에서는 길을 미리 잘라 둠.

  python pipeline/build_walk_tiles.py --centerlines <도로중심선 폴더> --nodelink <NODELINKDATA.zip> --out <폴더>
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
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
from build_national_shapes import utmk_to_wgs84  # noqa: E402

TILE_DEG = 0.05            # 칸 크기 (1e-5 단위로 5000)
TILE_E5 = 5000
SIMPLIFY_M = 2.0           # 더글라스-포이커 (m): 곧은 길의 촘촘한 점 줄이기
NARROW_W = 3.0             # 이보다 좁으면 표시 1 (자전거는 조금 멀게 침)
EXPRESS_RANKS = {"101", "102"}   # 표준노드링크 고속국도·도시고속도로
EXPRESS_CELL = 1e-4        # 도시고속도로 칸 (약 11×9m)
EXPRESS_SHARE = 0.85       # 길의 이만큼이 도시고속도로 칸 안이면 뺌
MAGIC = b"WK1"


# ── 도시고속도로 칸 ──
def express_cells(nodelink_zip):
    """표준노드링크 고속국도·도시고속도로 링크를 4m마다 찍어 그 칸과 둘레 8칸 → 정렬된 정수 배열"""
    cells = set()
    with zipfile.ZipFile(nodelink_zip) as z:
        dbf = z.read("MOCT_LINK.dbf")
        n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
        fr = ic._dbf_fields(dbf, hlen)["ROAD_RANK"]
        shx = z.read("MOCT_LINK.shx")
        shp = z.read("MOCT_LINK.shp")
        for k in range(n):
            s = hlen + k * rlen
            if dbf[s + fr[0]:s + fr[0] + fr[1]].decode("ascii", "replace").strip() not in EXPRESS_RANKS:
                continue
            pos = struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8
            nparts, npts = struct.unpack("<ii", shp[pos + 36:pos + 44])
            o = pos + 44 + 4 * nparts
            xy = [struct.unpack("<dd", shp[o + 16 * j:o + 16 * j + 16]) for j in range(npts)]
            for (x0, y0), (x1, y1) in zip(xy, xy[1:]):
                steps = max(1, int(math.hypot(x1 - x0, y1 - y0) / 4))
                for i in range(steps + 1):
                    t = i / steps
                    la, ln = ic.grs80_to_wgs84(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
                    cy, cx = int(la / EXPRESS_CELL), int(ln / EXPRESS_CELL)
                    for dy in (-1, 0, 1):
                        for dx in (-1, 0, 1):
                            cells.add((cy + dy) * 10_000_000 + cx + dx)
    return array.array("q", sorted(cells))


def in_cells(cells, la, ln):
    key = int(la / EXPRESS_CELL) * 10_000_000 + int(ln / EXPRESS_CELL)
    i = bisect.bisect_left(cells, key)
    return i < len(cells) and cells[i] == key


# ── 도로중심선 읽기 ──
def _records(src):
    """(shp 바이트 내용, dbf 레코드) 차례로. zip 이면 안의 shp·dbf, 아니면 옆의 .dbf"""
    if src.suffix.lower() == ".zip":
        z = zipfile.ZipFile(src)
        names = {pathlib.PurePath(nm).suffix.lower(): nm for nm in z.namelist() if "A0020000" in nm}
        shp, dbf = z.open(names[".shp"]), z.open(names[".dbf"])
    else:
        shp, dbf = open(src, "rb"), open(src.with_suffix(".dbf"), "rb")
    with shp, dbf:
        shp.read(100)
        head = dbf.read(32)
        n, hlen, rlen = struct.unpack("<IHH", head[4:12])
        fields = ic._dbf_fields(head + dbf.read(hlen - 32), hlen)
        for _ in range(n):
            rec = dbf.read(rlen)
            _, clen = struct.unpack(">ii", shp.read(8))
            yield shp.read(clen * 2), rec, fields


def _parts(content):
    """폴리라인 내용 → [(xs, ys), …] (UTM-K m)"""
    if struct.unpack("<i", content[:4])[0] not in (3, 13, 23):
        return []
    nparts, npts = struct.unpack("<ii", content[36:44])
    starts = list(struct.unpack(f"<{nparts}i", content[44:44 + 4 * nparts])) + [npts]
    o = 44 + 4 * nparts
    flat = struct.unpack(f"<{2 * npts}d", content[o:o + 16 * npts])
    out = []
    for a, b in zip(starts, starts[1:]):
        if b - a >= 2:
            out.append((flat[2 * a:2 * b:2], flat[2 * a + 1:2 * b:2]))
    return out


def _key(x, y):
    return round(x) * 4_000_000 + round(y)


def _field(rec, fields, name):
    f = fields.get(name)
    return rec[f[0]:f[0] + f[1]].decode("ascii", "replace").strip() if f else ""


def simplify(xs, ys, tol):
    """평면 더글라스-포이커 → 남길 점 번호"""
    n = len(xs)
    if n < 3:
        return list(range(n))
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tol * tol
    while stack:
        i, j = stack.pop()
        ax, ay, bx, by = xs[i], ys[i], xs[j], ys[j]
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        best, bi = tol2, -1
        for k in range(i + 1, j):
            px, py = xs[k] - ax, ys[k] - ay
            t = 0.0 if ll == 0 else max(0.0, min(1.0, (px * dx + py * dy) / ll))
            ex, ey = px - t * dx, py - t * dy
            d = ex * ex + ey * ey
            if d > best:
                best, bi = d, k
        if bi >= 0:
            keep[bi] = True
            stack += [(i, bi), (bi, j)]
    return [k for k in range(n) if keep[k]]


def _uv(v, out):
    while v >= 0x80:
        out.append((v & 0x7F) | 0x80)
        v >>= 7
    out.append(v)


def _zz(v, out):
    _uv((v << 1) if v >= 0 else ((-v << 1) - 1), out)


def encode_link(pts, flag, ty, tx):
    """pts [(위도e5, 경도e5)…] → 길 하나의 바이트"""
    out = bytearray()
    _uv(len(pts), out)
    out.append(flag)
    py, px = ty * TILE_E5, tx * TILE_E5
    for la, ln in pts:
        _zz(la - py, out)
        _zz(ln - px, out)
        py, px = la, ln
    return bytes(out)


_CELLS = None


def _init(cells_path):
    global _CELLS
    _CELLS = array.array("q")
    with open(cells_path, "rb") as f:
        _CELLS.frombytes(f.read())


def build_file(src):
    """시도 파일 하나 → ({칸: [길 바이트…]}, 통계)"""
    t0 = time.time()
    src = pathlib.Path(src)
    ends = set()
    for content, rec, fields in _records(src):
        if _field(rec, fields, "RDDV") == "RDD001":
            continue
        for xs, ys in _parts(content):
            ends.add(_key(xs[0], ys[0]))
            ends.add(_key(xs[-1], ys[-1]))
    tiles, st = {}, {"links": 0, "express": 0, "points": 0, "split": 0, "joined": 0}
    seen = set()
    deg, short = {}, set()   # 끝점마다 닿는 길 수, 끝과 끝이 15m 안인 짧은 길
    for content, rec, fields in _records(src):
        if _field(rec, fields, "RDDV") == "RDD001":
            continue
        try:
            w = float(_field(rec, fields, "RVWD") or 0)
        except ValueError:
            w = 0.0
        try:
            lanes = int(_field(rec, fields, "RDLN") or 0)
        except ValueError:
            lanes = 0
        flag = 1 if 0 < w < NARROW_W else 0
        for xs, ys in _parts(content):
            cut = [0] + [i for i in range(1, len(xs) - 1) if _key(xs[i], ys[i]) in ends] + [len(xs) - 1]
            st["split"] += len(cut) - 2
            for a, b in zip(cut, cut[1:]):
                sx, sy = xs[a:b + 1], ys[a:b + 1]
                keep = simplify(sx, sy, SIMPLIFY_M)
                pts = []
                for k in keep:
                    la, ln = utmk_to_wgs84(sx[k], sy[k])
                    p = (round(la * 1e5), round(ln * 1e5))
                    if not pts or pts[-1] != p:
                        pts.append(p)
                if len(pts) < 2:
                    continue
                # 시도 경계에서 두 파일에 다 있는 길은 한 번만
                sig = (min(pts[0], pts[-1]), max(pts[0], pts[-1]), pts[len(pts) // 2], len(pts))
                if sig in seen:
                    continue
                seen.add(sig)
                if lanes >= 2 and _express(sx, sy):
                    st["express"] += 1
                    continue
                mid = pts[len(pts) // 2]
                ty, tx = mid[0] // TILE_E5, mid[1] // TILE_E5
                tiles.setdefault((ty, tx), []).append(encode_link(pts, flag, ty, tx))
                st["links"] += 1
                st["points"] += len(pts)
                ka, kb = _pk(pts[0]), _pk(pts[-1])
                deg[ka] = deg.get(ka, 0) + 1
                deg[kb] = deg.get(kb, 0) + 1
                if _gap(pts[0], pts[-1]) < 15:
                    short.add((min(ka, kb), max(ka, kb)))
    for a, b in join_dangles(deg, short):
        pts = [_unpk(a), _unpk(b)]
        mid = pts[0]
        ty, tx = mid[0] // TILE_E5, mid[1] // TILE_E5
        tiles.setdefault((ty, tx), []).append(encode_link(pts, 0, ty, tx))
        st["joined"] += 1
    st["sec"] = round(time.time() - t0)
    return src.name, tiles, st


JOIN_M = 10.0   # 홀로 끝난 길 끝을 이만큼 안의 다른 길 끝과 이음 (마포대교 북쪽 끝이 옆 길과 5~8m 떨어져 있었음)


def _pk(p):
    return p[0] * 20_000_000 + p[1]


def _unpk(k):
    return (k // 20_000_000, k % 20_000_000)


def _gap(p, q):
    return math.hypot((p[0] - q[0]) * 1.11, (p[1] - q[1]) * 0.88)   # 1e-5° 단위 → m


def join_dangles(deg, short):
    """닿는 길이 하나뿐인 끝점 → JOIN_M 안 가장 가까운 다른 끝점과 잇는 [(끝, 끝)…] (같은 짧은 길의 반대쪽 끝은 빼고)"""
    grid = {}
    for k in deg:
        p = _unpk(k)
        grid.setdefault((p[0] // 10, p[1] // 10), []).append(k)
    out, done = [], set()
    for k, n in deg.items():
        if n != 1:
            continue
        p = _unpk(k)
        best, bk = JOIN_M, None
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for k2 in grid.get((p[0] // 10 + dy, p[1] // 10 + dx), ()):
                    if k2 == k or (min(k, k2), max(k, k2)) in short:
                        continue
                    d = _gap(p, _unpk(k2))
                    if d < best:
                        best, bk = d, k2
        if bk is not None:
            pair = (min(k, bk), max(k, bk))
            if pair not in done:
                done.add(pair)
                out.append(pair)
    return out


def _express(xs, ys):
    """길을 10m마다 찍어 EXPRESS_SHARE 넘게 도시고속도로 칸 안이면 True"""
    if not _CELLS:
        return False
    samples = []
    for (x0, y0), (x1, y1) in zip(zip(xs, ys), zip(xs[1:], ys[1:])):
        steps = max(1, int(math.hypot(x1 - x0, y1 - y0) / 10))
        samples += [(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps) for i in range(steps)]
    samples.append((xs[-1], ys[-1]))
    if len(samples) < 3:
        return False
    hit = 0
    for i, (x, y) in enumerate(samples):
        la, ln = utmk_to_wgs84(x, y)
        hit += in_cells(_CELLS, la, ln)
        if (i + 1 - hit) > len(samples) * (1 - EXPRESS_SHARE):
            return False
    return hit >= len(samples) * EXPRESS_SHARE


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--centerlines", required=True)
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", default="", help="이름에 이 글자가 든 시도 파일만 (시험용)")
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    out = pathlib.Path(a.out)
    (out / "walk").mkdir(parents=True, exist_ok=True)
    folder = pathlib.Path(a.centerlines)
    srcs = [p for p in folder.iterdir() if "A0020000" in p.name and p.suffix.lower() in (".zip", ".shp")
            and a.only in p.name]
    # 같은 시도의 zip 과 풀어 둔 shp 가 다 있으면 zip 만
    names = {p.stem for p in srcs if p.suffix.lower() == ".zip"}
    srcs = sorted((p for p in srcs if p.suffix.lower() == ".zip" or p.stem not in names), key=lambda p: -p.stat().st_size)
    cells_path = out / "express_cells.bin"
    if not cells_path.exists():
        t0 = time.time()
        cells = express_cells(a.nodelink)
        cells_path.write_bytes(cells.tobytes())
        print(f"도시고속도로 칸 {len(cells)}개 ({time.time() - t0:.0f}초)", flush=True)
    merged = {}
    with multiprocessing.Pool(a.jobs, initializer=_init, initargs=(str(cells_path),)) as pool:
        for name, tiles, st in pool.imap_unordered(build_file, [str(p) for p in srcs]):
            print(name, st, flush=True)
            for k, v in tiles.items():
                merged.setdefault(k, []).extend(v)
    # 시도 경계 중복 한 번 더 (다른 파일에서 같은 길)
    total = 0
    for f in (out / "walk").glob("*.bin"):
        f.unlink()
    for (ty, tx), links in merged.items():
        uniq = list(dict.fromkeys(links))
        data = MAGIC + struct.pack("<I", len(uniq)) + b"".join(uniq)
        (out / "walk" / f"{ty}_{tx}.bin").write_bytes(data)
        total += len(data)
    print(f"칸 {len(merged)}개, {total / 1e6:.1f}MB", flush=True)


if __name__ == "__main__":
    main()
