"""
한국철도공사 여객열차 운행정보(공공데이터포털 B551457/run/v2/travelerTrainRunInfo2)로 앱의 열차 시간표 파일을 다시 만든다.

  python pipeline/build_train_timetable.py            # app/src/main/assets/train_timetable.tsv 를 새로 씀
  python pipeline/build_train_timetable.py --out x.tsv
  python pipeline/build_train_timetable.py --bydays   # 매주 쓰는 것: 시각은 그대로 두고, 요일마다 최근 두 번의 기록에 맞춰 다니는 날만 고침
  python pipeline/build_train_timetable.py --widen    # 시각은 그대로 두고 운행요일만 최근 기록에 맞춤 (plan_train_times 결과 유지)

- 이 API 는 '지난 운행 실적'이라 어제까지만 있다. 최근 2주 안에서 평일(화~목)·토·일 하루씩 골라 받는다.
- 한 줄 = 열차 한 편:  번호 \t 종별(비워 둠) \t 운행요일(실적평일·실적토·실적일) \t 역@분;역@분;...
  분 = 0시부터의 분(자정을 넘으면 1440 이상). 시발역은 출발, 중간 역은 출발, 종착역은 도착 시각.
- 같은 번호에서 정차역이 같고 시각 차이가 5분 이내인 것은 한 줄로 합친다.
- 인증키: 환경변수 TAGO_SERVICE_KEY (없으면 저장소 루트의 local.properties).
"""
import argparse
import datetime as dt
import json
import os
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict

URL = "https://apis.data.go.kr/B551457/run/v2/travelerTrainRunInfo2"
PAGE = 1000
TOLERANCE_MIN = 5
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(ROOT, "app", "src", "main", "assets", "train_timetable.tsv")


def read_key():
    """
    인증키 (인코딩 안 된 원래 글자로). 주소에 넣을 때 다시 인코딩하므로, 이미 인코딩된 키(%2B 등)면 먼저 풂.
    예전엔 인코딩된 키를 한 번 더 인코딩해 403 이 났고, 10/23 뒤로 열차 시간표가 갱신되지 않았음 (2026-11-23)
    """
    key = os.environ.get("TAGO_SERVICE_KEY", "").strip()
    if not key:
        path = os.path.join(ROOT, "local.properties")
        if os.path.exists(path):
            for line in open(path, encoding="utf-8"):
                if line.startswith("TAGO_SERVICE_KEY="):
                    key = re.sub(r"\\(.)", r"\1", line.split("=", 1)[1].strip())
                    break
    return urllib.parse.unquote(key)


def pick_days(today):
    """최근 2주 안에서 어제부터 거슬러 올라가며 평일(화~목)·토·일 하루씩. [(날짜, '평일'|'토'|'일')]"""
    want = {"평일": None, "토": None, "일": None}
    for back in range(1, 15):
        d = today - dt.timedelta(days=back)
        tag = {5: "토", 6: "일"}.get(d.weekday()) or ("평일" if d.weekday() in (1, 2, 3) else None)
        if tag and want[tag] is None:
            want[tag] = d
    return [(d, tag) for tag, d in want.items() if d]


def fetch_day(key, day, get=None):
    """하루치 전체 행 (쪽을 나눠 받음). 기록이 없으면 빈 목록. get 은 시험용으로 바꿔 끼울 수 있는 호출 함수"""
    get = get or _http_get
    rows, page = [], 1
    while True:
        q = {"serviceKey": key, "pageNo": page, "numOfRows": PAGE, "cond[run_ymd::EQ]": day.strftime("%Y%m%d")}
        body = get(URL + "?" + urllib.parse.urlencode(q, safe=""))
        resp = json.loads(body)["response"]["body"]
        items = resp.get("items")
        got = items.get("item", []) if isinstance(items, dict) else []
        rows += got
        if not got or len(rows) >= int(resp.get("totalCount") or 0):
            return rows
        page += 1


def _http_get(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "tagohub-pipeline"}), timeout=90) as r:
                return r.read().decode("utf-8")
        except Exception as e:  # noqa: BLE001
            print("재시도:", str(e)[:80].replace(urllib.parse.unquote(url.split("serviceKey=")[-1].split("&")[0]), "<KEY>"), file=sys.stderr)
            time.sleep(1.5 * (attempt + 1))
    raise SystemExit("호출에 계속 실패했습니다.")


