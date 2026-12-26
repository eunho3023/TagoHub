"""지하철 환승 안내(빠른 환승 칸·문, 엘리베이터 이동 순서) → app/src/main/assets/subway_transfer.json

자료: 국토교통부 철도역 빠른 환승 정보(공공데이터포털 15151816, 2026-11-13)·철도역 환승 이동경로 정보(15130556, 2026-08-11).
둘 다 이용허락범위 제한 없음. 쓰는 법: python pipeline/build_transfer.py [<15151816 csv> <15130556 csv>]  (없으면 포털에서 받음)

원본은 열차 방향을 종착역이나 다음 역 이름으로 적음. 길찾기 경로는 탄 역들만 알므로 노선망(cache/transit/tiles)의 역 차례로
「바로 앞 역에서 와서 → 갈아탄 뒤 다음 역으로」로 바꿈. 급행은 앞뒤 역이 달라 그 이름도 함께 적음.
서울교통공사 환승 안내(subway_station_facilities.tsv)와 크게 다른 빠른 환승 칸은 뺌.
꼴: {"v":1, "door": {"부산1호선|서면": [[[앞 역…], "부산2호선", [다음 역…], ["6-1"]]…]}, "lift": {같은 열쇠: [[[앞 역…], 노선, [다음 역…], ["…엘리베이터 탑승", …]]…]}}
다음 역이 빈 목록이면 어느 쪽으로 타든 같은 칸.
역 이름은 괄호·띄어쓰기를 뺀 것 (웹 subwaytransfer.js·앱 SubwayTransfer.kt 의 name 과 같게).
"""
import collections
import csv
import glob
import io
import json
import pathlib
import re
import sys
import urllib.request

HERE = pathlib.Path(__file__).parent
OUT = HERE.parent / "app/src/main/assets/subway_transfer.json"
DOOR, LIFT = "15151816", "15130556"

ALIAS = {"이수": "총신대입구", "불암산": "당고개", "뚝섬유원지": "자양", "급행석계": "석계"}
LINES = {"공항철도": "공항철도", "신분당선": "신분당선", "부산김해경전철": "부산김해경전철", "용인에버라인": "용인경전철", "우이신설": "우이신설경전철",
         "의정부경전철": "의정부경전철", "인천1호선": "인천1호선", "인천2호선": "인천2호선", "경강": "경강선", "경의중앙": "경의중앙선", "경춘": "경춘선",
         "동해": "동해선", "수인분당": "수인분당선", "서해": "서해선", "신림선": "신림선", "GTX-A": "GTX-A", "김포골드라인": "김포도시철도",
         "우이신설선": "우이신설경전철", "GTXA": "GTX-A", "수인선": "수인분당선", "의정부": "의정부경전철", "에버라인(용인경전철)": "용인경전철"}


def name(s):
    s = re.sub(r"\([^)]*\)|\s", "", str(s or ""))
    s = re.sub(r"역$", "", s) if len(s) > 2 and s != "서울역" else "서울" if s == "서울역" else s
    return ALIAS.get(s, s)


def line_of(operator, line):
    m = re.fullmatch(r"(\d)호선", line)
    if not m:
        return LINES.get(line)
    return ("부산" if "부산" in operator else "대구" if "대구교통" in operator else "서울") + line


def patterns():
    """노선 이름 → 역 이름 차례들 (운행 묶음마다)"""
    out = collections.defaultdict(set)
    for f in glob.glob(str(HERE / "cache/transit/tiles/[0-9]*.json")):
        t = json.load(open(f, encoding="utf-8"))
        for p in t.get("pats", []):
            if t["stops"][p[7][0]][0].startswith("RS_ACC1_S"):
                seq = []
                for k in p[7]:
                    n = name(t["stops"][k][1])
                    if not seq or seq[-1] != n:
                        seq.append(n)
                out[p[2]].add(tuple(seq))
    return out


