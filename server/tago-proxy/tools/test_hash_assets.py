"""tools/hash_assets.py 시험: python server/tago-proxy/tools/test_hash_assets.py"""
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hash_assets  # noqa: E402


def make(files):
    d = pathlib.Path(tempfile.mkdtemp())
    (d / "js").mkdir()
    for k, v in files.items():
        (d / k).write_text(v, encoding="utf-8")
    return d


BASE = {
    "index.html": '<link rel="stylesheet" href="app.css">\n<link rel="modulepreload" href="js/b.js">\n<link rel="modulepreload" href="js/lazy.js">\n<script type="module" src="js/app.js"></script>',
    "app.css": "body{}",
    "js/app.js": 'import { b } from "./b.js";\nimport("./lazy.js");\n',
    "js/b.js": 'import { c } from "./c.js";\nexport const b = 1;\n',
    "js/c.js": 'import { b } from "./b.js";\nexport const c = 2;\n',   # b ↔ c 순환
    "js/lazy.js": "export const z = 3;\n",
}


class HashAssets(unittest.TestCase):
    def test_rewrites_imports_and_index(self):
        d = make(BASE)
        r = hash_assets.build(d)
        a = {p.name for p in (d / "a").iterdir()}
        self.assertEqual(len(a), 5)
        app = (d / "a" / r["app"]).read_text(encoding="utf-8")
        names = {n.split(".")[0]: n for n in a}
        self.assertIn(f'from "./{names["b"]}"', app)
        self.assertIn(f'import("./{names["lazy"]}")', app)
        # 순환 묶음은 같은 해시
        self.assertEqual(names["b"].split(".")[1], names["c"].split(".")[1])
        html = (d / "index.html").read_text(encoding="utf-8")
        self.assertIn(f'href="a/{r["css"]}"', html)
        self.assertIn(f'src="a/{r["app"]}"', html)
        self.assertIn(f'href="a/{names["b"]}"', html)
        self.assertNotIn('"js/', html)
        self.assertNotIn(names["lazy"], html)   # 나중에 받는 파일은 미리 받지 않음
        # 원래 파일은 그대로 남음
        self.assertTrue((d / "js" / "app.js").exists())

    def test_only_changed_files_and_importers_get_new_names(self):
        d1 = make(BASE)
        hash_assets.build(d1)
        changed = dict(BASE, **{"js/lazy.js": "export const z = 4;\n"})
        d2 = make(changed)
        hash_assets.build(d2)
        n1 = {p.name for p in (d1 / "a").iterdir()}
        n2 = {p.name for p in (d2 / "a").iterdir()}
        same = {n.split(".")[0] for n in n1 & n2 if n.endswith(".js")}
        self.assertEqual(same, {"b", "c"})   # b·c 그대로, lazy 와 그것을 부르는 app 은 새 이름

    def test_missing_import_stops(self):
        with self.assertRaises(SystemExit):
            hash_assets.build(make(dict(BASE, **{"js/app.js": 'import "./nope.js";\n'})))


if __name__ == "__main__":
    unittest.main()
