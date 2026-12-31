"""
기차(KTX·일반열차) 최근 2주 평균 지연을 열차·역마다 계산해 웹이 읽는 파일로 만든다.

  python pipeline/build_train_delays.py          # pipeline/out_delays/train_delays.json.gz

- 실제 시각: 한국철도공사 여객열차 운행정보(공공데이터포털 B551457/run/v2/travelerTrainRunInfo2).
  지난 운행 실적이라 어제까지만 있다. 하루치(약 1만 행, 11쪽)를 받아 날짜별로 저장해 두고(TRAIN_RUNS_CACHE),
  다음에는 없는 날만 받는다. 그래서 매일 돌리면 하루 11번 남짓만 부른다.
- 계획 시각: app/src/main/assets/train_timetable.tsv (pipeline/plan_train_times.mjs 가 국토교통부 계획 시각으로 바꾼 것).
  넷째 칸 "역@출발분;…", 다섯째 칸 역마다 도착분(없으면 출발분).
- 지연 = 실제 - 계획 (분). 첫 역은 출발, 그 밖의 역은 도착(실제 도착이 없으면 출발)으로 비교한다.
  ±180분이 넘는 것은 다른 날 열차와 섞인 것으로 보고 뺀다.
- 결과: {"at", "from", "to", "days", "trains": {"1527": {"익산": 0, "전주": 2, …}}}
  역 이름은 웹 railtrains.js trainNorm(trainDisplay(이름)) 과 같게 맞춘다. MIN_SAMPLES 날 이상 기록이 있는 역만,
  평균이 0보다 작으면(일찍 옴) 0.
- 인증키: 환경변수 TAGO_SERVICE_KEY (없으면 저장소 루트의 local.properties).
"""
import argparse
import datetime as dt
import gzip
import json
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_train_timetable import fetch_day, read_key  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TIMETABLE = os.path.join(ROOT, "app", "src", "main", "assets", "train_timetable.tsv")
DEFAULT_OUT = os.path.join(ROOT, "pipeline", "out_delays", "train_delays.json.gz")
DAYS = 14
MIN_SAMPLES = 3
MAX_DELAY = 180
KEEP_DAYS = 20
WEEK = "월화수목금토일"


def display(n):
    """SRT 역은 시간표에 "S수서"처럼 앞에 S (railtrains.js trainDisplay)"""
    return n[1:] if len(n) > 1 and n[0] == "S" and not ("A" <= n[1] <= "Z") else n


def norm(n):
    """역 이름 맞추기 (railtrains.js trainNorm)"""
    t = re.sub(r"\s+", "", re.sub(r"\(.*?\)", "", n))
    if t in ("여수엑스포", "여수EXPO"):
        return "여수EXPO"
    if t == "평택지제":
        return "지제"
    if t == "판교" and "(" in n:
        return re.sub(r"\s+", "", n)
    return t


def key_of(n):
    return norm(display(n.strip()))


def runs_on(remark, iso, ymd=None):
    """운행요일 표기가 이 요일(월 1 … 일 7)에 다니는지, "날짜20261231,…" 는 그 날짜 [ymd] 인지 (railtrains.js runsOn)"""
    r = re.sub(r"^실적", "", remark)
    if r.startswith("날짜"):
        return ymd is not None and ymd in r[2:].split(",")
    if r == "평일":
        return iso < 6
    if r == "토":
        return iso == 6
    if r == "일":
        return iso == 7
    return bool(r) and all(c in WEEK for c in r) and WEEK[iso - 1] in r


def read_plans(text):
    """시간표 글자 → {열차번호: [(운행요일, [(역 key, 출발분, 도착분)…])…]}"""
    out = defaultdict(list)
    for line in text.splitlines():
        f = line.rstrip("\r").split("\t")
        if len(f) < 4 or not f[0].strip():
            continue
        arrs = (f[4] if len(f) > 4 else "").split(";")
        stops = []
        for j, s in enumerate(f[3].split(";")):
            i = s.rfind("@")
            if i <= 0:
                continue
            try:
                dep = int(s[i + 1:])
            except ValueError:
                continue
            try:
                arr = int(arrs[j])
            except (ValueError, IndexError):
                arr = dep
            stops.append((key_of(s[:i]), dep, arr if arr <= dep else dep))
        if len(stops) >= 2:
            out[f[0].strip()].append((f[2].strip(), stops))
    return out


def minute(text):
    return int(text[11:13]) * 60 + int(text[14:16]) if text and len(text) >= 16 else None


def diff(actual, planned):
    """실제 - 계획 (분, 자정을 넘는 차이는 ±12시간 안으로)"""
    return (actual - planned + 720) % 1440 - 720


def actuals(rows):
    """하루치 행 → {열차번호: {역 key: (실제 도착분, 실제 출발분)}}"""
    out = defaultdict(dict)
    for r in rows:
        no = str(int(r["trn_no"])) if str(r.get("trn_no", "")).isdigit() else str(r.get("trn_no", "")).strip()
        out[no][key_of(r.get("stn_nm") or "")] = (minute(r.get("trn_arvl_dt")), minute(r.get("trn_dptre_dt")))
    return out