class Line:
    """노선 하나: 이웃 역(급행이 건너뛴 것은 뺌)과 방향 찾기"""
    def __init__(self, seqs):
        self.seqs = seqs
        pairs = {(s[i], s[i + 1]) for s in seqs for i in range(len(s) - 1)}
        skip = set()
        for s in seqs:
            for i in range(len(s)):
                for j in range(i + 2, min(i + 12, len(s))):
                    if s[i] != s[j] and (s[i], s[j]) in pairs and len(set(s[i:j + 1])) == j - i + 1:
                        skip.add((s[i], s[j]))
        self.near = collections.defaultdict(set)
        for a, b in pairs - skip:
            if (b, a) not in skip:
                self.near[a].add(b)
                self.near[b].add(a)

    def hop(self, a, b):
        """a 에서 b 쪽으로 갈 때 바로 다음 역. 길이가 같은 두 길이면(고리 맞은편) None"""
        if b in self.near[a]:
            return b
        best = {}
        for first in self.near[a]:
            seen, line, d = {a, first}, [first], 1
            while line and b not in line:
                line = [n for x in line for n in self.near[x] if n not in seen and not seen.add(n)]
                d += 1
            if line:
                best[first] = d
        if not best:
            return None
        m = min(best.values())
        got = [k for k, v in best.items() if v == m]
        return got[0] if len(got) == 1 else None

    def before(self, at, to):
        """at 에서 to(이웃 역) 쪽으로 가는 열차가 at 바로 앞에 서는 역들"""
        return sorted({s[i - 1] for s in self.seqs for i in range(1, len(s) - 1) if s[i] == at and s[i + 1] != s[i - 1] and self.hop(at, s[i + 1]) == to})

    def ending(self, at):
        """at 이 끝 역인 열차가 바로 앞에 서는 역들"""
        return sorted({s[-2] for s in self.seqs if len(s) > 1 and s[-1] == at})

    def after(self, at, to):
        """at 에서 to(이웃 역) 쪽으로 가는 열차의 다음 역들"""
        return sorted({s[i + 1] for s in self.seqs for i in range(len(s) - 1) if s[i] == at and self.hop(at, s[i + 1]) == to})


# 2호선 고리: 원본이 종착역을 "시청"(역 번호가 작아지는 쪽)·"충정로"(커지는 쪽) 처럼 적어 역 번호 차례로 가림
LOOP = "서울2호선"


def loop_order(pats):
    """노선망에서 2호선 고리 한 바퀴: 시청 → 을지로입구 → … → 충정로"""
    for s in pats.get(LOOP, ()):
        for i, n in enumerate(s[:-1]):
            if n == "시청" and s[i + 1] == "을지로입구" and "시청" in s[i + 1:]:
                return list(s[i:s.index("시청", i + 1)])
    return []


def toward(lines, order, line, at, last):
    """at 역에서 종착역 last 로 가는 쪽의 이웃 역. 종착역이 at 이면 at (끝 역)"""
    if line == LOOP and at in order and last in order:
        i, j = order.index(at), order.index(last)
        up = last == order[-1] or (last != order[0] and j > i)
        return order[(i + (1 if up else -1)) % len(order)]
    if at == last:
        return at
    if last in lines[line].near[at]:
        return last
    return lines[line].hop(at, last)


def arrivals(ln, at, to):
    # 끝 역(이웃이 하나)은 "모란에서 수진 방면"처럼 적혀 있어도 그 이웃에서 와서 끝나는 열차뿐
    if to == at or (to and len(ln.near[at]) == 1):
        return ln.ending(at)
    return ln.before(at, to) if to else []


