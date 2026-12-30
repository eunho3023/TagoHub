"""
이 PC(윈도우)에서 공공 자료를 만들어 GitHub Release(data-latest)에 올림. 윈도우 예약 작업이 부름 (install-data-jobs.ps1).

  overlays  10분마다   지도 레이어 정보 (build_overlays.py)
  delays    매일 05:30  열차 최근 2주 평균 지연 (build_train_delays.py)
  weekly    매일 20:00 에 불리지만 일요일 20:00 뒤 아직 못 올렸을 때만 일함: 정류장·노선 자료와 전국 노선 길
            (실패하면 다음 날 20:00 에 이어 받아 다시, 한 주에 3번까지)

2026-12-24 까지는 집 노트북의 GitHub 자체 러너가 했음. 러너를 이 PC 에 옮기지 않은 까닭: 공개 저장소의 자체 러너는
남이 보낸 PR 의 코드가 이 PC 에서 돌 수 있어서. 여기서는 main 에 합쳐진 코드만 받아서 돌림.

폴더 (기본 C:\\Users\\<나>\\TagoHub-data, 사용자가 고치는 작업 폴더와 따로): code(저장소 사본) venv cache logs state.json *.lock
키는 --keys 로 준 local.properties 에서 읽어 환경변수로만 넘김 (복사하지 않음).
"""
import argparse, contextlib, datetime, json, msvcrt, os, pathlib, shutil, subprocess, sys, time, urllib.error, urllib.request

HOME = pathlib.Path(os.environ.get("TAGOHUB_DATA_HOME") or pathlib.Path.home() / "TagoHub-data")
CODE = HOME / "code"
CACHE = HOME / "cache"
REPO = "eunho3023/TagoHub"
JOBS = ("overlays", "delays", "weekly")
KEYS = ("TAGO_SERVICE_KEY", "EX_API_KEY", "KAC_API_KEY", "UTIC_API_KEY", "ITS_API_KEY")
MAX_TRIES = 3
NO_WINDOW = 0x08000000   # 검은 창이 뜨지 않게


class Failed(Exception):
    pass


def log(text):
    now = datetime.datetime.now()
    (HOME / "logs").mkdir(parents=True, exist_ok=True)
    with open(HOME / "logs" / f"{now:%Y-%m-%d}.log", "a", encoding="utf-8") as f:
        f.write(f"{now:%H:%M:%S} [{JOB}] {text}\n")


JOB = "-"


def read_keys(path):
    out = {}
    for line in pathlib.Path(path).read_text(encoding="utf-8").splitlines():
        k, sep, v = line.partition("=")
        if sep and k.strip() in KEYS and v.strip():
            out[k.strip()] = v.strip()
    return out


@contextlib.contextmanager
def lock(name, wait=0.0):
    """파일 잠금. 못 잡으면 None. 프로그램이 죽으면 윈도우가 저절로 풂"""
    f = open(HOME / f"{name}.lock", "a+b")
    end = time.time() + wait
    try:
        while True:
            try:
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                if time.time() >= end:
                    yield None
                    return
                time.sleep(1)
        try:
            yield f
        finally:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
    finally:
        f.close()


def busy(name):
    with lock(name) as got:
        return got is None


def run(args, env, timeout, check=True, quiet=False):
    """프로그램 하나를 돌리고 나온 글을 기록에 남김 (키 값은 가림)"""
    args = [str(a) for a in args]
    p = subprocess.Popen(args, cwd=CODE, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         encoding="utf-8", errors="replace", creationflags=NO_WINDOW)
    try:
        out, _ = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True, creationflags=NO_WINDOW)
        out, _ = p.communicate()
        out += f"\n{timeout // 60}분이 지나 멈춤"
    if p.returncode or not quiet:
        text = f"{' '.join(pathlib.Path(a).name if os.sep in a else a for a in args[:4])} → {p.returncode}\n{out.strip()[-6000:]}"
        for k in KEYS:
            if env.get(k):
                text = text.replace(env[k], "***")
        log(text)
    if check and p.returncode:
        raise Failed(f"{pathlib.Path(args[1]).name if len(args) > 1 else args[0]} 실패 ({p.returncode})")
    return p.returncode