def day_delays(plans, acts, iso, ymd=None):
    """하루 실적 → {열차번호: {역 key: 지연분}}. 그날 다니는 시간표 줄 중 맞는 역이 가장 많은 줄과 비교"""
    out = {}
    for no, act in acts.items():
        cands = plans.get(no) or []
        cands = [c for c in cands if runs_on(c[0], iso, ymd)] or cands
        best, best_hit = None, 0
        for _, stops in cands:
            hit = sum(1 for k, _, _ in stops if k in act)
            if hit > best_hit:
                best, best_hit = stops, hit
        if not best or best_hit < 2:
            continue
        got = {}
        for i, (k, dep, arr) in enumerate(best):
            a = act.get(k)
            if not a:
                continue
            real_arr, real_dep = a
            if i == 0:
                d = diff(real_dep, dep) if real_dep is not None else None
            elif real_arr is not None:
                d = diff(real_arr, arr)
            elif real_dep is not None:
                d = diff(real_dep, dep)
            else:
                d = None
            if d is not None and abs(d) <= MAX_DELAY:
                got[k] = d
        if got:
            out[no] = got
    return out


def average(per_day, min_samples=MIN_SAMPLES):
    """[{열차번호: {역: 지연}}…] → {열차번호: {역: 평균 지연(반올림, 0 이상)}}"""
    acc = defaultdict(lambda: defaultdict(list))
    for day in per_day:
        for no, st in day.items():
            for k, d in st.items():
                acc[no][k].append(d)
    out = {}
    for no in sorted(acc, key=lambda n: (int(n) if n.isdigit() else 10**9, n)):
        st = {k: max(0, round(sum(v) / len(v))) for k, v in acc[no].items() if len(v) >= min_samples}
        if st:
            out[no] = st
    return out


def compact(rows):
    """저장용: 필요한 칸만"""
    return [[r.get("trn_no"), r.get("stn_nm"), r.get("trn_arvl_dt"), r.get("trn_dptre_dt")] for r in rows]


def expand(saved):
    return [{"trn_no": a, "stn_nm": b, "trn_arvl_dt": c, "trn_dptre_dt": d} for a, b, c, d in saved]


def load_days(key, today, cache_dir, days=DAYS, fetch=fetch_day):
    """어제부터 [days]일 실적 [(날짜, 행들)]. 저장해 둔 날은 다시 받지 않음, 오래된 저장본은 지움"""
    os.makedirs(cache_dir, exist_ok=True)
    out = []
    for back in range(1, days + 1):
        day = today - dt.timedelta(days=back)
        path = os.path.join(cache_dir, day.strftime("%Y%m%d") + ".json.gz")
        rows = None
        if os.path.exists(path):
            with gzip.open(path, "rt", encoding="utf-8") as f:
                rows = expand(json.load(f))
        if not rows:
            rows = fetch(key, day)
            print(f"{day}: {len(rows)}행 받음", flush=True)
            if rows:
                with gzip.open(path, "wt", encoding="utf-8") as f:
                    json.dump(compact(rows), f, ensure_ascii=False)
        if rows:
            out.append((day, rows))
    old = (today - dt.timedelta(days=KEEP_DAYS)).strftime("%Y%m%d")
    for name in os.listdir(cache_dir):
        if name.endswith(".json.gz") and name[:8].isdigit() and name[:8] < old:
            os.remove(os.path.join(cache_dir, name))
    return out


def build(plans, days):
    """[(날짜, 행들)] → 결과 사전"""
    per_day = [day_delays(plans, actuals(rows), day.isoweekday(), day.strftime("%Y%m%d")) for day, rows in days]
    dates = sorted(d for d, _ in days)
    return {
        "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "from": dates[0].strftime("%Y%m%d") if dates else None,
        "to": dates[-1].strftime("%Y%m%d") if dates else None,
        "days": len(dates),
        "trains": average(per_day),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--cache", default=os.environ.get("TRAIN_RUNS_CACHE") or os.path.join(ROOT, "pipeline", "cache", "train_runs"))
    args = ap.parse_args(argv)
    key = read_key()
    if not key:
        raise SystemExit("TAGO_SERVICE_KEY 가 없습니다 (환경변수 또는 local.properties).")
    with open(TIMETABLE, encoding="utf-8") as f:
        plans = read_plans(f.read())
    days = load_days(key, dt.date.today(), args.cache)
    if not days:
        raise SystemExit("받은 실적이 없어 파일을 만들지 않았습니다.")
    result = build(plans, days)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with gzip.open(args.out, "wt", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))
    late = [v for st in result["trains"].values() for v in st.values()]
    print(f"{result['from']}~{result['to']} ({result['days']}일): 열차 {len(result['trains'])}편, 역 {len(late)}곳, "
          f"평균 {sum(late) / max(1, len(late)):.1f}분 → {args.out}")


if __name__ == "__main__":
    main()
