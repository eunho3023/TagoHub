"""브이월드(국토교통부) 장소·주소 검색 — 자료 만들기 스크립트가 같이 씀. 답은 pipeline/cache/vworld/ 에 저장해 다시 묻지 않음.
필요: local.properties 의 VWORLD_KEY (키는 출력·저장하지 않음)"""
import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / "cache" / "vworld"
API = "https://api.vworld.kr/req/"
_key = None


def prop(name: str) -> str:
    text = (ROOT / "local.properties").read_text(encoding="utf-8")
    m = re.search(r"^" + name + r"=(.*)$", text, re.M)
    if not m:
        raise SystemExit(f"local.properties 에 {name} 가 없습니다")
    return re.sub(r"\\(.)", r"\1", m.group(1).strip())  # 자바 properties 의 역슬래시 이스케이프 풀기


def ask(path: str, params: dict, tries=3):
    """답의 response. 찾은 것이 없으면(NOT_FOUND) 그 답 그대로, 연결·한도 오류면 예외 (저장하지 않음)"""
    global _key
    q = urllib.parse.urlencode(sorted(params.items()))
    f = CACHE / (hashlib.md5(f"{path}?{q}".encode()).hexdigest() + ".json")
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    _key = _key or prop("VWORLD_KEY")
    err = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(f"{API}{path}?{q}&{urllib.parse.urlencode({'key': _key})}", timeout=20) as r:
                got = json.loads(r.read().decode("utf-8"))["response"]
            if got.get("status") in ("OK", "NOT_FOUND"):
                CACHE.mkdir(parents=True, exist_ok=True)
                tmp = f.with_suffix(f".{threading.get_ident()}.tmp")   # 여러 작업이 같은 것을 동시에 저장해도 깨지지 않게
                tmp.write_text(json.dumps(got, ensure_ascii=False), encoding="utf-8")
                try:
                    os.replace(tmp, f)
                except PermissionError:      # 윈도: 다른 작업이 막 읽는 중 → 그쪽이 저장한 것이 있음
                    tmp.unlink(missing_ok=True)
                return got
            err = str((got.get("error") or {}).get("code"))
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, ConnectionError) as e:
            err = f"{type(e).__name__} {getattr(e, 'code', '')}"
        time.sleep(1 + 2 * i)
    raise RuntimeError(f"브이월드 답 없음: {err}")   # 주소를 넣으면 키가 보일 수 있어 뺌


def places(query: str, size=30, bbox=None):
    """장소 [{title, category, lat, lng, addr}]"""
    p = {"service": "search", "request": "search", "version": "2.0", "crs": "EPSG:4326", "format": "json", "errorformat": "json",
         "type": "place", "size": size, "page": 1, "query": query}
    if bbox:
        p["bbox"] = bbox
    out = []
    for i in (ask("search", p).get("result") or {}).get("items") or []:
        a = i.get("address") or {}
        out.append({"title": i["title"], "category": i.get("category") or "", "lat": float(i["point"]["y"]), "lng": float(i["point"]["x"]),
                    "addr": a.get("road") or a.get("parcel") or ""})
    return out


def same_road(address: str, refined: str) -> bool:
    """찾은 주소가 물은 길이 맞는지. 없는 번지를 물으면 비슷한 다른 길로 답함 (능동로10길 5 → 능동로40길 5-10)"""
    a = re.sub(r"(?<=로)\s+(?=\d+(번|가|나|다|라)*길)", "", address)            # '시흥대로 63길' → '시흥대로63길'
    m = re.search(r"([가-힣A-Za-z0-9·.]*(?:로|길))\s*(\d+)(?!\d*(?:번|가|나|다|라)*길)", a)
    return not m or re.search(rf"(^|\s){re.escape(m.group(1))}\s+{m.group(2)}(?!\d)", refined) is not None


def coord(address: str, kinds=("road", "parcel")):
    """주소 → (위도, 경도, 찾은 주소) 또는 None"""
    for kind in kinds:
        r = ask("address", {"service": "address", "request": "getcoord", "version": "2.0", "crs": "epsg:4326", "type": kind,
                            "format": "json", "errorformat": "json", "address": address})
        if r.get("status") == "OK":
            p = r["result"]["point"]
            text = (r.get("refined") or {}).get("text") or address
            if kind == "road" and not same_road(address, text):
                continue
            return float(p["y"]), float(p["x"]), text
    return None
