"""행정안전부 공중화장실정보(공공데이터포털 15155058)를 모두 받아 <폴더>에 쪽마다 저장. 좌표는 없음

  python pipeline/fetch_toilets.py <폴더>
하루 500번(한 번에 100줄)까지라 5만 3천여 줄은 이틀에 나눠 받음: 다시 돌리면 받은 쪽은 건너뛰고 이어서 받음.
다 받으면 <폴더>/all.json 을 만들고 0, 아직이면 3 으로 끝남.
인증키: 환경 변수 TAGO_SERVICE_KEY 나 local.properties
"""
import json
import os
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "https://apis.data.go.kr/1741000/public_restroom_info_v2/info_v2"
ROWS = 100


def main():
    out = pathlib.Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    k = os.environ.get("TAGO_SERVICE_KEY") or re.search(r"^TAGO_SERVICE_KEY=(\S+)", (ROOT / "local.properties").read_text(encoding="utf-8"), re.M)[1]
    k = k if "%" in k else urllib.parse.quote(k, safe="")

    def page(n):
        """받은 쪽 (줄 목록, 전체 수). 하루 한도면 None"""
        for t in range(3):
            try:
                with urllib.request.urlopen(f"{URL}?serviceKey={k}&returnType=json&pageNo={n}&numOfRows={ROWS}", timeout=60) as r:
                    b = json.loads(r.read().decode("utf-8"))["response"]["body"]
                x = (b.get("items") or {}).get("item") or []
                return (x if isinstance(x, list) else [x]), int(b["totalCount"])
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    return None
            except Exception as e:  # 인증키가 주소에 있어서 종류만 남김
                print(f"{n}쪽 {type(e).__name__}")
            time.sleep(2 * (t + 1))
        return None

    total, n = 0, 1
    while not total or n <= -(-total // ROWS):
        f = out / f"{n:04d}.json"
        if f.exists():
            total = json.loads(f.read_text(encoding="utf-8"))["total"]
        else:
            got = page(n)
            if not got:
                print(f"{n - 1}쪽까지 받음 (전체 {-(-total // ROWS) if total else '?'}쪽). 오늘 한도가 찼거나 기관이 답하지 않아요. 내일 다시 돌리면 이어서 받아요")
                sys.exit(3)
            total = got[1]
            f.write_text(json.dumps({"total": total, "rows": got[0]}, ensure_ascii=False), encoding="utf-8")
        n += 1
    rows = [r for i in range(1, n) for r in json.loads((out / f"{i:04d}.json").read_text(encoding="utf-8"))["rows"]]
    (out / "all.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    print(f"공중화장실 {len(rows)} / {total}")


if __name__ == "__main__":
    main()
