"""국도·지방도 소통 선 모양 (2026-12-21): 국가교통정보센터 소통(링크 번호마다 속도)을 그릴 일반국도·국가지원지방도·지방도 링크.

고속도로(build_ex_links.py)와 같은 방법이지만 링크가 9만 개 넘어 한 파일로는 너무 커서(7MB 남짓) 0.5도 칸으로 나눔.
국토교통부 표준노드링크에서 ROAD_RANK 103(일반국도)·104(특별·광역시도)·105(국가지원지방도)·106(지방도) 본선 링크만 (연결로 뺌),
--its 로 국가교통정보센터 소통 전국 응답(trafficInfo JSON)을 주면 그 안에 속도가 있는 링크만 남김 (자료 없는 링크는 칠할 게 없음).
다만 국도·지방도는 국가교통정보센터가 한두 링크 걸러 자료를 줘서 점선처럼 끊겨 보였음 (2026-12-21 사용자 "나오다 말고 끊기고") →
자료 없는 링크라도 같은 길(등급·이름이 같은 링크)을 따라 앞뒤 BRIDGE_HOPS 링크 안에 자료 있는 링크가 둘 다 있으면 넣음 (지도가 앞뒤 등급으로 이어 칠함).
광역시도(104)·시군도(107)는 교차로마다 갈래가 많아, 같은 길을 곧게 따라가 앞뒤로 자료가 있는 빈 링크만 넣고 어느 링크 속도로 칠할지
여섯째 값([앞, 뒤])에 적음 (joins, 2026-12-22). 광역시도는 다섯째 값 1 로 표시해 시내 기준(30·15km/h)으로 칠함.

나오는 것 (--out 폴더):
  <tx>_<ty>.json  {"l": [[링크, 시작 노드, 끝 노드, 선(구글 폴리라인 1e-5), 시내(1)·아니면 0], …]}   tx = floor(경도 / 0.5), ty = floor(위도 / 0.5), 링크 가운데 점 기준
  index.json      {"T": 0.5, "tiles": ["253_70", …]}
  ids.tsv         칸마다 한 줄 "<칸>\t<링크>,<링크>,…" (자료 있는 링크만. 국내 중계 relay.mjs 가 받아 소통 76MB 에서 이 링크만 칸별로 골라 줌)

시내 도로(--city-out, 2026-12-22 사용자 "원래 교통상황이 전체 다 안 나오는게 맞아?"): 시군도(107) 중 자료 있는 링크 19만 개.
위 파일에 합치면 세 배로 무거워져서 0.1도 칸으로 따로 나누고, 웹·앱은 많이 확대했을 때만 받음. 다섯째 값 1 = 시내 기준(30·15km/h),
2 = 제한속도 30km/h 이하인 좁은 길(20·10km/h: 막히지 않아도 27%가 15km/h 아래라 온통 정체로 보였음).
  <tx>_<ty>.json · index.json 은 0.1도 칸, ids.tsv 는 중계가 받는 0.5도 칸마다 한 줄

선 자리는 마지막에 국토지리정보원 도로중심선에 맞춤 (center_align.py, 국도와 시내 도로를 함께 옮겨야 교차로에서 끝이 닿음):
  python pipeline/build_road_links.py --nodelink <NODELINKDATA.zip> --reshape --out <road_links> --city-out <road_links_city> --centerlines <도로중심선 폴더>

  python pipeline/build_road_links.py --nodelink <NODELINKDATA.zip> --its <trafficInfo.json> --out pipeline/cache/road_links

도시고속도로(102: 강변북로·올림픽대로·동부간선·신천대로…, --express, 2026-12-30): 지도에는 칠하지 않고(서울은 TOPIS 가 칠함) 자동차 길찾기 시간에만 쓰는 링크 목록.
위 --out 을 만든 뒤에 돌림. <out>/express.json {"l": [[링크, 시작 노드, 끝 노드, "", 0], …]} 를 쓰고 ids.tsv 에 링크 번호를 더함:
  python pipeline/build_road_links.py --nodelink <NODELINKDATA.zip> --its <trafficInfo.json> --express --out pipeline/cache/road_links
"""
import argparse
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_incheon_shapes as ic  # noqa: E402
from build_car_tiles import read_links  # noqa: E402
from build_web_data import encode_polyline, sido_of  # noqa: E402
import center_align  # noqa: E402
from lane_side import GAP, LANE_M, LaneSide, read_lanes  # noqa: E402

