"""코레일이 올린 공식 시간표(xlsx)로 우리 시간표를 견주고 고친다. 인터넷·키 없이 받은 파일만 읽음.

  python pipeline/korail_official.py trains <KTX.xlsx> <일반열차.xlsx> [--write]   train_timetable.tsv 와 견줌 (--write 면 고침)
  python pipeline/korail_official.py extra <임시정차.xlsx> <역> [--write]           ITX-청춘 임시정차 역을 넣음 (공식 표의 "변경후")
  python pipeline/korail_official.py donghae <동해선.xlsx>                          static_times/donghae_*.tsv 를 만듦 (openings.py 가 읽음)

받는 곳: https://www.korail.com/ticket/reserve/train-timeTable (열차운임/시간표). 새 파일이 올라오면 받아서 다시 돌림.
- 정차역이 같은 줄만 고침. 한 역이라도 3분 넘게 다르거나 계획 시각(도착 칸)이 없는 줄에 공식 시각을 넣음.
  SRT(수서발)는 다른 공공 자료에 계획 시각이 없어 지난 운행 기록을 썼고, 늦은 날 기록이 시간표가 된 것도 있었음 (토요일 KTX 102 가 35분 늦게, 2026-12-28)
- 공식 표에는 역마다 출발 시각만 있어, 도착은 우리 줄의 서 있는 시간(없으면 1분)을 뺌
"""
import collections
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIMETABLE = ROOT / "app/src/main/assets/train_timetable.tsv"
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
RID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
WEEK = "월화수목금토일"


def book(path):
    """xlsx → {시트 이름: [{칸 번호: 글}…]} (줄 번호 순, 빈 줄도 자리 차지)"""
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        shared = ["".join(t.text or "" for t in si.iter(NS + "t")) for si in ET.fromstring(z.read("xl/sharedStrings.xml"))]
    rel = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    out = {}
    for s in ET.fromstring(z.read("xl/workbook.xml")).iter(NS + "sheet"):
        rows = {}
        for r in ET.fromstring(z.read("xl/" + rel[s.get(RID)].lstrip("/").replace("xl/", ""))).iter(NS + "row"):
            d = {}
            for c in r.iter(NS + "c"):
                k = 0
                for ch in re.match(r"[A-Z]+", c.get("r")).group():
                    k = k * 26 + ord(ch) - 64
                v = c.find(NS + "v")
                x = v.text if v is not None else "".join(t.text or "" for t in c.iter(NS + "t"))
                if c.get("t") == "s" and v is not None:
                    x = shared[int(x)]
                if x and x.strip():
                    d[k - 1] = re.sub(r"\s", "", x)
            rows[int(r.get("r"))] = d
        out[s.get("name").strip()] = [rows.get(i, {}) for i in range(1, max(rows, default=0) + 1)]
    return out


def minute(v):
    """엑셀 시각(하루=1) → 분. 0·빈칸·글자는 None"""
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return int(x * 1440 + 0.01) if x > 0 else None      # 30초는 버림 (국토교통부 자료와 같음)


def key(name):
    """역 이름 맞추기: "S수서" → 수서, "판교(경기)" → 판교"""
    n = re.sub(r"\s|\(.*?\)", "", name)
    n = n[1:] if re.match(r"S[가-힣]", n) else n
    return "여수엑스포" if n == "여수EXPO" else n


def days(note):
    d = {c for c in note if c in WEEK} if re.fullmatch(f"[{WEEK}]+", note) else set()
    return d or set(WEEK)


