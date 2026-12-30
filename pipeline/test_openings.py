"""openings: 12월 말에 여는 역·옮기는 터미널 스위치 (python pipeline/test_openings.py)"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import openings as o  # noqa: E402

OFF = {"jangyu": False, "haeundae": False, "yangsan": False, "bukulsan": False}
ALL = {k: True for k in OFF}


def rows(name):
    return (o.ASSETS / name).read_bytes().decode("utf-8").replace("\r\n", "\n").rstrip("\n").split("\n")


def pat(route, short, stops, off, first=20000, last=80000):
    return {"route": route, "line": route, "info": (short, "", 1), "stops": stops, "off": off, "n": 1, "head": 600, "first": first, "last": last}


def main():
    assert set(o.flags()) == set(OFF)
    # 표 파일: 두 번 해도 같고, 하나씩 켜도 다른 것은 안 건드림
    for name, fn in o.FILES.items():
        one = fn(rows(name), ALL)
        assert fn(list(one), ALL) == one, name
        if not any(o.flags().values()):
            assert fn(rows(name), OFF) == rows(name), name
            assert one != rows(name), name
    st = [l.split("\t") for l in o.stations(rows("subway_stations.tsv"), ALL)]
    assert [c[1] for c in st if c[2] == "양산선"] == ["노포", "사송", "내송", "양산시청", "양산중앙", "신기", "북정"]
    assert [c[1] for c in st if c[0] in ("243", "244") and c[5] == "부산교통공사"] == ["양산", "양산중앙"]
    assert all(len(c) == 6 for c in st if c[2] == "양산선")
    assert o.flags()["bukulsan"] or not any(c[1] == "북울산" for c in (l.split("\t") for l in o.stations(rows("subway_stations.tsv"), {**ALL, "bukulsan": False})) if c[2] == "동해선")
    sc = o.schedule(rows("subway_schedule.tsv"), ALL)
    t243 = [l.split("\t") for l in sc if l.startswith("T\tMTRBS20243\t") and "양산중앙" in l]
    assert t243 and all(c[5] == c[5].lower() for c in t243) and not any("동원과학기술대학교" in l for l in sc if l.startswith("T\tMTRBS2"))
    assert sum(l.startswith("S\tMTRYS") for l in sc) == 7
    ys = {(c[1], c[2], c[3]): c[5].split() for c in (l.split("\t") for l in sc if l.startswith("T\tMTRYSY1"))}
    assert len(ys) == 7 * 2 * 2 and ys["MTRYSY1101", "01", "D"][0] == "8ra" and all(e[-1] == "A" for e in ys["MTRYSY1107", "01", "D"])
    assert [l for l in o.official(rows("subway_official.tsv"), ALL) if l.startswith("T\tMTRYSY1")] == [l for l in sc if l.startswith("T\tMTRYSY1")]
    bu = [l.split("\t") for l in sc if l.startswith("T\tMTRKRK6K133\t")]
    assert {(c[2], c[3]) for c in bu} == {(d, w) for d in ("01", "02", "03") for w in "UD"} and all("북울산" in c[4] for c in bu if c[3] == "D")
    assert not any("MTRKRK6K132~태화강" in l for l in sc) and len({tuple(l.split("\t")[1:4]) for l in sc if l[0] == "T"}) == sum(l[0] == "T" for l in sc)
    tm = {c[0]: c for c in (l.split("\t") for l in o.terminals(rows("coach_terminals.tsv"), ALL))}
    assert tm["NAI4809501"][3:] == ["35.167056", "129.170359"] == tm["NAI4808801"][3:]

    # 길찾기 노선망
    S = {o.NOPO: ("노포", 35.2836, 129.0948), o.YANGSAN: ("양산", 35.33877, 129.02643), "A": ("남양산", 35.3254, 129.0194), o.TAEHWA: ("태화강", 35.5385, 129.3538),
         "BS_ACC3_H": ("해운대[부산]", 35.16517, 129.1606), "BS_ACC3_N": ("장유(장유농협)<시외>[김해]", 35.20006, 128.81515)}
    ps = [pat("RR_ACC1_2D", "부산2호선", [o.YANGSAN, "A"], [0, 135]), pat("RR_ACC1_2U", "부산2호선", ["A", o.YANGSAN], [0, 130]),
          pat("BR_X", "장유-해운대", ["BS_ACC3_N", "BS_ACC3_H"], [0, 3000]), pat("BR_Y", "해운대-장유", ["BS_ACC3_H", "BS_ACC3_N"], [0, 3000])]
    same, st0 = o.transit(ps, S, OFF)
    assert same == ps and st0 == S
    out, st = o.transit(ps, S, ALL)
    by = {p["route"]: p for p in out}
    assert by["RR_ACC1_2D"]["stops"][:2] == [o.JUNGANG, o.YANGSAN] and by["RR_ACC1_2D"]["off"] == [0, 120, 255] and by["RR_ACC1_2D"]["first"] == 19880
    assert by["RR_ACC1_2U"]["stops"][-1] == o.JUNGANG and by["RR_ACC1_2U"]["off"][-1] == 250
    n, s = by["RR_ACC1_YANGSAN_N"], by["RR_ACC1_YANGSAN_S"]
    assert len(n["stops"]) == 7 and n["stops"] == s["stops"][::-1] and n["stops"][0] == o.NOPO and o.JUNGANG in n["stops"]
    assert n["off"][-1] == 1523 and s["off"][-1] == 1442 and all(b > a for a, b in zip(n["off"], n["off"][1:])) and n["first"] == 18950
    assert st["BS_ACC3_H"][1:] == o.HAEUNDAE and S["BS_ACC3_H"][1] == 35.16517
    # 장유여객터미널: 07:35 해운대행 한 편만, 돌아오는 버스는 없음
    ja = by["BR_X_JANGYU"]
    assert ja["stops"][:2] == ["BS_ACC3_JANGYU", "BS_ACC3_N"] and ja["off"][:2] == [0, 300] and ja["first"] == ja["last"] == 27300 and ja["head"] == 0
    assert by["BR_X"] == ps[2] and by["BR_Y"] == ps[3]
    assert all(x in st for p in out for x in p["stops"])

    # 시간표: 양산행은 양산중앙까지, 양산발은 양산중앙부터
    rd = {"seqs": [("A", o.YANGSAN), (o.YANGSAN, "A")], "deps": {"A": [(600, 0)], o.YANGSAN: [(620, 1)]}}
    r = o.rail(rd, ps, ALL)
    assert r["seqs"][:2] == [("A", o.YANGSAN, o.JUNGANG), (o.JUNGANG, o.YANGSAN, "A")]
    assert (618, 1) in r["deps"][o.JUNGANG] and (602, 0) in r["deps"][o.YANGSAN] and rd["deps"][o.YANGSAN] == [(620, 1)]
    assert o.rail(rd, ps, OFF) == rd
    # 양산선: 노포 첫차 05:15 북정행, 북정 첫차 05:16 노포행, 막차 23:19. 양산중앙에는 2호선과 양산선 출발이 함께
    n, s = r["seqs"].index(tuple(p for *_, p in o.LINE_YS)), r["seqs"].index(tuple(p for *_, p in o.LINE_YS)[::-1])
    nopo, buk = sorted(r["deps"][o.NOPO]), sorted(r["deps"]["RS_YS_107"])
    assert (nopo[0], nopo[-1], buk[0], buk[-1]) == ((315, n), (1399, n), (316, s), (1399, s)) and {k for _, k in r["deps"][o.JUNGANG]} == {1, n, s}

    assert o.site(OFF) == {"stations": [], "names": {}, "ends": [], "notes": {}} and o.moved(OFF) == []
    assert len(o.site(ALL)["stations"]) == 9 and len(o.moved(ALL)) == 1
    print("ok")


if __name__ == "__main__":
    main()