RANKS = {"103", "104", "105", "106"}
CITY = "104"
TOWN = "107"
EXPRESS = "102"
EXPRESS_FILE = "express.json"
TOWN_TILE = 0.1
TOWN_IN_TILE = 5   # 0.5도 칸 한 변에 드는 0.1도 칸 수
# 서울 시내 도로는 서울시 교통정보(TOPIS) 층이 따로 칠함 (웹 topis.js SEOUL 과 같은 범위) → 광역시도(104)는 이 안을 뺌
SEOUL = (37.41, 37.72, 126.76, 127.19)
BRIDGE_HOPS = 5
TILE = 0.5


def tile_of(lat, lng):
    return f"{math.floor(lng / TILE)}_{math.floor(lat / TILE)}"


def bridges(cand, data, hops=BRIDGE_HOPS):
    """자료 없는 링크 중 같은 길(등급·이름이 같고 되돌아가지 않는 링크)을 따라 앞뒤 [hops] 링크 안에 자료 있는 링크가 둘 다 있는 것 (시내 도로 빼고)"""
    outs, ins = {}, {}
    for k, v in cand.items():
        outs.setdefault(v[0], []).append(k)
        ins.setdefault(v[1], []).append(k)

    def same(o, v):
        w = cand[o]
        return w[3] == v[3] and w[5] == v[5]

    def walk(k, d, forward):
        v = cand[k]
        for o in (outs.get(v[1], []) if forward else ins.get(v[0], [])):
            w = cand[o]
            if not same(o, v) or (w[1] == v[0] if forward else w[0] == v[1]):
                continue
            if o in data or (d > 1 and walk(o, d - 1, forward)):
                return True
        return False

    return {k for k, v in cand.items() if k not in data and v[3] != CITY and walk(k, hops, False) and walk(k, hops, True)}


# ── 끊긴 시내 선 잇기·짧은 구간 색 맞추기 (2026-12-22 사용자 "끊긴 선 잇고 색 맞춰서") ──
JOIN_M = 600.0       # 앞뒤 자료 사이 빈 길이가 이보다 길면 잇지 않음
CAP_M = 100.0        # 한쪽에만 자료가 있어도 이 안에서 색 있는 길을 만나면 거기까지
SHORT_M = 60.0       # 이보다 짧은 구간은 신호 대기에 걸린 차 한두 대로 색이 튐 → 앞뒤와 평균
TURN_NAMED, TURN_NONAME = 60.0, 35.0


def length_m(v):
    return sum(math.hypot(v[6][i + 1] - v[6][i], v[7][i + 1] - v[7][i]) for i in range(len(v[6]) - 1))


def _turn(v, w):
    """링크 v 끝에서 w 로 갈 때 꺾는 각도 (0 곧게)"""
    a = math.atan2(v[7][-1] - v[7][-2], v[6][-1] - v[6][-2])
    b = math.atan2(w[7][1] - w[7][0], w[6][1] - w[6][0])
    return abs(math.degrees((b - a + math.pi) % (2 * math.pi) - math.pi))