def build(door_rows, lift_rows, pats, order):
    lines = {k: Line(v) for k, v in pats.items()}
    door, lift, miss = {}, {}, collections.Counter()
    got = collections.defaultdict(set)
    blank = []
    for r in door_rows:
        a, b = line_of(r["철도운영기관명"], r["노선명"]), line_of(r["환승철도운영기관"], r["환승선명"])
        at, nxt = name(r["역명"]), name(r["환승이후역명"])
        car, gate = r["차량순서"].strip(), r["차량출입문번호"].strip()
        if a not in lines or b not in lines or at not in lines[a].near or at not in lines[b].near:
            miss[f"역·노선 없음 {r['노선명']} {r['역명']} → {r['환승선명']}"] += 1
            continue
        if not car or not gate:
            continue
        # 갈아탄 뒤 다음 역: 비었거나 틀리면 그 열차의 종착역(환승기점역명) 쪽. 둘 다 비면 "" = 어느 쪽이든
        end = name(r["환승기점역명"])
        if nxt not in lines[b].near[at]:
            to2 = toward(lines, order, b, at, nxt) if nxt and nxt != at else toward(lines, order, b, at, end) if end else ""
            if to2 is None or to2 == at:
                miss[f"다음 역을 모름 {a} {at} → {b} {nxt} {end}"] += 1
                continue
            nxt = to2
        if not r["종착역명"].strip():
            blank.append((a, at, b, nxt, f"{car}-{gate}"))
            continue
        to = toward(lines, order, a, at, name(r["종착역명"]))
        if not to:
            miss[f"방향 모름 {a} {at} {r['종착역명']}"] += 1
            continue
        got[(a, at, to, b, nxt)].add(f"{car}-{gate}")
    # 종착역이 빈 줄: 같은 환승의 다른 줄이 한쪽 방향이면 나머지 방향
    for a, at, b, nxt, g in blank:
        known = {k[2] for k in got if (k[0], k[1], k[3], k[4]) == (a, at, b, nxt)}
        rest = lines[a].near[at] - known
        if len(known) == 1 and len(rest) == 1:
            got[(a, at, "?" + next(iter(rest)), b, nxt)].add(g)
        else:
            miss[f"종착역이 빔 {a} {at} → {b}"] += 1
    for (a, at, to, b, nxt), gates in sorted(got.items()):
        prev, after = arrivals(lines[a], at, to.lstrip("?")), lines[b].after(at, nxt) if nxt else []
        # 칸이 셋 넘게 적힌 곳은 어느 칸이나 비슷한 곳(짧은 열차·마주 보는 승강장)이라 안내할 것이 없음
        if prev and (after or not nxt) and len(gates) <= 2:
            door.setdefault(f"{a}|{at}", []).append([prev, b, after, sorted(gates, key=lambda g: [int(x) for x in g.split("-")])])
        elif not prev or (nxt and not after):
            miss[f"열차 차례 없음 {a} {at} {to} → {b} {nxt}"] += 1
    # 엘리베이터 이동 순서: 순서가 1 로 돌아오면 새 묶음. 첫 줄 "공항철도 계양 방면"에서 내려 마지막 줄 "인천2호선 독정 방면"을 탐
    groups = []
    for r in lift_rows:
        if r["환승이동순서"].strip() == "1" or not groups:
            groups.append([])
        groups[-1].append(r)
    for g in groups:
        a, at = line_of(g[0]["철도운영기관코드"], g[0]["선명"]), name(g[0]["역명"])
        first = g[0]["환승이동내용"] or g[0]["이동내용상세"]
        one = [at] if re.search(r"종착|종점|당역", first + g[0]["이동내용상세"]) else re.findall(r"(\S+)\s*방면", re.sub(r"종로 3가", "종로3가", first))
        end = re.fullmatch(r"\s*(\S+)\s+(.+?)\s*방면(?:\s*승강장)?\s*", g[-1]["환승이동내용"] or "")
        if a not in lines or at not in lines[a].near or not one or not end:
            miss[f"엘리베이터: 꼴이 다름 {g[0]['선명']} {g[0]['역명']}"] += 1
            continue
        b = line_of(g[0]["철도운영기관코드"] if re.match(r"(BS|DG|BG)", g[0]["철도운영기관코드"]) else "", re.sub(r"^(수인분당|경의중앙|경춘|경강|서해|동해)선$", r"\1", end[1]))
        if b not in lines or at not in lines[b].near:
            miss[f"엘리베이터: 노선에 없음 {a} {at} → {end[1]}"] += 1
            continue
        # "혜화/동대문역사문화공원" 처럼 두 방향을 함께 적은 것은 둘 다
        split = lambda s: {name(x) for x in re.split(r"[/·ㆍ,]", s) if name(x)}
        prev = sorted({p for q in split(one[0]) for p in arrivals(lines[a], at, toward(lines, order, a, at, q))})
        after = sorted({n for q in split(end[2]) if q != at for n in lines[b].after(at, toward(lines, order, b, at, q))})
        if not prev or not after:
            miss[f"엘리베이터: 방향 모름 {a} {at} {one[0]} → {b} {end[2]}"] += 1
            continue
        steps = [re.sub(r"\s+", " ", re.sub(r"^\s*\d+\)\s*", "", r["이동내용상세"])).strip() for r in g[1:]]
        steps = [s for s in steps if s and not s.startswith("승차")]
        rows = lift.setdefault(f"{a}|{at}", [])
        if prev and after and any("엘리베이터" in s for s in steps) and not any(x[:3] == [prev, b, after] for x in rows):
            rows.append([prev, b, after, steps])
    return door, {k: v for k, v in lift.items() if v}, miss