def ktx(sheets):
    """줄 = 열차 한 편, 칸 = 역. → {번호: [(다니는 날, [(역, 분)…])]}"""
    out = collections.defaultdict(list)
    for rows in sheets.values():
        head = None
        for d in rows:
            nos = [k for k, v in d.items() if v == "열차번호"]
            if nos:
                head = (nos, d)
                continue
            if not head:
                continue
            for i, k in enumerate(head[0]):
                end = head[0][i + 1] if i + 1 < len(head[0]) else 10 ** 6
                if not re.fullmatch(r"\d+(\.0)?", d.get(k, "")):
                    continue
                stops, note = [], ""
                for c in sorted(x for x in head[1] if k < x < end):
                    name = head[1][c]
                    if name.startswith("비고"):
                        note = d.get(c, "")
                    elif name != "편성" and minute(d.get(c)) is not None:
                        stops.append((key(name), minute(d[c])))
                if len(stops) > 1:
                    out[str(int(float(d[k])))].append((days(note), stops))
    return dict(out)


def general(sheets):
    """칸 = 열차 한 편, 줄 = 역 (한 시트에 하행·상행 표가 옆으로 붙어 있으면 역 이름 칸도 둘). 여러 노선에 걸친 열차는 시트마다 조금씩 있어 합침"""
    at, day = collections.defaultdict(dict), collections.defaultdict(set)
    for sheet, rows in sheets.items():
        cur = {}
        for d in rows:
            heads = sorted(k for k, v in d.items() if v == "열차번호")
            if heads and sheet != "보는방법":
                cur = {k: (str(int(float(v))), max(h for h in heads if h < k)) for k, v in d.items()
                       if k > heads[0] and re.fullmatch(r"\d+(\.0)?", v)}
                continue
            for k, (no, h) in cur.items():
                name = d.get(h, "")
                if name == "비고":
                    if re.fullmatch(f"[{WEEK}]+", d.get(k, "")):
                        day[no] |= set(d[k])
                elif re.search("[가-힣]", name) and "도착" not in name and minute(d.get(k)) is not None:
                    at[no].setdefault(key(name), minute(d[k]))
            if "비고" in d.values():
                cur = {}
    return {no: [(day[no] or set(WEEK), list(s.items()))] for no, s in at.items() if len(s) > 1}


def table_days(remark):
    r = re.sub("^실적", "", remark)
    return set("월화수목금") if r == "평일" else {c for c in r if c in WEEK}


def fit(lines, official):
    """→ (고친 줄들, [(번호, 요일, 가장 큰 차이)], [(번호, 까닭)])"""
    out, fixed, odd = [], [], []
    for line in lines:
        f = line.split("\t")
        out.append(line)
        mine = [s.rsplit("@", 1) for s in f[3].split(";")]
        ds = table_days(f[2])
        cand = [dict(s) for d, s in official.get(f[0], []) if ds & d]
        if not cand:
            odd.append((f[0], "그 요일에 공식 표에 없음" if f[0] in official else "공식 표에 없음"))
            continue
        names = [key(n) for n, _ in mine]
        s = next((c for c in cand if set(c) == set(names)), None)
        if s is None:
            odd.append((f[0], "정차역이 다름: 공식에만 " + ",".join(x for x in cand[0] if x not in names) + " / 우리만 " + ",".join(x for x in names if x not in cand[0])))
            continue
        dep = [int(m) for _, m in mine]
        new = []
        for n in names:                                         # 공식 표는 0~24시, 우리는 자정을 넘으면 1440 이상
            m = s[n]
            while new and m < new[-1]:
                m += 1440
            new.append(m)
        if any(b - a > 720 for a, b in zip(new, new[1:])):
            odd.append((f[0], "공식 시각 순서가 이상함"))
            continue
        gap = max(abs((a - b + 720) % 1440 - 720) for a, b in zip(dep, new))
        if len(f) > 4 and f[4] and gap < 3:
            continue
        arr = [int(x) for x in f[4].split(";")] if len(f) > 4 and f[4] else None
        came = []
        for i, m in enumerate(new):
            stay = 0 if i in (0, len(new) - 1) else max(1, min(10, dep[i] - arr[i])) if arr else 1
            came.append(max(m - stay, new[i - 1] + 1) if i else m)
        out[-1] = "\t".join(f[:3] + [";".join(f"{n}@{m}" for (n, _), m in zip(mine, new)), ";".join(map(str, came))])
        fixed.append((f[0], "".join(c for c in WEEK if c in ds), gap))
    return out, fixed, odd


