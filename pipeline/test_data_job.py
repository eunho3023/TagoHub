"""pc/data_job.py 시험 (인터넷 없이, 윈도우에서만)"""
import datetime, os, pathlib, sys, tempfile

if sys.platform != "win32":
    print("윈도우가 아니라 건너뜀")
    sys.exit(0)
tmp = tempfile.mkdtemp()
os.environ["TAGOHUB_DATA_HOME"] = tmp
sys.path.insert(0, str(pathlib.Path(__file__).parent / "pc"))
import data_job as J

D = datetime.datetime
assert J.last_sunday(D(2026, 12, 27, 20, 0)) == D(2026, 12, 27, 20)
assert J.last_sunday(D(2026, 12, 27, 19, 59)) == D(2026, 12, 20, 20)
assert J.last_sunday(D(2026, 12, 29, 5, 0)) == D(2026, 12, 27, 20)

# 처음: 일요일까지는 받아 두기만, 일요일에 만듦
assert J.plan_weekly({}, D(2026, 12, 24, 20, 0)) == "collect"
assert J.plan_weekly({}, D(2026, 12, 27, 20, 0)) == "build"
week = D(2026, 12, 27, 20).isoformat()
# 실패하면 다음 날 이어서, 3번까지
assert J.plan_weekly({"weekly_try": {"week": week, "n": 1}}, D(2026, 12, 28, 20, 0)) == "build"
assert J.plan_weekly({"weekly_try": {"week": week, "n": 3}}, D(2026, 12, 30, 20, 0)) is None
# 성공한 주는 쉬고, 다음 일요일(PC 가 꺼져 있었으면 켜진 뒤)에 다시
ok = {"weekly_ok": D(2026, 12, 27, 20, 0, 5).isoformat(), "weekly_try": {"week": week, "n": 1}}
assert J.plan_weekly(ok, D(2026, 12, 30, 20, 0)) is None
assert J.plan_weekly(ok, D(2027, 1, 4, 9, 0)) == "build"

# 잠금: 같은 이름은 한 번만
with J.lock("x") as a:
    assert a and J.busy("x") and not J.busy("y")
assert not J.busy("x")

# 키는 쓸 것만 읽음
p = pathlib.Path(tmp, "k"); p.write_text("TAGO_SERVICE_KEY=a=b\nCRON_KEY=c\nITS_API_KEY=\n", encoding="utf-8")
assert J.read_keys(p) == {"TAGO_SERVICE_KEY": "a=b"}

# 기록에 키 값이 남지 않음
J.CODE = pathlib.Path(tmp)
J.run([sys.executable, "-c", "print('key=SECRET123')"], {**os.environ, "TAGO_SERVICE_KEY": "SECRET123"}, 60)
text = next(pathlib.Path(tmp, "logs").glob("*.log")).read_text(encoding="utf-8")
assert "key=***" in text and "SECRET123" not in text
print("OK")
