"""정류장·노선 DB 를 서버(Cloudflare Workers 정적 파일)에 올릴 작은 JSON 조각으로 나누기.

웹·PC 버전이 120MB DB 를 통째로 받지 않고 필요한 조각만 받게 한다 (무료 요금제: 파일 하나 25MB, 2만 개까지).
  tiles/{위도*10}_{경도*10}.json : 그 0.1도 칸의 정류장 [id, 이름, 위도, 경도, 번호, 시군, [지나는 노선 id...], 한 점 대표 id|null]
                                  숨길 정류장(노선이 하나도 안 서는 폐지·미사용, pipeline/stop_spots.py)은 뺌. 같은 방면에 쪼개진 정류장은 대표 id 가 같음
  names/{첫 글자 코드}.json      : 이름의 낱말(점·공백으로 나눔)이 그 글자로 시작하는 정류장 (검색용, 칸 파일과 같은 모양).
                                  칸 파일과 같이 숨길 정류장만 뺌
  nos/{번호 앞 세 자리}.json      : 정류장 번호(숫자)가 그 세 자리로 시작하는 정류장 (번호 검색용, 칸 파일과 같은 모양)
  routesum/{0~1023}.json        : 노선 요약 {노선 id: [번호, 기점, 종점, 종류, 첫차, 막차, 배차, 토, 일]} (정류장 화면 첫 표시용, 작음)
  ggroutes/{0~63}.json          : 경기 노선 정류장 {노선 id: [번호, 기점, 종점, [[순번, 정류장 id, 이름, 위도, 경도, 방향]...]]}, 묶음 번호 % 64 (나의 이동 지도 완주율만 읽음)
  routes/{0~1023}.json          : 노선 묶음 {노선 id: {no, start, end, city, region, rtype, realtime, info, stops}}
                                  묶음 번호 = FNV-1a 32비트(노선 id, UTF-8) % 1024 (앱 공용 코드 WebData.bucket 과 같게)
  cities.json                   : names {시군 코드: 이름}, alias {TS… 시군: TAGO 도시코드}
  shapes/{0~1023}.json          : 노선 실제 경로 {노선 id: polyline(정밀도 5)} (경기 GBIS 경로이력, 서울 TBIS 경유노드 — 앱과 같은 자료)
  routes_by_no.json             : {시군 코드: {노선 번호: [노선 id...]}} (경기 GBIS 노선은 "GG" 아래, 노선 번호 검색용)
  sweep.json                    : [[노선 id, TAGO 도시코드], …] TAGO 실시간 위치가 되는 전국 노선 (서버가 돌아가며 운행 기록을 모음, src/poll.js)
  files/*                       : 앱 assets 의 다른 자료 파일 (열차 시간표, 지하철역 등) 그대로
  manifest.json                 : 만든 때, DB 버전, 파일 수

실행: python pipeline/build_web_data.py [--db 경로] [--out server/tago-proxy/public/data]
--db 를 안 주면 GitHub Release data-latest 의 최신 DB 를 받고, 못 받으면 앱에 들어 있는 DB 를 쓴다.
"""
import argparse, gzip, json, pathlib, re, shutil, sqlite3, sys, tempfile, time, urllib.request
from collections import defaultdict

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import stop_spots  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
RELEASE_DB = "https://github.com/eunho3023/TagoHub/releases/download/data-latest/bus_stops.db.gz"
# 전국 노선 길 (pipeline/build_national_shapes.py 가 표준노드링크로 만들어 자료 새로고침 때 올림, 2026-12-01)
RELEASE_KR_SHAPES = "https://github.com/eunho3023/TagoHub/releases/download/data-latest/bus_route_shapes_kr.tsv.gz"
# 도로명주소 하나에 지번이 여러 개인 곳 (pipeline/build_address_lots.py, 행정안전부 자료, 2026-12-23)
RELEASE_LOTS = "https://github.com/eunho3023/TagoHub/releases/download/data-latest/address_lots.tsv.gz"
LOT_SHARDS = 2
BUCKETS = 1024
GG_BUCKETS = 64  # 경기 노선 정류장 조각 수 (busdata.js GG_BUCKETS 와 같게)
# 파일 하나가 25MB 를 넘으면 올라가지 않으므로 큰 DB 는 빼고, 나머지 자료 파일만
SKIP_FILES = {"bus_stops.db"}
MAX_FILE = 25 * 1024 * 1024