def joins(cand, data, fill_ranks):
    """→ {링크: [앞 링크, 뒤 링크]} (자료 있는 링크 번호, 없으면 ""). 지도가 이 링크들의 속도로 칠함.
    자료 없는 링크([fill_ranks]): 같은 길(등급·이름)을 곧게 따라가 앞뒤 BRIDGE_HOPS 링크·JOIN_M 안에 자료가 둘 다 있을 때,
      또는 한쪽 자료에서 CAP_M 안에 색 있는 길을 만날 때 (교차로 바로 앞 토막).
    자료 있는 SHORT_M 미만 링크: 바로 앞뒤의 같은 길 링크"""
    outs, ins, lit = {}, {}, set()
    for k, v in cand.items():
        outs.setdefault(v[0], []).append(k)
        ins.setdefault(v[1], []).append(k)
        if k in data:
            lit.update(v[:2])

    def step(k, forward):
        """같은 길로 가장 곧은 다음(이전) 링크"""
        v, best = cand[k], None
        for o in (outs.get(v[1], ()) if forward else ins.get(v[0], ())):
            w = cand[o]
            if o == k or w[3] != v[3] or w[5] != v[5] or (w[1] == v[0] if forward else w[0] == v[1]):
                continue
            a = _turn(v, w) if forward else _turn(w, v)
            if a <= (TURN_NAMED if v[5].strip("- ") else TURN_NONAME) and (best is None or a < best[0]):
                best = (a, o)
        return best[1] if best else None

    def find(k, forward):
        """(자료 있는 링크 또는 "", 그 사이 빈 길이, 처음 만나는 색 있는 길까지 빈 길이)"""
        gap, cap, cur = 0.0, None, k
        if cand[k][1 if forward else 0] in lit:
            cap = 0.0
        for _ in range(BRIDGE_HOPS):
            cur = step(cur, forward)
            if cur is None:
                break
            if cur in data:
                return cur, gap, cap
            gap += length_m(cand[cur])
            if gap > JOIN_M:
                break
            if cap is None and cand[cur][1 if forward else 0] in lit:
                cap = gap
        return "", 0.0, cap

    out = {}
    for k, v in cand.items():
        if k in data:
            if length_m(v) < SHORT_M:
                p, n = step(k, False), step(k, True)
                p, n = (p if p in data else ""), (n if n in data else "")
                if p or n:
                    out[k] = [p, n]
        elif v[3] in fill_ranks:
            (p, gp, cp), (n, gn, cn), own = find(k, False), find(k, True), length_m(v)
            if p and n:
                if gp + own + gn <= JOIN_M:
                    out[k] = [p, n]
            elif (p and cn is not None and gp + own + cn <= CAP_M) or (n and cp is not None and gn + own + cp <= CAP_M):
                out[k] = [p, n]
    return out


class NearestSido:
    """정류장 위치로 가장 가까운 정류장의 시도 (링크가 어느 시도에 있는지, 시도별 점검용). 0.05° 칸으로 찾음"""
    G = 0.05

    def __init__(self, stops):
        self.grid = {}
        for lat, lng, sido in stops:
            if sido:
                self.grid.setdefault((int(lat / self.G), int(lng / self.G)), []).append((lat, lng, sido))

    def __call__(self, lat, lng):
        gy, gx = int(lat / self.G), int(lng / self.G)
        for r in range(0, 8):
            best = None
            for dy in range(-r, r + 1):
                for dx in range(-r, r + 1):
                    if max(abs(dy), abs(dx)) != r:
                        continue
                    for y, x, n in self.grid.get((gy + dy, gx + dx), ()):
                        d = (y - lat) ** 2 + ((x - lng) * 0.8) ** 2
                        if best is None or d < best[0]:
                            best = (d, n)
            if best:
                return best[1]
        return ""


def stops_sido(db_path):
    """버스 정류장 DB → [(위도, 경도, 시도)]"""
    import sqlite3
    c = sqlite3.connect(db_path)
    tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    alias = dict(c.execute("SELECT code, tago FROM city_alias")) if "city_alias" in tables else {}
    out = [(lat, lng, sido_of(city, alias)) for lat, lng, city in c.execute("SELECT lat, lng, city FROM stops") if lat and lng]
    c.close()
    return out


def poly(side, lid):
    """링크 → 차로 자리로 옮긴 선 (위경도 점들). 예전엔 10m 까지 줄여 굽은 길에서 선이 길을 벗어났음"""
    return [ic.grs80_to_wgs84(x, y) for x, y in zip(*side.shape(lid))]


def reshape(links, lanes, out):
    """만들어 둔 [out] 폴더의 링크 목록은 그대로 두고 선 모양만 다시 (국가교통정보센터 응답 없이)"""
    files = {n: json.load(open(os.path.join(out, n), encoding="utf-8")) for n in os.listdir(out) if n.endswith(".json") and n not in ("index.json", EXPRESS_FILE)}
    side = LaneSide(links, [r[0] for v in files.values() for r in v["l"] if r[0] in links], lanes)
    size = 0
    for n, v in files.items():
        for r in v["l"]:
            if r[0] in links:
                r[3] = encode_polyline(poly(side, r[0]), 5)
        with open(os.path.join(out, n), "w", encoding="utf-8") as f:
            json.dump(v, f, ensure_ascii=False, separators=(",", ":"))
        size += os.path.getsize(os.path.join(out, n))
    return sum(len(v["l"]) for v in files.values()), size