def minute(text):
    return int(text[11:13]) * 60 + int(text[14:16])


def train_stops(rows, day):
    """한 날의 행들 → {열차번호: [(역, 분), ...]} (정차 순서대로, 자정을 넘으면 1440 이상)"""
    by = defaultdict(list)
    for r in rows:
        by[r["trn_no"]].append(r)
    iso = day.isoformat()
    out = {}
    for no, rs in by.items():
        rs.sort(key=lambda r: int(r["trn_run_sn"]))
        stops, prev, shift = [], None, 0
        for r in rs:
            t = r.get("trn_dptre_dt") or r.get("trn_arvl_dt")
            if not t:
                continue
            m = minute(t) + (1440 if t[:10] != iso else 0)
            if prev is not None and m < prev - 600:
                shift += 1440
            m += shift
            stops.append((r["stn_nm"].strip(), m))
            prev = m
        if len(stops) >= 2:
            out[str(int(no))] = stops
    return out


def same(a, b, tol=TOLERANCE_MIN):
    return [n for n, _ in a] == [n for n, _ in b] and all(abs(x[1] - y[1]) <= tol for x, y in zip(a, b))


DAY_CHARS = {"평일": "월화수목금", "토": "토", "일": "일"}
WEEK = "월화수목금토일"


def remark_of(tags):
    """운행한 날 태그들 → 운행요일 표기. 하나면 예전처럼 "실적평일"·"실적토"·"실적일", 여럿이면 "실적월화수목금토일"처럼 요일 글자를 모두.
    예전엔 평일과 같은 열차가 주말에 또 다니면 주말 표시를 버려서, 매일 다니는 열차가 "실적평일"로만 남아
    주말 지도에 열차가 1/3 만 보였음 (일요일 263편 vs 평일 873편, 2026-12-13)"""
    tags = list(dict.fromkeys(tags))
    if len(tags) == 1:
        return "실적" + tags[0]
    days = "".join(DAY_CHARS[t] for t in tags)
    return "실적" + "".join(c for c in WEEK if c in days)


def build_lines(days):
    """[(날짜, 태그, 행들)] → 파일 줄들 (번호 순). 정차역이 같고 시각이 5분 안으로 같으면 한 줄 (운행요일은 합침)"""
    kept = {}
    for day, tag, rows in days:
        for no, stops in train_stops(rows, day).items():
            cur = kept.setdefault(no, [])
            hit = next((o for o in cur if same(stops, o[1])), None)
            if hit:
                hit[0].append(tag)
                continue
            cur.append(([tag], stops))
    lines = []
    for no in sorted(kept, key=lambda n: (int(n) if n.isdigit() else 10**9, n)):
        for tags, stops in kept[no]:
            lines.append("\t".join([no, "", remark_of(tags), ";".join(f"{n}@{m}" for n, m in stops)]))
    return lines


# 정해진 날까지만 서는 임시 정차: 역 → 마지막 날 (코레일 공지. ITX-청춘 백양리역, 2027-02-14 까지. korail_official.py extra 로 넣음)
TEMP_STOPS = {"백양리": dt.date(2027, 2, 14)}


def end_temp_stops(lines, today, temp=TEMP_STOPS):
    """기간이 지난 임시 정차 역을 열차 줄에서 뺌 → (줄들, 고친 줄 수)"""
    gone = {n for n, last in temp.items() if today > last}
    out, fixed = [], 0
    for line in lines:
        f = line.split("\t")
        st = f[3].split(";") if len(f) > 3 else []
        keep = [i for i, s in enumerate(st) if s.rsplit("@", 1)[0] not in gone]
        if len(keep) < len(st):
            f[3] = ";".join(st[i] for i in keep)
            if len(f) > 4 and f[4]:
                arr = f[4].split(";")
                f[4] = ";".join(arr[i] for i in keep)
            line, fixed = "\t".join(f), fixed + 1
        out.append(line)
    return out, fixed


