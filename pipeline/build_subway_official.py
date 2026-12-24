#!/usr/bin/env python3
"""
국토교통부(TAGO) 지하철 시간표가 비었거나 틀린 역을 서울교통공사 공식 시각표로 채운다 → app/src/main/assets/subway_official.tsv

    python pipeline/build_subway_official.py [받아 둔.csv]   # 없으면 공공데이터포털에서 받음 (키 필요 없음)

자료: 서울교통공사_서울 도시철도 열차운행시각표 (https://www.data.go.kr/data/15098251/fileData.do, 이용허락범위 제한 없음, 1~9호선)
고르는 곳 (2026-12-24 전국 점검: 1~8호선은 두 자료가 같은 시각이라 그대로 두고, 아래만 씀):
  · 2호선 지선 8역 (용답·신답·용두·신설동·도림천·양천구청·신정네거리·까치산): TAGO 가 한 줄도 안 줌
  · 9호선에서 급행이 서지 않는 역의 토·휴일: TAGO 는 그냥 지나가는 급행까지 넣어 줌 (샛강 휴일 한 방향 189편, 공식 97편)
    9호선 평일은 바꾸지 않음: 실제 열차 45대와 견주니 공식 파일(2026-09-14)도 지금 운행과 어긋나는 열차가 많았음
토요일이 휴일과 똑같으면 토요일 줄은 넣지 않음 (화면이 "토요일·휴일" 하나로 묶음)

나온 줄은 subway_schedule.tsv 의 T 줄과 같은 모양:
  · 앱: build_subway_schedule.py 가 merge() 로 같은 역·요일·방향 줄을 바꿔 넣음 (앱 안 파일·매주 노선 DB)
  · 웹: site/js/subwayofficial.js 가 국토교통부보다 먼저 봄
"""
import csv
import io
import json
import os
import re
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_subway_schedule import ROOT, line as t_line  # noqa: E402

PK, UDDI = "15098251", "uddi:895a541f-19c4-4457-a330-99ae77b0dc4b"
ASSETS = os.path.join(ROOT, "app", "src", "main", "assets")
OUT = os.path.join(ASSETS, "subway_official.tsv")
DAY = {"DAY": "01", "SAT": "02", "END": "03"}
UD = {"UP": "U", "OUT": "U", "DOWN": "D", "IN": "D"}
BRANCH = {"용답", "신답", "용두", "신설동", "도림천", "양천구청", "신정네거리", "까치산"}
OTHER_CITY = ("MTRBS", "MTRDG", "MTRGJ", "MTRDJ")


def norm(n):
    t = re.sub(r"\(.*?\)", "", n).replace(" ", "")
    return t[:-1] if len(t) > 2 and t.endswith("역") else t


def wanted(no, name, day, express):
    """이 노선·역·요일을 공식 시각표로 바꾸는지. express: 9호선 급행이 서는 역"""
    return (no == "2" and name in BRANCH) or (no == "9" and day != "DAY" and name not in express)


def minute(t):
    """"25:01:30" → 운행일 기준 분 (00~02시는 +24시간, 이미 24시 넘으면 그대로)"""
    m = re.match(r"^(\d{1,2}):(\d{2})", t or "")
    if not m:
        return None
    v = int(m[1]) * 60 + int(m[2])
    return v + 1440 if v < 180 else v


def stations(schedule_text):
    """subway_schedule.tsv 의 S 줄 → {(호선, 역): (id, 이름)}"""
    out = {}
    for l in schedule_text.splitlines():
        f = l.split("\t")
        if f[0] == "S" and len(f) >= 4 and not f[1].startswith(OTHER_CITY):
            out[(f[3], norm(f[2]))] = (f[1], f[2])
    return out


def build(rows, st):
    """공식 시각표 행 → (T 줄들, 역을 못 찾은 이름)"""
    rows = list(rows)
    express = {norm(r["역사명"]) for r in rows if r["호선"] == "9" and r["급행여부"] == "1"}
    by, miss = {}, set()
    for r in rows:
        no, name = r["호선"], norm(r["역사명"])
        if not wanted(no, name, r["주중주말"], express):
            continue
        me = st.get((no + "호선", name))
        day, ud = DAY.get(r["주중주말"]), UD.get(r["방향"])
        if not me or not day or not ud:
            miss.add(f"{no}호선 {name}")
            continue
        end = st.get((no + "호선", norm(r["도착역"])), ("", r["도착역"]))
        last = norm(r["도착역"]) == name          # 이 역이 종착: 도착 시각만 있음
        m = minute(r["열차도착시간"] if last else r["열차출발시간"] or r["열차도착시간"])
        if m is not None:
            by.setdefault((me[0], day, ud), set()).add((m, end, last))
    keep = {k: v for k, v in by.items() if k[1] != "02" or v != by.get((k[0], "03", k[2]))}
    return [t_line(*k, sorted(v)) for k, v in sorted(keep.items())], miss


def merge(lines, official):
    """subway_schedule 줄들에서 공식 시각표가 있는 역·요일·방향의 T 줄을 바꿔 넣음 (없던 것은 끝에)"""
    key = lambda l: tuple(l.split("\t")[1:4])
    own = {key(l): l for l in official if l.startswith("T\t")}
    out = [own.pop(key(l), l) if l.startswith("T\t") else l for l in lines]
    return out + [own[k] for k in sorted(own)]


def official_lines(path=OUT):
    try:
        with open(path, encoding="utf-8") as f:
            return [l for l in f.read().split("\n") if l]
    except OSError:
        return []


def fetch():
    def get(u):
        with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 TagoHub-pipeline"}), timeout=120) as r:
            return r.read()
    meta = json.loads(get(f"https://www.data.go.kr/tcs/dss/selectFileDataDownload.do?publicDataPk={PK}&publicDataDetailPk={UDDI}&fileDetailSn=1"))
    return get(f"https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId={meta['atchFileId']}&fileDetailSn=1")


def main():
    body = open(sys.argv[1], "rb").read() if len(sys.argv) > 1 else fetch()
    path = os.path.join(ASSETS, "subway_schedule.tsv")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    lines, miss = build(csv.DictReader(io.StringIO(body.decode("cp949"))), stations(text))
    if miss:
        sys.exit(f"역을 못 찾음: {sorted(miss)}")
    if len(lines) < 60:
        sys.exit(f"{len(lines)}줄뿐이라 멈춤")
    with open(OUT, "w", encoding="utf-8", newline="\n") as w:
        w.write("\n".join(lines) + "\n")
    with open(path, "w", encoding="utf-8", newline="\n") as w:
        w.write("\n".join(merge([l for l in text.split("\n") if l], lines)) + "\n")
    print(f"subway_official.tsv: {len(lines)}줄, {os.path.getsize(OUT) // 1024}KB")


if __name__ == "__main__":
    main()