def join_couples(lines):
    """같은 날 같은 역에서 같은 분에 떠나 다음 역도 같은 두 열차(중련)의 도착을 이른 쪽으로 맞춤.
    갈라지는 역에서는 나중에 떠나는 쪽이 더 오래 서 있어 도착이 몇 분 다르게 적히고, 지도에서 갈라져 보였음 (373·383 동대구)"""
    rows = [l.split("\t") for l in lines]
    at = collections.defaultdict(set)
    for i, f in enumerate(rows):
        if f[1] == "KTX" or len(f) < 5 or not f[4]:              # KTX(20칸)는 다른 열차와 붙지 않음
            continue
        st = [s.rsplit("@", 1) for s in f[3].split(";")]
        for j in range(len(st) - 1):
            for d in table_days(f[2]):
                at[d, st[j][0], st[j][1], st[j + 1][0]].add((i, j + 1))
    n = 0
    for who in at.values():
        if len({rows[i][0] for i, _ in who}) < 2:
            continue
        vals = {(i, j): int(rows[i][4].split(";")[j]) for i, j in who}
        low = min(vals.values())
        if max(vals.values()) - low > 6:
            continue
        for (i, j), v in vals.items():
            if v != low:
                a = rows[i][4].split(";")
                a[j] = str(low)
                rows[i][4] = ";".join(a)
                n += 1
    return ["\t".join(f) for f in rows], n


def metro(sheets):
    """전철 표: 칸 = 열차, 역마다 두 줄(이름 줄 = 도착, 다음 줄 = 출발) → [(시트, 번호, [[역, 도착, 출발]…])]"""
    out = []
    for sheet, rows in sheets.items():
        cur, name = {}, ""
        for d in rows:
            h = next((k for k in (0, 1) if re.search("[가-힣]", d.get(k, ""))), None)
            label = d[h] if h is not None else ""
            if label == "열차번호":
                cur = {k: (sheet, v, []) for k, v in d.items() if k != h and re.fullmatch(r"[A-Z]?\d{3,5}", v)}
                out += cur.values()
                continue
            if label in ("시발역", "종착역"):
                continue
            name = label or name
            for k, (_, _, stops) in cur.items():
                m = minute(d.get(k))
                if m is None or not name:
                    continue
                if label:
                    stops.append([name, m, None])
                elif stops and stops[-1][0] == name:
                    stops[-1][2] = m
                else:
                    stops.append([name, None, m])
    return [t for t in out if len(t[2]) > 1]


def b36(n):
    s = ""
    while n:
        n, r = divmod(n, 36)
        s = "0123456789abcdefghijklmnopqrstuvwxyz"[r] + s
    return s or "0"


def metro_lines(trains, codes, way):
    """subway_schedule.tsv 의 T 줄로. codes {표의 역 이름: (역 번호, 이름)}, way(시트) → (요일들, "U"/"D")"""
    dep = collections.defaultdict(list)
    for sheet, _, stops in trains:
        ds, ud = way(sheet)
        end = codes[stops[-1][0]]
        base = 0
        prev = None
        for i, (name, a, d) in enumerate(stops):
            last = i == len(stops) - 1
            m = a if last else d if d is not None else a
            if prev is not None and m + base < prev:
                base += 1440
            prev = m + base
            for day in ds:
                dep[codes[name][0], day, ud].append((prev, end, last))
    out = []
    for (sid, day, ud), rows in sorted(dep.items()):
        ends = [e for e, _ in collections.Counter(e for _, e, _ in rows).most_common()]
        tok = [b36(m) + ("abcdefghijklmnopqrstuvwxyz"[ends.index(e)].upper() if last else "abcdefghijklmnopqrstuvwxyz"[ends.index(e)])
               for m, e, last in sorted(rows, key=lambda r: r[0])]
        out.append("\t".join(["T", sid, day, ud, "|".join("~".join(e) for e in ends), " ".join(tok)]))
    return out


