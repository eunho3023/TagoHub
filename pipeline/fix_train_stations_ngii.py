# 기차역 좌표를 국토지리정보원 연속수치지도 역 자료로 다듬기 → app/src/main/assets/train_stations.tsv
# 곡성 35.28,127.3 처럼 소수 둘째 자리에서 잘린 좌표가 많아 역이 선로에서 300m~1km 떨어져 있었음 (2026-12-16).
# 연속수치지도의 승강장(N3A_A0201222)·역사(N3A_A0191221)·역(N3P_A0131122)을 이름으로 찾아,
# 그 자리가 철도 선(ngii_rail.json) 바로 옆이고 지금 좌표보다 선로에 가까울 때만 바꿈.
# 옛 역 자리가 남은 곳(경주·서경주·웅천 등 옮긴 역)은 1.5km 넘게 다르거나 지금 좌표가 이미 선로 옆이라 그대로 둠.
# 실행: python -I pipeline/fix_train_stations_ngii.py <연속수치지도 zip 폴더>   (먼저 build_ngii_rail.py)
import collections
import json
import math
import pathlib
import re
import struct
import sys
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_national_shapes as ns  # noqa: E402
from build_ngii_rail import dbf_rows  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILE = ROOT / "app" / "src" / "main" / "assets" / "train_stations.tsv"
RAIL = ROOT / "pipeline" / "cache" / "ngii_rail.json"
LAYERS = ("N3A_A0201222", "N3A_A0191221", "N3P_A0131122")  # 승강장, 역사, 역 (앞일수록 먼저)
MAX_MOVE_M = 1500  # 이보다 멀면 다른 역(같은 이름)이거나 옮기기 전 옛 역
NEAR_RAIL_M = 50  # 연속수치지도 역 자리가 이만큼 선로에 가까워야 씀
# 그대로 두는 역: 승강장 자리로 옮기면 선로가 역 안 곁선이나 반대쪽 선로에 붙어 역을 지나쳤다 되돌아오는 모양이 생김
# (곡성·광주송정·능주·도고온천·밀양·보성·북천·임성리, 2026-12-16).
# 군북·하동은 들어온 길 끝과 나가는 길 처음이 150m 넘게 어긋나 열차가 역에서 튐. 문경은 2024년에 새로 연 역이라 연속수치지도 역 자리가 지금 역과 다름.
# 둘째 인자로 쉼표 목록을 주면 이 목록 대신 씀 (시험용)
SKIP = set((sys.argv[2] if len(sys.argv) > 2 else "곡성,광주송정,능주,도고온천,밀양,보성,북천,임성리,문경,군북,하동").split(",")) - {""}
FAR_RAIL_M = 200  # 좌표가 잘리지 않은 역도 이보다 선로에서 멀면 바꿈
# (부산·서울처럼 큰 역을 승강장 가운데로 옮기면 선로가 역을 지나쳤다 되돌아오는 모양이 생겼음: 그런 역은 200m 안이라 그대로)


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 88000)


def shapes(b):
    """shp 의 점·선·면을 점 목록으로 (면은 바깥 고리 점들)"""
    o = 100
    while o + 8 <= len(b):
        clen = struct.unpack(">i", b[o + 4:o + 8])[0] * 2
        c = b[o + 8:o + 8 + clen]
        o += 8 + clen
        t = struct.unpack("<i", c[:4])[0]
        if t in (1, 11, 21):
            yield [struct.unpack("<2d", c[4:20])]
        elif t in (3, 5, 13, 15, 23, 25):
            nparts, npts = struct.unpack("<2i", c[36:44])
            p0 = 44 + 4 * nparts
            yield [struct.unpack("<2d", c[p0 + 16 * i:p0 + 16 * i + 16]) for i in range(npts)]
        else:
            yield []


def flat(name):
    return re.sub(r"역$", "", re.sub(r"\(.*?\)", "", name)).replace("EXPO", "엑스포").replace(" ", "")


def ngii_stations(folder):
    """이름 → [(층 순번, (위도, 경도))]"""
    out = collections.defaultdict(list)
    for rank, layer in enumerate(LAYERS):
        seen = set()
        for z in sorted(pathlib.Path(folder).glob(f"*_{layer}*.zip")):
            zf = zipfile.ZipFile(z)
            names = zf.namelist()
            dbf = next(n for n in names if n.lower().endswith(".dbf"))
            shp = next(n for n in names if n.lower().endswith(".shp"))
            for row, pts in zip(dbf_rows(zf.read(dbf)), shapes(zf.read(shp))):
                if not pts or not row.get("NAME") or row.get("UFID") in seen:
                    continue
                seen.add(row.get("UFID"))
                x = sum(p[0] for p in pts) / len(pts)
                y = sum(p[1] for p in pts) / len(pts)
                out[flat(row["NAME"])].append((rank, ns.utmk_to_wgs84(x, y)))
    return out


def rail_grid():
    g = collections.defaultdict(list)
    for line in json.loads(RAIL.read_text(encoding="utf-8"))["lines"]:
        for p in line["pts"]:
            g[(int(p[0] * 100), int(p[1] * 100))].append((p[0], p[1]))
    return g


def to_rail(g, p):
    best = math.inf
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for q in g.get((int(p[0] * 100) + dx, int(p[1] * 100) + dy), ()):
                best = min(best, metres(p, q))
    return best


def main():
    st = ngii_stations(sys.argv[1])
    g = rail_grid()
    text = FILE.read_text(encoding="utf-8")
    rows = [line.split("\t") for line in text.splitlines() if line]
    fixed = 0
    for r in rows:
        if not r[3] or not r[4] or r[1] in SKIP:
            continue
        ours = (float(r[3]), float(r[4]))
        cands = [(rank, p) for rank, p in st.get(flat(r[1]), ()) if metres(ours, p) <= MAX_MOVE_M]
        cands = [(rank, p, to_rail(g, p)) for rank, p in cands]
        cands = [c for c in cands if c[2] <= NEAR_RAIL_M]
        if not cands:
            continue
        rank = min(c[0] for c in cands)
        best = min((c for c in cands if c[0] == rank), key=lambda c: metres(ours, c[1]))
        ours_rail = to_rail(g, ours)
        rounded = all(abs(round(v, 3) - v) < 1e-9 for v in ours)  # 35.280000 처럼 잘린 좌표
        if ours_rail > FAR_RAIL_M or (rounded and ours_rail > best[2] + 20):
            lat, lng = best[1]
            print(f"고침 {r[1]} {r[3]},{r[4]} → {lat:.6f},{lng:.6f} ({metres(ours, best[1]):.0f}m, 선로까지 {min(ours_rail, 9999):.0f}m → {best[2]:.0f}m)")
            r[3], r[4] = f"{lat:.6f}", f"{lng:.6f}"
            fixed += 1
    FILE.write_text("\n".join("\t".join(r) for r in rows) + "\n", encoding="utf-8", newline="\n")
    print(f"고친 역 {fixed}개 / {len(rows)}개")


if __name__ == "__main__":
    main()
