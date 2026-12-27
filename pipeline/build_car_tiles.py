"""자동차 길찾기용 도로망 조각 (공공 자료만, 2026-12-18).

국토교통부 국가교통정보센터 표준노드링크(MOCT_LINK·TURNINFO)를 칸마다 작은 이진 파일로 나눔.
앱(CarRouter.kt)과 웹(site/js/carroute.js)이 필요한 칸만 받아 직접 가장 빠른 길을 찾음.

표준노드링크 링크는 한 방향씩이라(양방향 길은 링크 둘) 일방통행이 그대로 들어가고, 회전 제한(TURNINFO)으로
좌회전·직진·우회전 금지와 유턴 허용 지점을 지킴. 공사 중(ROAD_USE 1) 링크는 뺌.

층 3개 (먼 길은 큰 길만 받아 내려받는 양을 줄임). 노드 번호(NODE_ID)가 같으면 같은 교차로라 층끼리 그대로 이어짐:
  0층 0.5° 칸: 고속국도·도시고속도로·일반국도(ROAD_RANK 101~103)와 나들목 연결로(CONNECT 1)
  1층 0.2° 칸: 0층 + 특별·광역시도, 국가지원지방도, 지방도(104~106)
  2층 0.05° 칸: 모든 링크 (시군도 107 포함)

파일 car/<층>/<칸 위도>_<칸 경도>.bin (칸 = floor(위도·경도 ÷ 칸 크기)):
  "CR1"
  이름 수 u32, 이름마다 [바이트 수 varint, UTF-8]
  노드 수 u32, 노드마다 [NODE_ID 앞 노드와 차이 varint, 위도·경도 1e-5° 앞 노드와 차이 zigzag varint (첫 노드는 0 에서)]
  링크 수 u32, 링크마다 [시작 노드 varint, 끝 노드 varint, 제한속도 km/h u8, 정보 u8 (아래 3비트 ROAD_RANK-100, 8 = 연결로, 16 = 통행료를 내는 구간, 32 = 유료 여부를 아는 자료),
                          이름 번호+1 varint (0 = 이름 없음), 가운데 점 수 varint, 가운데 점 (앞 점과 차이 zigzag varint, 첫 점은 시작 노드에서)]
  회전 수 u32, 회전마다 [들어오는 링크의 시작 노드, 교차 노드, 나가는 링크의 끝 노드 (모두 varint 노드 번호), 종류 u8 (0 금지, 1 유턴 허용)]
  회전은 두 링크가 모두 그 층에 있을 때만, 교차 노드가 있는 칸에 넣음.

  유료 구간은 표준노드링크에 없어서 요금소 위치로 찾음 (car_tolls.py). 16·32 를 모르는 예전 앱은 그냥 지나침.

  python pipeline/build_car_tiles.py --nodelink <NODELINKDATA.zip> --ngi <연속수치지도 폴더 (N3P_C0540000 요금징수소)> --out <폴더>
"""
import argparse
import collections
import math
import os
import pathlib
import struct
import sys
import time
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
import car_tolls  # noqa: E402
from build_walk_tiles import simplify, _uv, _zz  # noqa: E402

MAGIC = b"CR1"
LAYERS = [  # (칸 크기°, 넣을 등급, 단순화 m)
    (0.5, {"101", "102", "103"}, 12.0),
    (0.2, {"101", "102", "103", "104", "105", "106"}, 6.0),
    (0.05, None, 2.5),
]
FORBID = {"002", "003", "101", "102", "103"}   # 버스만 회전, 회전 금지, 좌회전·직진·우회전 금지
JOIN_M = 100.0
UTURN = {"011"}                                 # 유턴 허용


