# 국토지리정보원 연속수치지도 철도(N3L_A0171119) → pipeline/cache/ngii_rail.json
# 시·도별 zip 을 모두 읽어 위경도 선으로 바꿈 (UFID 같은 선은 한 번만). build_rail_paths.mjs 가 OpenStreetMap 대신 이것으로 철도망을 만듦.
# 이 자료가 브이월드 지도 그림의 철도와 같은 자료라 열차 점이 지도 위 선로에 그대로 얹힘
# (OSM 은 수서평택고속선 터널 등이 300~400m 비껴 있었음: 진위 KTX-산천 631, 2026-12-10)
# 실행: python -I pipeline/build_ngii_rail.py <연속수치지도 zip 폴더>
import json
import pathlib
import struct
import sys
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_national_shapes as ns  # noqa: E402

LAYER = "N3L_A0171119"
OUT = pathlib.Path(__file__).resolve().parent / "cache" / "ngii_rail.json"


def dbf_rows(b):
    n, hlen, rlen = struct.unpack("<IHH", b[4:12])
    fields, o, pos = [], 32, 1
    while b[o] != 0x0D:
        name = b[o:o + 11].split(b"\0")[0].decode("ascii")
        ln = b[o + 16]
        fields.append((name, pos, ln))
        pos += ln
        o += 32
    for i in range(n):
        r = b[hlen + i * rlen:hlen + (i + 1) * rlen]
        yield {k: r[p:p + ln].decode("cp949", "replace").strip() for k, p, ln in fields}


def shp_lines(b):
    o = 100
    while o + 8 <= len(b):
        clen = struct.unpack(">i", b[o + 4:o + 8])[0] * 2
        c = b[o + 8:o + 8 + clen]
        o += 8 + clen
        if struct.unpack("<i", c[:4])[0] not in (3, 13, 23):
            yield []
            continue
        nparts, npts = struct.unpack("<ii", c[36:44])
        parts = list(struct.unpack(f"<{nparts}i", c[44:44 + 4 * nparts])) + [npts]
        q = 44 + 4 * nparts
        yield [[ns.utmk_to_wgs84(*struct.unpack("<dd", c[q + 16 * j:q + 16 * j + 16])) for j in range(a, z)] for a, z in zip(parts, parts[1:])]


def main(folder):
    seen, lines = set(), []
    for z in sorted(pathlib.Path(folder).glob(f"*{LAYER}*.zip")):
        with zipfile.ZipFile(z) as f:
            names = {n.lower().rsplit(".", 1)[-1]: n for n in f.namelist()}
            rows, geoms = list(dbf_rows(f.read(names["dbf"]))), list(shp_lines(f.read(names["shp"])))
        new = 0
        for r, g in zip(rows, geoms):
            if r.get("UFID") in seen:
                continue
            seen.add(r.get("UFID"))
            for p in g:
                if len(p) >= 2:
                    lines.append({"name": r.get("NAME", ""), "divi": r.get("DIVI", ""), "stru": r.get("STRU", ""),
                                  "pts": [[round(la, 6), round(ln, 6)] for la, ln in p]})
            new += 1
        print(f"{z.name}: {len(rows)}개 중 새로 {new}개")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"source": "국토지리정보원 연속수치지도 철도(N3L_A0171119)", "lines": lines}, ensure_ascii=False), encoding="utf-8")
    print(f"선 {len(lines)}개 → {OUT}")


if __name__ == "__main__":
    main(sys.argv[1])
