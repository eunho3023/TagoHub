"""python pipeline/test_drowsy_extra.py"""
from build_drowsy_extra import merge, tidy


def row(name, lat, lng, **k):
    return {"statNm": name, "lat": str(lat), "lng": str(lng), "addr": "전북특별자치도 전주시 덕진구 전미동1가 822-5", **k}


assert tidy("전미졸음쉼터") == "전미 졸음쉼터"
assert tidy("대구시_외곽순환도로 칠곡졸음쉼터") == "칠곡 졸음쉼터"
assert tidy("천남졸음쉼터(상)") == "천남 졸음쉼터(상)"
got = merge([
    row("전미졸음쉼터", 35.8990499, 127.1175466), row("전미 졸음쉼터", 35.8991, 127.1176),   # 같은 자리 둘
    row("천남졸음쉼터(상)", 37.34022, 127.6234), row("천남졸음쉼터(하)", 37.33992, 127.62318),   # 마주 보는 두 곳은 따로
    row("무주군청 차쉼터", 36.0, 127.6), row("옛졸음쉼터", 36.5, 127.6, delYn="Y"), row("좌표없음졸음쉼터", "", ""),
])
assert [g[0] for g in got] == ["전미 졸음쉼터", "천남 졸음쉼터(하)", "천남 졸음쉼터(상)"], got
assert got[0] == ["전미 졸음쉼터", 35.89905, 127.117547, "전기차 충전기", ""]
print("ok")
