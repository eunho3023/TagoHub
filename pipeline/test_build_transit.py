"""build_transit.refresh: 옛 GTFS 노선망을 지금 노선표로 고치기 (python pipeline/test_build_transit.py)"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_transit as bt  # noqa: E402


def stop(i):
    return f"JUB{i:09d}"


ST = {"BS_TAGO_" + stop(i): (f"정류장{i}", 35.8 + i * 0.003, 127.1) for i in range(20)}


def pat(route, no, ids, head=600, kind=0):
    return {"route": route, "line": route, "info": (no, "가->나", kind), "stops": ["BS_TAGO_" + stop(i) for i in ids],
            "off": [k * 100 for k in range(len(ids))], "n": 5, "head": head, "first": 21600, "last": 79200}


def now(no, ids, info=("06:00", "22:00", None, None, None)):
    s = [[stop(i), f"정류장{i}", 35.8 + i * 0.003, 127.1] for i in ids]
    return {"no": no, "start": "가", "end": "나", "type": "일반", "info": list(info), "all": len(s), "stops": s}


def main():
    ps = [
        pat("BR_TAGO_JUB000000001", "541", range(0, 8)),           # 없어진 노선
        pat("BR_TAGO_JUB000000002", "102", range(0, 8)),           # 그대로
        pat("BR_TAGO_JUB000000003", "200", range(0, 8), 900),      # 정류장이 바뀜
        pat("BR_3503_77", "300(가나)", range(2, 8)),                # 번호 없는 옛 노선 = 지금 JUB…4
        pat("BR_3503_78", "301", range(2, 8)),                     # 번호 없는 노선, 지금 노선표에 없는 번호 → 그대로
        pat("BR_TAGO_GGB000000009", "7000", range(0, 5)),          # 지금 노선표에 없는 지역 → 그대로
        pat("BR_TAGO_JUB000000005", "시외", range(0, 5), kind=3),   # 고속·시외는 그대로
        pat("RR_ACC1_1", "1호선", range(0, 5)),
        pat("BR_TAGO_JUB000000007", "535", range(0, 8)),           # 번호만 바뀜
        pat("BR_TAGO_JUB000000008", "101", range(0, 8)),           # 괄호 설명만 붙음 → 그대로
    ]
    live = {"JUB000000002": now("102", range(0, 8)), "JUB000000003": now("200", range(0, 12)),
            "JUB000000004": now("300", range(1, 9), ("05:30", "00:30", 20, None, None)), "JUB000000006": now("9", [1]),
            "JUB000000007": now("530", range(0, 8)), "JUB000000008": now("101[덕곡방면]", range(0, 8))}
    out, st, cates, n = bt.refresh(ps, ST, live, {"BR_TAGO_JUB000000002": "3503_1"})
    by = {p["route"]: p for p in out}
    assert set(by) == {"BR_TAGO_JUB000000002", "BR_TAGO_JUB000000003", "BR_TAGO_JUB000000004", "BR_3503_78", "BR_TAGO_GGB000000009",
                       "BR_TAGO_JUB000000005", "RR_ACC1_1", "BR_TAGO_JUB000000007", "BR_TAGO_JUB000000008"}, sorted(by)
    moved, new = by["BR_TAGO_JUB000000003"], by["BR_TAGO_JUB000000004"]
    assert len(moved["stops"]) == 12 and moved["head"] == 900                      # 배차는 GTFS 것을 이어 씀
    assert moved["off"][7] == 700                                                  # 아는 구간은 GTFS 시간
    d = moved["off"][8] - moved["off"][7]
    assert 60 <= d <= 120, d                                                       # 모르는 구간은 거리로 (333m)
    assert new["head"] == 1200 and new["first"] == 19800 and new["last"] == 86400 + 1800   # 자정 넘는 막차
    assert cates["BR_TAGO_JUB000000004"] == "3503_1"                               # 요금 분류는 같은 지역 것
    assert n["뺀 노선"] == 1 and len(ps) == 10 and "BR_TAGO_JUB000000004" not in ST
    assert by["BR_TAGO_JUB000000007"]["info"][0] == "530" and by["BR_TAGO_JUB000000008"]["info"][0] == "101"
    assert n["번호가 바뀐 노선"] == 1 and ps[8]["info"][0] == "535"
    assert bt.display_name(("101[덕곡방면(상행)]",), bt.KIND_BUS) == "101"
    # 자리가 틀린 정류장: 번호를 물려받아 자리가 다른 것, 혼자 튀는 것은 빼고 GTFS 자리는 그대로
    bad = [[stop(1), "딴곳", 36.2, 127.1], [stop(2), "정류장2", 35.806, 127.1], [stop(90), "튐", 36.3, 127.1], [stop(3), "정류장3", 35.809, 127.1]]
    assert [s[0] for s in bt.tidy_stops(bad, ST)] == [stop(2), stop(3)]
    # 운행 시각: 지금 노선표로, 믿기 어려운 값은 GTFS 그대로
    p = pat("BR_TAGO_JUB000000002", "102", range(0, 8))
    assert bt.service(["06:30", "21:00", 20, 30, 35], p)[0] == {"first": 23400, "last": 75600, "head": 1200, "week": [1800, 2100]}
    assert bt.service(["06:30", "00:10", None, None, None], p) == ({"first": 23400, "last": 87000}, True)
    assert bt.service(["00:00", "23:00", None], p) == ({}, False) and bt.service([None, None, 700], p) == ({}, False)
    assert bt.service(["08:40", "08:40", 8], p) == ({}, False)                      # GTFS 는 여러 번 다님
    assert bt.service(["08:40", "08:40", 8], {**p, "n": 1, "first": 31000, "last": 31000, "head": 0})[0] == {"first": 31200, "last": 31200}
    # 걸리는 시간 보정: 시내버스는 거리 어림과 섞고, 고속버스는 공식 시간에 맞추고, 창원·지하철은 그대로
    assert bt.bus_gap(33, 468) == round(1.05 * (0.6 * (18 + 468 / 5) + 0.4 * 33)) and bt.bus_gap(-5, 0) == 11
    assert bt.bus_gap(600, 2000) == 600 and bt.bus_gap(0, 900) == 1                  # 먼 구간은 GTFS 그대로
    near = [("가", 35.8, 127.1), ("(가상)나", 35.801, 127.1), ("다", 35.803, 127.1)]
    assert bt.bus_off([0, 20, 60], near) == [0, round(bt.bus_gap(60, 333) / 3), bt.bus_gap(60, 333)]      # 지나는 지점에 멈춤을 더하지 않음
    S2 = {"BS_ACC3_1": ("가", 35.8, 127.1), "BS_ACC3_2": ("나", 36.5, 127.0), "BS_ACC3_3": ("다", 37.5, 127.0)}
    coach = {"route": "BR_ACC3_9", "info": ("가-다<고속>", "", 3), "stops": list(S2), "off": [0, 5000, 10000]}
    city, keep, rail = pat("BR_TAGO_JUB000000002", "102", range(0, 3)), pat("BR_TAGO_CWB000000002", "102", range(0, 3)), pat("RR_ACC1_1", "1", range(0, 3))
    if bt.kind_of(coach["route"], coach["info"]) == bt.KIND_EXPRESS:
        fixed, cnt = bt.ride_times([coach, city, keep, rail], {**ST, **S2}, {("BS_ACC3_1", "BS_ACC3_3"): 9000})
        assert fixed[0]["off"] == [0, 4500, 9000] and coach["off"][-1] == 10000
        assert fixed[1]["off"][0] == 0 and fixed[1]["off"][1] == bt.bus_gap(city["off"][1] - city["off"][0], bt.metres(ST[city["stops"][0]][1:], ST[city["stops"][1]][1:]))
        assert fixed[2] is keep and fixed[3] is rail and cnt == {"시내버스 시간 보정": 1, "고속버스 공식 시간": 1}
        assert bt.once_legs("ABCABD") == [1, 2, 4] and bt.once_legs("ABAB") == [1] and bt.once_legs("ABCABC") == [2]
        # 중간(둘째 정류장)에서 떠나는 차가 첫차·막차: 그 정류장의 시각은 시간을 늘려도 그대로
        mid = {"off": [0, 100, 200, 300], "first": 900, "last": 9900, "ends": ([0, 1, 2], [2000, 900, 900], [8000, 9900, 9900])}
        got = bt.with_off(mid, [0, 400, 800, 1200])
        assert got["first"] + 400 == 1000 and got["last"] + 400 == 10000
        assert bt.with_off({**mid, "first": 1500, "last": 9000}, [0, 400, 800, 1200])["last"] == 9000      # 노선표 시각은 그대로
        assert bt.ride_times([coach], S2, {("BS_ACC3_1", "BS_ACC3_3"): 90000})[0][0] is coach        # 두 배 넘게 다르면 안 씀
        slow = {**coach, "info": ("가-다", "", 3)}
        assert bt.ride_times([slow], S2, {("BS_ACC3_1", "BS_ACC3_3"): 9000})[0][0] is slow                 # 시외버스는 그대로
    else:
        raise AssertionError("고속버스 종류")
    import os, tempfile
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "g.tsv")
        assert bt.gap_table(p) == {}
        with open(p, "w", encoding="utf-8") as f:
            f.write("A\tC\t900\nB\tZ\t700\n")
        assert bt.far_pairs([["C"], ["B"], ["A"]], bt.gap_table(p)) == [2, 0, 900]   # 둘 다 이 조각에 있는 짝만
    print("ok")


if __name__ == "__main__":
    main()
