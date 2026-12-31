"""Stage an isolated copy of the build interpreter's Windows runtime for Studio."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import sysconfig
import zipfile


# The bridge and embedded chat use the standard library. Optional MCP and
# machine-learning environments are separate and must never enter this kit.
PACKAGES = (
    "collections", "compression", "concurrent", "ctypes", "email", "encodings",
    "html", "http", "importlib", "json", "logging", "pathlib", "re", "urllib",
)
EXTENSIONS = (
    "_bz2", "_ctypes", "_decimal", "_hashlib", "_lzma", "_queue", "_socket",
    "_ssl", "select", "unicodedata",
)


def pack(output):
    if (sys.implementation.name != "cpython" or sys.version_info < (3, 10)
            or sysconfig.get_platform() != "win-amd64" or getattr(sys, "abiflags", "")):
        raise SystemExit("Build Studio using a standard Windows x64 CPython 3.10+ installation.")
    base = Path(sys.base_prefix)
    library = base / "Lib"
    dlls = base / "DLLs"
    tag = f"python{sys.version_info.major}{sys.version_info.minor}"
    if not (base / f"{tag}.dll").is_file() or not (library / "encodings").is_dir():
        raise SystemExit(f"Missing CPython DLL or standard library in {base}. Use the full Windows installer.")

    output.mkdir(parents=True, exist_ok=True)
    for file in ("python.exe", f"{tag}.dll", "LICENSE.txt"):
        shutil.copy2(base / file, output / file)
    for runtime in base.glob("vcruntime140*.dll"):
        shutil.copy2(runtime, output / runtime.name)
    for module in EXTENSIONS:
        if module not in sys.builtin_module_names:
            shutil.copy2(dlls / f"{module}.pyd", output / f"{module}.pyd")
    for pattern in ("libcrypto-*.dll", "libssl-*.dll", "libffi-*.dll"):
        for dependency in dlls.glob(pattern):
            shutil.copy2(dependency, output / dependency.name)

    # A ._pth next to the DLL restricts even a manually invoked interpreter to
    # these two directories. Do not add "import site", PATH, the cwd or a venv.
    (output / f"{tag}._pth").write_text(f"{tag}.zip\n.\n", encoding="ascii")
    with zipfile.ZipFile(output / f"{tag}.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(library.glob("*.py")):
            if path.stem in sys.stdlib_module_names:
                archive.write(path, path.name)
        for package in PACKAGES:
            for path in sorted((library / package).rglob("*.py")):
                name = path.relative_to(library)
                if "test" not in name.parts and "tests" not in name.parts:
                    archive.write(path, name.as_posix())

    # Catch missing DLLs, package layout changes and accidental fallback to
    # the developer's interpreter before staging the application.
    check = """
import sys, pathlib, ssl, ctypes.wintypes
home = pathlib.Path(sys.executable).parent
assert sys.flags.isolated and sys.flags.no_site
assert all(pathlib.Path(p).is_relative_to(home) for p in sys.path), sys.path
sys.path.insert(0, sys.argv[1])
import bridge, codex_chat
assert len(codex_chat._tool_specs()) == 7
"""
    studio = Path(__file__).resolve().parents[1]
    subprocess.run([output / "python.exe", "-I", "-B", "-S", "-c", check, studio], check=True)
    print(f"Verified isolated CPython {sys.version.split()[0]} in {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    pack(parser.parse_args().output)
