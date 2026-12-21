"""check_data: 지난번보다 크게 나빠진 시도를 잡는지 (인터넷 없이)"""
import gzip, json, os, pathlib, sqlite3, sys, tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import check_data as cd  # noqa: E402


def make_db(path, n_routes=100, timed=100, seq=100, rt=100, stops=500, city="25"):
    db = sqlite3.connect(path)
    db.execute("CREATE TABLE stops(id TEXT, city TEXT)")
    db.execute("CREATE TABLE routes(id TEXT, city TEXT, realtime TEXT)")
    db.execute("CREATE TABLE route_stops(route_id TEXT, seq INTEGER, stop_id TEXT)")
    db.execute("CREATE TABLE route_info(id TEXT, first TEXT, last TEXT)")
    db.executemany("INSERT INTO stops VALUES (?, ?)", [(f"S{i}", city) for i in range(stops)])
    for i in range(n_routes):
        rid = f"DJB{i}"
        db.execute("INSERT INTO routes VALUES (?, ?, ?)", (rid, city, "1" if i < rt else ""))
        if i < seq:
            db.executemany("INSERT INTO route_stops VALUES (?, ?, ?)", [(rid, 1, "S0"), (rid, 2, "S1")])
        if i < timed:
            db.execute("INSERT INTO route_info VALUES (?, '06:00', '22:00')", (rid,))
    db.commit()
    db.close()


def run(old_kw, new_kw, extra=()):
    with tempfile.TemporaryDirectory() as d:
        old, new, rep = (os.path.join(d, x) for x in ("old.db", "new.db", "r.json"))
        make_db(old, **old_kw)
        make_db(new, **new_kw)
        code = cd.main(["--new", new, "--old", old, "--report", rep, *extra])
        return code, json.load(open(rep, encoding="utf-8"))


def test_same_is_ok():
    code, r = run({}, {})
    assert code == 0 and r["compared"] and r["problems"] == []


def test_small_change_is_ok():
    # 노선 3개 줄고 첫차막차 3%p 떨어진 정도는 그냥 둠
    code, r = run({}, {"n_routes": 97, "timed": 94, "seq": 97, "rt": 97})
    assert code == 0 and r["problems"] == []


def test_big_drops_stop_upload():
    code, r = run({"n_routes": 300, "timed": 300, "seq": 300, "rt": 300},
                  {"n_routes": 200, "timed": 100, "seq": 200, "rt": 200})
    items = {p["item"] for p in r["problems"]}
    assert code == 1 and "노선 수" in items and "첫차·막차 %" in items, r["problems"]
    assert all(p["sido"] == "대전" for p in r["problems"])


def test_times_drop_only():
    code, r = run({}, {"timed": 80})
    assert code == 1 and [p["item"] for p in r["problems"]] == ["첫차·막차 %"]
    assert r["problems"][0]["old"] == 100.0 and r["problems"][0]["new"] == 80.0


def test_force_and_no_old():
    code, r = run({}, {"timed": 10}, ["--force"])
    assert code == 0 and r["forced"] and r["problems"]
    with tempfile.TemporaryDirectory() as d:
        new = os.path.join(d, "new.db")
        make_db(new)
        assert cd.main(["--new", new, "--old", os.path.join(d, "없음.db")]) == 0


def test_shapes_compared_only_when_both():
    with tempfile.TemporaryDirectory() as d:
        old, new = os.path.join(d, "old.db"), os.path.join(d, "new.db")
        make_db(old)
        make_db(new)
        so, sn = os.path.join(d, "o.tsv.gz"), os.path.join(d, "n.tsv.gz")
        with gzip.open(so, "wt", encoding="utf-8") as f:
            f.write("".join(f"DJB{i}\t1,1\t0\n" for i in range(100)))
        with gzip.open(sn, "wt", encoding="utf-8") as f:
            f.write("".join(f"DJB{i}\t1,1\t0\n" for i in range(60)))
        assert cd.main(["--new", new, "--old", old, "--new-shapes", sn, "--old-shapes", so]) == 1
        assert cd.main(["--new", new, "--old", old, "--old-shapes", so]) == 0   # 이번 경로 파일이 없으면 견주지 않음


if __name__ == "__main__":
    for t in (test_same_is_ok, test_small_change_is_ok, test_big_drops_stop_upload, test_times_drop_only,
              test_force_and_no_old, test_shapes_compared_only_when_both):
        t()
        print("PASS", t.__name__)
    print("ALL PASSED")
