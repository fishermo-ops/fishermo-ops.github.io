"""Rebuild the standalone homepage with Python 3.9+ and no dependencies."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"


def insert(text, marker, value):
    if text.count(marker) != 1:
        raise ValueError(f"Expected one occurrence of {marker}")
    return text.replace(marker, value)


def render():
    page = (SRC / "shell.html.in").read_text(encoding="utf-8")
    css = (SRC / "merchant.css").read_text(encoding="utf-8")
    js = (SRC / "merchant.js").read_text(encoding="utf-8")
    for name in ("snapshot", "exercises"):
        data = json.loads((SRC / (name + ".json")).read_text(encoding="utf-8"))
        literal = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        js = insert(js, f"/* INSERT_{name.upper()} */ null", literal.replace("<", "\\u003c"))
    if "</script" in js.lower() or "</style" in css.lower():
        raise ValueError("Inline content must not close the surrounding HTML tag")
    page = insert(page, "<!-- INSERT_MERCHANT_CSS -->", css)
    return insert(page, "<!-- INSERT_MERCHANT_JS -->", js).encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare without writing")
    args = parser.parse_args()
    out = ROOT / "index.html"
    content = render()
    if args.check:
        if not out.exists() or out.read_bytes() != content:
            raise SystemExit("index.html is out of date. Run python build.py")
        print("index.html matches the sources")
    else:
        out.write_bytes(content)
        print(f"Built index.html ({len(content):,} bytes)")
