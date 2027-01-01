"""웹 자료 조각 만들기 시험 (인터넷 없이): python pipeline/test_build_web_data.py"""
import json, pathlib, sqlite3, sys, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_web_data as bw


def test_bucket_and_tile_match_app():
    # 앱 공용 코드 WebData 와 같은 값이어야 함 (shared/src/commonTest 의 WebDataTest)
    assert bw.bucket("BSB5200111000") == 992 and bw.bucket("JJB306000104") == 871 and bw.bucket("정류장") == 521
    assert bw.tile(35.8235, 127.1478) == "358_1271"


def test_encode_polyline():
    # 구글 예시 값
    assert bw.encode_polyline([(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"


def test_build_small_db():
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d)
        db = sqlite3.connect(d / "s.db")
        db.executescript("""
        CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT); INSERT INTO meta VALUES('version','202611040000');
        CREATE TABLE cities(code TEXT PRIMARY KEY, name TEXT); INSERT INTO cities VALUES('35010','전주');
        CREATE TABLE city_alias(code TEXT PRIMARY KEY, tago TEXT); INSERT INTO city_alias VALUES('TS305','35010');
        CREATE TABLE stops(id TEXT PRIMARY KEY, name TEXT, lat REAL, lng REAL, no TEXT, city TEXT);
        INSERT INTO stops VALUES('S1','홍산로전북도교육청.동암고',35.8235,127.1478,'30490','35010'),('S2','우전초교',35.8241,127.1490,'30485','35010'),('SEB3','폐지정류장',35.8242,127.1491,'30486','35010');
        CREATE TABLE routes(id TEXT PRIMARY KEY, no TEXT, start_name TEXT, end_name TEXT, start_node TEXT, end_node TEXT, city TEXT, region TEXT, rtype TEXT, realtime TEXT);
        INSERT INTO routes VALUES('R1','104','송천동','평화동','S1','S2','35010','전주','일반','tago');
        CREATE TABLE route_stops(route_id TEXT, seq INTEGER, stop_id TEXT, name TEXT, lat REAL, lng REAL, updown TEXT);
        INSERT INTO route_stops VALUES('R1',1,'S1','',NULL,NULL,'0'),('R1',2,'S2','',NULL,NULL,'0'),('R1',3,NULL,'새 정류장',35.83,127.15,'1'),('GGB200000085',1,NULL,'수원역',37.266,127.0001234,'0'),('GGB200000085',2,NULL,'강남역',37.4979,127.0276,'1');
        CREATE TABLE route_info(id TEXT PRIMARY KEY, first TEXT, last TEXT, interval INTEGER, int_sat INTEGER, int_sun INTEGER);
        INSERT INTO route_info VALUES('R1','06:00','23:00',15,20,25);
        CREATE TABLE gbis_shapes(id TEXT PRIMARY KEY, poly TEXT); INSERT INTO gbis_shapes VALUES('GGB200000006','_p~iF~ps|U_ulLnnqC');
        CREATE TABLE gbis_routes(id TEXT PRIMARY KEY, no TEXT NOT NULL, start_name TEXT, end_name TEXT);
        INSERT INTO gbis_routes VALUES('GGB200000085','3000','수원역','강남역'),('R1','덮어쓰면안됨',NULL,NULL);
        """)
        db.commit(); db.close()
        assets = d / "assets"; assets.mkdir()
        (assets / "train_timetable.tsv").write_text("a\tb", encoding="utf-8")
        (assets / "bus_stops.db").write_bytes(b"x")
        (assets / "bus_route_shapes.tsv").write_text("100100118\t37.5,127.0\t10,-20,5,5\n", encoding="utf-8")
        (assets / "bus_route_shapes_ic.tsv").write_text("ICB165000306\t37.45,126.7\t10,-20\n", encoding="utf-8")
        out = d / "out"
        m = bw.build(d / "s.db", out, assets)
        assert m["tiles"] == 1 and m["dbVersion"] == "202611040000" and m["files"] == 3
        # 노선 실제 경로: 경기는 그대로, 서울 TSV 는 polyline 으로
        assert json.loads((out / f"shapes/{bw.bucket('GGB200000006')}.json").read_text(encoding="utf-8"))["GGB200000006"] == "_p~iF~ps|U_ulLnnqC"
        assert json.loads((out / f"shapes/{bw.bucket('SEB100100118')}.json").read_text(encoding="utf-8"))["SEB100100118"] == bw.encode_polyline([(37.5, 127.0), (37.5001, 126.9998), (37.50015, 126.99985)])
        # 인천 TSV 는 앱 id 그대로
        assert json.loads((out / f"shapes/{bw.bucket('ICB165000306')}.json").read_text(encoding="utf-8"))["ICB165000306"] == bw.encode_polyline([(37.45, 126.7), (37.4501, 126.6998)])
        t = json.loads((out / "tiles/358_1271.json").read_text(encoding="utf-8"))
        assert ["S1", "홍산로전북도교육청.동암고", 35.8235, 127.1478, "30490", "35010", ["R1"], None] in t
        # 낱말마다: "홍산로전북도교육청" 과 "동암고" 둘 다로 찾음
        assert any(r[0] == "S1" for r in json.loads((out / f"names/{ord('동'):x}.json").read_text(encoding="utf-8")))
        # 초성 검색: "동암고" 의 ㄷㅇ → names/cho/3_11.json, "우전초교" 의 ㅇㅈ → 11_12
        assert any(r[0] == "S1" for r in json.loads((out / "names/cho/3_11.json").read_text(encoding="utf-8")))
        assert any(r[0] == "S2" for r in json.loads((out / "names/cho/11_12.json").read_text(encoding="utf-8")))
        r = json.loads((out / f"routes/{bw.bucket('R1')}.json").read_text(encoding="utf-8"))["R1"]
        assert r["no"] == "104" and r["info"] == ["06:00", "23:00", 15, 20, 25]
        assert r["stops"] == [[1, "S1", "홍산로전북도교육청.동암고", 35.8235, 127.1478, "0"], [2, "S2", "우전초교", 35.8241, 127.149, "0"],
                              [3, None, "새 정류장", 35.83, 127.15, "1"]]
        # 노선이 안 서는 서울 정류장 SEB3 은 검색·칸 파일 모두에서 빠짐 (pipeline/stop_spots.py)
        assert not (out / f"names/{ord('폐'):x}.json").exists()
        assert not any(r[0] == "SEB3" for r in t) and m["hiddenStops"] == 1
        # 시도별 점검: 전주(35010) → 전북. 숨긴 정류장은 빼고, 노선은 정류장 순서·첫막차·실시간을 셈
        jb = m["sido"]["전북"]
        assert (jb["stops"], jb["routes"], jb["seq"], jb["times"], jb["realtime"]) == (2, 1, 1, 1, 1), jb
        assert m["sido"]["경기"]["gbis"] == 2 and m["sido"]["서울"]["routes"] == 0
        assert bw.sido_of("TS305", {"TS305": "35010"}) == "전북" and bw.sido_of("GG") == ""
        assert json.loads((out / f"routesum/{bw.bucket('R1')}.json").read_text(encoding="utf-8"))["R1"] == ["104", "송천동", "평화동", "일반", "06:00", "23:00", 15, 20, 25]
        # 경기 노선(gbis_routes)도 요약에 번호·기점·종점만 (정류장 목록·시간표 없음), routes 표에 있는 노선은 그대로
        assert json.loads((out / f"routesum/{bw.bucket('GGB200000085')}.json").read_text(encoding="utf-8"))["GGB200000085"] == ["3000", "수원역", "강남역", None, None, None, None, None, None]
        assert json.loads((out / f"routesum/{bw.bucket('R1')}.json").read_text(encoding="utf-8"))["R1"][0] == "104"
        assert not (out / f"routes/{bw.bucket('GGB200000085')}.json").exists() or "GGB200000085" not in json.loads((out / f"routes/{bw.bucket('GGB200000085')}.json").read_text(encoding="utf-8"))
        # 경기 정류장 목록은 완주율용 조각에만 (64개로 나눔)
        gg = json.loads((out / f"ggroutes/{bw.bucket('GGB200000085') % bw.GG_BUCKETS}.json").read_text(encoding="utf-8"))
        assert gg == {"GGB200000085": ["3000", "수원역", "강남역", [[1, None, "수원역", 37.266, 127.00012, "0"], [2, None, "강남역", 37.4979, 127.0276, "1"]]]}
        assert len(list((out / "ggroutes").iterdir())) == 1
        c = json.loads((out / "cities.json").read_text(encoding="utf-8"))
        assert c["names"] == {"35010": "전주"}
        # 노선 번호 검색: 경기 노선은 "GG" 아래 (routes 표에 있는 R1 은 경기에 다시 넣지 않음)
        assert json.loads((out / "routes_by_no.json").read_text(encoding="utf-8")) == {"35010": {"104": ["R1"]}, "GG": {"3000": ["GGB200000085"]}}
        # 전국 노선 돌기 목록: TAGO 실시간 노선만 (경기 GBIS 노선은 빠짐)
        assert json.loads((out / "sweep.json").read_text(encoding="utf-8")) == [["R1", "35010"]]
        # 정류장 번호 검색: 앞 세 자리 조각 (숨긴 SEB3 은 빠짐)
        assert [r[0] for r in json.loads((out / "nos/304.json").read_text(encoding="utf-8"))] == ["S1", "S2"]
        assert bw.no_key("23288") == "232" and bw.no_key("12") is None and bw.no_key("A123") is None
        assert c["alias"] == {"TS305": "35010"}
        assert not (out / "files/bus_stops.db").exists()


def test_release_db_retries_and_never_falls_back():
    """최신 DB 를 못 받으면 다시 시도하고, 끝내 못 받으면 옛 앱 DB 로 만들지 않고 멈춤 (2026-11-25 배포가 10월 DB 로 돌아갔음)"""
    import gzip, io
    calls, waits = [], []
    body = gzip.compress(b"SQLite")

    class Resp(io.BytesIO):
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def flaky(req):
        calls.append(1)
        if len(calls) < 3:
            raise TimeoutError("The read operation timed out")
        return Resp(body)

    with tempfile.TemporaryDirectory() as d:
        got = bw.fetch_release_db(pathlib.Path(d), opener=flaky, sleep=waits.append)
        assert got and got.read_bytes() == b"SQLite" and len(calls) == 3 and waits == [10, 30]

        def dead(req):
            raise TimeoutError("timed out")
        assert bw.fetch_release_db(pathlib.Path(d), opener=dead, sleep=lambda s: None) is None
        orig = bw.fetch_release_db
        bw.fetch_release_db = lambda tmp: None
        try:
            assert bw.main(["--out", str(pathlib.Path(d) / "out")]) == 2
            assert not (pathlib.Path(d) / "out").exists()
        finally:
            bw.fetch_release_db = orig


def test_fresh_files():
    """매주 만든 파일은 저장소 것보다 새것일 때만, 개통일에 맞춰 고친 파일은 켜져 있는 동안 그대로"""
    import openings
    tmp = pathlib.Path(tempfile.mkdtemp()); out, assets = tmp / "out", tmp / "assets"
    (out / "files").mkdir(parents=True); assets.mkdir()
    names = ("ferry_lines.json", "subway_schedule.tsv")
    def reset():
        for n in names:
            (assets / n).write_text("옛것", encoding="utf-8"); (out / "files" / n).write_text("옛것", encoding="utf-8")
    db = sqlite3.connect(":memory:"); db.execute("CREATE TABLE files(name TEXT, part INTEGER, body TEXT)")
    db.executemany("INSERT INTO files VALUES(?,?,?)", [(n, i, b) for n in names for i, b in ((1, "것"), (0, "새"))] + [("없는파일.json", 0, "x")])
    orig = openings.flags
    read = lambda n: (out / "files" / n).read_text(encoding="utf-8")
    try:
        openings.flags = lambda: {"yangsan": False}
        reset(); assert bw.fresh_files(db, {"files"}, out, assets, "202612272139", lambda f: "202612281000") == [] and read(names[0]) == "옛것"
        reset(); assert sorted(bw.fresh_files(db, {"files"}, out, assets, "202612272139", lambda f: "202612240000")) == sorted(names) and read(names[1]) == "새것\n"
        openings.flags = lambda: {"yangsan": True}
        reset(); assert bw.fresh_files(db, {"files"}, out, assets, "202612272139", lambda f: "202612240000") == ["ferry_lines.json"] and read(names[1]) == "옛것"
        assert bw.fresh_files(db, {"files"}, out, assets, "202612272139", lambda f: None) == []
    finally:
        openings.flags = orig
        db.close()


def test_clean_no():
    assert [bw.clean_no(x) for x in ["206(기본)", "206(기본-자명경유)", "5", None]] == ["206", "206(자명경유)", "5", ""]


if __name__ == "__main__":
    for t in (test_bucket_and_tile_match_app, test_encode_polyline, test_build_small_db, test_release_db_retries_and_never_falls_back, test_fresh_files, test_clean_no):
        t(); print("PASS", t.__name__)
    print("ALL PASSED")
