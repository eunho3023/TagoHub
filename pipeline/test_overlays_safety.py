"""경찰청 안전정보 엑셀 읽기 시험 (인터넷 없이): python pipeline/test_overlays_safety.py
2026-12 초부터 줄·칸 번호(r)가 빠진 엑셀이 와서 3주 동안 한 곳도 못 읽었음 → 두 꼴 모두 읽어야 함"""
import io
import json
import pathlib
import sys
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_overlays as bo

NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
SHARED = ["제목", "L1", "Y", "위험한 곳", "서울 어딘가"]


def made(numbered):
    def cell(i, kind, v, line):
        r = f' r="{bo.col_name(i)}{line}"' if numbered else ""
        return f"<c{r}/>" if v is None else f'<c{r} t="{kind}"><v>{v}</v></c>'

    row = [("s", 1), ("s", 2), ("s", None), ("s", 4)] + [("s", None)] * 8 + [("n", 127.1), ("n", 37.5), ("s", 3)]
    body = "".join(f'<row{chr(32) + chr(114) + "=" + chr(34) + str(n) + chr(34) if numbered else ""}>' + "".join(cell(i, k, v, n) for i, (k, v) in enumerate(cells)) + "</row>"
                   for n, cells in ((1, [("s", 0)] * 15), (2, row)))
    book = io.BytesIO()
    with zipfile.ZipFile(book, "w") as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {NS}>" + "".join(f"<si><t>{s}</t></si>" for s in SHARED) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {NS}><sheetData>{body}</sheetData></worksheet>")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("TAAS.xlsx", book.getvalue())
    return out.getvalue()


def test_both_forms():
    for numbered in (True, False):
        bo.fetch = lambda *a, **k: made(numbered)  # noqa: B023
        assert json.loads(bo.build_safety("k")) == [["TAAS", "L1", "위험한 곳", "서울 어딘가", 37.5, 127.1]], numbered


def test_columns():
    assert [bo.col_name(i) for i in (0, 25, 26, 51)] == ["A", "Z", "AA", "AZ"]
    assert [bo.col_index(c) for c in ("A", "Z", "AA", "AZ")] == [0, 25, 26, 51]


if __name__ == "__main__":
    test_both_forms()
    test_columns()
    print("OK")