def update_code(env):
    """다른 작업이 돌고 있지 않을 때만 main 을 받아 맞춤 (돌고 있으면 지금 코드 그대로)"""
    if any(busy(j) for j in JOBS if j != JOB):
        return
    if run(["git", "fetch", "-q", "--depth", "1", "origin", "main"], env, 300, check=False, quiet=True) == 0:
        run(["git", "reset", "-q", "--hard", "FETCH_HEAD"], env, 300, check=False, quiet=True)   # 못 맞추면 지금 코드로


def fresh_dir(name):
    d = CODE / "pipeline" / name
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True, exist_ok=True)
    return d


def upload(files, env):
    run(["gh", "release", "upload", "data-latest", *files, "--clobber", "-R", REPO], env, 1800, quiet=True)


def overlays(py, env, up):
    out = fresh_dir("out_overlays")
    run([py, "pipeline/build_overlays.py"], env, 540)
    files = sorted(out.glob("*"))
    if not files:
        raise Failed("만든 파일이 없음")
    if up:
        upload(files, env)


def delays(py, env, up):
    fresh_dir("out_delays")
    run([py, "pipeline/test_build_train_delays.py"], env, 300, quiet=True)
    run([py, "pipeline/build_train_delays.py"], {**env, "TRAIN_RUNS_CACHE": str(CACHE / "train_runs")}, 1800)
    if up:
        upload([CODE / "pipeline/out_delays/train_delays.json.gz"], env)


def reachable():
    try:
        urllib.request.urlopen("https://apis.data.go.kr/1613000/BusRouteInfoInqireService/getRouteNoList?serviceKey=test", timeout=30).close()
    except urllib.error.HTTPError:
        return True
    except OSError:
        return False
    return True


def weekly(py, env, up, nodelink=None, centerlines=None, collect=False):
    out = fresh_dir("out")
    env = {**env, "TAGO_CACHE_DIR": str(CACHE)}
    if not reachable():
        raise Failed("공공데이터포털에 닿지 않음")
    for t in ("build_data", "build_web_data", "build_national_shapes", "stop_spots", "check_data"):
        run([py, f"pipeline/test_{t}.py"], env, 600, quiet=True)
    # 앱 파일: 실패해도 노선 자료는 만듦 (앱은 앱 안 파일 그대로)
    run([py, "pipeline/build_subway_schedule.py", "--refresh", "--out", "pipeline/out/files"], env, 7200, check=False)
    if (out / "files" / "subway_schedule.tsv").exists():   # 부산 1~4호선 열차별 시각표도 새 시간표로 (달라졌을 때만 파일이 생김)
        run([py, "pipeline/build_busan_trains.py", "--schedule", "pipeline/out/files/subway_schedule.tsv", "--out", "pipeline/out/files/metro_trains.tsv"], env, 600, check=False)
    run([py, "pipeline/build_api_files.py", "--out", "pipeline/out/files"], env, 3600, check=False)
    run([py, "pipeline/build_data.py"], env, 5 * 3600)
    complete = json.loads((out / "manifest.json").read_text(encoding="utf-8"))["complete"]
    if collect:
        log(f"받아 두기만 함 (끝까지 받음: {complete})")
        return
    if not complete:
        raise Failed("하루 한도 등으로 수집이 덜 끝남. 내일 이어 받음")
    # 전국 노선 길: 실패하면 지난 것 그대로
    prev, shapes = out / "prev_shapes_kr.tsv.gz", out / "bus_route_shapes_kr.tsv"
    run(["gh", "release", "download", "data-latest", "-p", "bus_route_shapes_kr.tsv.gz", "-O", prev, "-R", REPO], env, 900, check=False, quiet=True)
    made = False
    if nodelink and pathlib.Path(nodelink).exists():
        args = [py, "pipeline/build_national_shapes.py", "--nodelink", nodelink, "--db", out / "bus_stops.db", "--out", shapes, "--resume"]
        if centerlines and pathlib.Path(centerlines).is_dir():
            args += ["--centerlines", centerlines]
        if prev.exists():
            args += ["--keep", prev]
        made = any(run(args, env, 4 * 3600, check=False) == 0 for _ in range(2))
        if made:
            run([py, "-c", "import gzip,shutil,sys;shutil.copyfileobj(open(sys.argv[1],'rb'),gzip.open(sys.argv[1]+'.gz','wb'))", shapes], env, 600, quiet=True)
    else:
        log("표준노드링크 파일이 없어 노선 길은 지난 것 그대로")
    gz = pathlib.Path(f"{shapes}.gz")
    check = [py, "pipeline/check_data.py", "--new", out / "bus_stops.db", "--old", out / "prev_bus_stops.db", "--report", out / "data_check.json"]
    if made and prev.exists():
        check += ["--new-shapes", gz, "--old-shapes", prev]
    run(check, env, 900)   # 크게 나빠진 시도가 있으면 여기서 멈춤 → 앱·웹은 지난 자료 그대로
    if up:
        upload([out / "bus_stops.db.gz", out / "manifest.json", out / "data_check.json"] + ([gz] if made else []), env)