def seoul_doors(path=HERE.parent / "app/src/main/assets/subway_station_facilities.tsv"):
    """서울교통공사 '환승 안내' (역 시설 자료) → [(노선, 역, 가는 쪽 이웃 역, 갈아탈 노선, 그 다음 역, 칸, 문)]"""
    out = []
    bare = lambda s: name(re.sub(r"\s*(방면|방향).*", "", s))
    for l in open(path, encoding="utf-8"):
        r = l.rstrip("\n").split("\t")
        m = len(r) > 4 and r[3] == "환승 안내" and re.match(r"(\S+) 환승 \((.*?)\) · 내리는 곳 (\d+)호차 (\d+)번 문 \((.*?)\)", r[4])
        if m:
            l2 = m[1] + "호선" if m[1].isdigit() else m[1]
            out.append(("서울" + r[1], name(r[2]), bare(m[5]), line_of("", l2 if l2.endswith("호선") else re.sub("선$", "", l2)) or l2, bare(m[2]), int(m[3]), int(m[4])))
    return out


def drop_conflicts(door, lines, seoul, apart=3):
    """서울교통공사 값과 문 [apart]개 넘게 다른 안내는 뺌 (어느 쪽이 맞는지 모름, 방향이 뒤집힌 것도 있음). (견준 수, 뺀 수)"""
    seen, bad = 0, set()
    for a, at, to, b, nxt, car, gate in seoul:
        prev = set(arrivals(lines[a], at, to)) if a in lines and at in lines[a].near else set()
        for k, x in enumerate(door.get(f"{a}|{at}", [])):
            if x[1] == b and prev & set(x[0]) and (not x[2] or nxt in x[2]):
                seen += 1
                if min(abs((car - int(g.split("-")[0])) * 4 + gate - int(g.split("-")[1])) for g in x[3]) > apart:
                    bad.add((f"{a}|{at}", k))
    for key in {k for k, _ in bad}:
        door[key] = [x for i, x in enumerate(door[key]) if (key, i) not in bad]
        if not door[key]:
            del door[key]
    return seen, len(bad)


def fetch(pk):
    def get(u):
        with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 TagoHub-pipeline"}), timeout=120) as r:
            return r.read()
    uddi = re.search(r"uddi:[0-9a-f-]+(?:_\d+)?", get(f"https://www.data.go.kr/data/{pk}/fileData.do").decode("utf-8", "replace"))[0]
    meta = json.loads(get(f"https://www.data.go.kr/tcs/dss/selectFileDataDownload.do?publicDataPk={pk}&publicDataDetailPk={uddi}&fileDetailSn=1"))
    return get(f"https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId={meta['atchFileId']}&fileDetailSn=1")


def main():
    bodies = [open(p, "rb").read() for p in sys.argv[1:3]] if len(sys.argv) > 2 else [fetch(DOOR), fetch(LIFT)]
    rows = [list(csv.DictReader(io.StringIO(b.decode("cp949")))) for b in bodies]
    pats = patterns()
    door, lift, miss = build(*rows, pats, loop_order(pats))
    for k, n in sorted(miss.items()):
        print("  못 이음:", k, n)
    print("서울교통공사 값과 견준 수·달라서 뺀 수:", *drop_conflicts(door, {k: Line(v) for k, v in pats.items()}, seoul_doors()))
    nd, nl = sum(map(len, door.values())), sum(map(len, lift.values()))
    print(f"빠른 환승 {len(door)}역 {nd}가지, 엘리베이터 {len(lift)}역 {nl}가지 (못 이은 줄 {sum(miss.values())})")
    if nd < 600 or nl < 500:
        sys.exit("너무 적어 멈춤")
    OUT.write_text(json.dumps({"v": 1, "door": door, "lift": lift}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    print(f"{OUT.name} {OUT.stat().st_size // 1024}KB")


if __name__ == "__main__":
    main()
