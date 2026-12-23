"""빠진 휴게소 보태기 (build_api_files.fix_rest)"""
import build_api_files as b


def row(cd, name, lat, lng):
    return {"stdRestCd": cd, "unitName": name, "routeName": "", "xValue": lng, "yValue": lat}


got = {r["stdRestCd"]: r for r in b.fix_rest([
    row("000001", "서울만남(부산)휴게소", "37.4", "127.0"),
    row("000510", "홍천(양양)휴게소", "35.269655", "129.003226"),
    row("000377", "부안하쉼터", "35.67", "126.73"),
    row("000594", "춘향(순천)휴게소", "35.1", "127.1"),
])}
assert got["000001"]["yValue"] == "37.4"
assert got["000510"]["yValue"].startswith("37.75")     # 김해 자리로 되어 있던 것
assert "000377" not in got
assert got["000594"]["yValue"] == "35.1"               # 도로공사가 좌표를 주면 그것을
assert got["000595"]["unitName"] == "춘향(완주)휴게소"   # 빠진 곳
for r in got.values():
    assert 33 < float(r["yValue"]) < 39 and 125 < float(r["xValue"]) < 130, r
print("ALL PASSED")