def read_links(zpath):
    """링크마다 (시작 노드, 끝 노드, 속도, 등급, 연결로, 이름, TM 점들)"""
    with zipfile.ZipFile(zpath) as z:
        dbf = z.read("MOCT_LINK.dbf")
        shx = z.read("MOCT_LINK.shx")
        shp = z.read("MOCT_LINK.shp")
        n, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
        f = ic._dbf_fields(dbf, hlen)

        def col(s, name, enc="ascii"):
            o, ln = f[name]
            return dbf[s + o:s + o + ln].decode(enc, "replace").strip()

        out = {}
        for k in range(n):
            s = hlen + k * rlen
            if dbf[s:s + 1] == b"*" or col(s, "ROAD_USE") == "1":
                continue
            pos = struct.unpack(">i", shx[100 + 8 * k:104 + 8 * k])[0] * 2 + 8
            nparts, npts = struct.unpack("<ii", shp[pos + 36:pos + 44])
            o = pos + 44 + 4 * nparts
            flat = struct.unpack(f"<{2 * npts}d", shp[o:o + 16 * npts])
            if npts < 2:
                continue
            spd = col(s, "MAX_SPD")
            out[col(s, "LINK_ID")] = (
                int(col(s, "F_NODE")), int(col(s, "T_NODE")),
                min(255, max(10, int(spd) if spd.isdigit() else 30)),
                col(s, "ROAD_RANK"), col(s, "CONNECT") == "1",
                col(s, "ROAD_NAME", "cp949"),
                flat[0::2], flat[1::2],
            )
        turns = []
        tdb = z.read("TURNINFO.dbf")
        n, hlen, rlen = struct.unpack("<IHH", tdb[4:12])
        tf = ic._dbf_fields(tdb, hlen)
        for k in range(n):
            s = hlen + k * rlen
            g = lambda name: tdb[s + tf[name][0]:s + tf[name][0] + tf[name][1]].decode("ascii", "replace").strip()  # noqa: E731
            t = g("TURN_TYPE")
            kind = 0 if t in FORBID else 1 if t in UTURN else None
            if kind is not None:
                turns.append((g("ST_LINK"), int(g("NODE_ID")), g("ED_LINK"), kind))
    return out, turns


def short_joins(links, keep, most=JOIN_M):
    """큰길만 넣는 층에서 큰길이 끊기는 자리를 메우는 짧은 작은 길.
    (2026-12-25: 새 교차로가 생기며 지방도 가운데 44m 가 이름 없는 시군도로 바뀌어, 먼 길 찾기에서 그 지방도를 못 지나감)
    두 끝이 모두 큰길에 닿고, 한쪽 끝에서 큰길이 끊기는 것만"""
    near, outs, ins = collections.defaultdict(set), set(), set()
    for k in keep:
        a, b = links[k][:2]
        outs.add(a)
        ins.add(b)
        near[a].add(b)
        near[b].add(a)
    got = set()
    for k, v in links.items():
        a, b = v[0], v[1]
        if k in keep or a not in ins or b not in outs or not (a not in outs or b not in ins or len(near[a]) < 2 or len(near[b]) < 2):
            continue
        if sum(math.dist(p, q) for p, q in zip(zip(v[6], v[7]), list(zip(v[6], v[7]))[1:])) <= most:
            got.add(k)
    return got


# 노드링크에는 있지만 아직 안 연 길 (2026-12-25 전국 점검: 12-31 에 여는 인주~염치로 안내하고 있었음).
# (도로 이름들, (남, 서, 북, 동)): 그 안에 다 들어가는 링크. --without-soon 으로 뺀 조각을 따로 만들고(build_soon_tiles.py), 서버가 여는 때까지 그것을 줌
SOON = [(("아산청주고속도로", "익산평택고속도로"), (36.823, 126.900, 36.8650, 126.9709))]


# 노드링크에는 남아 있지만 이제 차가 못 다니는 길: 이어지는 노드 차례 (2026-12-28 서울시 발표로 확인)
BLOCKED = [
    (1210047403, 1210467100, 1210045000),               # 잠수교 남쪽 방향 (2026-10-26 부터 보행 전용)
    (1210045100, 1210467200, 1210047402),               # 잠수교 북쪽 방향
    (1010015901, 1010134800, 1010019101),               # 서소문고가차도 (2026 철거)
    (1010019102, 1120138000, 1010015902),
    (1140030401, 1140031001),                           # 국회대로 홍익병원앞 지하차도 (2026-10-31 폐쇄, 땅 위 길은 다님)
    (1140031002, 1140030402),
]


