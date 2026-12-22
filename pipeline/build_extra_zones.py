"""보행자우선도로·버스전용차로를 앱의 안전 지점 목록(assets/safety_zones.csv)에 합친다.

    python pipeline/build_extra_zones.py  [CSV·XLS 가 있는 폴더]        # 기본: ~/Downloads

읽는 파일
  행안부_보행자우선도로 지정 현황_*.csv  (주소·도로 이름만 있음) → 브이월드(국토교통부) 주소·장소 검색으로 좌표를 구해 ped 종류로
        - 좌표 검색 결과는 pipeline/cache/vworld 에 저장해 두고 다음에 다시 쓴다. 필요: local.properties 의 VWORLD_KEY
        - 길 이름만 있으면 그 길에 있는 건물 중 가운데 것의 자리로 한다. 못 찾은 곳은 뺀다.
  전국버스전용차로정보표준데이터-*.xls (시점 좌표가 있음) → buslane 종류로. 필요: pip install xlrd

여러 번 돌려도 같은 결과.
"""
import concurrent.futures
import csv
import re
import sys
from pathlib import Path

import vworld

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app/src/main/assets/safety_zones.csv"
OWN = {"ped", "buslane"}
# 시도별 대략의 범위 (위도 아래·위, 경도 왼·오른). 검색이 엉뚱한 지역을 찾았을 때 거르는 용도
SIDO_BOX = {
    "서울": (37.40, 37.72, 126.76, 127.19), "부산": (34.88, 35.40, 128.75, 129.32), "대구": (35.60, 36.05, 128.35, 128.80),
    "인천": (36.9, 37.85, 124.5, 126.8), "대전": (36.18, 36.50, 127.20, 127.55), "울산": (35.30, 35.75, 128.95, 129.50),
    "경기": (36.85, 38.35, 126.3, 127.9), "강원": (37.0, 38.7, 127.0, 129.4), "충북": (36.0, 37.3, 127.2, 128.7),
    "충남": (35.9, 37.2, 125.9, 127.7), "전북": (35.2, 36.2, 126.3, 127.9), "전남": (33.8, 35.5, 125.0, 127.9),
    "경북": (35.4, 37.6, 128.0, 131.0), "경남": (34.6, 35.9, 127.5, 129.5), "제주": (33.1, 33.6, 126.1, 127.0),
}


def inside_sido(sido: str, lat: float, lng: float) -> bool:
    key = "전남" if sido.startswith("전남") else sido
    b = SIDO_BOX.get(key)
    return b is None or (b[0] <= lat <= b[1] and b[2] <= lng <= b[3])


def clean(s: str) -> str:
    return " ".join(str(s).replace(",", " ").split())


def locate(sido: str, sigungu: str, where: str):
    """'서울', '종로구', '인사동4길' → (위도, 경도) 또는 None. 도로명 주소 → 그 길에 있는 장소들의 가운데"""
    road = re.sub(r"\(.*?\)|[~∼].*|하단|인근|일대|주변|보행자우선도로", "", where)
    road = re.sub(rf"^\s*({sigungu}|{sido}\S*)\s+", "", road.split(",")[0]).strip()
    road = re.sub(r"\s+(?=\d+(번|가|나|다)?\S*길)", "", road)            # '시흥대로 63길' → '시흥대로63길'
    ok = lambda lat, lng, addr: sigungu.split()[-1] in addr and inside_sido(sido, lat, lng)
    m = re.match(r"(\S*\d*(?:대로|로|길))(\s*\d+(-\d+)?)?", road)
    if m and m.group(2) or not m:                                     # 건물 번호까지 있거나 지번(역삼동 123)
        hit = vworld.coord(f"{sido} {sigungu} {road}")
        if hit and ok(*hit):
            return hit[:2]
    name = m.group(1) if m else road
    # 길 이름 뒤 괄호의 번지: '양천로(양천로691~…)', '죽현로(… 보정동 1363번지 일원)'
    inner = re.search(rf"\(.*?{re.escape(name)}\s*(\d+)(?!\d*[번가-힣]*길)", where) if m else None
    lot = re.search(r"\(.*?(\S+[동리]\s*\d+(-\d+)?)번지", where)
    for hint in ([f"{name} {inner.group(1)}"] if inner else []) + ([lot.group(1)] if lot else []):
        hit = vworld.coord(f"{sido} {sigungu} {hint}")
        if hit and ok(*hit):
            return hit[:2]
    on = [(p["lat"], p["lng"]) for p in vworld.places(f"{sigungu} {name}", 100) if ok(p["lat"], p["lng"], p["addr"]) and re.search(rf"(^|\s){re.escape(name)}(\s|$)", p["addr"])]
    if on:
        mid = sorted(on)[len(on) // 2]
        return mid
    for no in range(1, 41):  # 장소가 없으면 건물 번호를 차례로
        hit = vworld.coord(f"{sido} {sigungu} {name} {no}", ("road",)) if m else None
        if hit and ok(*hit):
            return hit[:2]
    return None


def pedestrian(folder: Path):
    files = sorted(folder.glob("*보행자우선도로*.csv"))
    if not files:
        return []
    out = []
    with open(files[-1], encoding="cp949", newline="") as f:
        rows = list(csv.reader(f))[1:]
    rows = [r for r in rows if len(r) >= 5]
    with concurrent.futures.ThreadPoolExecutor(3) as ex:
        hits = list(ex.map(lambda r: locate(r[1], r[2], r[4] or r[3]), rows))
    for r, hit in zip(rows, hits):
        if hit:
            out.append(("ped", hit[0], hit[1], clean(r[3])[:40] or "보행자우선도로"))
    print(f"보행자우선도로: {len(out)}/{len(rows)} 곳 좌표 찾음")
    return out


def buslane(folder: Path):
    import xlrd
    files = sorted(folder.glob("*버스전용차로*.xls"))
    if not files:
        return []
    sh = xlrd.open_workbook(files[-1]).sheet_by_index(0)
    head = [str(c).strip() for c in sh.row_values(1)]
    out = []
    for i in range(2, sh.nrows):
        r = dict(zip(head, sh.row_values(i)))
        try:
            lat, lng = float(r["버스전용차로기점위도"]), float(r["버스전용차로기점경도"])
        except (KeyError, ValueError):
            continue
        if not (33.0 <= lat <= 39.5 and 124.0 <= lng <= 132.0):
            continue
        road = clean(r.get("도로노선명", "")) or clean(r.get("버스전용차로기점명", ""))
        out.append(("buslane", lat, lng, road[:40] or "버스전용차로"))
    print(f"버스전용차로: {len(out)}곳")
    return out


def main():
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "Downloads"
    kept = [l for l in OUT.read_text(encoding="utf-8").splitlines() if l.split(",", 1)[0] not in OWN]
    seen, rows = set(), []
    for code, lat, lng, name in pedestrian(folder) + buslane(folder):
        k = (code, round(lat, 4), round(lng, 4))
        if k in seen:
            continue
        seen.add(k)
        rows.append(f"{code},{lat:.5f},{lng:.5f},,{name}")
    OUT.write_text("\n".join(kept + rows) + "\n", encoding="utf-8")
    print("새로", len(rows), "줄")


if __name__ == "__main__":
    main()
