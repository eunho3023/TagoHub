"""도로명주소 관련 지번 묶기 시험: python pipeline/test_build_address_lots.py"""
import build_address_lots as a


def row(kind, no, sub="0", dong="송천동2가", san="0", bno="58", bsub="0"):
    head = ["5211312200", "전북특별자치도", "전주시 덕진구", dong, "", san, no, sub, "521133267010"]
    return "|".join(head + (["고내천변로"] if kind == "b" else []) + ["0", bno, bsub, ""]) + "\r\n"


def test_lots_of_one_road_address():
    builds = [row("b", "1035"), row("b", "1035"), row("b", "7", bno="60")]
    jib = [row("j", n, s) for n, s in [("1239", "0"), ("1234", "0"), ("1235", "0"), ("1236", "0"), ("1093", "0"), ("1102", "1"), ("1096", "0")]]
    got = a.build(builds, jib)
    assert got == {("521133267010", "58"): "송천동2가 1035, 1093, 1096, 1102-1, 1234, 1235, 1236, 1239"}


def test_other_dong_san_and_same_lot():
    got = a.build([row("b", "10", bsub="3")], [row("j", "5", "2", dong="전미동2가", bsub="3"), row("j", "9", san="1", bsub="3"), row("j", "10", bsub="3")])
    assert got == {("521133267010", "58-3"): "송천동2가 10, 산 9, 전미동2가 5-2"}
    assert a.build([row("b", "10")], [row("j", "10")]) == {}        # 같은 지번 하나뿐이면 뺌
    assert a.build([], ["깨진 줄", row("j", "x")]) == {}


def test_too_many_lots():
    got = a.lots_text([("가동", 0, 1, 1)], [("가동", 0, 1, n) for n in range(2, 80)])
    assert got.endswith("외 19개") and got.count(",") == a.MAX_LOTS - 1


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