def realign(links, lanes, dirs, centerlines, log=print):
    """만들어 둔 폴더들([dirs])의 링크 목록은 그대로, 선을 도로중심선에 맞춰 다시 (center_align.py)"""
    from build_walk_tiles import simplify
    files = {os.path.join(d, n): json.load(open(os.path.join(d, n), encoding="utf-8"))
             for d in dirs for n in os.listdir(d) if n.endswith(".json") and n not in ("index.json", EXPRESS_FILE)}
    ids = {r[0] for v in files.values() for r in v["l"] if r[0] in links}
    side = LaneSide(links, ids, lanes)
    lines = {}
    for k in ids:
        v, g = links[k], side.gap(k)
        pts = [ic.grs80_to_wgs84(x, y) for x, y in zip(v[6], v[7])]
        if g is not None and GAP[0] <= g <= GAP[1]:
            lines[k] = (v[0], v[1], pts, g, min(g / 2, (lanes.get(k) or 99) * LANE_M / 2))
        else:   # 짝이 없거나 넓게 갈라진 길은 제 중심선에, 좁게 붙은 두 선은 이웃만 따라감
            lines[k] = (v[0], v[1], pts, None, 0.0 if g is None or g > GAP[1] else None)
    side = None
    links.clear()   # 전국 링크(수 GB)는 이제 필요 없음
    log(f"링크 {len(lines):,}개, 도로중심선과 맞추는 중", flush=True)
    matched = center_align.measure_all(lines, centerlines, log=log)
    out = center_align.align(lines, matched)
    for p, v in files.items():
        for r in v["l"]:
            if r[0] in out:
                pts = out[r[0]]
                kx = 111320 * math.cos(math.radians(pts[0][0]))
                keep = simplify([(b - pts[0][1]) * kx for _, b in pts], [(a - pts[0][0]) * 110950 for a, _ in pts], 0.8)
                r[3] = encode_polyline([pts[i] for i in keep], 5)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(v, f, ensure_ascii=False, separators=(",", ":"))
    return len(lines), len(matched)


def build(links, keep_ids=None, where=None, sido=None, lanes=None):
    """→ ({칸: [[링크, 시작, 끝, 폴리라인, 시내], …]}, 자료 있는 링크 모음).
    [sido] (위도, 경도 → 시도) 를 주면 [where] 에 자료 있는 링크마다 시도를 적음"""
    cand = {lid: v for lid, v in links.items() if v[3] in RANKS and not v[4]}
    data = set(cand) if keep_ids is None else {k for k in cand if k in keep_ids}
    refs = joins(cand, data, {CITY}) if keep_ids is not None else {}
    use = data | set(refs) | (bridges(cand, data) if keep_ids is not None else set())
    tiles = {}
    side = LaneSide(links, use, lanes or {})
    for lid in use:
        fn, tn, rank = cand[lid][0], cand[lid][1], cand[lid][3]
        pts = poly(side, lid)
        mid = pts[len(pts) // 2]
        if rank == CITY and SEOUL[0] < mid[0] < SEOUL[1] and SEOUL[2] < mid[1] < SEOUL[3]:
            continue
        tiles.setdefault(tile_of(mid[0], mid[1]), []).append([lid, fn, tn, encode_polyline(pts, 5), 1 if rank == CITY else 0] + ([refs[lid]] if lid in refs else []))
        if sido is not None and where is not None and lid in data:
            where[lid] = sido(mid[0], mid[1])
    for v in tiles.values():
        v.sort()
    return tiles, data


def in_seoul(lid):
    """링크 번호 앞 세 자리(관할)가 서울인지: 서울 시내는 TOPIS 층이 칠함"""
    return 100 <= int(lid[:3]) <= 124


def build_town(links, keep_ids, lanes=None):
    """시군도 중 자료 있는 링크와 그 사이 빈 링크 → {0.1도 칸: [[링크, 시작, 끝, 폴리라인, 1, [앞, 뒤]], …]} (여섯째 값은 joins 에 있을 때만)"""
    cand = {k: v for k, v in links.items() if v[3] == TOWN and not v[4] and not in_seoul(k)}
    data = {k for k in cand if k in keep_ids}
    refs = joins(cand, data, {TOWN})
    use = data | set(refs)
    side = LaneSide(links, use, lanes or {})
    tiles = {}
    for lid in use:
        pts = poly(side, lid)
        lat, lng = pts[len(pts) // 2]
        k = f"{math.floor(lng / TOWN_TILE)}_{math.floor(lat / TOWN_TILE)}"
        tiles.setdefault(k, []).append([lid, links[lid][0], links[lid][1], encode_polyline(pts, 5), 2 if links[lid][2] <= 30 else 1] + ([refs[lid]] if lid in refs else []))
    for v in tiles.values():
        v.sort()
    return tiles


def write_town(tiles, out, data=None):
    """[data]: 자료 있는 링크 (ids.tsv 에는 이것만: 중계가 이 링크의 속도를 모음)"""
    size = write(tiles, out)
    big = {}
    for k in sorted(tiles):
        x, y = map(int, k.split("_"))
        big.setdefault(f"{x // TOWN_IN_TILE}_{y // TOWN_IN_TILE}", []).extend(l[0] for l in tiles[k] if data is None or l[0] in data)
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"T": TOWN_TILE, "tiles": sorted(tiles)}, f, separators=(",", ":"))
    with open(os.path.join(out, "ids.tsv"), "w", encoding="utf-8", newline="\n") as f:
        for k in sorted(k for k in big if big[k]):
            f.write(k + "\t" + ",".join(big[k]) + "\n")
    return size


