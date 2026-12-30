"""길찾기 지하철의 요일별 열차 (2026-12-30: 전에는 주말·공휴일에도 평일 시간표로 안내했음).

국가교통DB GTFS(rail.pkl.gz)는 평일 하루치라, 매주 새로 받는 역 시간표(subway_schedule.tsv: 역·요일·방향마다 출발 분과 종착역)로
평일·토·일 출발을 다시 만든다. 역 시간표에는 어느 역에 서는 열차인지가 없어서, GTFS 의 열차 차례(완행·급행·구간) 가운데
종착역이 같고 다음 역들의 시각표와 가장 잘 맞는 것을 고른다.

쓰기: python -I pipeline/transit_days.py check    # 평일로 만들어 GTFS 와 비교
"""
import gzip
import os
import pickle
import re
import sys
from bisect import bisect_left
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
DAYS = {"wk": "01", "sat": "02", "sun": "03"}
AHEAD = 5      # 다음 몇 역까지 맞춰 볼지
SLACK = 2      # 분

# GTFS 노선 이름 → 역 시간표 노선 이름, 역 번호 앞머리 (1~4호선은 지역마다 같은 이름)
LINES = {"RAIL:GTX-A": "GTX-A", "RAIL:경강선": "경강", "RAIL:경의중앙선": "경의중앙", "RAIL:경춘선": "경춘", "RAIL:공항철도": "공항",
         "RAIL:김포도시철도": "김포골드라인", "RAIL:대경선": "대경선", "RAIL:동해선": "동해", "RAIL:부산김해경전철": "부산김해경전철",
         "RAIL:서해선": "서해선", "RAIL:수인분당선": "수인분당", "RAIL:신림선": "신림선", "RAIL:신분당선": "신분당",
         "RAIL:용인경전철": "에버라인", "RAIL:우이신설경전철": "우이신설", "RAIL:의정부경전철": "의정부",
         "RAIL:인천1호선": "인천1호선", "RAIL:인천2호선": "인천2호선"}


def norm(name):
    n = re.sub(r"\(.*?\)|\[.*?\]", "", name or "").strip()
    n = re.sub(r"[\s·.ㆍ]", "", n)
    n = n[:-1] if n.endswith("역") and len(n) > 2 else n
    return {"서울역": "서울", "이수": "총신대입구", "4·19민주묘지": "419민주묘지", "당고개": "불암산"}.get(n, n)


def city_of(line):
    m = re.match(r"RAIL:(서울|부산|대구|광주|대전)(\d)호선$", line)
    return (m.group(1), m.group(2) + "호선") if m else (None, LINES.get(line))


def schedule(path):
    """→ 역 {번호: (이름, 노선)}, 출발 {(번호, 요일): [(분, 종착 이름, 상·하행)]} (종착만 하는 열차는 뺌)"""
    st, deps = {}, defaultdict(list)
    with open(path, encoding="utf-8") as f:
        for line in f:
            c = line.rstrip("\r\n").split("\t")
            if c[0] == "S":
                st[c[1]] = (norm(c[2]), c[3])
            elif c[0] == "T":
                ends = [norm(e.split("~", 1)[-1]) or st.get(e.split("~", 1)[0], ("",))[0] for e in c[4].split("|")]
                for t in c[5].split():
                    if t[-1].islower():
                        i = ord(t[-1]) - 97
                        if i < len(ends):
                            deps[(c[1], c[2])].append((int(t[:-1], 36), ends[i], c[3]))
    for v in deps.values():
        v.sort()
    return st, deps


def regions(st):
    """역 번호 앞머리 → 도시 (1~5호선 이름이 겹치는 곳): 그 앞머리의 역 이름으로 정함"""
    sure = {"종로3가": "서울", "잠실": "서울", "고속터미널": "서울", "서면": "부산", "동래": "부산", "덕천": "부산", "반월당": "대구", "두류": "대구", "명덕": "대구",
            "상무": "광주", "문화전당": "광주", "유성온천": "대전", "대전": "대전"}
    votes = defaultdict(Counter)
    for i, (n, l) in st.items():
        if n in sure and re.match(r"\d호선$", l):
            votes[re.match(r"[A-Z]+", i).group(0)][sure[n]] += 1
    return {k: v.most_common(1)[0][0] for k, v in votes.items()}


