"""양산선(노포~북정) 역별 시각표를 국가철도공단(KRIC) 도시철도 역별 시각표에서 받아 static_times/yangsan_20261231.tsv 로.

  python pipeline/yangsan_times.py      openings.py 가 읽음. 키: local.properties 의 KRIC_SUBWAY_KEY

줄 모양은 subway_schedule.tsv 의 T 줄과 같음. D = 북정행(열차 번호 짝수), U = 노포행(홀수).
토요일(dayCd 7)은 KRIC 가 주지 않아 넣지 않음 (화면이 "토요일·휴일" 하나로 묶음). 종점 도착 시각은 몇 시간씩 틀린 칸이 있어 앞 역 출발 + 걸리는 시간으로 씀
"""
import json
import pathlib
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from build_subway_schedule import line  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "pipeline/static_times/yangsan_20261231.tsv"
NAMES = {"101": "노포", "107": "북정"}
END = {"D": ("107", "106", 100), "U": ("101", "102", 266)}     # 종점, 앞 역, 앞 역 출발부터 종점까지 초


def fetch(key, stn, day):
    q = urllib.parse.urlencode({"serviceKey": key, "format": "json", "railOprIsttCd": "YS", "lnCd": "Y1", "stinCd": stn, "dayCd": day}, safe="$%")
    with urllib.request.urlopen("https://openapi.kric.go.kr/openapi/trainUseInfo/subwayTimetable?" + q, timeout=30) as r:
        return json.load(r).get("body") or []


def sec(t):
    return int(t[:2]) * 3600 + int(t[2:4]) * 60 + int(t[4:])


def rows(get):
    """get(역, 요일) → KRIC 줄들. → T 줄들"""
    out = []
    for stn in map(str, range(101, 108)):
        for kday, day in (("8", "01"), ("9", "03")):
            for ud in "UD":
                end, before, run = END[ud]
                src = get(before if stn == end else stn, kday)
                t = sorted(sec(r["dptTm"]) + (run if stn == end else 0) for r in src if r["dptTm"] and (int(r["trnNo"]) % 2 == 0) == (ud == "D"))
                if not t:
                    raise SystemExit(f"시각표가 비었음: {stn} {kday} {ud}")
                out.append(line("MTRYSY1" + stn, day, ud, [(s // 60, ("MTRYSY1" + end, NAMES[end]), stn == end) for s in t]))
    return out


def main():
    key = next(l.split("=", 1)[1].strip() for l in (ROOT / "local.properties").read_text(encoding="utf-8").splitlines() if l.startswith("KRIC_SUBWAY_KEY="))
    got = {}

    def get(stn, day):
        if (stn, day) not in got:
            got[stn, day] = fetch(key, stn, day)
        return got[stn, day]
    lines = rows(get)
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(len(lines), "줄 →", OUT.name)


if __name__ == "__main__":
    main()