def write_express(links, data, out):
    """도시고속도로 본선 중 자료 있는 링크 → [out]/express.json 과 ids.tsv (다시 돌려도 한 번만 들어감). → 링크 수"""
    rows, tiles = [], {}
    for lid, v in sorted(links.items()):
        if v[3] != EXPRESS or v[4] or lid not in data:
            continue
        i = len(v[6]) // 2
        mid = ic.grs80_to_wgs84(v[6][i], v[7][i])
        rows.append([lid, v[0], v[1], "", 0])
        tiles.setdefault(tile_of(*mid), []).append(lid)
    ids_path = os.path.join(out, "ids.tsv")
    have = {}
    with open(ids_path, encoding="utf-8") as f:
        for line in f:
            k, ids = line.rstrip("\n").split("\t")
            have[k] = ids.split(",")
    old = os.path.join(out, EXPRESS_FILE)
    before = set()
    if os.path.exists(old):
        with open(old, encoding="utf-8") as f:
            before = {l[0] for l in json.load(f)["l"]}
    for k in set(have) | set(tiles):
        have[k] = [i for i in have.get(k, []) if i not in before] + tiles.get(k, [])
    with open(old, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"l": rows}, f, ensure_ascii=False, separators=(",", ":"))
    with open(ids_path, "w", encoding="utf-8", newline="\n") as f:
        for k in sorted(have):
            if have[k]:
                f.write(k + "\t" + ",".join(have[k]) + "\n")
    return len(rows)


def its_ids(path):
    with open(path, encoding="utf-8") as f:
        j = json.load(f)
    items = j["body"]["items"] if isinstance(j, dict) and "body" in j else j
    return {str(it.get("linkId")) for it in items if it.get("linkId")}


def saved_ids(*dirs):
    """만들어 둔 폴더들의 ids.tsv → 자료 있는 링크 모음 (소통 전국 응답을 다시 받지 않고 만들 때)"""
    out = set()
    for d in dirs:
        with open(os.path.join(d, "ids.tsv"), encoding="utf-8") as f:
            for line in f:
                out.update(line.rstrip("\n").split("\t")[1].split(","))
    return out


def sido_counts(tiles, data, where):
    """칸마다 자료 있는 링크 수를 시도별로 {칸: {시도: 수}} (서버 /w/coverage 가 칸별 수신률을 시도로 모음)"""
    out = {}
    for k, rows in tiles.items():
        for l in rows:
            if data is None or l[0] in data:
                n = where.get(l[0]) or "?"
                out.setdefault(k, {})[n] = out.get(k, {}).get(n, 0) + 1
    return out


