"""Pack the WebView2 resource consumed by the C++ desktop host."""
from base64 import b64encode
from pathlib import Path
import argparse


ROOT = Path(__file__).resolve().parents[1]
SHARED = ROOT.parent / "assets"
ASSETS = ROOT / "assets"
SRC = ROOT / "src"
MODULES = (
    "native", "assistant", "analysis", "diagnostics", "app", "timeline", "sessions",
    "instruments", "composer", "recording", "production", "panels",
    "commands", "console", "processors", "link", "chat", "mastering", "caption", "ui",
)


def read(path):
    return path.read_text(encoding="utf-8")


def pack(output):
    # Only embed the named player assets. Never enumerate imports or user libraries.
    page = read(SRC / "shell.html")
    styles = "\n".join(read(SRC / name) for name in ("studio.css", "sessions.css", "console.css", "composer.css", "production.css", "chat.css", "review.css", "mastering.css", "workspace.css", "arrange.css"))
    scripts = "\n;\n".join(read(SRC / (name + ".js")) for name in MODULES)
    page = page.replace("/*CSS*/", styles).replace("/*JS*/", scripts)
    for name in ("Manrope-Bold.ttf", "foxfire.mp3", "foxfire.png", "kickfox.svg", "wordmark.svg"):
        data = b64encode((SHARED / name).read_bytes()).decode("ascii")
        page = page.replace(f"[[{name}]]", data)
    page = page.replace("[[ICONS]]", read(ASSETS / "icons.json"))
    for name in ("Inter-Regular.woff", "Inter-Bold.woff", "DMMono-Regular.woff"):
        page = page.replace(f"[[{name}]]", b64encode((ASSETS / name).read_bytes()).decode("ascii"))
    notices = [read(SHARED / "Manrope-OFL.txt"), read(ASSETS / "Lucide-LICENSE.txt")]
    notices.extend(read(ASSETS / f) for f in ("inter-OFL.txt", "dm-mono-OFL.txt"))
    page = page.replace("[[LICENSES]]", "\n\n".join(notices))
    output.parent.mkdir(exist_ok=True, parents=True)
    output.write_bytes(page.encode("utf-8"))
    print(f"Built {output}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output", required=True, type=Path)
    pack(cli.parse_args().output)
