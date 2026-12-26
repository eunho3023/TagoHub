"""고속버스 지점 이름표 만들기 시험 (노드링크 없이): python pipeline/test_build_coach_places.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_coach_places as b  # noqa: E402

# 웹 test/coachpos.test.js · 앱 CoachPosTest 와 같은 이름
NAMES = {"신갈JC남측": "신갈JC", "낙동Jct": "낙동JC", "전주분기점": "전주JC", "정안 나들목": "정안IC",
         "왜관낙동강교(부산)": "왜관낙동강교", "둔내IC1교": "둔내IC1교", "남측": "남측", "": ""}


def test_key():
    for name, want in NAMES.items():
        assert b.key(name) == want, (name, b.key(name))
    assert b.key(None) == ""


def test_table():
    rows = [("1", "가IC남측", 36.5, 127.0), ("2", "가IC북측", 36.502, 127.0), ("3", "가IC", 35.0, 128.0),   # 가까운 둘은 가운데로, 먼 것은 따로
            ("4", "나교", 36.0, 127.0), ("5", "123", 36.0, 127.0), ("6", "-", 36.0, 127.0)]
    assert b.table(rows, {"1", "2", "3", "5", "6"}) == ["가IC\t35.0000,128.0000;36.5010,127.0000"]


def test_file():
    lines = b.OUT.read_text(encoding="utf-8").splitlines()
    names = [x.split("\t")[0] for x in lines]
    assert len(names) == len(set(names)) >= b.MIN_NAMES
    assert all(b.key(n) == n for n in names), [n for n in names if b.key(n) != n][:5]


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f()
            print("ok", k)