# TAGO 도시코드 앞 두 자리 → 시도 (시도별 자료 점검, 서버 /w/coverage · 웹 설정 "시도별 자료")
SIDO = {"11": "서울", "21": "부산", "22": "대구", "23": "인천", "24": "광주", "25": "대전", "26": "울산", "12": "세종",
        "31": "경기", "32": "강원", "33": "충북", "34": "충남", "35": "전북", "36": "전남", "37": "경북", "38": "경남", "39": "제주"}


def sido_of(city, alias=None) -> str:
    """도시코드(교통안전공단 TS… 이면 대응표로 TAGO 코드) → 시도 이름, 모르면 """""
    c = str((alias or {}).get(city, city) or "")
    return SIDO.get(c[:2], "") if c[:2].isdigit() else ""


def sido_summary(db, tables, gone, shape_ids) -> dict:
    """시도마다 {stops: 보이는 정류장, routes: 노선, seq: 정류장 순서 있는 노선, times: 첫차·막차(또는 요일 시간표) 있는 노선,
    shape: 실제 도로 경로 있는 노선, realtime: 실시간 위치 받는 노선, gbis: 경기 버스정보 노선(정류장 순서는 서버가 실시간으로)}"""
    alias = dict(db.execute("SELECT code, tago FROM city_alias")) if "city_alias" in tables else {}
    out = {n: {"stops": 0, "routes": 0, "seq": 0, "times": 0, "shape": 0, "realtime": 0, "gbis": 0} for n in SIDO.values()}
    for sid, city in db.execute("SELECT id, city FROM stops"):
        n = sido_of(city, alias)
        if n and sid not in gone:
            out[n]["stops"] += 1
    seq = {r for r, c in db.execute("SELECT route_id, count(*) FROM route_stops GROUP BY route_id") if c >= 2}
    timed = set()
    if "route_info" in tables:
        timed |= {r for r, f, l in db.execute("SELECT id, first, last FROM route_info") if f or l}
    if "route_schedule" in tables:
        timed |= {r for (r,) in db.execute("SELECT DISTINCT id FROM route_schedule")}
    for rid, city, rt in db.execute("SELECT id, city, realtime FROM routes"):
        n = sido_of(city, alias)
        if not n:
            continue
        o = out[n]
        o["routes"] += 1
        o["seq"] += rid in seq
        o["times"] += rid in timed
        o["shape"] += rid in shape_ids
        o["realtime"] += bool(rt)
    if "gbis_routes" in tables:
        for (rid,) in db.execute("SELECT id FROM gbis_routes"):
            out["경기"]["gbis"] += 1
            out["경기"]["shape"] += rid in shape_ids
    return out


def bucket(route_id: str) -> int:
    h = 0x811C9DC5
    for b in route_id.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h % BUCKETS


def tile(lat: float, lng: float) -> str:
    return f"{int(lat * 10 // 1)}_{int(lng * 10 // 1)}"


def words(name: str):
    out = set()
    for w in name.replace(".", " ").replace("(", " ").replace(")", " ").split():
        out.add(w[0])
    return out


CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"


def cho_index(ch: str):
    """한글 글자의 초성 번호 (0~18), 초성 낱자(ㄱ)면 그 번호, 아니면 None"""
    if ch in CHO:
        return CHO.index(ch)
    n = ord(ch) - 0xAC00
    return n // 588 if 0 <= n < 11172 else None


def cho_keys(name: str):
    """초성 검색 파일 이름들: 낱말 앞 두 글자의 초성 ("강남역" → "0_2"). 웹 busdata.js choFile 과 같음"""
    out = set()
    for w in name.replace(".", " ").replace("(", " ").replace(")", " ").split():
        if len(w) >= 2:
            a, b = cho_index(w[0]), cho_index(w[1])
            if a is not None and b is not None:
                out.add(f"{a}_{b}")
    return out