def last_sunday(now):
    """가장 최근 일요일 20:00"""
    d = (now - datetime.timedelta(days=(now.weekday() + 1) % 7)).replace(hour=20, minute=0, second=0, microsecond=0)
    return d if d <= now else d - datetime.timedelta(days=7)


def plan_weekly(state, now):
    """이번에 할 일: "build"(만들어 올림) · "collect"(받아 두기만) · None"""
    due = last_sunday(now)
    ok = state.get("weekly_ok")
    if ok is None and now.weekday() != 6 and not state.get("weekly_try"):
        # 이 PC 에서 처음 만들기 전: 경기 노선은 하루 1,000개까지만 받아져서 첫 일요일까지 날마다 받아 둠
        return "collect"
    if ok and datetime.datetime.fromisoformat(ok) >= due:
        return None
    tries = state.get("weekly_try") or {}
    if tries.get("week") == due.isoformat() and tries.get("n", 0) >= MAX_TRIES:
        return None
    return "build"


def load_state():
    try:
        return json.loads((HOME / "state.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_state(**kw):
    with lock("state", wait=30):
        tmp = HOME / "state.tmp"
        tmp.write_text(json.dumps({**load_state(), **kw}, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, HOME / "state.json")


def main():
    global JOB
    ap = argparse.ArgumentParser()
    ap.add_argument("job", choices=JOBS)
    ap.add_argument("--keys", required=True, help="local.properties 자리")
    ap.add_argument("--nodelink")
    ap.add_argument("--centerlines")
    ap.add_argument("--collect", action="store_true", help="weekly: 올리지 않고 받아 두기만")
    ap.add_argument("--no-upload", action="store_true")
    a = ap.parse_args()
    JOB = a.job
    HOME.mkdir(parents=True, exist_ok=True)
    now = datetime.datetime.now()
    todo = None
    if a.job == "weekly":
        todo = "collect" if a.collect else plan_weekly(load_state(), now)
        if not todo:
            return 0
    env = {**os.environ, **read_keys(a.keys), "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8", "GH_PROMPT_DISABLED": "1", "GIT_TERMINAL_PROMPT": "0"}
    py = str(pathlib.Path(sys.executable).with_name("python.exe"))
    with contextlib.ExitStack() as held:
        with lock("update", wait=900) as turn:
            if held.enter_context(lock(a.job)) is None:
                return 0   # 앞 차례가 아직 도는 중
            if turn:
                update_code(env)
        try:
            if a.job == "weekly":
                if todo == "build":
                    due, t = last_sunday(now).isoformat(), load_state().get("weekly_try") or {}
                    save_state(weekly_try={"week": due, "n": (t.get("n", 0) if t.get("week") == due else 0) + 1})
                weekly(py, env, not a.no_upload, a.nodelink, a.centerlines, collect=todo == "collect")
                if todo == "build" and not a.no_upload:
                    save_state(weekly_ok=now.isoformat())
            else:
                {"overlays": overlays, "delays": delays}[a.job](py, env, not a.no_upload)
                if not a.no_upload:
                    save_state(**{a.job + "_ok": now.isoformat()})
            log(f"끝 ({(datetime.datetime.now() - now).seconds}초)")
            return 0
        except Exception as e:  # noqa: BLE001 - 다음 차례에 다시. 오래 못 만들면 home-pc-watch 가 알림
            log(f"실패: {type(e).__name__} {e}")
            return 1


if __name__ == "__main__":
    sys.exit(main())
