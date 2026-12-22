"""걷기 도로망 빈 곳 채우기 (fill_walk_gaps.py): 빈 곳은 모두, 있는 곳은 끊긴 데를 잇는 것만"""
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fill_walk_gaps as fw  # noqa: E402
from build_walk_tiles import MAGIC, _pk, encode_link  # noqa: E402

LA, LN = 3750000, 12700000


def p(dy, dx):
    return LA + dy, LN + dx


def ends(*links):
    return [_pk(q) for l in links for q in (l[0], l[-1])]


def test_reads_back():
    pts = [p(0, 0), p(10, 5), p(20, -7)]
    raw = encode_link(pts, 1, 750, 2540)
    got = fw.read_walk(MAGIC + struct.pack("<I", 1) + raw, 750, 2540)
    assert got == [(1, pts, raw)]


def test_empty_area_gets_all_links():
    # 네모 한 바퀴: 이어 주는 것뿐 아니라 빈 곳의 길은 모두
    q = [p(0, 0), p(0, 500), p(500, 500), p(500, 0)]
    links = [(i + 1, (i + 1) % 4 + 1, 7, False, [q[i], q[(i + 1) % 4]]) for i in range(4)]
    links += [(z, a, r, t, pts[::-1]) for a, z, r, t, pts in links]     # 반대 방향은 한 번만
    out = fw.choose(ends(), lambda la, ln: False, links)
    assert len(out) == 4, out


def test_bridge_only_where_broken():
    north, south = [p(1000, 0), p(1000, 900)], [p(0, 0), p(0, 900)]
    bridge = (1, 2, 4, False, [p(1000, 10), p(0, 10)])
    second = (3, 4, 4, False, [p(1000, 890), p(0, 890)])
    out = fw.choose(ends(north, south), lambda la, ln: True, [bridge, second])
    longest = [l for l in out if fw._gap(l[0], l[-1]) > 500]
    assert len(longest) == 1, out
    # 다리 끝은 도로중심선 끝점과 이음
    assert any({l[0], l[-1]} == {p(1000, 10), p(1000, 0)} for l in out), out
    # 이미 이어져 있으면 아무것도 더하지 않음
    joined = [p(1000, 0), p(0, 0)]
    assert fw.choose(ends(north, south, joined), lambda la, ln: True, [bridge, second]) == []


def test_no_express_or_toll():
    a, z = p(0, 0), p(900, 0)
    for rank, toll in ((1, False), (2, False), (4, True)):
        assert fw.choose(ends(), lambda la, ln: False, [(1, 2, rank, toll, [a, z])]) == []


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
            print("ok", name)
