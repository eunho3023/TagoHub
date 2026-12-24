"""공개용 앱의 업데이트 안내 파일(app.json) 만들기. 앱(data/AppUpdate.kt)이 GitHub Release app-latest 에서 읽음.

  python tools/app_manifest.py <Tabolkka.apk> --code 12 --name 1.1 --notes "바뀐 것" --out <폴더>/app.json

올리는 순서: Tabolkka.apk 먼저, 그다음 app.json (거꾸로면 잠깐 검증값이 안 맞아 앱이 나중에 다시 받음)
--code 가 app/build.gradle.kts 의 versionCode 와 다르면 멈춤.
"""
import argparse
import hashlib
import json
import os
import re
import sys


def main():
    p = argparse.ArgumentParser()
    p.add_argument("apk")
    p.add_argument("--code", type=int, required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--notes", default="")
    p.add_argument("--out", required=True)
    a = p.parse_args()
    gradle = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "build.gradle.kts"), encoding="utf-8").read()
    built = int(re.search(r"versionCode = (\d+)", gradle).group(1))
    if built != a.code:
        sys.exit(f"버전 번호가 다름: build.gradle.kts {built}, --code {a.code}")
    data = open(a.apk, "rb").read()
    m = {"versionCode": a.code, "versionName": a.name, "file": "Tabolkka.apk", "sha256": hashlib.sha256(data).hexdigest(),
         "size": len(data), "minSdk": 26, "notes": a.notes}
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(m, f, ensure_ascii=False, indent=2)
    print(f"만듦: {a.out} (버전 {a.name}, {len(data):,}바이트)")


if __name__ == "__main__":
    main()
