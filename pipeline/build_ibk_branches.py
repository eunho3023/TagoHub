"""
기업은행 영업점 → 웹 지도 편의시설 층 (server/tago-proxy/site/amenity/ibk/all.json, index.json)

자료: 공공데이터포털 '기업은행_영업점 정보조회'(B190021/branchinfo, 이용허락범위 제한 없음).
API 는 영업점 이름 검색(brcode, 이름에 글자가 들어간 지점)과 지점 상세(details, 주소·전화)뿐이고 좌표·전체 목록이 없음
→ 정류장 이름에 자주 나오는 글자로 검색해 지점을 모으고, 도로명주소를 브이월드(국토교통부) 주소 → 좌표로 바꿈.
받은 응답은 pipeline/cache/ibk 에 30일 저장 (다시 돌려도 새로 묻지 않음). 키는 local.properties 의 TAGO_SERVICE_KEY·VWORLD_KEY.

    py pipeline/build_ibk_branches.py            # 만들기
    py pipeline/build_ibk_branches.py --syllables 400
"""
import argparse, collections, hashlib, json, pathlib, re, sqlite3, time, urllib.parse, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
CACHE = HERE / "cache" / "ibk"
OUT = ROOT / "server/tago-proxy/site/amenity/ibk"
BRCODE = "https://apis.data.go.kr/B190021/branchinfo/brcode"
DETAILS = "https://apis.data.go.kr/B190021/branchinfo/details"
VWORLD = "https://api.vworld.kr/req/address"
DAY = 86400
# 지점이 아닌 곳 (본점 부서·지역본부·병무청 발급소 같은 출장 창구)
NOT_BRANCH = re.compile(r"(본부|발급소|사업부|센터$|^본점.+부$|부$)")
KEEP = re.compile(r"(환전센터|금융센터|WM센터|기업금융센터)")


def prop(name):
    for line in (ROOT / "local.properties").read_text(encoding="utf-8").splitlines():
        if line.strip().startswith(name + "="):
            return line.split("=", 1)[1].strip()
    return ""


def fetch(url, cache_name, max_age=30 * DAY):
    f = CACHE / cache_name
    if f.exists() and time.time() - f.stat().st_mtime < max_age:
        return f.read_text(encoding="utf-8")
    for attempt in range(3):
        try:
            text = urllib.request.urlopen(url, timeout=30).read().decode("utf-8", "replace")
            f.parent.mkdir(parents=True, exist_ok=True)
            if text.strip().startswith("{"):
                f.write_text(text, encoding="utf-8")
            time.sleep(0.05)
            return text
        except Exception:
            time.sleep(2 * (attempt + 1))
    return ""


def syllables(n):
    """정류장 이름에 자주 나오는 한글 글자 n 개 (지점 이름은 대개 동네·역·건물 이름)"""
    db = sqlite3.connect(ROOT / "app/src/main/assets/bus_stops.db")
    c = collections.Counter()
    for (name,) in db.execute("SELECT name FROM stops"):
        c.update(ch for ch in set(name or "") if "가" <= ch <= "힣")
    db.close()
    return [ch for ch, _ in c.most_common(n)]


def is_branch(name):
    return bool(KEEP.search(name)) or not NOT_BRANCH.search(name)


def coord(address, key):
    if not address or not key:
        return None
    for kind in ("road", "parcel"):
        q = urllib.parse.urlencode({"service": "address", "request": "getcoord", "version": "2.0", "crs": "epsg:4326", "type": kind,
                                    "format": "json", "address": address, "key": key})
        text = fetch(f"{VWORLD}?{q}", f"geo_{kind}_{hashlib.md5(address.encode()).hexdigest()[:16]}.json", 180 * DAY)
        try:
            p = json.loads(text)["response"]["result"]["point"]
            return round(float(p["y"]), 6), round(float(p["x"]), 6)
        except (ValueError, KeyError, TypeError):
            continue
    return None