def blocked(links, ways=BLOCKED):
    """막힌 길의 링크 번호. 노드링크가 고쳐져 그 링크가 없어지면 저절로 빈 것"""
    pairs = {p for w in ways for p in zip(w, w[1:])}
    return {lid for lid, v in links.items() if (v[0], v[1]) in pairs}


def not_open(links, soon=SOON):
    """아직 안 연 길의 링크 번호. 이미 다니는 길(다른 이름·익산평택 본선)은 남김"""
    out = set()
    for lid, v in links.items():
        for names, (s, w, n, e) in soon:
            if v[5] not in names or (v[5] != names[0] and not v[4]):
                continue
            ends = [ic.grs80_to_wgs84(v[6][i], v[7][i]) for i in (0, -1)]
            if all(s <= la <= n and w <= ln <= e for la, ln in ends):
                out.add(lid)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--without-soon", action="store_true", help="아직 안 연 길(SOON)을 빼고")
    ap.add_argument("--ngi", required=True)
    ap.add_argument("--ex", default=str(pathlib.Path(__file__).resolve().parent.parent / "server/tago-proxy/public/data/files/ex_places.json"))
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    t0 = time.time()
    links, turns = read_links(a.nodelink)
    off = blocked(links) | (not_open(links) if a.without_soon else set())
    if off:
        print(f"막힌 길·아직 안 연 길 {len(off)}개 뺌", flush=True)
        for lid in off:
            del links[lid]
        turns = [t for t in turns if t[0] in links and t[2] in links]
    print(f"링크 {len(links):,} · 회전 {len(turns):,} 읽음 ({time.time() - t0:.0f}초)", flush=True)

    # 2층 단순화 점을 위경도 e5 로 한 번만 바꿔 둠 (노드 좌표는 링크 양 끝점)
    node_xy = {}
    geo = {}   # 링크 → [(위도e5, 경도e5)…] (2층 단순화)
    for i, (lid, (fn, tn, spd, rank, conn, name, xs, ys)) in enumerate(links.items()):
        keep = simplify(xs, ys, LAYERS[2][2])
        pts = []
        for k in keep:
            la, ln = ic.grs80_to_wgs84(xs[k], ys[k])
            pts.append((round(la * 1e5), round(ln * 1e5)))
        node_xy.setdefault(fn, pts[0])
        node_xy.setdefault(tn, pts[-1])
        pts[0], pts[-1] = node_xy[fn], node_xy[tn]
        geo[lid] = pts
        if i % 200000 == 0:
            print(f"  좌표 {i:,}/{len(links):,} ({time.time() - t0:.0f}초)", flush=True)

    ngi, ex = car_tolls.read_ngi(a.ngi), car_tolls.read_ex(a.ex)
    if len(ngi) < 400 or len(ex) < 300:
        sys.exit(f"요금소가 너무 적음 (연속수치지도 {len(ngi)} · 도로공사 {len(ex)}): 유료 구간을 무료로 알릴 수 있어 멈춤")
    tolls, lost = car_tolls.find_tolls(links, geo, car_tolls.read_node_names(a.nodelink), ngi + ex)
    print(f"유료 링크 {len(tolls):,} · 길에 못 붙인 요금소 {len(lost)} {lost} ({time.time() - t0:.0f}초)", flush=True)

    # 나들목 안쪽 본선이 연결로로 표시된 곳: 그대로 두면 지나가기만 해도 "고속도로 출구"라고 안내함 (2026-12-25 강진광주선)
    from build_ex_links import through
    fast = through(links)
    print(f"연결로로 표시된 본선 {len(fast)}개를 본선으로", flush=True)

    out = pathlib.Path(a.out)
    for li, (deg, ranks, tol) in enumerate(LAYERS):
        cells = collections.defaultdict(list)
        inlayer = {lid for lid, v in links.items() if ranks is None or v[3] in ranks or v[4]}
        if ranks is not None:
            inlayer |= short_joins(links, inlayer)
        for lid, (fn, tn, spd, rank, conn, name, xs, ys) in links.items():
            if lid not in inlayer:
                continue
            la, ln = node_xy[fn]
            cells[(math.floor(la / 1e5 / deg), math.floor(ln / 1e5 / deg))].append(lid)
        tcell = collections.defaultdict(list)
        for st, v, ed, kind in turns:
            if st in inlayer and ed in inlayer and links[st][1] == v and links[ed][0] == v:
                la, ln = node_xy[v]
                tcell[(math.floor(la / 1e5 / deg), math.floor(ln / 1e5 / deg))].append((links[st][0], v, links[ed][1], kind))
        d = out / str(li)
        d.mkdir(parents=True, exist_ok=True)
        total = 0
        for cell, lids in cells.items():
            names, name_ix, nodes = [], {}, set()
            for lid in lids:
                nodes.add(links[lid][0]); nodes.add(links[lid][1])
            for fa, v, tb, _ in tcell.get(cell, []):
                nodes.update((fa, v, tb))
            order = sorted(nodes)
            nix = {nid: i for i, nid in enumerate(order)}
            body = bytearray()
            prev_id, py, px = 0, 0, 0
            for nid in order:
                la, ln = node_xy[nid]
                _uv(nid - prev_id, body); _zz(la - py, body); _zz(ln - px, body)
                prev_id, py, px = nid, la, ln
            lbody = bytearray()
            for lid in lids:
                fn, tn, spd, rank, conn, name, _, _ = links[lid]
                pts = geo[lid]
                if li < 2 and len(pts) > 2:
                    # 큰 칸은 더 성기게 (위경도 e5 를 대략 m 로)
                    ys2 = [p[0] * 1.11 for p in pts]; xs2 = [p[1] * 0.9 for p in pts]
                    pts = [pts[k] for k in simplify(xs2, ys2, tol)]
                if name and name not in name_ix:
                    name_ix[name] = len(names); names.append(name)
                _uv(nix[fn], lbody); _uv(nix[tn], lbody)
                lbody.append(spd)
                lbody.append((int(rank) - 100 if rank.isdigit() and 101 <= int(rank) <= 107 else 7) | (8 if conn and lid not in fast else 0)
                             | (16 if lid in tolls else 0) | 32)
                _uv(name_ix[name] + 1 if name else 0, lbody)
                mid = pts[1:-1]
                _uv(len(mid), lbody)
                py, px = pts[0]
                for la, ln in mid:
                    _zz(la - py, lbody); _zz(ln - px, lbody)
                    py, px = la, ln
            tbody = bytearray()
            tl = tcell.get(cell, [])
            for fa, v, tb, kind in tl:
                _uv(nix[fa], tbody); _uv(nix[v], tbody); _uv(nix[tb], tbody); tbody.append(kind)
            nbody = bytearray()
            for nm in names:
                b = nm.encode("utf-8"); _uv(len(b), nbody); nbody += b
            data = (MAGIC + struct.pack("<I", len(names)) + nbody + struct.pack("<I", len(order)) + body
                    + struct.pack("<I", len(lids)) + lbody + struct.pack("<I", len(tl)) + tbody)
            (d / f"{cell[0]}_{cell[1]}.bin").write_bytes(data)
            total += len(data)
        sizes = sorted(len((d / f"{c[0]}_{c[1]}.bin").read_bytes()) for c in cells)
        print(f"{li}층 {deg}°: 칸 {len(cells):,} · 링크 {len(inlayer):,} · {total / 1e6:.1f}MB · 가장 큰 칸 {sizes[-1] / 1e3:.0f}KB"
              f" · 가운데 {sizes[len(sizes) // 2] / 1e3:.0f}KB ({time.time() - t0:.0f}초)", flush=True)


if __name__ == "__main__":
    main()
