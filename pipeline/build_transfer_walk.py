"""지하철 환승역에서 갈아타는 데 걷는 시간(초) → 웹 site/js/transferwalk.js, 앱 data/TransferWalk.kt (같은 표, 2026-12-30)

자료: 서울교통공사_환승역거리 소요시간 정보 (공공데이터포털 15044419, 2026-08-31 기준, 이용허락범위 제한 없음)
길찾기는 역 좌표 사이 직선거리로 환승 시간을 어림해, 짧게 보거나(신설동 2호선↔우이신설선) 길게 봤고(시청 1↔2호선),
좌표가 300m 넘게 떨어진 역(잠실 2↔8호선, 청량리, 도봉산, 서울역 4호선↔경의중앙선)은 아예 갈아타지 못했음.
역은 노선망(pipeline/cache/transit/tiles)의 정류장 번호로 적음: "0153,2535,260;…" (번호는 RS_ACC1_S-1- 뒤, 양방향)

    py pipeline/build_transfer_walk.py [<15044419 csv>]    (없으면 포털에서 받음)
"""
import csv
import glob
import io
import json
import pathlib
import sys

import build_transfer as bt

HERE = pathlib.Path(__file__).resolve().parent
WEB = HERE.parent / "server/tago-proxy/site/js/transferwalk.js"
APP = HERE.parent / "app/src/main/java/com/eunho/tagohub/data/TransferWalk.kt"
PK, PRE = "15044419", "RS_ACC1_S-1-"
LINES = {"우이신설선": "우이신설경전철", "김포골드라인": "김포도시철도", "국철": "서울1호선", "경원선": "서울1호선"}
SANE = (15, 600)   # 이 밖의 초는 잘못 적은 것으로 봄


def line_of(s):
    s = s.strip()
    return f"서울{s}호선" if s.isdigit() else LINES.get(s) or ("서울" + s if s[0].isdigit() else s)


def build(rows, stops):
    """rows: csv 줄, stops: (노선 이름, 역 이름) → 정류장 번호 → ({(a, b): 초}, 못 이은 것)"""
    got, miss = {}, []
    for r in rows:
        mm, ss = (r["환승소요시간"].strip().split(":") + ["0"])[:2]
        sec = int(mm) * 60 + int(ss)
        a, b = (stops.get((line_of(r[k]), bt.name(r["환승역명"]))) for k in ("호선", "환승노선"))
        if a == b or not a or not b or not SANE[0] <= sec <= SANE[1]:
            miss.append(f"{r['환승역명']} {r['호선']}↔{r['환승노선']} {sec}초")
            continue
        k = tuple(sorted((a, b)))
        got[k] = max(sec, got.get(k, 0))
    return got, miss


def station_ids():
    out = {}
    for f in glob.glob(str(HERE / "cache/transit/tiles/[0-9]*.json")):
        t = json.load(open(f, encoding="utf-8"))
        for p in t.get("pats", []):
            for k in p[7]:
                s = t["stops"][k]
                if s[0].startswith(PRE):
                    out[p[2], bt.name(s[1])] = s[0][len(PRE):]
    return out


def main():
    body = open(sys.argv[1], "rb").read() if len(sys.argv) > 1 else bt.fetch(PK)
    got, miss = build(csv.DictReader(io.StringIO(body.decode("cp949"))), station_ids())
    text = ";".join(f"{a},{b},{s}" for (a, b), s in sorted(got.items()))
    WEB.write_text(f'''// 지하철 환승역에서 갈아타며 걷는 시간 (pipeline/build_transfer_walk.py 가 만듦, 손으로 고치지 않음. 앱 data/TransferWalk.kt 와 같은 표)
// 서울교통공사 환승역거리 소요시간 정보 (공공데이터포털 15044419, 2026-08-31 기준). 꼴: 정류장 번호 둘, 초
const PRE = "{PRE}";
const T = new Map();
for (const x of "{text}".split(";")) {{
  const [a, b, s] = x.split(",");
  for (const [p, q] of [[a, b], [b, a]]) T.set(PRE + p, [...(T.get(PRE + p) || []), [PRE + q, +s]]);
}}
/** 정류장 id 에서 갈아타며 걸어갈 수 있는 역들 [[정류장 id, 초]…] (표에 없으면 undefined) */
export const transfersOf = (id) => T.get(id);
''', encoding="utf-8", newline="\n")
    APP.write_text(f'''package com.eunho.tagohub.data

/**
 * 지하철 환승역에서 갈아타며 걷는 시간 (pipeline/build_transfer_walk.py 가 만듦, 손으로 고치지 않음. 웹 transferwalk.js 와 같은 표).
 * 서울교통공사 환승역거리 소요시간 정보 (공공데이터포털 15044419, 2026-08-31 기준). 꼴: 정류장 번호 둘, 초
 */
object TransferWalk {{
    private const val PRE = "{PRE}"
    private const val T =
        "{text}"
    private val table: Map<String, List<Pair<String, Int>>> by lazy {{
        T.split(';').flatMap {{ x -> x.split(',').let {{ (a, b, s) -> listOf(PRE + a to (PRE + b to s.toInt()), PRE + b to (PRE + a to s.toInt())) }} }}.groupBy({{ it.first }}, {{ it.second }})
    }}

    /** 정류장 [id] 에서 갈아타며 걸어갈 수 있는 역들 (정류장 id, 초) */
    fun of(id: String): List<Pair<String, Int>> = table[id].orEmpty()
}}
''', encoding="utf-8", newline="\n")
    print(f"환승 {len(got)}쌍, 못 이음 {len(miss)}:", *miss, sep="\n  ")


if __name__ == "__main__":
    main()