# 실제 창구가 아닌 것 (본점 부서·전산·해외 사무소): 이름 또는 같은 자리에 4곳 넘게 몰린 곳 (본점 을지로 79 에 46곳, 2026-12-02)
VIRTUAL = re.compile(r"(시스템|서비스|뱅킹|서버|사무소|분행|코너|추진단|전담반|TFT|팀|그룹|책임자|제휴영업점|스포츠단|가변점포|해외|유한공사)")


def tidy(rows):
    """[이름, 위도, 경도, 주소, 전화] 에서 창구가 아닌 것을 빼고, 같은 자리 일반 지점이 있으면 WM·기업금융센터는 뺌, 같은 이름은 하나"""
    at = collections.Counter((r[1], r[2]) for r in rows)
    keep = [r for r in rows if at[(r[1], r[2])] < 4 and not VIRTUAL.search(r[0])]
    plain = {(r[1], r[2]) for r in keep if not r[0].endswith("센터")}
    seen, out = set(), []
    for r in keep:
        if r[0].endswith("센터") and (r[1], r[2]) in plain:
            continue
        if r[0] in seen:
            continue
        seen.add(r[0])
        out.append(r)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--syllables", type=int, default=600)
    a = ap.parse_args()
    key = urllib.parse.quote(urllib.parse.unquote(prop("TAGO_SERVICE_KEY")), safe="")
    vkey = prop("VWORLD_KEY")
    branches = {}
    for ch in syllables(a.syllables):
        text = fetch(f"{BRCODE}?serviceKey={key}&krnBrm={urllib.parse.quote(ch)}", f"brcode_{ord(ch)}.json")
        try:
            rows = json.loads(text).get("trnList") or []
        except ValueError:
            rows = []
        for r in rows:
            if r.get("brcd") and r.get("krnBrm"):
                branches[r["brcd"]] = r["krnBrm"].strip()
    print(f"검색으로 모은 영업점 {len(branches)}곳", flush=True)
    out, skipped, nogeo = [], 0, 0
    for brcd, name in sorted(branches.items()):
        if not is_branch(name):
            skipped += 1
            continue
        try:
            d = json.loads(fetch(f"{DETAILS}?serviceKey={key}&brcd={brcd}", f"details_{brcd}.json"))
        except ValueError:
            continue
        addr = " ".join(x for x in [str(d.get("brncNwBscAdr") or "").strip(), str(d.get("brncNwDtlAdr") or "").strip()] if x)
        old = " ".join(str(d.get("brncGuBscAdr") or "").split())
        # 도로명 기본주소 → (번지가 상세주소에 따로 있으면) 붙여서 → 옛 지번 주소(첫 번지까지) 차례로 (2026-12-02: 1,148곳 중 실패 6곳)
        bsc = " ".join(str(d.get("brncNwBscAdr") or "").split())
        dtl = str(d.get("brncNwDtlAdr") or "").strip()
        jibun = re.match(r"\s*([\d-]+)", str(d.get("brncGuDtlAdr") or ""))
        tries = [bsc, f"{bsc} {dtl}" if re.fullmatch(r"\d+(-\d+)?", dtl) else "", f"{old} {jibun.group(1)}" if jibun else "", old]
        p = next((q for q in (coord(x, vkey) for x in tries if x) if q), None)
        if not p:
            nogeo += 1
            continue
        tel = "-".join(str(d.get(k) or "").strip() for k in ("brncTelLln", "brncTpnTon", "brncTpnSrn"))
        label = name if name.endswith(("지점", "출장소", "센터", "(출)")) else name + "지점"
        out.append([f"IBK기업은행 {label}", p[0], p[1], addr or old, tel if tel.count("-") == 2 and len(tel) > 4 else ""])
    out = tidy(out)
    out.sort(key=lambda r: r[0])
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "all.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "index.json").write_text(json.dumps({"ref": time.strftime("%Y-%m-%d"), "count": len(out), "tiles": ["all"]}, ensure_ascii=False), encoding="utf-8")
    print(f"기업은행 지점 {len(out)}곳 (지점 아닌 곳 {skipped}, 좌표 못 찾음 {nogeo}) → {OUT}", flush=True)


if __name__ == "__main__":
    main()
