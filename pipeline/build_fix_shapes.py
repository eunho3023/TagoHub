"""몇몇 노선의 길을 표준노드링크·도로중심선으로 따로 이어 assets/bus_route_shapes_fix.tsv 에 넣을 줄 만들기 (2026-12-17).

    python pipeline/build_fix_shapes.py <나갈 TSV> <노선 id,노선 id> --nodelink NODELINKDATA.zip --centerlines <도로중심선 폴더> [--routes server/tago-proxy/public/data/routes]

build_national_shapes 와 같은 방법으로 잇되 기준을 맞추지 못해도 버리지 않음 (지금은 카카오·OSRM 이 꺼져 있어 버리면 정류장 직선만 남음).
못 이은 구간은 넓은 기준(직선의 4배+3km, 정류장 300m 안 도로), 2km 넘는 구간은 정류장 1km 안 도로까지 한 번 더. 그래도 못 이으면 그 구간만 직선.
첫·끝이 같은 자리인 가상 기종점(옆 정류장에서 10km 넘게, 인천 901-1 "대산-기점")은 빼고 이음.
"""
import argparse, json, math, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_national_shapes as nat  # noqa: E402
import build_incheon_shapes as ic  # noqa: E402
ap = argparse.ArgumentParser()
ap.add_argument("out"); ap.add_argument("ids")
ap.add_argument("--nodelink", required=True); ap.add_argument("--centerlines", required=True)
ap.add_argument("--routes", default=str(pathlib.Path(__file__).resolve().parent.parent / "server/tago-proxy/public/data/routes"))
A = ap.parse_args()
DATA = pathlib.Path(A.routes)
IDS = A.ids.split(",")
def m(a, b): return math.hypot((a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])), (a[0] - b[0]) * 110540)
routes = {}
for f in DATA.iterdir():
    j = json.loads(f.read_text(encoding="utf-8"))
    for rid in IDS:
        if rid in j: routes[rid] = j[rid]
net = nat.Network(A.nodelink)
centers = nat.Centerlines(A.centerlines, log=lambda s: print(s, flush=True))
def wide(a, b, roads):
    if roads is None: return None
    roads.SNAP_M = 300
    try:
        seg = roads.between(a, b, factor=4.0, slack=3000.0, dev=3.0)
    finally:
        del roads.SNAP_M
    return [a] + seg + [b] if seg else None
def far1k(a, b, roads):
    # 2km 넘는 구간만: 정류장에서 1km 안 도로에 붙여 이음 (도로 자료에 없는 마을 안 정류장, 철원 대마리)
    if roads is None: return None
    roads.SNAP_M = 1000
    try:
        seg = roads.between(a, b, factor=2.0, slack=2000.0, dev=1.5)
    finally:
        del roads.SNAP_M
    return [a] + seg + [b] if seg else None
with open(A.out, "w", encoding="utf-8", newline="\n") as out:
    for rid in IDS:
        st = sorted(routes[rid]["stops"], key=lambda a: a[0])
        st = [(float(a[3]), float(a[4]), a[2]) for a in st if a[3] is not None]
        if len(st) >= 4 and m(st[0], st[-1]) <= 100 and m(st[0], st[1]) > 10000 and m(st[-1], st[-2]) > 10000:
            st = st[1:-1]
        pts_ = [(a, b) for a, b, _ in st]
        roads = net.roads(nat.tm_box(pts_)); extra = centers.roads(pts_)
        line, ok_n, straight = [], 0, []
        for k, (a, b) in enumerate(zip(pts_, pts_[1:])):
            seg = nat.pair_line(a, b, roads) if ic.meters(a, b) > 30 else [a, b]
            if not seg and extra is not None: seg = nat.pair_line(a, b, extra)
            if not seg: seg = nat.far_line(a, b, roads) or nat.far_line(a, b, extra)
            if not seg: seg = wide(a, b, roads) or wide(a, b, extra)
            if not seg and ic.meters(a, b) > 2000: seg = far1k(a, b, roads) or far1k(a, b, extra)
            if seg: ok_n += 1
            else:
                seg = [a, b]; straight.append(f"{st[k][2]}→{st[k+1][2]} {ic.meters(a, b):.0f}m")
            for p in seg:
                if not line or ic.meters(line[-1], p) > 1: line.append(p)
        L = sum(m(p, q) for p, q in zip(line, line[1:]))
        fit = ic.fits(line, pts_, 40, 0.95)
        print(f"{rid} {routes[rid]['no']}: 도로 {ok_n}/{len(pts_)-1}, 길이 {L/1000:.1f}km, 정류장 맞음 {fit}, 직선 {straight}", flush=True)
        out.write(ic.tsv_line(rid, nat.simplify(line)) + "\n")