def add_stop(lines, trains, station):
    """[station] 에 임시로 서는 열차 줄에 그 역을 넣음 → (줄들, 넣은 번호). 표의 다른 역 시각은 바뀌지 않음"""
    at = {}
    for _, no, stops in trains:
        for i, (n, a, d) in enumerate(stops):
            if n == station and a is not None and d is not None and d > a:      # 지나가는 열차는 시각이 하나뿐
                at[re.sub(r"\D", "", no)] = (a, d)
    out, done = [], []
    for line in lines:
        f = line.split("\t")
        st = [s.rsplit("@", 1) for s in f[3].split(";")]
        if f[0] in at and station not in [key(n) for n, _ in st]:
            a, d = at[f[0]]
            i = next(i for i, (_, m) in enumerate(st) if int(m) > d)
            arr = f[4].split(";") if len(f) > 4 and f[4] else [m for _, m in st]
            st.insert(i, [station, str(d)])
            arr.insert(i, str(a))
            line = "\t".join(f[:3] + [";".join("@".join(s) for s in st), ";".join(arr)])
            done.append(f[0])
        out.append(line)
    return out, done


DONGHAE = {"부교대": "교대", "거제해": "거제해맞이", "부산원": "부산원동", "신해운": "신해운대", "오시리": "오시리아"}


def donghae(trains, names):
    """동해선 광역전철 → subway_schedule.tsv 의 T 줄. names {이름: 역 번호} (국토교통부 역 목록 + 북울산)"""
    codes = {}
    for _, _, stops in trains:
        for n, *_ in stops:
            full = DONGHAE.get(n, n)
            hit = [(i, x) for x, i in names.items() if key(x) == full]
            if not hit:
                raise SystemExit(f"역 번호를 모르는 역: {n}")
            codes[n] = hit[0]
    return metro_lines(trains, codes, lambda s: (["01"] if "평일" in s else ["02", "03"], "U" if "상행" in s else "D"))


def main(argv):
    if argv[0] == "extra":
        new, done = add_stop(TIMETABLE.read_text(encoding="utf-8").splitlines(), metro(book(argv[1])), argv[2])
        print(argv[2], len(done), done)
        if "--write" in argv:
            TIMETABLE.write_text("\n".join(new) + "\n", encoding="utf-8", newline="\n")
    if argv[0] == "donghae":
        names = {}
        for l in (ROOT / "app/src/main/assets/subway_schedule.tsv").read_text(encoding="utf-8").splitlines():
            f = l.split("\t")
            if f[0] == "S" and f[3] == "동해":
                names[f[2]] = f[1]
        names["북울산"] = "MTRKRK6K133"
        lines = donghae(metro(book(argv[1])), names)
        out = ROOT / "pipeline/static_times/donghae_20261231.tsv"
        out.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
        print(len(lines), "줄 →", out.name)
    if argv[0] == "trains":
        official = {**general(book(argv[2])), **ktx(book(argv[1]))}
        lines = TIMETABLE.read_text(encoding="utf-8").splitlines()
        new, fixed, odd = fit(lines, official)
        print(f"공식 {len(official)}편, 우리 {len(lines)}줄. 고칠 줄 {len(fixed)}")
        for x in sorted(fixed, key=lambda x: -x[2]):
            print("  ", *x)
        why = collections.defaultdict(list)
        for no, w in odd:
            why[w].append(no)
        for w, nos in why.items():
            print(w, len(nos), nos[:12])
        have = {l.split("\t")[0] for l in lines}
        print("우리에게 없는 열차:", [n for n in official if n not in have])
        new, n = join_couples(new)
        print("중련 도착을 맞춘 칸:", n)
        if "--write" in argv:
            TIMETABLE.write_text("\n".join(new) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(sys.argv[1:])
