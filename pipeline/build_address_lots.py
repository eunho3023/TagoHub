#!/usr/bin/env python3
"""
도로명주소 하나에 지번이 여러 개인 곳의 지번 목록 (2026-12-23 사용자 "한 주소에 지번이 여러개 있는 경우").

자료: 행정안전부 「도로명주소 한글」 전체분 (business.juso.go.kr 공개 자료, 로그인 없이 받음, 매달 새로)
 - build_<시도>.txt: 건물마다 도로명주소와 대표 지번, jibun_<시도>.txt: 그 도로명주소의 관련 지번
결과: address_lots.tsv.gz, 한 줄에 "도로명코드 12자리 \t 건물번호(지하는 앞에 U) \t 지번 목록" (지번이 둘 이상인 주소만)
 - 지번 목록: "송천동2가 1035, 1093, 1096, 1102-1" (대표 지번 먼저, 같은 동 먼저, 동이 바뀌면 동 이름을 다시)
build_web_data.py 가 배포할 때 시군구마다 나눠 public/data/lots 에 넣고, 서버 /w/pub/where 가 붙여 줌

  python pipeline/build_address_lots.py --zip 도로명주소.zip --out address_lots.tsv.gz
"""
import argparse
import gzip
import zipfile

# build_*.txt 칸: 3 읍면동, 4 리, 5 산, 6 본번, 7 부번, 8 도로명코드, 10 지하, 11 건물 본번, 12 건물 부번
B = dict(dong=3, ri=4, san=5, no=6, sub=7, road=8, under=10, bno=11, bsub=12)
# jibun_*.txt 칸: 앞은 같고 8 도로명코드, 9 지하, 10 건물 본번, 11 건물 부번
J = dict(dong=3, ri=4, san=5, no=6, sub=7, road=8, under=9, bno=10, bsub=11)
MAX_LOTS = 60


def parse(line, at):
    """한 줄 → ((도로명코드, 건물번호), (동 이름, 산, 본번, 부번)). 못 읽으면 None"""
    f = line.rstrip("\r\n").split("|")
    if len(f) <= at["bsub"] or len(f[at["road"]]) != 12:
        return None
    try:
        lot = (" ".join(x for x in (f[at["dong"]], f[at["ri"]]) if x), int(f[at["san"]] or 0), int(f[at["no"]]), int(f[at["sub"]] or 0))
        bsub = int(f[at["bsub"]] or 0)
        no = ("U" if f[at["under"]] == "1" else "") + str(int(f[at["bno"]])) + (f"-{bsub}" if bsub else "")
    except ValueError:
        return None
    return ((f[at["road"]], no), lot) if lot[2] else None


def lots_text(first, rest):
    """대표 지번들 first, 관련 지번들 rest → "송천동2가 1035, 1093, 1234, 1235" """
    lots = list(dict.fromkeys(first)) + sorted(set(rest) - set(first), key=lambda x: (x[0] != first[0][0] if first else 0, x))
    more = len(lots) - MAX_LOTS
    lots = lots[:MAX_LOTS]
    out, dong = [], None
    for d, san, no, sub in lots:
        out.append((d + " " if d != dong else "") + ("산 " if san else "") + f"{no}" + (f"-{sub}" if sub else ""))
        dong = d
    return ", ".join(out) + (f" 외 {more}개" if more > 0 else "")


def build(builds, jibuns):
    """건물 줄들·관련지번 줄들 → {(도로명코드, 건물번호): 지번 목록} (둘 이상만)"""
    rel = {}
    for ln in jibuns:
        p = parse(ln, J)
        if p:
            rel.setdefault(p[0], []).append(p[1])
    main = {}
    for ln in builds:
        p = parse(ln, B)
        if p and p[0] in rel:
            main.setdefault(p[0], {})[p[1]] = 1
    out = {}
    for k, lots in rel.items():
        first = list(main.get(k, {}))
        if len(set(first) | set(lots)) > 1:
            out[k] = lots_text(first[:1], first[1:] + lots) if first else lots_text([], lots)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    z = zipfile.ZipFile(a.zip)
    text = lambda n: (ln.decode("cp949", "replace") for ln in z.open(n))
    rows = []
    for n in sorted(x for x in z.namelist() if x.startswith("jibun_")):
        got = build(text(n.replace("jibun_", "build_")), text(n))
        rows += [f"{road}\t{no}\t{lots}" for (road, no), lots in got.items()]
        print(n, len(got), flush=True)
    rows.sort()
    if len(rows) < 100_000:
        raise SystemExit(f"너무 적음: {len(rows)}줄")
    with gzip.open(a.out, "wt", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(rows) + "\n")
    print("도로명주소", len(rows))


if __name__ == "__main__":
    main()
