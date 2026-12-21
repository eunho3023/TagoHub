"""새로 만든 정류장·노선 자료를 지난번(Release data-latest) 것과 시도별로 견줘, 크게 나빠졌으면 멈춘다.

매주 자료 만들기(.github/workflows/main.yml)에서 Release 에 올리기 바로 전에 돈다.
나빠진 곳이 있으면 끝 코드 1 → 올리기 단계가 건너뛰어지고(앱·웹은 지난 자료 그대로), 깃허브가 실패 메일을 보낸다.
일부러 줄어든 것(노선 개편 등)이면 Actions 에서 'force' 를 켜고 다시 돌리면 경고만 남기고 올린다.

    python pipeline/check_data.py --new pipeline/out/bus_stops.db --old pipeline/out/prev_bus_stops.db \
        [--new-shapes pipeline/out/bus_route_shapes_kr.tsv.gz --old-shapes pipeline/out/prev_shapes_kr.tsv.gz] \
        [--report pipeline/out/data_check.json] [--force]
"""
import argparse, gzip, json, os, pathlib, sqlite3, sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from build_web_data import SIDO, sido_summary  # noqa: E402

# 이만큼 넘게 나빠지면 멈춤
COUNT_DROP = 0.10      # 정류장·노선 수가 10% 넘게 줄면
COUNT_MIN = 20         # (작은 시도에서 몇 개 바뀐 건 빼려고) 그리고 20개 넘게 줄면
PCT_DROP = 5.0         # 정류장 순서·첫차막차·실시간 비율이 5%p 넘게 떨어지면
SHAPE_DROP = 0.05      # 전국 경로 파일의 노선 수가 5% 넘게 줄면 (시도별)


def summary(db_path, shape_ids=frozenset()):
    db = sqlite3.connect(db_path)
    try:
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        return sido_summary(db, tables, set(), set(shape_ids))
    finally:
        db.close()


def shape_ids(path):
    """전국 경로 파일(노선 id \\t ...) → 노선 id 집합. 없으면 None"""
    if not path or not os.path.exists(path):
        return None
    op = gzip.open if str(path).endswith(".gz") else open
    with op(path, "rt", encoding="utf-8") as f:
        return {line.split("\t", 1)[0] for line in f if line.strip()}


def pct(o, k):
    base = o["routes"] or 0
    return 100.0 * o[k] / base if base else None


def compare(old, new, shapes=False):
    """시도별 지난번·이번 요약 → [(시도, 항목, 지난번, 이번, 심각 여부)]. 심각한 것만 '문제'"""
    rows = []
    for name in SIDO.values():
        o, n = old.get(name), new.get(name)
        if not o or not n:
            continue
        for k, label in (("stops", "정류장"), ("routes", "노선")):
            a, b = o[k], n[k]
            if a and b < a * (1 - COUNT_DROP) and a - b > COUNT_MIN:
                rows.append((name, label + " 수", a, b, True))
        if o["routes"] and not n["routes"]:
            continue   # 노선이 통째로 없어진 건 위에서 이미 잡힘
        for k, label in (("seq", "정류장 순서"), ("times", "첫차·막차"), ("realtime", "실시간")):
            a, b = pct(o, k), pct(n, k)
            if a is not None and b is not None and a - b > PCT_DROP:
                rows.append((name, label + " %", round(a, 1), round(b, 1), True))
        if shapes:
            a, b = o["shape"], n["shape"]
            if a and b < a * (1 - SHAPE_DROP) and a - b > COUNT_MIN:
                rows.append((name, "실제 경로 노선 수", a, b, True))
    return rows


def table(old, new):
    lines = ["| 시도 | 노선 | 정류장 순서 % | 첫차·막차 % | 실시간 % |", "|---|---|---|---|---|"]
    for name in SIDO.values():
        o, n = old.get(name) if old else None, new[name]
        def cell(k, is_pct=True):
            b = pct(n, k) if is_pct else n[k]
            if b is None:
                return "-"
            s = f"{b:.0f}" if is_pct else str(b)
            if o is not None:
                a = pct(o, k) if is_pct else o[k]
                if a is not None and round(a) != round(b):
                    s = (f"{a:.0f}→" if is_pct else f"{a}→") + s
            return s
        routes = cell("routes", False) if n["routes"] or not n["gbis"] else f"경기도 자료 {n['gbis']}"
        lines.append(f"| {name} | {routes} | {cell('seq')} | {cell('times')} | {cell('realtime')} |")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--new", required=True)
    ap.add_argument("--old")
    ap.add_argument("--new-shapes")
    ap.add_argument("--old-shapes")
    ap.add_argument("--report")
    ap.add_argument("--force", action="store_true", help="나빠져도 경고만 (끝 코드 0)")
    a = ap.parse_args(argv)

    ns, os_ = shape_ids(a.new_shapes), shape_ids(a.old_shapes)
    shapes = ns is not None and os_ is not None
    new = summary(a.new, ns or ())
    old = summary(a.old, os_ or ()) if a.old and os.path.exists(a.old) else None
    problems = compare(old, new, shapes) if old else []

    out = ["## 자료 점검 (지난번과 견줌)", ""]
    if old is None:
        out.append("지난번 자료를 받지 못해 견주지 못했습니다. 이번 수치만 적습니다.")
    elif problems:
        out.append(f"**크게 나빠진 곳 {len(problems)}건**" + (" — force 로 그대로 올림" if a.force else " — 올리지 않음 (앱·웹은 지난 자료 그대로)"))
        out += ["", "| 시도 | 항목 | 지난번 | 이번 |", "|---|---|---|---|"]
        out += [f"| {s} | {k} | {x} | {y} |" for s, k, x, y, _ in problems]
    else:
        out.append("크게 나빠진 곳 없음.")
    if not shapes and old is not None:
        out.append("")
        out.append("(전국 경로 파일은 이번에 새로 만들지 못했거나 지난 것을 받지 못해 견주지 않았습니다.)")
    out += ["", table(old, new)]
    text = "\n".join(out)
    print(text)
    summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_file:
        with open(summary_file, "a", encoding="utf-8") as f:
            f.write(text + "\n")
    if a.report:
        pathlib.Path(a.report).write_text(json.dumps({
            "compared": old is not None, "forced": a.force,
            "problems": [{"sido": s, "item": k, "old": x, "new": y} for s, k, x, y, _ in problems],
            "sido": new}, ensure_ascii=False, indent=1), encoding="utf-8")
    return 1 if problems and not a.force else 0


if __name__ == "__main__":
    sys.exit(main())
