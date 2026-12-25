"""아직 안 연 길을 뺀 도로망 조각 가운데 지금 조각과 다른 칸만 모음 → pipeline/cache/car_before/ (deploy.ps1 이 data/car_before 로 올림)

서버(src/soon.js)가 여는 때(OPEN)까지 이 칸들을 대신 주므로 앱·웹을 새로 내거나 그날 다시 배포하지 않아도 됨.
칸이 바뀌면 server/tago-proxy/pages/_routes.json 에도 넣어야 서버를 거침 (시험이 맞는지 봄).

  python pipeline/build_car_tiles.py --nodelink <zip> --ngi <폴더> --without-soon --out <폴더>
  python pipeline/build_soon_tiles.py <폴더>
"""
import pathlib
import shutil
import sys

CACHE = pathlib.Path(__file__).resolve().parent / "cache"


def differ(now, before):
    """두 폴더에서 내용이 다른 칸 (앞에만 있거나 뒤에만 있어도)"""
    a = {p.relative_to(now).as_posix(): p for p in now.glob("*/*.bin")}
    b = {p.relative_to(before).as_posix(): p for p in before.glob("*/*.bin")}
    return sorted(k for k in a.keys() | b.keys() if k not in a or k not in b or a[k].read_bytes() != b[k].read_bytes())


def main():
    before, now, out = pathlib.Path(sys.argv[1]), CACHE / "car", CACHE / "car_before"
    cells = differ(now, before)
    if not cells or len(cells) > 40:
        sys.exit(f"다른 칸이 {len(cells)}개: 두 조각을 같은 노드링크로 만들었는지 볼 것")
    shutil.rmtree(out, ignore_errors=True)
    for c in cells:
        (out / c).parent.mkdir(parents=True, exist_ok=True)
        if (before / c).exists():
            shutil.copyfile(before / c, out / c)
    print(len(cells), "칸:", " ".join(cells))


if __name__ == "__main__":
    main()