def days_of(remark):
    """운행요일 표기 → 요일 글자 집합"""
    r = remark[2:] if remark.startswith("실적") else remark
    if r in DAY_CHARS:
        return set(DAY_CHARS[r])
    return {c for c in r if c in WEEK}


def remark_from_days(ds):
    for tag, chars in DAY_CHARS.items():
        if ds == set(chars):
            return "실적" + tag
    return "실적" + "".join(c for c in WEEK if c in ds)


def widen(lines, days, tol=10):
    """이미 있는 시간표 줄들의 운행요일을 최근 운행 기록 [(날짜, 태그, 행들)] 에 맞춘다. 시각·종류·도착 칸은 그대로.
    그날 다닌 열차: 같은 번호·같은 정차역·시각이 [tol]분 안인 줄 하나에 그날을 넣고, 같은 번호의 다른 줄에선 뺀다
      (맞는 줄이 없으면 그 번호 줄들은 건드리지 않음).
    그날 안 다닌 번호: 그 번호 줄들에서 그날을 뺀다. 요일이 하나도 안 남은 줄은 지운다.
    그날 다닌 열차인데 그날 다니는 줄이 하나도 없으면 기록 시각 그대로 줄을 더한다 (계획 시각·도착 칸 없음).
    → (새 줄들 (번호 순), 바뀐 줄 수, {태그: 새로 더한 줄 수})"""
    rows = [l.split("\t") for l in lines]
    ds = [days_of(f[2]) for f in rows]
    by_no = defaultdict(list)
    for i, f in enumerate(rows):
        st = [s.rsplit("@", 1) for s in f[3].split(";")]
        by_no[f[0].strip()].append((i, [n for n, _ in st], [int(m) for _, m in st]))
    missing = {}
    for day, tag, rs in days:
        chars = set(DAY_CHARS[tag])
        trains = train_stops(rs, day)
        best_of = {}
        for no, stops in trains.items():
            names, mins = [n for n, _ in stops], [m for _, m in stops]
            best = None
            for i, n2, m2 in by_no.get(no, []):
                if n2 != names:
                    continue
                d = max(abs(a - b) for a, b in zip(mins, m2))
                if d <= tol and (best is None or d < best[0]):
                    best = (d, i)
            if best:
                best_of[no] = best[1]
        missing[tag] = 0
        for no, items in by_no.items():
            if no in trains and no not in best_of:
                continue
            for i, _, _ in items:
                if best_of.get(no) == i:
                    ds[i] |= chars
                else:
                    ds[i] -= chars
        # 그날 다녔는데 맞는 줄이 없고, 같은 번호의 어느 줄도 그날 다니지 않으면 기록 그대로 새 줄 (종류는 같은 번호 줄에서)
        for no, stops in trains.items():
            if no in best_of or any(ds[i] & chars for i, _, _ in by_no.get(no, [])):
                continue
            kind = next((rows[i][1] for i, _, _ in by_no.get(no, []) if rows[i][1]), "")
            rows.append([no, kind, "", ";".join(f"{n}@{m}" for n, m in stops)])
            ds.append(set(chars))
            by_no[no].append((len(rows) - 1, [n for n, _ in stops], [m for _, m in stops]))
            missing[tag] += 1
    out, changed = [], 0
    order = sorted(range(len(rows)), key=lambda i: (int(rows[i][0]) if rows[i][0].isdigit() else 10**9, rows[i][0], i))
    for f, d in ((rows[i], ds[i]) for i in order):
        if not d:
            changed += 1
            continue
        r = remark_from_days(d)
        if r != f[2]:
            changed += 1
            f = f[:2] + [r] + f[3:]
        out.append("\t".join(f))
    return out, changed, missing


