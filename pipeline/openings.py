"""2026년 12월 말에 열거나 옮기는 곳 네 가지를 스위치(openings.json)로 켬. 실제로 연 것을 확인한 날 켜고 배포.

  python pipeline/openings.py             지금 상태
  python pipeline/openings.py on yangsan  켜고 자료에 적용 (여러 번 해도 같은 결과)
  python pipeline/openings.py apply       켠 것만 자료에 다시 적용 (국토부 자료를 새로 받아 덮인 뒤)

적용되는 곳
- app/src/main/assets 의 역·역 코드·지하철 시간표·터미널 파일 (이 PC 의 server/tago-proxy/public/data/files 에도)
- server/tago-proxy/site/subway_new.json  웹 역 찾기·시간표 안내 (site/js/subwaynew.js)
- server/tago-proxy/src/moved.js          장소 검색에서 옮긴 터미널 자리
- 길찾기 노선망은 build_transit.py write 가 이 파일의 transit() 을 부름 (deploy.ps1 이 배포할 때마다)
끄는 명령은 없음: 잘못 켰으면 그 커밋을 되돌림 (git revert).

자료: 부산교통공사 보도자료 2026-12-24(역 차례·25분·첫차·배차·2호선 연장·역 이름), 역 자리는 OpenStreetMap 역 건물(ODbL),
북울산: 코레일 누리집의 공식 동해선 시간표에 2026-12-31부터 북울산~부전으로 올라와 있음(2026-12-28 확인, 켜면 그 시각을 씀. 켜기 전에 그날 실제 운행을 확인).
해운대구 발표 2026-11-24(중동 1758), 김해시 발표 2026-12-21. 양산선: 역 번호는 국토교통부 역 목록(2026-12-31 확인), 역별 시각표는 국가철도공단(yangsan_times.py). 2호선 양산~양산중앙 시간만 아래에 어림이라고 적음
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
FLAGS = ROOT / "pipeline/openings.json"
ASSETS = ROOT / "app/src/main/assets"
PUBLIC = ROOT / "server/tago-proxy/public/data/files"
DONGHAE = ROOT / "pipeline/static_times/donghae_20261231.tsv"
YANGSAN_T = ROOT / "pipeline/static_times/yangsan_20261231.tsv"
SITE = ROOT / "server/tago-proxy/site/subway_new.json"
MOVED = ROOT / "server/tago-proxy/src/moved.js"

NOPO, YANGSAN, JUNGANG = "RS_ACC1_S-2-0134", "RS_ACC1_S-2-0243", "RS_ACC1_S-2-0244"
TAEHWA, BUKULSAN = "RS_ACC1_S-2-8023", "RS_ACC1_S-2-8024"
OLD_YANGSAN = "양산(시청.동원과학기술대학교)"
# 양산선 역: (철도공단 역 코드, 국토교통부 번호는 앞에 MTRYSY1, 이름, 위도, 경도, 길찾기 역 번호). 노포·양산중앙은 개찰구를 안 나가고 갈아타므로 1·2호선 역과 같은 번호
LINE_YS = [("101", "노포", 35.284687, 129.094967, NOPO), ("102", "사송", 35.30349, 129.07881, "RS_YS_102"),
           ("103", "내송", 35.31543, 129.06579, "RS_YS_103"), ("104", "양산시청", 35.33503, 129.03559, "RS_YS_104"),
           ("105", "양산중앙", 35.34388, 129.03284, JUNGANG), ("106", "신기", 35.35333, 129.03807, "RS_YS_106"),
           ("107", "북정", 35.36146, 129.04117, "RS_YS_107")]
# 앞 역 출발부터 다음 역 출발까지 초 (마지막은 도착). 하루 내내 같음
YS_GAPS = {"N": [377, 224, 463, 201, 158, 100], "S": [162, 207, 177, 430, 200, 266]}
YS_HEAD = 820                      # 낮 13분 40초 (출퇴근 때는 7분). 시각표 조각을 못 받았을 때 씀
YS_FIRST = {"N": 5 * 3600 + 15 * 60 + 50, "S": 5 * 3600 + 16 * 60 + 10}   # 노포발, 북정발
YS_LAST = {"N": 23 * 3600 + 19 * 60 + 21, "S": 23 * 3600 + 19 * 60 + 41}
JUNGANG_S, BUKULSAN_S = 120, 510   # 양산→양산중앙 어림, 태화강→북울산은 코레일 시간표 (8~9분)
HAEUNDAE = (35.167056, 129.170359)  # 중동 1758
JANGYU = (35.200353, 128.818844)    # 무계동 42
JANGYU_AT = 7 * 3600 + 35 * 60

YS_NOTE = "2026년 12월 31일 개통. 첫차는 노포 05:15, 북정 05:16이고 막차는 두 역 모두 23:19예요."
JA_NOTE = "2026년 12월 31일 2호선이 여기까지 늘어났어요. 이 역의 시간표는 공공 자료가 나오면 보여 드려요."
BU_NOTE = "동해선 광역전철이 여기까지 늘어났어요. 이 역의 시간표는 공공 자료가 나오면 보여 드려요."


def flags():
    return {k: v["on"] for k, v in json.loads(FLAGS.read_text(encoding="utf-8")).items()}


# ── 표 파일 ──
def edit(path, fn):
    """줄 목록을 고쳐 씀 (줄 끝 모양은 그대로). 바뀌었으면 True"""
    raw = path.read_bytes().decode("utf-8")
    nl = "\r\n" if "\r\n" in raw else "\n"
    old = raw.replace("\r\n", "\n").rstrip("\n").split("\n")
    new = fn(list(old))
    if new == old:
        return False
    path.write_bytes((nl.join(new) + nl).encode("utf-8"))
    return True


def upsert(lines, row, same, after=None):
    """same(칸들) 인 줄을 row 로 바꾸고, 없으면 after(칸들) 인 마지막 줄 뒤(없으면 끝)에 넣음"""
    cells = [l.split("\t") for l in lines]
    text = "\t".join(row)
    for i, c in enumerate(cells):
        if same(c):
            lines[i] = text
            return
    at = max((i for i, c in enumerate(cells) if after and after(c)), default=len(lines) - 1)
    lines.insert(at + 1, text)


def stations(lines, on):
    def put(code, name, line, lat, lng, op, after=None):
        upsert(lines, [code, name, line, f"{lat:.6f}", f"{lng:.6f}", op],
               lambda c: len(c) > 5 and (c[0], c[2], c[5]) == (code, line, op),
               lambda c: len(c) > 5 and (c[0], c[2], c[5]) == (after, line, op))
    if on["yangsan"]:
        put("243", "양산", "2호선", 35.338728, 129.026391, "부산교통공사")
        put("244", "양산중앙", "2호선", 35.343880, 129.032840, "부산교통공사", "243")
        for code, name, lat, lng, _ in LINE_YS:
            put(code, name, "양산선", lat, lng, "우진메트로양산")
    if on["bukulsan"]:
        put("K133", "북울산", "동해선", 35.614817, 129.371957, "코레일", "K132")
    return lines


def kric(lines, on):
    def put(op, opname, lc, line, code, name, after=None):
        upsert(lines, [op, opname, lc, line, code, name], lambda c: len(c) > 5 and (c[0], c[2], c[4]) == (op, lc, code),
               lambda c: len(c) > 5 and (c[0], c[2], c[4]) == (op, lc, after))
    if on["yangsan"]:
        put("BS", "부산교통공사", "2", "2호선", "243", "양산")
        put("BS", "부산교통공사", "2", "2호선", "244", "양산중앙", "243")
        for code, name, *_ in LINE_YS:
            put("YS", "우진메트로양산", "Y1", "양산선", code, name)
    if on["bukulsan"]:
        put("KR", "한국철도공사", "K6", "동해", "K133", "북울산", "K132")
    return lines


def new_stations(on):
    """국토부 역 목록에 아직 없는 역 [id, 이름, 노선]"""
    out = []
    if on["yangsan"]:
        out += [["MTRBS20244", "양산중앙", "2호선"]] + [["MTRYSY1" + c, n, "양산"] for c, n, *_ in LINE_YS]
    if on["bukulsan"]:
        out += [["MTRKRK6K133", "북울산", "동해"]]
    return out


def donghae(lines):
    """동해선 광역전철 시간표(T 줄)를 코레일 공식 시간표(2026-12-31부터, korail_official.py 가 만듦)로. 국토교통부가 북울산역 시간표를 주면 손대지 않음"""
    if any(l.startswith("T\tMTRKRK6K133\t") for l in lines):
        return lines
    new = DONGHAE.read_text(encoding="utf-8").splitlines()
    ids = {l.split("\t")[1] for l in new}
    return [l for l in lines if not (l.startswith("T\t") and l.split("\t")[1] in ids)] + new


def yangsan(lines):
    """양산선 역별 시각표 (철도공단). 국토교통부가 시각표를 주면 손대지 않음"""
    if any(l.startswith("T\tMTRYSY1") for l in lines):
        return lines
    return lines + YANGSAN_T.read_text(encoding="utf-8").splitlines()


def extra_times(lines, on):
    if on["yangsan"]:
        lines = yangsan(lines)
    return donghae(lines) if on["bukulsan"] else lines


def official(lines, on):
    """웹은 이 파일을 국토교통부보다 먼저 봄 (site/js/subwayofficial.js)"""
    return extra_times(lines, on)


def schedule(lines, on):
    if on["yangsan"]:
        out, has244 = [], any(l.startswith("T\tMTRBS20244\t") for l in lines)
        for l in lines:
            c = l.split("\t")
            if c[0] == "S" and c[1] == "MTRBS20243":
                c[2] = "양산"
            elif c[0] == "T" and "MTRBS20243~" in l and not has244:
                # 양산행 → 양산중앙행. 국토부가 새 시간표를 주면(양산중앙 줄이 생기면) 손대지 않음
                if c[1] == "MTRBS20243":
                    c[5] = c[5].lower()       # 종착(대문자)이던 양산역에서 이제 떠남
                c[4] = "|".join("MTRBS20244~양산중앙" if e.startswith("MTRBS20243~") else e for e in c[4].split("|"))
            out.append("\t".join(c))
        lines = out
    for sid, name, line in new_stations(on):
        if not any(l.split("\t")[:2] == ["S", sid] for l in lines):
            at = max((i for i, l in enumerate(lines) if l.startswith("S\t")), default=-1)
            lines.insert(at + 1, "\t".join(["S", sid, name, line, ""]))
    return extra_times(lines, on)


def terminals(lines, on):
    if on["haeundae"]:
        for i, l in enumerate(lines):
            c = l.split("\t")
            if c[0] in ("NAI4808801", "NAI4809501"):
                lines[i] = "\t".join(c[:3] + [f"{HAEUNDAE[0]:.6f}", f"{HAEUNDAE[1]:.6f}"])
    return lines


FILES = {"subway_stations.tsv": stations, "kric_subway_station_codes.tsv": kric, "subway_schedule.tsv": schedule,
         "subway_official.tsv": official, "coach_terminals.tsv": terminals}


def site(on):
    """웹 subway_new.json: 국토부에 없는 역, 바뀐 역 이름, 바뀐 행선지, 안내 글"""
    out = {"stations": [{"id": i, "name": n, "line": l} for i, n, l in new_stations(on)], "names": {}, "ends": [], "notes": {}}
    if on["yangsan"]:
        out["names"]["MTRBS20243"] = "양산"
        out["ends"].append({"op": "MTRBS2", "from": OLD_YANGSAN, "to": "양산중앙", "at": "MTRBS20243"})
        out["notes"].update({"MTRYSY1" + c: YS_NOTE for c, *_ in LINE_YS})
        out["notes"]["MTRBS20244"] = JA_NOTE
    if on["bukulsan"]:
        out["notes"]["MTRKRK6K133"] = BU_NOTE
    return out


def moved(on):
    """장소 검색(브이월드)이 아직 옛 자리로 주는 곳"""
    if not on["haeundae"]:
        return []
    return [{"name": "^해운대시외버스(터미널|정류소)$", "near": [35.1650, 129.1606], "m": 300,
             "to": {"address": "부산광역시 해운대구 중동 1758 (중동역 2번 출구, 매표소 하모니마브러스 1층)", "lat": HAEUNDAE[0], "lng": HAEUNDAE[1]}}]


def apply(on=None):
    on = on or flags()
    changed = []
    for name, fn in FILES.items():
        for folder in (ASSETS, PUBLIC):
            f = folder / name
            if f.exists() and edit(f, lambda lines: fn(lines, on)):
                changed.append(str(f.relative_to(ROOT)))
    js = json.dumps(site(on), ensure_ascii=False, indent=1) + "\n"
    ms = ("// pipeline/openings.py 가 씀 (손으로 고치지 말 것): 장소 검색이 아직 옛 자리로 주는, 옮긴 곳\n"
          "export const MOVED = " + json.dumps(moved(on), ensure_ascii=False, indent=2) + ";\n")
    for f, text in ((SITE, js), (MOVED, ms)):
        if not f.exists() or f.read_text(encoding="utf-8") != text:
            f.write_text(text, encoding="utf-8", newline="\n")
            changed.append(str(f.relative_to(ROOT)))
    return changed


# ── 길찾기 노선망 (build_transit.write) ──
def extend(p, end, new, gap):
    """end 로 끝나는 묶음은 new 까지, end 에서 떠나는 묶음은 new 부터"""
    if p["stops"][-1] == end:
        return {**p, "stops": list(p["stops"]) + [new], "off": list(p["off"]) + [p["off"][-1] + gap]}
    if p["stops"][0] == end:
        return {**p, "stops": [new] + list(p["stops"]), "off": [0] + [o + gap for o in p["off"]],
                "first": p["first"] - gap, "last": p["last"] - gap}
    return p


def yangsan_patterns():
    ids = [i for *_, i in LINE_YS]
    out = []
    for way, name in (("N", "북정행"), ("S", "노포행")):
        ss = ids if way == "N" else ids[::-1]
        off = [0]
        for g in YS_GAPS[way]:
            off.append(off[-1] + g)
        out.append({"route": "RR_ACC1_YANGSAN_" + way, "line": "RAIL:양산선", "info": ("양산선", f"양산선<{name}>", 1), "stops": ss, "off": off,
                    "n": 95, "head": YS_HEAD, "first": YS_FIRST[way], "last": YS_LAST[way]})
    return out


def transit(ps, st, on=None):
    """(묶음, 정류장) → 켠 것을 넣은 (묶음, 정류장). 받은 것은 고치지 않음"""
    on = on or flags()
    ps, st = list(ps), dict(st)
    if on["haeundae"]:
        for k, (name, _, _) in list(st.items()):
            if k.startswith("BS_ACC3_") and name == "해운대[부산]":
                st[k] = (name, *HAEUNDAE)
    if on["jangyu"]:
        old = {k for k, v in st.items() if k.startswith("BS_ACC3_") and v[0].startswith("장유(장유농협)")}
        new = "BS_ACC3_JANGYU"
        st[new] = ("장유여객터미널[김해]", *JANGYU)
        # 터미널에서는 해운대행 하루 한 번만 떠나고 돌아오는 버스는 없음 (뉴스경남 2026-12-29). 터미널 07:35 → 장유농협 07:40.
        # 한 시간마다 다니는 것으로 적힌 GTFS 묶음은 그대로 두고, 터미널에서 떠나는 한 편만 따로 넣음
        go = next((p for p in ps if p["info"] and p["info"][0] == "장유-해운대" and p["stops"][0] in old), None)
        if go:
            ps.append({**extend(go, go["stops"][0], new, 300), "route": go["route"] + "_JANGYU", "n": 1, "head": 0, "first": JANGYU_AT, "last": JANGYU_AT})
    if on["yangsan"]:
        st[JUNGANG] = ("양산중앙", 35.34388, 129.03284)
        ps = [extend(p, YANGSAN, JUNGANG, JUNGANG_S) if p["route"].startswith("RR_") else p for p in ps]
        for _, name, la, lo, i in LINE_YS:
            st.setdefault(i, (name, la, lo))
        ps += yangsan_patterns()
    if on["bukulsan"]:
        st[BUKULSAN] = ("북울산", 35.614817, 129.371957)
        ps = [extend(p, TAEHWA, BUKULSAN, BUKULSAN_S) if p["route"].startswith("RR_") else p for p in ps]
    return ps, st


def rail(rd, ps, on=None):
    """지하철 시간표 {"seqs", "deps"} 의 양산(태화강)발·행 열차를 새 종점까지. ps 는 늘리기 전 묶음(바로 앞 역에서 걸리는 시간)"""
    on = on or flags()
    seqs, deps = list(rd["seqs"]), {k: list(v) for k, v in rd["deps"].items()}
    for ok, end, new, gap in ((on["yangsan"], YANGSAN, JUNGANG, JUNGANG_S), (on["bukulsan"], TAEHWA, BUKULSAN, BUKULSAN_S)):
        if not ok:
            continue
        run = {}
        for p in ps:
            for i in range(1, len(p["stops"])):
                if p["stops"][i] == end:
                    run.setdefault(p["stops"][i - 1], p["off"][i] - p["off"][i - 1])
        for k, s in enumerate(seqs):
            if s[-1] == end:
                before = s[-2]
                deps.setdefault(end, []).extend((m + round(run.get(before, 120) / 60), k) for m, q in rd["deps"].get(before, []) if q == k)
                seqs[k] = tuple(s) + (new,)
            elif s[0] == end:
                deps.setdefault(new, []).extend((m - round(gap / 60), k) for m, q in rd["deps"].get(end, []) if q == k)
                seqs[k] = (new,) + tuple(s)
    if on["yangsan"]:
        # 양산선 열차 출발 (요일마다 같음). 도중에 떠나는 열차도 종점까지 같은 차례라 두 줄이면 됨
        ids = {"MTRYSY1" + c: i for c, *_, i in LINE_YS}
        way = {"D": len(seqs), "U": len(seqs) + 1}
        seqs += [tuple(ids.values()), tuple(ids.values())[::-1]]
        for l in YANGSAN_T.read_text(encoding="utf-8").splitlines():
            c = l.split("\t")
            if c[2] == "01":
                deps.setdefault(ids[c[1]], []).extend((int(e[:-1], 36), way[c[3]]) for e in c[5].split() if e[-1].islower())
    return {"seqs": seqs, "deps": deps}


def main(argv):
    if argv[:1] == ["on"]:
        j = json.loads(FLAGS.read_text(encoding="utf-8"))
        for k in argv[1:]:
            j[k]["on"] = True
        FLAGS.write_text("{\n" + ",\n".join(f" {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in j.items()) + "\n}\n", encoding="utf-8", newline="\n")
    if argv:
        print("바뀐 파일:", *(apply() or ["없음"]), sep="\n  ")
    for k, v in json.loads(FLAGS.read_text(encoding="utf-8")).items():
        print("켬" if v["on"] else "끔", v["date"], k, v["what"])


if __name__ == "__main__":
    main(sys.argv[1:])
