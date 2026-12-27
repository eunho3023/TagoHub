"""python pipeline/test_korail_official.py"""
import korail_official as k

assert k.minute("0.5") == 720 and k.minute("") is None and k.minute("0") is None
assert k.minute(str((600.5) / 1440)) == 600                      # 30초는 버림
assert (k.key("S수서"), k.key("판교(경기)"), k.key("수서")) == ("수서", "판교", "수서")

# 정차역이 같은 줄만 공식 시각으로. 요일이 다른 공식 시각은 쓰지 않음
official = {"102": [(set("토"), [("부산", 300), ("대전", 400), ("수서", 460)]), (set("일"), [("부산", 310), ("대전", 410), ("수서", 470)])],
            "7": [(set("월화수목금토일"), [("서울", 1430), ("수원", 5)])]}
lines = ["102\tKTX-산천\t실적토\t부산@335;대전@435;S수서@495", "102\tKTX-산천\t실적일\t부산@310;대전@411;S수서@470\t310;409;470",
         "7\t무궁화\t실적매일\t서울@1400;수원@1415", "9\tKTX\t실적매일\t서울@1;부산@200"]
out, fixed, odd = k.fit(lines, official)
assert out[0] == "102\tKTX-산천\t실적토\t부산@300;대전@400;S수서@460\t300;399;460", out[0]
assert out[1] == lines[1]                                        # 1분 차이고 도착 칸이 있으면 그대로
assert out[2] == "7\t무궁화\t실적매일\t서울@1430;수원@1445\t1430;1445", out[2]   # 자정을 넘으면 1440 이상
assert [f[0] for f in fixed] == ["102", "7"] and odd == [("9", "공식 표에 없음")]
assert k.fit(out, official)[1] == []                             # 두 번 돌려도 그대로

# 임시 정차: 도착·출발이 다른 열차만, 표에 없을 때만
trains = [("", "2007", [("가평", 589, 590), ("백양리", 594, 595), ("춘천", 608, 608)]), ("", "2009", [("백양리", 600, 600)])]
row = "2007\tITX-청춘\t실적평일\t가평@590;춘천@608\t589;608"
got, done = k.add_stop([row], trains, "백양리")
assert done == ["2007"] and got[0].endswith("가평@590;백양리@595;춘천@608\t589;594;608"), got
assert k.add_stop(got, trains, "백양리") == (got, [])
print("ok")
