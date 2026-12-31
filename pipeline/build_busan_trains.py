"""
부산 1~4호선·양산선 열차별 시각표 → app/src/main/assets/metro_trains.tsv 의 BS·YS 줄 (지도에 열차의 "시간표상 위치", 2026-12-30, 양산선 2026-12-31)

KRIC 에는 부산교통공사 시각표가 없어서(build_metro_trains.mjs), 이미 받아 둔 역별 시간표(subway_schedule.tsv, 국토교통부
SubwayInfo)를 이어 붙인다. 역별 시간표에는 열차 번호가 없지만 노선·요일·방향·종점이 같은 열차끼리는 서로 앞지르지 않으므로,
한 역을 떠난 열차는 다음 역의 "아직 짝이 없는 가장 이른 출발"이다. 다음 역에 [MAX_HOP]분 안에 없으면 거기서 끝난 열차로 본다.
중간 역에서 시작하는 열차는 앞 역에 짝이 없는 출발이다. 종점은 도착 시각이 따로 있고, 없으면 그 구간 평균 시간으로 만든다.
시각이 분 단위라 위치는 1분쯤 어긋날 수 있다.

    py pipeline/build_busan_trains.py --schedule <새 역별 시간표> --out <새 파일>   (매주 자료 작업: 앱 안 파일과 달라졌을 때만 씀)
    py pipeline/build_busan_trains.py          (metro_trains.tsv 의 BS 줄만 새로 씀. build_metro_trains.mjs 를 돌렸으면 다시 실행)
"""
import argparse
import collections
import datetime
import pathlib
import re
import statistics
import sys

