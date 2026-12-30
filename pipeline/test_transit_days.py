"""transit_days.build: 요일별 지하철 열차 만들기 (python pipeline/test_transit_days.py)"""
import os
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import transit_days as td  # noqa: E402

NAMES = ["가", "나", "다", "라", "마"]
D36 = "0123456789abcdefghijklmnopqrstuvwxyz"


def b36(n):
    s = ""
    while n:
        n, r = divmod(n, 36)
        s = D36[r] + s
    return s


def main():
    ids = [f"RS_{i}" for i in range(5)]
    stops = {s: (n, 37.5, 127.0) for s, n in zip(ids, NAMES)}
    # 완행(모든 역, 2분씩)과 급행(가·다·마, 다까지 2분)
    seqs = [tuple(ids), (ids[0], ids[2], ids[4])]
    local = [(0, 0), (1, 2), (2, 4), (3, 6)]
    deps = {s: [] for s in ids[:4]}
    for t in range(400, 1200, 20):
        for i, g in local:
            deps[ids[i]].append((t + g, 0))
        deps[ids[0]].append((t + 10, 1))
        deps[ids[2]].append((t + 12, 1))
    text = [f"S\tMTRS{i}\t{n}\t9호선\tX" for i, n in enumerate(NAMES)]

    def row(i, day, mins):
        text.append(f"T\tMTRS{i}\t{day}\tD\tMTRS4~마\t" + " ".join(b36(m) + "a" for m in sorted(mins)))
    for day, step in (("01", 20), ("03", 40)):
        for i, g in local:
            row(i, day, [t + g for t in range(400, 1200, step)] + ([t + 10 + (2 if i else 0) for t in range(400, 1200, step)] if i in (0, 2) else []))
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "s.tsv")
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(text) + "\n")
        out, n = td.build({"seqs": seqs, "deps": deps}, stops, {s: {"RAIL:서울9호선"} for s in ids}, path)
    assert out["wk"]["deps"] == {k: sorted(v) for k, v in deps.items()}, out["wk"]["deps"]
    sun = out["sun"]["deps"]
    assert sun[ids[0]][:4] == [(400, 0), (410, 1), (440, 0), (450, 1)], sun[ids[0]][:4]   # 급행·완행을 가려냄
    assert len(sun[ids[1]]) == 20 and out["sat"]["deps"] == sun                           # 토요일 줄이 없으면 휴일과 같음
    assert out["kept"] == [] and n["matched"] == 4
    print("ok")


if __name__ == "__main__":
    main()