def by_weekday(lines, runs, tol=10):
    """이미 있는 시간표 줄들의 운행요일을 요일마다 따로 맞춘다. runs: [(날짜, 행들)] 최근 2주 (요일마다 두 번).
    수요일 하루를 평일로 쳤더니 금요일에만 다니는 열차 80편이 빠지고 금요일에 안 다니는 46편이 나왔음 (2026-12-24 전국 점검).
    - 그 요일 두 번 모두 다녔는데 그 요일 줄이 없음 → 넣음. 정차역이 같고 [tol]분 안인 줄이 있으면 그 줄에 (계획 시각이 있는 줄 먼저),
      없으면 기록 시각으로 새 줄 (늦은 날이 섞이지 않게 두 번 중 이른 시각)
    - 두 번 모두 안 다녔는데 그 요일 줄이 있음 → 뺌. 한 번만 다닌 것(명절·임시)은 그대로
    → (새 줄들, {요일: [넣은 수, 뺀 수]}, 새로 만든 줄 수)"""
    rows = [l.split("\t") for l in lines]
    ds = [days_of(f[2]) for f in rows]
    by_no = defaultdict(list)
    for i, f in enumerate(rows):
        by_no[f[0].strip()].append(i)
    seen = defaultdict(list)
    for day, rs in runs:
        if rs:
            seen[WEEK[day.weekday()]].append(train_stops(rs, day))
    count, new = {}, 0
    for c in WEEK:
        if len(seen[c]) < 2:
            continue
        a, b = seen[c][-2:]
        count[c] = [0, 0]
        for no, items in by_no.items():
            if no not in a and no not in b:
                for i in items:
                    if c in ds[i]:
                        ds[i].discard(c)
                        count[c][1] += 1
        for no in a.keys() & b.keys():
            if any(c in ds[i] for i in by_no[no]):
                continue
            stops = b[no]
            if [n for n, _ in a[no]] == [n for n, _ in stops]:
                stops = [(n, min(m, k)) for (n, m), (_, k) in zip(stops, a[no])]
            best = None
            for i in by_no[no]:
                at = [s.rsplit("@", 1) for s in rows[i][3].split(";")]
                if [n for n, _ in at] != [n for n, _ in stops]:
                    continue
                d = max(abs(int(m) - k) for (_, m), (_, k) in zip(at, stops))
                k = (len(rows[i]) < 5, d)
                if d <= tol and (best is None or k < best[0]):
                    best = (k, i)
            if best:
                ds[best[1]].add(c)
            else:
                kind = next((rows[i][1] for i in by_no[no] if rows[i][1]), "")
                rows.append([no, kind, "", ";".join(f"{n}@{m}" for n, m in stops)])
                ds.append({c})
                by_no[no].append(len(rows) - 1)
                new += 1
            count[c][0] += 1
    order = sorted(range(len(rows)), key=lambda i: (int(rows[i][0]) if rows[i][0].isdigit() else 10**9, rows[i][0], i))
    out = []
    for i in order:
        if ds[i]:
            f = rows[i]
            out.append("\t".join(f[:2] + [remark_from_days(ds[i]) if ds[i] != days_of(f[2]) else f[2]] + f[3:]))
    return out, count, new


def day_times(rows, day):
    """하루 기록 → {번호: [[역, 도착분, 출발분]…]} (첫 역은 도착=출발, 끝 역은 출발=도착. 자정 넘으면 1440 이상)"""
    by, iso, out = defaultdict(list), day.isoformat(), {}
    for r in rows:
        by[str(r["trn_no"]).strip()].append(r)
    for no, rs in by.items():
        stops, prev = [], None
        for r in sorted(rs, key=lambda r: r.get("trn_arvl_dt") or r.get("trn_dptre_dt") or ""):
            at = [t and minute(t) + (1440 if t[:10] != iso else 0) for t in (r.get("trn_arvl_dt"), r.get("trn_dptre_dt"))]
            a, d = (at[0] if isinstance(at[0], int) else at[1]), (at[1] if isinstance(at[1], int) else at[0])
            if not isinstance(a, int):
                continue
            if prev is not None and a < prev:
                stops = []
                break
            stops.append([r["stn_nm"].strip(), a, max(a, d)])
            prev = stops[-1][2]
        if len(stops) >= 2 and no.isdigit():
            out[str(int(no))] = stops
    return out


def legs_of(stops):
    return {(a[0], a[2], b[0], b[1]) for a, b in zip(stops, stops[1:])}


