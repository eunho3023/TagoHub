"""
배포할 화면 파일(dist)의 자바스크립트·CSS 를 내용 해시가 붙은 이름으로 dist/a/ 에 복사하고 index.html 이 그 이름을 쓰게 바꿈.

왜: 예전엔 js/*.js 45개와 app.css 가 이름이 늘 같아 "늘 새로 확인(no-cache)" 이었음. 그래서 열 때마다 47번 서버에 물었고
(바뀌지 않았으면 304 지만 휴대폰에선 한 번에 0.1~0.3초씩), 저장해 둔 것을 바로 쓰지 못했음.
이름에 내용 해시를 붙이면 내용이 바뀌면 이름도 바뀌므로 브라우저가 1년 저장해도 됨(/a/* immutable, public/_headers).
바뀐 파일과 그 파일을 부르는 파일만 새 이름이 됨 (부르는 쪽 글에 새 이름이 들어가므로).

- 서로 부르는 파일(순환)은 묶어서 같은 해시를 씀
- 원래 js/·app.css 도 그대로 둠: 이 변경 전 화면을 저장해 둔 브라우저·예전 링크가 계속 열리게

쓰기: python hash_assets.py <dist 폴더>
"""
import hashlib
import pathlib
import re
import sys

# from "./x.js" · import "./x.js" · import("./x.js") · new URL("./x.js", …) (웹 워커)
IMPORT = re.compile(r"""((?:\bfrom|\bimport|\bnew URL)\s*\(?\s*)(["'])\./([\w.-]+\.js)\2""")


def deps_of(text: str) -> list:
    return [m.group(3) for m in IMPORT.finditer(text)]


def first_files(src: dict, start: str = "app.js") -> set:
    """첫 화면에 바로 쓰는 파일: start 가 (다른 파일을 거쳐) import 문으로 부르는 것. import("./x.js") 로 나중에 받는 것은 뺌"""
    seen, todo = {start}, [start]
    while todo:
        for m in IMPORT.finditer(src.get(todo.pop(), "")):
            if "(" not in m.group(1) and m.group(3) in src and m.group(3) not in seen:
                seen.add(m.group(3))
                todo.append(m.group(3))
    return seen


def sccs(graph: dict) -> list:
    """Tarjan: 강하게 이어진 묶음들을, 부르는 쪽보다 불리는 쪽이 먼저 오게"""
    index, low, on, stack, out, n = {}, {}, set(), [], [], [0]

    def visit(v):
        index[v] = low[v] = n[0]
        n[0] += 1
        stack.append(v)
        on.add(v)
        for w in graph[v]:
            if w not in index:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = []
            while True:
                w = stack.pop()
                on.discard(w)
                comp.append(w)
                if w == v:
                    break
            out.append(sorted(comp))

    sys.setrecursionlimit(10000)
    for v in sorted(graph):
        if v not in index:
            visit(v)
    return out


def short(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:10]


def hashed_name(name: str, h: str) -> str:
    stem, ext = name.rsplit(".", 1)
    return f"{stem}.{h}.{ext}"


def build(dist: pathlib.Path) -> dict:
    js_dir, out_dir = dist / "js", dist / "a"
    out_dir.mkdir(exist_ok=True)
    src = {p.name: p.read_text(encoding="utf-8") for p in sorted(js_dir.glob("*.js"))}
    graph = {k: [d for d in deps_of(t) if d in src] for k, t in src.items()}
    missing = sorted({d for t in src.values() for d in deps_of(t) if d not in src})
    if missing:
        raise SystemExit(f"없는 파일을 불러요: {missing}")
    names = {}

    def rewrite(text):
        return IMPORT.sub(lambda m: f"{m.group(1)}{m.group(2)}./{names.get(m.group(3), m.group(3))}{m.group(2)}", text)

    for comp in sccs(graph):
        # 묶음 밖 파일 이름을 먼저 바꾼 글로 해시 (묶음 안 이름은 아직 원래 이름)
        h = short("\0".join(rewrite(src[k]) for k in comp).encode("utf-8"))
        for k in comp:
            names[k] = hashed_name(k, h)
    for k, t in src.items():
        (out_dir / names[k]).write_text(rewrite(t), encoding="utf-8", newline="\n")

    css = dist / "app.css"
    css_name = hashed_name("app.css", short(css.read_bytes()))
    (out_dir / css_name).write_bytes(css.read_bytes())

    index = dist / "index.html"
    html = index.read_text(encoding="utf-8")
    # 나중에 받는 파일은 미리 받기(modulepreload)에서 뺌
    first = first_files(src) if "app.js" in src else set(src)
    html = re.sub(r' *<link rel="modulepreload" href="js/([\w.-]+\.js)">\r?\n?', lambda m: m.group(0) if m.group(1) in first else "", html)
    html = html.replace('href="app.css"', f'href="a/{css_name}"')
    html = re.sub(r'(src|href)="js/([\w.-]+\.js)"', lambda m: f'{m.group(1)}="a/{names[m.group(2)]}"' if m.group(2) in names else m.group(0), html)
    index.write_text(html, encoding="utf-8", newline="\n")
    return {"js": len(names), "css": css_name, "app": names.get("app.js")}


if __name__ == "__main__":
    r = build(pathlib.Path(sys.argv[1]))
    print(f"  화면 파일 이름에 해시 붙임: 자바스크립트 {r['js']}개, {r['css']}, 시작 {r['app']}")