import openings

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
DAY = {"01": "8", "02": "7", "03": "9"}
MAX_HOP = 7       # 이웃 역 사이는 길어야 4분쯤
DWELL_S = 25      # 역에 서 있는 시간
# 시각표가 아직 없는 새 종점: 앞 역에서 떠나는 열차는 여기서 (2호선 양산중앙, 시간은 어림). 이 역의 시각표가 나오면 쓰지 않음
NEW_END = {"MTRBS20243": ("MTRBS20244", openings.JUNGANG_S // 60)}
DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


def b36(n):
    s = ""
    while True:
        n, r = divmod(n, 36)
        s = DIGITS[r] + s
        if not n:
            return s


def times(text):
    """'9da 9mB' → [(분, 종점 번호)] (끝 글자 a·b·… 가 종점, 대문자는 그 역에서 끝나는 열차의 도착)"""
    return [(int(w[:-1], 36), ord(w[-1].lower()) - 97) for w in text.split()]


def norm(name):
    s = re.sub(r"\(.*?\)|[ .·ㆍ]", "", name)
    return s[:-1] if s.endswith("역") and len(s) > 2 else s


def chain(order, deps, least=None, most=MAX_HOP):
    """order: 가는 차례의 역, deps: 역 → [출발 분(오름차순)] (종점이 같은 열차들) → [[(역, 분)…]…].
    least: (역, 다음 역) → 적어도 걸리는 분. 그보다 일찍 떠나는 것은 그 역에서 시작하는 열차 (호포·신평 출발 열차가 앞 열차와 이어졌음)"""
    done, live, prev = [], [], None
    for s in order:
        need, prev = (least or {}).get((prev, s), 0), s
        left = collections.deque(sorted(deps.get(s, [])))
        if not left:
            done += live
            live = []
            continue
        nxt = []
        for tr in sorted(live, key=lambda x: x[-1][1]):
            t = tr[-1][1]
            while left and left[0] < t + need:   # 앞 역에 없던 출발: 여기서 시작하는 열차
                nxt.append([(s, left.popleft())])
            if left and left[0] - t <= most:
                tr.append((s, left.popleft()))
                nxt.append(tr)
            else:
                done.append(tr)
        nxt += [[(s, t)] for t in left]
        live = nxt
    return done + live


def least_hops(trains):
    """이웃 역 사이 가운데값보다 1분 짧은 것까지만 (시각이 분 단위라 1분은 흔들림). 2분 안쪽 구간은 같은 분에 떠나는 것도 있어 그대로"""
    d = collections.defaultdict(list)
    for tr in trains:
        for (a, t), (b, u) in zip(tr, tr[1:]):
            d[a, b].append(u - t)
    mid = {k: statistics.median_low(v) for k, v in d.items()}
    return {k: m - 1 if m >= 3 else 0 for k, m in mid.items()}


def hops(trains):
    """이웃 역 사이 평균 분"""
    d = collections.defaultdict(list)
    for tr in trains:
        for (a, t), (b, u) in zip(tr, tr[1:]):
            d[a, b].append(u - t)
    return {k: statistics.mean(v) for k, v in d.items()}


def smooth(tr, mean):
    """분만 있는 시각을 초로: 적힌 분 안에서, 이웃 역 평균 시간에 가장 가깝게 → [(역, 도착 초, 출발 초)…].
    (분만 쓰면 이웃 역이 같은 분에 떠나 순간이동하거나, 1분·3분을 오가며 빨랐다 느렸다 함)"""
    lo = [m * 60 for _, m in tr]
    hop = [mean.get((a, b), 2) * 60 for (a, _), (b, _) in zip(tr, tr[1:])]
    at = [x + 30 for x in lo]
    for _ in range(40):
        for i in range(len(at)):
            want = ([at[i - 1] + hop[i - 1]] if i else []) + ([at[i + 1] - hop[i]] if i + 1 < len(at) else [])
            at[i] = min(max(sum(want) / len(want), lo[i]), lo[i] + 59)
    out = []
    for i, (s, _) in enumerate(tr):
        t = round(at[i])
        arr = t if i == 0 else max(t - DWELL_S, (out[-1][2] + t) // 2)   # 아주 붙어 있으면 절반만 섬
        out.append((s, arr, t))
    return out


def build(schedule, stations):
    """→ (P 줄들, T 줄들, 알림들)"""
    pos, names, where = {}, {}, {}
    for l in stations:
        c = l.split("\t")
        if len(c) >= 6 and c[5] == "부산교통공사":
            for nm in c[1].split("|"):
                where[c[2][0], norm(nm)] = (float(c[3]), float(c[4]))
    table = collections.defaultdict(dict)   # (노선, 요일, 방향, 종점 역) → 역 → [분]
    codes = collections.defaultdict(set)
    for l in schedule:
        c = l.split("\t")
        if c[0] == "S" and c[1].startswith("MTRBS"):
            names[c[1]] = re.sub(r"\s*\(.*?\)", "", c[2])   # "노포(종합버스터미널)" → "노포" (지도 이름표)
            if (c[1][5], norm(c[2])) in where:
                pos[c[1]] = where[c[1][5], norm(c[2])]
        if c[0] != "T" or not c[1].startswith("MTRBS") or len(c) < 6:
            continue
        line = c[1][5]
        codes[line].add(c[1])
        ends = [e.split("~")[0] for e in c[4].split("|")]
        for m, e in times(c[5]):
            table[line, c[2], c[3], ends[e]].setdefault(c[1], []).append(m)
    p, t, notes = [], [], []
    for line in sorted(codes):
        ends = {e for (ln, *_, e) in table if ln == line}
        order = sorted(codes[line] | {e for e in ends if e in pos})      # 시각표 없는 새 종점도 (양산중앙)
        fresh = {a: b for a, b in NEW_END.items() if b[0] in ends and b[0] not in codes[line]}
        for s in order:
            if s not in pos:
                notes.append(f"좌표 없는 역 {s}")
                continue
            p.append("\t".join(["P", "BS", line, f"{line}호선", s[5:], names[s], str(pos[s][0]), str(pos[s][1])]))
        n = collections.Counter()
        found, ways = {}, {}
        for (ln, day, ud, end), deps in table.items():
            if ln != line or end not in order:
                if ln == line:
                    notes.append(f"{line}호선 종점 {end} 이 노선에 없음")
                continue
            # 종점보다 뒤 코드의 역에서 떠나면 거꾸로 가는 방향
            down = statistics.mean(order.index(s) for s in deps) > order.index(end)
            way = [s for s in (reversed(order) if down else order)]
            way = way[: way.index(end) + 1]
            ways[day, ud, end] = (way, deps)
        # 한 번 이어 역 사이 걸리는 시간을 알아낸 뒤, 그 시간으로 다시 이음
        least = least_hops([tr for way, deps in ways.values() for tr in chain(way, deps)])
        found = {k: (chain(way, deps, least), way) for k, (way, deps) in ways.items()}
        mean = {}
        for trains, _ in found.values():
            for k, v in hops(trains).items():
                mean.setdefault(k, []).append(v)
        mean = {k: statistics.mean(v) for k, v in mean.items()}
        for (day, ud, end), (trains, way) in sorted(found.items()):
            for tr in sorted(trains, key=lambda x: x[0][1]):
                if tr[0][0] in fresh and end != fresh[tr[0][0]][0]:
                    s, m = fresh[tr[0][0]]
                    tr = [(s, tr[0][1] - m), *tr]
                if len(tr) < 2 or tr[-1][0] not in way[-2:]:
                    n["끊김"] += 1
                    continue
                if tr[-1][0] != end:   # 종점 도착이 자료에 없음: 다른 열차들의 평균으로
                    tr.append((end, tr[-1][1] + round(mean.get((way[-2], end), 2))))
                stops = smooth(tr, mean)
                n[day] += 1
                no = f"{ud}{n[day]:03d}"
                t.append("\t".join(["T", "BS", line, DAY[day], no, ";".join(f"{s[5:]}@{b36(a)}@{b36(d)}" for s, a, d in stops)]))
        notes.append(f"{line}호선 역 {len(order)} 열차 {dict(n)}")
    return p, t, notes


def yangsan(schedule):
    """양산선 → (P 줄들, T 줄들, 알림들). 역 사이 시간이 하루 내내 거의 같아(openings.YS_GAPS, 출퇴근 때 1분 짧은 곳이 있음) 그것으로 잇고, 토요일 시각표가 따로 없으면 휴일 것으로"""
    ids = {"MTRYSY1" + c: (n, la, ln) for c, n, la, ln, _ in openings.LINE_YS}
    table = collections.defaultdict(dict)
    for l in schedule:
        c = l.split("\t")
        if c[0] == "T" and len(c) > 5 and c[1] in ids:
            table[c[2], c[3]][c[1]] = sorted(m for m, _ in times(c[5]))
    if not table:
        return [], [], ["양산선 시각표 없음"]
    for ud in "DU":
        if ("02", ud) not in table and ("03", ud) in table:
            table["02", ud] = table["03", ud]
    p = ["\t".join(["P", "YS", "Y1", "양산선", s[5:], n, str(la), str(ln)]) for s, (n, la, ln) in ids.items()]
    t, n = [], collections.Counter()
    for (day, ud), deps in sorted(table.items()):
        way = list(ids) if ud == "D" else list(ids)[::-1]
        gaps = dict(zip(zip(way, way[1:]), openings.YS_GAPS["N" if ud == "D" else "S"]))
        trains = chain(way, deps, {k: s // 60 - 1 for k, s in gaps.items()}, max(gaps.values()) // 60 + 1)
        for tr in sorted(trains, key=lambda x: x[0][1]):
            if len(tr) < 2 or tr[-1][0] != way[-1]:
                n["끊김"] += 1
                continue
            n[day] += 1
            stops = smooth(tr, {k: s / 60 for k, s in gaps.items()})
            t.append("\t".join(["T", "YS", "Y1", DAY[day], f"{ud}{n[day]:03d}", ";".join(f"{s[5:]}@{b36(a)}@{b36(d)}" for s, a, d in stops)]))
    return p, t, [f"양산선 역 {len(p)} 열차 {dict(n)}"]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--schedule", type=pathlib.Path, default=ASSETS / "subway_schedule.tsv")
    ap.add_argument("--out", type=pathlib.Path, default=ASSETS / "metro_trains.tsv")
    a = ap.parse_args(argv)
    read = lambda f: f.read_text(encoding="utf-8").splitlines()
    p, t, notes = build(read(a.schedule), read(ASSETS / "subway_stations.tsv"))
    print("\n".join(notes))
    now = read(ASSETS / "metro_trains.tsv")
    old = sum(1 for l in now if l.startswith("T\tBS\t"))
    if len(t) < old * 0.8:   # 역별 시간표를 덜 받았거나 모양이 바뀜: 지난 것 그대로
        print(f"부산 열차가 {old}편에서 {len(t)}편으로 크게 줄어 쓰지 않음")
        return 1
    yp, yt, more = yangsan(read(a.schedule))
    print("\n".join(more))
    p, t, made = p + yp, t + yt, {"BS", "YS"} if yt else {"BS"}      # 새 시간표에 양산선이 빠졌으면 지난 것 그대로
    rows = [l for l in now if l and l.split("\t")[1] not in made]
    rows = [l for l in rows if l[0] == "P"] + p + [l for l in rows if l[0] == "T"] + t
    if a.out != ASSETS / "metro_trains.tsv" and rows == [l for l in now if l and l[0] != "V"]:
        print("부산 열차 시각표가 앱 안 파일과 같음")
        return 0
    # 시간표를 받은 날 (화면에 "○○년 ○월에 받은 시간표")
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).strftime("%Y%m%d")
    rows = [l for l in now if l[:1] == "V" and l.split("\t")[1] not in made] + [f"V\t{op}\t{today}" for op in sorted(made)] + rows
    out = a.out
    out.write_bytes(("\n".join(rows) + "\n").encode("utf-8"))
    print(f"부산 역 {len(p)}개, 열차 {len(t)}편 → {out.name} ({out.stat().st_size // 1024}KB)")


if __name__ == "__main__":
    sys.exit(main())