def align_couples(lines, runs, gap=5):
    """중련(붙어 가는 두 열차)인데 시간표 시각이 서로 달라 지도에 따로 그려지는 것을 맞춘다 (사용자 보고 2026-12-27 KTX-산천 388·398).
    SRT 는 계획 시각이 공개되지 않아 하루치 기록이 시간표인데, 두 번호가 서로 다른 날 기록이면 몇 분씩 달랐음.
    기록에서 함께 다닌 날마다 두 구간 넘게 출발·도착이 분까지 같으면 중련. 두 열차 모두 함께 다닌 날들의 같은 자리(이른 쪽 1/5) 시각으로 바꾸므로
    함께 가는 구간의 시각이 저절로 같아짐. 계획 시각(도착 칸)이 있는 줄과 이미 맞는 짝은 그대로 → (새 줄들, 고친 짝들)"""
    rows = [l.split("\t") for l in lines]
    ds = [days_of(f[2]) for f in rows]
    days = [(WEEK[d.weekday()], day_times(rs, d)) for d, rs in runs if rs]
    both, share = {}, defaultdict(list)
    for k, (_, t) in enumerate(days):
        at = defaultdict(set)
        for no, st in t.items():
            for leg in legs_of(st):
                at[leg].add(no)
        n = defaultdict(int)
        for nos in at.values():
            nos = sorted(nos, key=int)
            for i, a in enumerate(nos):
                for b in nos[i + 1:]:
                    n[a, b] += 1
        for q, c in n.items():
            if c >= 2:
                share[q].append(k)
    for q in share:
        both[q] = sum(q[0] in t and q[1] in t for _, t in days)

    def table_legs(no, c):
        for i, f in enumerate(rows):
            if f[0] == no and c in ds[i]:
                st = [s.rsplit("@", 1) for s in f[3].split(";")]
                arr = f[4].split(";") if len(f) > 4 and f[4] else [m for _, m in st]
                return {(st[j][0], int(st[j][1]), st[j + 1][0], int(arr[j + 1])) for j in range(len(st) - 1)}
        return set()

    srt = {f[0] for f in rows if re.search(r"(^|;)S[가-힣]", f[3])}    # SRT 는 계획 시각이 공개되지 않음 (역 이름 앞에 S)
    fixed = []
    for q, ks in sorted(share.items(), key=lambda x: (int(x[0][0]), int(x[0][1]))):
        if len(ks) < 2 or len(ks) < both[q] * 0.9:
            continue
        # 함께 다닌 모든 날에 함께 간 구간 [역, 다음 역]
        real = set.intersection(*[{(x[0], x[2]) for x in legs_of(days[k][1][q[0]]) & legs_of(days[k][1][q[1]])} for k in ks])
        lack = []
        for c in sorted({days[k][0] for k in ks}, key=WEEK.index):
            a, b = table_legs(q[0], c), table_legs(q[1], c)
            planned = any(f[0] in q and f[0] not in srt and len(f) > 4 and c in ds[i] for i, f in enumerate(rows))
            if a and b and not planned and not real <= {(x[0], x[2]) for x in a & b}:
                lack.append(c)
        if len(real) < 2 or not lack:
            continue
        first = {a for a, _ in real}
        # 요일마다 시각이 다르면(주말에 늦게 떠남 등) 나눔
        start = lambda k: next(s[2] for s in days[k][1][q[0]] if s[0] in first)
        groups = []
        for c in lack:
            m = sorted(start(k) for k in ks if days[k][0] == c)
            m = m[len(m) // 2]
            g = next((g for g in groups if abs(g[0] - m) <= gap), None)
            if g:
                g[1].append(c)
            else:
                groups.append([m, [c]])
        for _, cs in groups:
            use = [k for k in ks if days[k][0] in cs]
            for no in q:
                recs = [days[k][1][no] for k in use]
                names = max((tuple(s[0] for s in r) for r in recs), key=[tuple(s[0] for s in r) for r in recs].count)
                recs = [r for r in recs if tuple(s[0] for s in r) == names]
                # 첫 역은 가장 잦은 출발 시각(1분 일찍 적힌 날이 있음), 그 뒤는 이른 쪽 1/5 (늦은 날에 끌려가지 않게)
                pick = lambda j, f: statistics.mode(r[0][2] for r in recs) if j == 0 else sorted(r[j][f] for r in recs)[len(recs) // 5]
                kind = next((f[1] for f in rows if f[0] == no and f[1]), "")
                for i, f in enumerate(rows):
                    if f[0] == no:
                        ds[i] -= set(cs)
                rows.append([no, kind, "", ";".join(f"{s}@{pick(j, 2)}" for j, s in enumerate(names)), ";".join(str(pick(j, 1)) for j in range(len(names)))])
                ds.append(set(cs))
        fixed.append((q, "".join(lack)))
    order = sorted((i for i in range(len(rows)) if ds[i]), key=lambda i: (int(rows[i][0]) if rows[i][0].isdigit() else 10**9, rows[i][0], i))
    return ["\t".join(rows[i][:2] + [remark_from_days(ds[i]) if ds[i] != days_of(rows[i][2]) else rows[i][2]] + rows[i][3:]) for i in order], fixed


def split_dates(lines):
    """→ (요일로 되풀이되는 줄들, 정해진 날짜에만 다니는 "날짜…" 줄들). 날짜 줄은 build_extra_trains.mjs 가 관리하므로 요일을 맞출 때 빼 둠
    (요일 글자가 없어 그대로 두면 "다니는 요일이 없는 줄"로 지워짐)"""
    dated = [l for l in lines if l.split("\t")[2].startswith("날짜")]
    return [l for l in lines if l not in dated], dated


def join_dates(lines, dated):
    """빼 둔 날짜 줄을 번호 자리에 다시 넣음"""
    return sorted(lines + dated, key=lambda l: int(l.split("\t")[0])) if dated else lines


def write_lines(path, lines):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    print(f"{len(lines)}줄 ({len({l.split(chr(9))[0] for l in lines})}개 열차번호) → {path}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--widen", action="store_true", help="시각은 그대로, 운행요일만 최근 기록에 맞춤")
    ap.add_argument("--bydays", action="store_true", help="시각은 그대로, 요일마다 최근 두 번의 기록에 맞춰 다니는 날만 고침")
    args = ap.parse_args(argv)
    key = read_key()
    if not key:
        raise SystemExit("TAGO_SERVICE_KEY 가 없습니다 (환경변수 또는 local.properties).")
    if args.bydays:
        today = dt.date.today()
        runs = [(d, fetch_day(key, d)) for d in (today - dt.timedelta(days=n) for n in range(14, 0, -1))]
        print("하루 열차 수:", ", ".join(f"{d:%m-%d}({WEEK[d.weekday()]}) {len({r['trn_no'] for r in rs})}" for d, rs in runs))
        old, dated = split_dates([l for l in open(args.out, encoding="utf-8").read().splitlines() if l.strip()])
        lines, count, new = by_weekday(old, runs)
        if not count:
            raise SystemExit("요일마다 두 번씩 받은 기록이 없어 파일을 바꾸지 않았습니다.")
        print("요일별 [넣음, 뺌]:", count, f"새 줄 {new}")
        lines, fixed = align_couples(lines, runs)
        print("시각을 맞춘 중련:", fixed)
        lines, ended = end_temp_stops(lines, today)
        print("임시 정차가 끝난 줄:", ended)
        write_lines(args.out, join_dates(lines, dated))
        return
    days = []
    for day, tag in pick_days(dt.date.today()):
        rows = fetch_day(key, day)
        print(f"{day} ({tag}): {len(rows)}행, 열차 {len({r['trn_no'] for r in rows})}편")
        if rows:
            days.append((day, tag, rows))
    if not days:
        raise SystemExit("받은 기록이 없어 파일을 바꾸지 않았습니다.")
    if args.widen:
        old, dated = split_dates([l for l in open(args.out, encoding="utf-8").read().splitlines() if l.strip()])
        lines, changed, missing = widen(old, days)
        lines = join_dates(lines, dated)
        print(f"운행요일을 바꾸거나 지운 줄 {changed}/{len(old)} → {len(lines)}줄, 새로 더한 줄 {missing}")
    else:
        lines = build_lines(days)
    write_lines(args.out, lines)


if __name__ == "__main__":
    main()
