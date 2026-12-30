"""Assemble one fully offline Studio from local source and licensed assets."""
from base64 import b64encode
from pathlib import Path


ROOT = Path(__file__).resolve().parent
SHARED = ROOT.parent / "assets"
ASSETS = ROOT / "assets"
SRC = ROOT / "src"
MODULES = (
    "engine", "native", "assistant", "analysis", "app", "timeline", "sessions",
    "panels", "commands", "console", "link", "ui",
)


def read(path):
    return path.read_text(encoding="utf-8")


def build():
    # Only embed the named player assets. Never enumerate imports or user libraries.
    page = read(SRC / "shell.html")
    styles = "\n".join(read(SRC / name) for name in ("studio.css", "console.css"))
    scripts = "\n;\n".join(read(SRC / (name + ".js")) for name in MODULES)
    page = page.replace("/*CSS*/", styles).replace("/*JS*/", scripts)
    for name in ("Manrope-Bold.ttf", "foxfire.mp3", "foxfire.png", "kickfox.svg", "wordmark.svg"):
        data = b64encode((SHARED / name).read_bytes()).decode("ascii")
        page = page.replace(f"[[{name}]]", data)
    page = page.replace("[[ICONS]]", read(ASSETS / "icons.json"))
    notices = [read(SHARED / "Manrope-OFL.txt"), read(ASSETS / "Lucide-LICENSE.txt")]
    page = page.replace("[[LICENSES]]", "\n\n".join(notices))
    output = ROOT / "Kickfox-Studio.html"
    output.write_bytes(page.encode("utf-8"))
    print(f"Built {output}")


if __name__ == "__main__":
    build()
