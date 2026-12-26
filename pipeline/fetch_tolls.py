"""한국도로공사 영업소간 통행요금(data.ex.co.kr 0620) 받기 → <폴더>/<출발 영업소>.json. 이어받기 됨 (한 시간쯤)

  python pipeline/fetch_tolls.py <폴더>          그다음  node pipeline/build_tolls.mjs <폴더>

인증키는 환경 변수 EX_API_KEY 나 local.properties. 한 쪽에 99줄까지만 줘서 출발 영업소별로 나눠 받음.
실제 영업소끼리는 오갈 때 요금이 같아서(2026-12-27 확인) 자기보다 뒤 번호로 가는 것만, 민자 경계의 가상 영업소(600번대~)는 모두 받음.
"""
import json
import os
import pathlib
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "https://data.ex.co.kr/openapi/toll/bhoinstIntoTollList?"
KEEP = ("dprtrTolofCd", "dprtrTolofNm", "arrvTolofCd", "arrvTolofNm", "hoinstCd", "hoinstNm", "nrmlKnd1Amt", "nrmlKnd6Amt",
        "crgw2SumDstne", "crgw4SumDstne", "crgw6SumDstne", "pathCnt")
ROWS = 99


def key():
    if os.environ.get("EX_API_KEY"):
        return os.environ["EX_API_KEY"]
    m = re.search(r"^\s*EX_API_KEY\s*=\s*(\S+)", (ROOT / "local.properties").read_text(encoding="utf-8"), re.M)
    return m[1]


def ask(k, **q):
    """한 쪽 → (줄들, 전체 줄 수). 세 번까지"""
    err = ""
    for n in range(3):
        try:
            u = URL + urllib.parse.urlencode({"key": k, "type": "json", "numOfRows": ROWS, **q})
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "TagoHub-pipeline"}), timeout=60) as r:
                d = json.loads(r.read().decode("utf-8", "replace"))
            if d.get("code") != "SUCCESS":
                raise ValueError(str(d.get("message"))[:80])
            return next((v for v in d.values() if isinstance(v, list)), []), int(d["count"])
        except Exception as e:  # 인증키가 주소에 있어서 오류 글에서 지움
            err = repr(e).replace(k, "***")
            time.sleep(3 * (n + 1))
    raise RuntimeError(err[:150])


def departures(get, code, half):
    """출발 영업소 하나의 줄. get(쪽) → (줄들, 전체). 도착 번호 차례로 오므로 half 면 뒤쪽부터 자기 번호가 나올 때까지만"""
    rows, total = get(1)
    for p in range((total + ROWS - 1) // ROWS, 1, -1):
        part = get(p)[0]
        rows += part
        if half and part and part[0]["arrvTolofCd"].strip() < code:
            return rows
    if len(rows) < total:
        raise RuntimeError(f"{len(rows)}/{total}")
    return rows


def main():
    out = pathlib.Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    k = key()
    real = {g["unitCode"].strip() for g in json.loads((ROOT / "app/src/main/assets/ex_places.json").read_text(encoding="utf-8"))["ex_toll"]}
    seen = set()
    for q, side in (({"dprtrTolofCd": "101"}, "arrvTolofCd"), ({"arrvTolofCd": "101"}, "dprtrTolofCd")):
        p, total = 1, 1
        while (p - 1) * ROWS < total:
            rows, total = ask(k, pageNo=p, **q)
            seen |= {r[side].strip() for r in rows}
            p += 1
    codes = sorted(real | {c for c in seen if c >= "600" or "421" <= c <= "431"})
    bad = []

    def one(c):
        f = out / f"{c}.json"
        if f.exists() or len(bad) > 20:
            return
        try:
            rows = departures(lambda p: ask(k, dprtrTolofCd=c, pageNo=p), c, c in real)
        except Exception as e:
            bad.append(c)
            print(c, e, flush=True)
            return
        t = f.with_suffix(".tmp")
        t.write_text(json.dumps([[(r.get(x) or "").strip() for x in KEEP] for r in rows], ensure_ascii=False), encoding="utf-8")
        t.replace(f)

    with ThreadPoolExecutor(5) as ex:
        for i, _ in enumerate(ex.map(one, codes), 1):
            if i % 50 == 0:
                print(f"{i}/{len(codes)}", flush=True)
    print(f"영업소 {len(codes)}, 못 받음 {len(bad)}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