def write(tiles, out, data=None, where=None):
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(out):
        if name.endswith(".json") or name == "ids.tsv":
            os.remove(os.path.join(out, name))
    keys = sorted(tiles)
    size = 0
    for k in keys:
        p = os.path.join(out, k + ".json")
        with open(p, "w", encoding="utf-8") as f:
            json.dump({"l": tiles[k]}, f, ensure_ascii=False, separators=(",", ":"))
        size += os.path.getsize(p)
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        idx = {"T": TILE, "tiles": keys}
        if where:
            idx["n"] = sido_counts(tiles, data, where)
        json.dump(idx, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(out, "ids.tsv"), "w", encoding="utf-8", newline="\n") as f:
        for k in keys:
            ids = [l[0] for l in tiles[k] if data is None or l[0] in data]
            if ids:
                f.write(k + "\t" + ",".join(ids) + "\n")
    return size


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nodelink", required=True)
    ap.add_argument("--its", help="국가교통정보센터 소통 전국 응답 (속도 있는 링크만 남김)")
    ap.add_argument("--ids-from", nargs="+", help="--its 대신, 만들어 둔 폴더들(road_links, road_links_city)의 ids.tsv 에 있는 링크를 자료 있는 것으로")
    ap.add_argument("--out", help="국도·지방도·광역시도")
    ap.add_argument("--city-out", help="시내 도로(시군도), --its 필요")
    ap.add_argument("--stops", help="버스 정류장 DB (주면 index.json 에 칸·시도별 링크 수, 시도별 점검용)")
    ap.add_argument("--reshape", action="store_true", help="--out 의 링크 목록은 그대로, 선 모양만 다시")
    ap.add_argument("--centerlines", help="--reshape 와 함께: 도로중심선(.cl) 폴더. --out 과 --city-out 을 함께 맞춤")
    ap.add_argument("--express", action="store_true", help="만들어 둔 --out 에 도시고속도로 링크 목록만 더함 (--its 필요, 길찾기 시간용)")
    a = ap.parse_args()
    if a.express:
        if not a.its or not a.out:
            ap.error("--express 는 --its 와 --out 이 필요함")
        links, _ = read_links(a.nodelink)
        print(f"도시고속도로 링크 {write_express(links, its_ids(a.its), a.out):,}개 → {a.out}/{EXPRESS_FILE}")
        return
    if a.centerlines:
        links, _ = read_links(a.nodelink)
        n, m = realign(links, read_lanes(a.nodelink), [d for d in (a.out, a.city_out) if d], a.centerlines)
        print(f"도로중심선에 맞춤: 링크 {n:,}개 중 {m:,}개에서 나란한 중심선을 찾음")
        return
    if not a.out and not a.city_out or a.city_out and not (a.its or a.ids_from):
        ap.error("--out 이나, --its(또는 --ids-from) 와 함께 --city-out 이 필요함")
    keep = its_ids(a.its) if a.its else saved_ids(*a.ids_from) if a.ids_from else None   # 폴더를 새로 쓰기 전에 읽음
    links, _ = read_links(a.nodelink)
    lanes = read_lanes(a.nodelink)
    if a.city_out:
        town = build_town(links, keep, lanes)
        size = write_town(town, a.city_out, keep)
        print(f"시내 도로 링크 {sum(len(v) for v in town.values()):,}개, 칸 {len(town)}개 → {a.city_out} ({size / 1e6:.1f}MB)")
        if not a.out:
            return
    if a.reshape:
        n, size = reshape(links, lanes, a.out)
        print(f"선 모양만 다시: 링크 {n:,}개 → {a.out} ({size / 1e6:.1f}MB)")
        return
    where = {}
    tiles, data = build(links, keep, where, NearestSido(stops_sido(a.stops)) if a.stops else None, lanes)
    size = write(tiles, a.out, data, where)
    n = sum(len(v) for v in tiles.values())
    print(f"국도·지방도·광역시도 링크 {n:,}개 (자료 있는 것 {len(data):,}), 칸 {len(tiles)}개 → {a.out} ({size / 1e6:.1f}MB)")


if __name__ == "__main__":
    main()