def build(rd, stops, lines_of, path):
    """rd = {"seqs", "deps"} (평일 GTFS), lines_of = {역: 노선 열쇠들} → {요일: {"seqs", "deps"}}, 센 것"""
    st, sched = schedule(path)
    reg = regions(st)
    ids = defaultdict(list)
    for i, (n, l) in st.items():
        # 코레일이 맡은 1·3·4호선 구간은 앞머리가 달라 도시를 모름 = 수도권
        city = reg.get(re.match(r"[A-Z]+", i).group(0), "서울") if re.match(r"\d호선$", l) else None
        ids[(city, l, n)].append(i)
    code = {}
    for s, lines in lines_of.items():
        got = set()
        for line in lines:
            city, l = city_of(line)
            got.update(ids.get((city, l, norm(stops[s][0])), ()) if l and s in stops else ())
        if got:
            code[s] = sorted(got)
    seqs = [tuple(q) for q in rd["seqs"]]
    at = defaultdict(lambda: defaultdict(list))        # 역 → 차례 → 평일 출발 분
    for a, dl in rd["deps"].items():
        for m, k in dl:
            at[a][k].append(m)
    for ks in at.values():
        for v in ks.values():
            v.sort()

    def gap(k, a, b):
        x, y = at[a].get(k), at[b].get(k)
        if not x or not y:
            return None
        d = sorted(q - p for p, q in zip(x, y)) if len(x) == len(y) else [y[len(y) // 2] - x[len(x) // 2]]
        return d[len(d) // 2]
    name = lambda s: norm(stops[s][0]) if s in stops else ""  # noqa: E731
    out, n = {}, Counter(stations=len(rd["deps"]), matched=sum(1 for a in rd["deps"] if a in code))
    # 다음 역까지 걸리는 분 (차례마다 한 번만)
    plan = {}

    def ahead(k, a):
        if (k, a) not in plan:
            q = seqs[k]
            i = q.index(a)
            r = []
            for b in q[i + 1:len(q) - 1][:AHEAD]:
                g = gap(k, a, b)
                if g is not None and b in code:
                    r.append((b, g))
            plan[(k, a)] = r
        return plan[(k, a)]
    def table(d):
        t = defaultdict(list)
        for s, cs in code.items():
            for c in cs:
                for m, e, ud in sched.get((c, d), ()):
                    t[(s, e, ud)].append(m)
        for v in t.values():
            v.sort()
        return t
    # 차례마다 상행인지 하행인지: 평일 같은 분에 떠나는 쪽이 많은 것 (2호선은 양쪽 다 성수행이라 종착역만으로는 모름)
    wk, votes = {k: set(v) for k, v in table("01").items()}, defaultdict(Counter)
    for a, dl in rd["deps"].items():
        for m, k in dl:
            for ud in "UD":
                votes[k][ud] += any(m + x in wk.get((a, name(seqs[k][-1]), ud), ()) for x in (0,))
    way = {k: "U" if v["U"] > v["D"] * 1.5 else "D" if v["D"] > v["U"] * 1.5 else "" for k, v in votes.items()}
    for day, d in DAYS.items():
        times = table(d)

        def near(s, e, m):
            v = times.get((s, *e))
            if not v:
                return False
            i = bisect_left(v, m - SLACK)
            return i < len(v) and v[i] <= m + SLACK
        res = {}
        for a in rd["deps"]:
            if a not in code or not any(sched.get((c, d)) for c in code[a]):
                res[a] = list(rd["deps"][a]) if day == "wk" else []
                n[day + " 시간표 없는 역"] += 1
                continue
            by_end = defaultdict(list)
            for k in at[a]:
                by_end[name(seqs[k][-1])].append(k)
            rows = []
            for e, ud in sorted({(e, ud) for c in code[a] for _, e, ud in sched.get((c, d), ())}):
                v = times[(a, e, ud)]
                # GTFS 에 없는 종착역(연장된 역, 이름이 빈 것)이면 이 역의 같은 방향 차례에서 시각으로만 고르고, 절반도 안 맞으면 버림.
                # 같은 방향 차례가 없으면(예전 종점에서 새 역으로 떠나는 것) 반대 방향에 섞지 않고 버림
                known = e in by_end
                cand = [k for k in by_end.get(e) or at[a] if way.get(k, "") in ("", ud)] or by_end.get(e) or []
                for m in v:
                    best, bs = None, None
                    for k in cand:
                        nx = ahead(k, a)
                        hit = sum(near(b, (e, ud), m + g) for b, g in nx)
                        w = at[a][k]
                        i = bisect_left(w, m)
                        close = min((abs(w[j] - m) for j in (i - 1, i) if 0 <= j < len(w)), default=999)
                        sc = (hit / len(nx) if nx else 0.5, -min(close, 30), len(w))
                        if bs is None or sc > bs:
                            best, bs = k, sc
                    # 다음이 바로 종점이라 견줄 역이 없으면(0.5) 방향만 보고 씀
                    if bs is None or (not known and bs[0] < 0.6 and (ahead(best, a) or way.get(best) != ud)):
                        n[day + " 차례 없는 출발"] += 1
                        continue
                    rows.append((m, best))
                    n[day + " 출발"] += 1
                    if bs[0] < 0.5:
                        n[day + " 잘 안 맞음"] += 1
            res[a] = sorted(set(rows))
        out[day] = {"seqs": seqs, "deps": res}
    # 토요일 줄이 없는 역은 휴일과 같은 시간표 (수도권 등, 역 화면과 같은 규칙)
    out["sat"]["deps"] = {a: v or out["sun"]["deps"][a] for a, v in out["sat"]["deps"].items()}
    # 평일이 GTFS 의 70% 도 안 되면 이 역은 시간표가 모자란 것: 세 요일 모두 평일 GTFS 로 두고, 주말 조각에는 "wk" 에 적어 웹·앱이 알림
    kept = [a for a, dl in rd["deps"].items() if len(out["wk"]["deps"][a]) < len(dl) * 0.7 or not out["sun"]["deps"][a]]
    for a in kept:
        for day in DAYS:
            out[day]["deps"][a] = list(rd["deps"][a])
    out["kept"] = kept
    return out, n


def lines(patterns):
    """역 → 지나는 지하철 노선들 (일산~대곡처럼 두 노선이 같은 역을 쓰는 곳이 있음)"""
    out = defaultdict(set)
    for p in patterns:
        if p["line"].startswith("RAIL:"):
            for s in p["stops"]:
                out[s].add(p["line"])
    return out


def inputs(cache, schedule_path):
    with gzip.open(os.path.join(cache, "rail.pkl.gz"), "rb") as f:
        rd = pickle.load(f)
    with gzip.open(os.path.join(cache, "patterns.pkl.gz"), "rb") as f:
        d = pickle.load(f)
    return rd, d["stops"], lines(d["patterns"]), schedule_path


def check(cache=os.path.join(HERE, "cache", "transit"), path=os.path.join(HERE, "..", "app", "src", "main", "assets", "subway_schedule.tsv")):
    rd, stops, lines_of, path = inputs(cache, path)
    out, n = build(rd, stops, lines_of, path)
    line_of = {s: sorted(v)[0] for s, v in lines_of.items()}
    print("원래 것을 쓰는 역:", [stops[s][0] for s in out["kept"]])
    for k, v in sorted(n.items()):
        print(k, f"{v:,}")
    # 평일: 같은 역·같은 분에 GTFS 에도 있는 출발이 같은 차례를 골랐는지, 노선마다
    same, diff, only = Counter(), Counter(), Counter()
    after = lambda k, a: rd["seqs"][k][rd["seqs"][k].index(a):][:9]  # noqa: E731
    for a, rows in out["wk"]["deps"].items():
        g = defaultdict(set)
        for m, k in rd["deps"][a]:
            g[m].add(k)
        for m, k in rows:
            line = line_of[a]
            if m not in g:
                only[line] += 1
            elif any(after(x, a) == after(k, a) for x in g[m]):
                same[line] += 1
            else:
                diff[line] += 1
    for line in sorted(set(line_of.values())):
        un = sorted({stops[s][0] for s, l in line_of.items() if l == line and not out["sun"]["deps"].get(s)})
        w = [sum(len(out[d]["deps"].get(s, ())) for s, l in line_of.items() if l == line) for d in DAYS]
        print(line[5:], "같음", same[line], "다름", diff[line], "GTFS 에 없는 분", only[line], "GTFS", sum(len(rd["deps"].get(s, ())) for s, l in line_of.items() if l == line), "평일/토/일", w, "휴일 없는 역", len(un), un[:5])


if __name__ == "__main__":
    {"check": check}[sys.argv[1]](*sys.argv[2:])