def dump(path: pathlib.Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


RELEASE_TRIES = (0, 10, 30, 60)   # 받기 시도 사이 쉬는 초


def fetch_release_db(tmp: pathlib.Path, opener=None, sleep=time.sleep, tries=RELEASE_TRIES):
    """
    최신 DB(Release data-latest, 약 30MB) 받기. 못 받으면 쉬었다가 다시 (모두 네 번), 그래도 못 받으면 None.
    예전엔 한 번(120초) 실패하면 앱 안 옛 DB(2026-10-24)로 웹 자료를 만들어 배포해서, 웹 정류장·노선·첫차막차가 10월로 돌아갔음 (2026-11-25)
    """
    opener = opener or (lambda req: urllib.request.urlopen(req, timeout=300))
    last = None
    for k, wait in enumerate(tries):
        if wait:
            sleep(wait)
        try:
            req = urllib.request.Request(RELEASE_DB, headers={"User-Agent": "TagoHub-build"})
            with opener(req) as r:
                gz = r.read()
            db = tmp / "bus_stops.db"
            db.write_bytes(gzip.decompress(gz))
            return db
        except Exception as e:
            last = e
            print(f"최신 DB 받기 {k + 1}/{len(tries)}번째 실패: {e}", flush=True)
    print(f"최신 DB 를 받지 못했어요: {last}", flush=True)
    return None


def fetch_release_kr_shapes(tmp: pathlib.Path, opener=None) -> dict:
    """전국 노선 길 TSV(Release data-latest) → {앱 노선 id: [(위도, 경도)...]}. 못 받으면 {} (그 노선은 서버가 지역 공식 모양이나 정류장 직선으로)"""
    opener = opener or (lambda req: urllib.request.urlopen(req, timeout=300))
    try:
        req = urllib.request.Request(RELEASE_KR_SHAPES, headers={"User-Agent": "TagoHub-build"})
        with opener(req) as r:
            gz = r.read()
        path = tmp / "bus_route_shapes_kr.tsv"
        path.write_bytes(gzip.decompress(gz))
        got = seoul_shapes(path, prefix="")
        print(f"전국 노선 길: {len(got)}개", flush=True)
        return got
    except Exception as e:
        print(f"전국 노선 길을 받지 못했어요 (서버가 도로 길로 만듦): {e}", flush=True)
        return {}


def write_lots(gz: bytes, out: pathlib.Path) -> int:
    """지번 목록 → out/lots/<시군구 5자리>_<도로명번호 나머지>.tsv ("도로명번호 7자리 \\t 건물번호 \\t 지번들", 서버 pubgeo.js lotsAt 이 읽음) → 파일 수"""
    parts = defaultdict(list)
    for ln in gzip.decompress(gz).decode("utf-8").splitlines():
        road, rest = ln.split("\t", 1)
        if len(road) == 12 and road.isdigit():
            parts[f"{road[:5]}_{int(road[5:]) % LOT_SHARDS}"].append(road[5:] + "\t" + rest)
    d = out / "lots"
    if d.exists():
        shutil.rmtree(d)
    d.mkdir(parents=True)
    for k, rows in parts.items():
        (d / f"{k}.tsv").write_text("\n" + "\n".join(rows) + "\n", encoding="utf-8", newline="\n")
    return len(parts)


def fetch_release_lots(out: pathlib.Path, opener=None) -> int:
    """지번 목록을 받아 나눠 넣음. 못 받으면 0 (주소에 지번 하나만 보임)"""
    opener = opener or (lambda req: urllib.request.urlopen(req, timeout=300))
    try:
        with opener(urllib.request.Request(RELEASE_LOTS, headers={"User-Agent": "TagoHub-build"})) as r:
            n = write_lots(r.read(), out)
        print(f"도로명주소 지번 목록: 파일 {n}개", flush=True)
        return n
    except Exception as e:
        print(f"도로명주소 지번 목록을 받지 못했어요: {e}", flush=True)
        return 0


def encode_polyline(pts, precision: int = 5) -> str:
    """[(위도, 경도)...] → Google polyline 문자열"""
    f = 10 ** precision
    out, pla, pln = [], 0, 0
    for la, ln in pts:
        ila, iln = round(la * f), round(ln * f)
        for d in (ila - pla, iln - pln):
            v = ~(d << 1) if d < 0 else d << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        pla, pln = ila, iln
    return "".join(out)


def clean_no(no):
    """화면에 보일 노선 번호: 포항 TAGO "206(기본)" → "206", "206(기본-자명경유)" → "206(자명경유)" (build_data.clean_no 와 같음,
    이미 만든 DB 에 남은 것도 웹 자료에서 바로 떼려고)"""
    return str(no or "").replace("(기본)", "").replace("(기본-", "(").strip()


def no_key(no):
    """정류장 번호 검색 조각 이름: 숫자 번호의 앞 세 자리 ("23288" → "232"). 세 자리가 안 되거나 숫자가 아니면 None"""
    s = re.sub(r"\s", "", str(no or ""))
    return s[:3] if len(s) >= 3 and s.isdigit() and s.strip("0") else None   # "00000" 같은 빈 번호는 뺌


def seoul_shapes(path: pathlib.Path, prefix: str = "SEB") -> dict:
    """서울 노선 모양 TSV (노선ID \\t 첫 점 \\t 1e-5도 변화량들, 앱 RouteShapes.parse 와 같음) → {SEB+노선ID: [(위도, 경도)...]}.
    인천(bus_route_shapes_ic.tsv)은 노선ID 자리에 앱 id(ICB…)가 그대로라 prefix=""
    """
    out = {}
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        c = line.split("\t")
        if len(c) < 3:
            continue
        try:
            la, ln = (round(float(x) * 1e5) for x in c[1].split(","))
            d = [int(x) for x in c[2].split(",") if x.strip()]
        except ValueError:
            continue
        pts = [(la / 1e5, ln / 1e5)]
        for i in range(0, len(d) - 1, 2):
            la += d[i]
            ln += d[i + 1]
            pts.append((la / 1e5, ln / 1e5))
        if len(pts) >= 2:
            out[prefix + c[0]] = pts
    return out


def build(db_path: pathlib.Path, out: pathlib.Path, assets: pathlib.Path = ASSETS, kr_shapes: dict = None) -> dict:
    if out.exists():
        shutil.rmtree(out)
    db = sqlite3.connect(db_path)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    stop_routes = defaultdict(list)
    for rid, sid in db.execute("SELECT DISTINCT route_id, stop_id FROM route_stops WHERE stop_id IS NOT NULL"):
        stop_routes[sid].append(rid)

    tiles, names, chos, nos = defaultdict(list), defaultdict(list), defaultdict(list), defaultdict(list)
    stops = db.execute("SELECT id, name, lat, lng, no, city FROM stops").fetchall()
    # 정류장 정리 (노선 없는 정류장·한 점으로 묶기): DB 에 표가 있으면 그것, 없으면(옛 DB) 여기서 계산
    if {"stop_hidden", "stop_spot"} <= tables:
        gone = {r[0] for r in db.execute("SELECT id FROM stop_hidden")}
        spot = dict(db.execute("SELECT id, spot FROM stop_spot").fetchall())
    else:
        gone, spot = stop_spots.compute(db)
    hidden = 0
    for sid, name, lat, lng, no, city in stops:
        if sid in gone:
            hidden += 1
            continue
        row = [sid, name, round(lat, 6), round(lng, 6), no, city, sorted(stop_routes.get(sid, [])), spot.get(sid)]
        tiles[tile(lat, lng)].append(row)
        # 검색도 지도와 같게: 숨긴 정류장만 빼고 (예전 closed() 는 노선 자료가 덜 찬 경기 정류장까지 뺐음)
        for ch in words(name):
            names[f"{ord(ch):x}"].append(row)
        # 초성 검색 ("ㄱㄴㅇ" → 강남역, 2026-12-02): 낱말 앞 두 글자 초성마다
        for k in cho_keys(name):
            chos[k].append(row)
        # 정류장 번호 검색 (사용자 요청 2026-12-07): 번호 앞 세 자리마다
        key = no_key(no)
        if key:
            nos[key].append(row)
    for k, rows in tiles.items():
        dump(out / "tiles" / f"{k}.json", rows)
    for k, rows in names.items():
        dump(out / "names" / f"{k}.json", rows)
    for k, rows in nos.items():
        dump(out / "nos" / f"{k}.json", rows)
    for k, rows in chos.items():
        dump(out / "names" / "cho" / f"{k}.json", rows)

    info = {}
    if "route_info" in tables:
        for rid, first, last, iv, sat, sun in db.execute("SELECT id, first, last, interval, int_sat, int_sun FROM route_info"):
            info[rid] = [first, last, iv, sat, sun]
    stops_of = defaultdict(list)
    for rid, seq, sid, name, lat, lng, ud in db.execute(
            "SELECT rs.route_id, rs.seq, rs.stop_id, COALESCE(NULLIF(rs.name, ''), s.name, ''), COALESCE(rs.lat, s.lat), COALESCE(rs.lng, s.lng), rs.updown "
            "FROM route_stops rs LEFT JOIN stops s ON s.id = rs.stop_id ORDER BY rs.route_id, rs.seq"):
        stops_of[rid].append([seq, sid, name, lat and round(lat, 6), lng and round(lng, 6), ud])
    groups, by_no = defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for rid, no, start, end, city, region, rtype, rt in db.execute(
            "SELECT id, no, start_name, end_name, city, region, rtype, realtime FROM routes"):
        no = clean_no(no)
        groups[bucket(rid)][rid] = {"no": no, "start": start, "end": end, "city": city, "region": region, "rtype": rtype,
                                    "realtime": rt, "info": info.get(rid), "stops": stops_of.get(rid, [])}
        by_no[city][no].append(rid)
    # 서버가 전국 노선을 돌아가며 버스 위치를 물어 운행 기록을 모을 목록: 여러 지역이 고루 섞이게 노선 id 묶음 순서로 (2026-12-17)
    sweep = sorted(([rid, r["city"]] for g in groups.values() for rid, r in g.items()
                    if r["realtime"] == "tago" and str(r["city"] or "").isdigit() and len(r["stops"]) >= 2),
                   key=lambda x: (bucket(x[0]), x[0]))
    sums = defaultdict(dict)
    for b, g in groups.items():
        dump(out / "routes" / f"{b}.json", g)
        # 정류장을 누르자마자 보여 줄 노선 요약 (정류장 목록 없이 작게): [번호, 기점, 종점, 종류, 첫차, 막차, 배차, 토, 일]
        sums[b].update({rid: [r["no"], r["start"], r["end"], r["rtype"], *(r["info"] or [None] * 5)] for rid, r in g.items()})
    # 경기 노선(GBIS)은 routes 표가 아니라 gbis_routes 표에 번호·기점·종점만 있음 → 요약에만 넣음 (노선 화면의 정류장 목록은 웹이 서버에 물음).
    # 예전엔 빠져서 경기 노선 5,549개는 정류장 검색에 번호가 안 나왔음 (2026-11-23)
    if "gbis_routes" in tables:
        for rid, no, start, end in db.execute("SELECT id, no, start_name, end_name FROM gbis_routes"):
            b = bucket(rid)
            if no and rid not in sums[b]:
                sums[b][rid] = [no, start, end, None, None, None, None, None, None]
                # 노선 번호 검색에도 (시군을 몰라 "GG" 아래에)
                by_no["GG"][clean_no(no)].append(rid)
        # 정류장 목록은 완주율에서만 읽게 따로 (노선 화면은 서버의 지금 목록을 씀). routes 조각에 넣으면 모든 노선 화면이 무거워짐 (2027-01-01)
        gg = defaultdict(dict)
        for rid, no, start, end in db.execute("SELECT id, no, start_name, end_name FROM gbis_routes WHERE id LIKE 'GGB%' ORDER BY id"):
            if no and len(stops_of.get(rid, [])) >= 2:
                gg[bucket(rid) % GG_BUCKETS][rid] = [clean_no(no), start, end, [[s[0], s[1], s[2], s[3] and round(s[3], 5), s[4] and round(s[4], 5), s[5]] for s in stops_of[rid]]]
        for b, g in gg.items():
            dump(out / "ggroutes" / f"{b}.json", g)
    for b, g in sums.items():
        dump(out / "routesum" / f"{b}.json", g)
    # 노선 실제 경로 (앱과 같은 자료): 경기 GBIS 경로이력(gbis_shapes) + 서울 TBIS 경유노드(assets/bus_route_shapes.tsv)
    # + 인천 BIS 링크·표준노드링크 도로 모양(assets/bus_route_shapes_ic.tsv, pipeline/build_incheon_shapes.py, 2026-12-01)
    # + 대구 버스 도로·표준노드링크(assets/bus_route_shapes_dg.tsv, pipeline/build_daegu_shapes.py)
    # shapes/{0~1023}.json : {노선 id: polyline(정밀도 5)}. 웹 노선 지도가 OSRM 추정 대신 이것을 먼저 씀
    shapes = defaultdict(dict)
    if "gbis_shapes" in tables:
        for rid, poly in db.execute("SELECT id, poly FROM gbis_shapes"):
            if poly:
                shapes[bucket(rid)][rid] = poly
    for rid, pts in seoul_shapes(assets / "bus_route_shapes.tsv").items():
        shapes[bucket(rid)][rid] = encode_polyline(pts)
    # bus_route_shapes_fix.tsv: 위 자료로 못 그리거나 잘못 그려지던 노선을 표준노드링크·도로중심선으로 따로 이은 길
    # (2026-12-17: 대구 156, 인천 901-1·901-2, 철원 13, 서울 501). 마지막에 읽어 앞의 것을 덮어씀
    for name in ("bus_route_shapes_ic.tsv", "bus_route_shapes_dg.tsv", "bus_route_shapes_fix.tsv"):   # 인천·대구·고친 것 (앱 id 그대로)
        for rid, pts in seoul_shapes(assets / name, prefix="").items():
            shapes[bucket(rid)][rid] = encode_polyline(pts)
    # + 그 밖의 전국 노선: 표준노드링크로 정류장 사이를 이은 길 (위 공식·지역 자료가 있는 노선은 그대로)
    for rid, pts in (kr_shapes or {}).items():
        shapes[bucket(rid)].setdefault(rid, encode_polyline(pts))
    for b, g in shapes.items():
        dump(out / "shapes" / f"{b}.json", g)
    sido = sido_summary(db, tables, gone, {rid for g in shapes.values() for rid in g})
    cities = {c: n for c, n in db.execute("SELECT code, name FROM cities")}
    # 교통안전공단 정류장(TS… 시군) → TAGO 도시코드 대응표 (앱 StopDb.tagoCity 와 같음)
    alias = {c: t for c, t in db.execute("SELECT code, tago FROM city_alias")} if "city_alias" in tables else {}
    # 첫 화면이 바로 받는 작은 파일(이름·대응표)과 노선 번호 찾기용 큰 파일을 나눔
    dump(out / "cities.json", {"names": cities, "alias": alias})
    dump(out / "routes_by_no.json", by_no)
    dump(out / "sweep.json", sweep)

    copied = 0
    if assets.exists():
        for f in sorted(assets.iterdir()):
            if f.is_file() and f.name not in SKIP_FILES and f.stat().st_size <= MAX_FILE:
                (out / "files").mkdir(parents=True, exist_ok=True)
                shutil.copyfile(f, out / "files" / f.name)
                copied += 1
    # 고속도로 소통 선 모양 (이웃 검지기 사이를 고속도로 위로, pipeline/ex_flow_paths.py): 웹 '고속도로 소통' 레이어
    if (assets / "road_links.bin").exists() and (assets / "ex_vds.json").exists():
        import ex_flow_paths
        (out / "files").mkdir(parents=True, exist_ok=True)
        dump(out / "files" / "ex_flow_paths.json", ex_flow_paths.build(assets / "road_links.bin", assets / "ex_vds.json", encode_polyline))
        copied += 1
    meta = dict(db.execute("SELECT k, v FROM meta").fetchall()) if "meta" in tables else {}
    version = meta.get("version")
    fresh = fresh_files(db, tables, out, assets, version) if copied else []
    if fresh:
        print("매주 새로 만든 파일로 바꿈: " + ", ".join(sorted(fresh)), flush=True)
    try:
        changes = json.loads(meta.get("route_changes") or "{}")
    except ValueError:
        changes = {}
    db.close()
    manifest = {"built": int(time.time()), "dbVersion": version, "tiles": len(tiles), "names": len(names), "hiddenStops": hidden,
                "spots": len(set(spot.values())),
                "routeBuckets": len(groups), "files": copied, "buckets": BUCKETS,
                # 지난주 DB 와 견준 지역별 노선 바뀜 (build_data.route_changes) → 서버 /w/health
                "routeChanges": changes,
                # 시도별 정류장·노선·시간표·경로 수 (sido_summary) → 서버 /w/coverage
                "sido": sido}
    dump(out / "manifest.json", manifest)
    total = sum(1 for _ in out.rglob("*") if _.is_file())
    if total > 19000:
        raise SystemExit(f"파일이 {total}개라 무료 요금제 한도(2만 개)에 가까워요")
    return manifest


def asset_time(f: pathlib.Path):
    """앱 자료 파일이 저장소에서 마지막으로 바뀐 때 "202612281530" (DB 판 번호와 같은 UTC, 모르면 None)"""
    import datetime, subprocess
    try:
        t = subprocess.run(["git", "log", "-1", "--format=%ct", "--", str(f)], cwd=ROOT, capture_output=True, text=True, timeout=30).stdout.strip()
        return datetime.datetime.fromtimestamp(int(t), datetime.timezone.utc).strftime("%Y%m%d%H%M") if t else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def fresh_files(db, tables, out: pathlib.Path, assets: pathlib.Path, version, when=asset_time) -> list:
    """매주 새로 만들어 DB 에 함께 넣는 파일(build_data.FILES: 배·지하철 시간표 등)이 저장소 것보다 새것이면 그것으로.
    앱은 DB 의 것을 쓰는데 웹만 저장소의 옛 파일을 쓰고 있었음 (2026-12-30). 개통일에 맞춰 고친 파일(openings.py)은 켜져 있는 동안 저장소 것 그대로"""
    if "files" not in tables or not version:
        return []
    import build_data
    import openings
    held = set(openings.FILES) if any(openings.flags().values()) else set()
    parts = defaultdict(list)
    for name, body in db.execute("SELECT name, body FROM files ORDER BY name, part"):
        parts[name].append(body)
    done = []
    for name, body in parts.items():
        f = assets / name
        t = when(f) if f.exists() else None
        if name in held or name in build_data.REPO_FILES or not t or t >= str(version):
            continue
        text = "".join(body)
        if name == "subway_schedule.tsv":
            from build_subway_schedule import keep_lost
            lines, kept = keep_lost(text.splitlines(), f.read_text(encoding="utf-8").splitlines())
            text = "\n".join(lines) + "\n"
            if kept:
                print(f"새 지하철 시간표에서 사라진 역 {len(kept)}곳은 저장소 것 그대로")
        (out / "files" / name).write_text(text, encoding="utf-8", newline="")
        done.append(name)
    return done


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--db")
    ap.add_argument("--out", default=str(ROOT / "server/tago-proxy/public/data"))
    ap.add_argument("--kr-shapes", help="전국 노선 길 TSV (없으면 Release data-latest 에서 받음)")
    ap.add_argument("--allow-app-db", action="store_true", help="최신 DB 를 못 받으면 앱 안 옛 DB 로라도 만듦 (배포에는 쓰지 말 것)")
    a = ap.parse_args(argv)
    with tempfile.TemporaryDirectory() as tmp:
        db = pathlib.Path(a.db) if a.db else fetch_release_db(pathlib.Path(tmp))
        if db is None:
            if not a.allow_app_db:
                print("웹 자료를 만들지 않았어요: 옛 DB 로 만들면 웹 정류장·노선이 예전으로 돌아가요. 잠시 뒤 다시 실행해 주세요.", flush=True)
                return 2
            db = ASSETS / "bus_stops.db"
        kr = seoul_shapes(pathlib.Path(a.kr_shapes), prefix="") if a.kr_shapes else fetch_release_kr_shapes(pathlib.Path(tmp))
        m = build(db, pathlib.Path(a.out), kr_shapes=kr)
        fetch_release_lots(pathlib.Path(a.out))
    print(f"웹 자료 만듦: 칸 {m['tiles']}개, 이름 {m['names']}개, 노선 묶음 {m['routeBuckets']}개, 자료 파일 {m['files']}개 → {a.out}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
