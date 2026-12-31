"""새로 개통했는데 브이월드 배경 지도 그림에 아직 없는 도시철도 → server/tago-proxy/site/new_rails.json
(2026-12-31 사용자 "양산선 개통했는데 왜 지도에는 노선선형하고 위치가 안 떠?")

  python pipeline/build_new_rails.py      (metro_trains.tsv · metro_paths.tsv 를 먼저 만든 뒤)

지하철 노선 색 선은 브이월드 배경 그림에 들어 있어서, 그림이 바뀌기 전까지 웹(newroads.js)과 앱(VWorldCanvas.kt)이 이 파일을 받아 덧그림.
브이월드 그림에 나오면 아래 RAILS 에서 빼고 다시 실행 (앱을 새로 내지 않아도 됨).
{"rails": [{"name", "color", "main": [선(polyline5)…], "st": [[역 이름, 위도, 경도]…]}]}   선로 모양 © OpenStreetMap 기여자 (ODbL)
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
OUT = ROOT / "server/tago-proxy/site/new_rails.json"
# (노선 열쇠, 이름, 색, 그릴 역 사이(None = 전부), 이름을 쓸 역(None = 전부))
RAILS = [("BS:2", "부산 2호선", "#81BF48", {("20243", "20244")}, set()),
         ("YS:Y1", "양산선", "#59C3B8", None, {"Y1102", "Y1103", "Y1104", "Y1105", "Y1106", "Y1107"})]      # 노포는 배경 지도에 이미 있음


def encode(points):
    out, prev = [], (0, 0)
    for p in points:
        now = tuple(round(v * 1e5) for v in p)
        for d in (now[0] - prev[0], now[1] - prev[1]):
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 32:
                out.append(chr((32 | (d & 31)) + 63))
                d >>= 5
            out.append(chr(d + 63))
        prev = now
    return "".join(out)


def build(paths, trains):
    legs, spots = {}, {}
    for l in paths:
        c = l.split("\t")
        if len(c) >= 4:
            legs.setdefault(c[0], {})[c[1], c[2]] = [tuple(map(float, p.split(","))) for p in c[3].split(";")]
    for l in trains:
        c = l.split("\t")
        if c[0] == "P":
            spots[c[1] + ":" + c[2], c[4]] = [c[5], round(float(c[6]), 5), round(float(c[7]), 5)]
    rails = []
    for key, name, color, only, st in RAILS:
        main = [encode(p) for k, p in sorted(legs.get(key, {}).items()) if only is None or k in only]
        if not main:
            raise SystemExit(f"{name} 선로 모양이 metro_paths.tsv 에 없음")
        rails.append({"name": name, "color": color, "main": main, "st": [spots[key, s] for s in sorted(st)]})
    return {"rails": rails}


def main():
    read = lambda f: (ASSETS / f).read_text(encoding="utf-8").splitlines()  # noqa: E731
    j = build(read("metro_paths.tsv"), read("metro_trains.tsv"))
    OUT.write_text(json.dumps(j, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    print(" · ".join(f"{r['name']} 구간 {len(r['main'])} 역 {len(r['st'])}" for r in j["rails"]), OUT.stat().st_size, "바이트")


if __name__ == "__main__":
    main()
