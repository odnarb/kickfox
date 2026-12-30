"""Exercise the Windows launcher without opening a window, port or real project."""
from contextlib import ExitStack, redirect_stdout
import ctypes
import io
import shutil
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge


class HelperLayoutTests(unittest.TestCase):
    def test_source_and_distributed_helpers_find_the_same_audio_host(self):
        # Reproduce -I startup from an unrelated working directory, without running
        # the application, installing packages or touching an actual registration.
        source = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as temp:
            checkout = Path(temp, "test checkout")
            package = checkout / "builds" / "Kickfox-Studio"
            package.mkdir(parents=True)
            (package / "Kickfox-Studio.exe").touch()
            (package / "Kickfox-Studio.html").touch()
            for folder in (checkout / "studio", package):
                folder.mkdir(exist_ok=True)
                for name in ("setup_codex.py", "bridge.py", "production.py", "stems.py"):
                    shutil.copyfile(source / name, folder / name)
                probe = """
from pathlib import Path
import runpy, sys
kit, binary = (Path(arg).resolve() for arg in sys.argv[1:])
setup = runpy.run_path(str(kit / "setup_codex.py"))
bridge = runpy.run_path(str(kit / "bridge.py"))
assert bridge["NATIVE"] == setup["NATIVE"] == binary / "Kickfox-Studio.exe"
assert bridge["production"].EFFECT_HOST == binary / "Kickfox-Effects.exe"
assert bridge["production"].PYTHON == setup["PYTHON"] == kit / ".venv" / "Scripts" / "python.exe"
assert setup["SERVER"] == kit / "kickfox_mcp.py"
"""
                with self.subTest(layout=folder.name):
                    subprocess.run([sys.executable, "-I", "-B", "-c", probe, folder, package],
                                   cwd=temp, check=True)


class LauncherTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        folder = stack.enter_context(tempfile.TemporaryDirectory())
        self.exe = Path(folder) / "Kickfox-Studio.exe"
        self.page = self.exe.with_suffix(".html")
        stack.enter_context(patch.object(bridge, "NATIVE", self.exe))
        stack.enter_context(patch.object(sys, "argv", ["bridge.py"]))
        stack.enter_context(redirect_stdout(io.StringIO()))
        self.server_type = stack.enter_context(patch.object(bridge, "StudioServer"))
        self.server = self.server_type.return_value
        self.server.local_host = "127.0.0.1:47637"
        self.server.token = "test-only"
        self.thread = stack.enter_context(patch.object(bridge.threading, "Thread"))
        self.run = stack.enter_context(patch.object(bridge.subprocess, "run"))
        self.native = stack.enter_context(
            patch.object(bridge, "native_window", wraps=bridge.native_window)
        )

    def test_incomplete_install_never_starts_helper(self):
        for present in (self.page, self.exe):
            with self.subTest(present=present.name):
                present.touch()
                with self.assertRaisesRegex(SystemExit, r"build_windows\.py"):
                    bridge.main()
                self.server_type.assert_not_called()
                self.native.assert_not_called()
                self.run.assert_not_called()
                present.unlink()

    def test_windowed_startup_explains_missing_host(self):
        with patch.object(ctypes, "windll", create=True) as dll:
            with self.assertRaises(SystemExit) as result:
                bridge.windowed_main()
            self.assertEqual(result.exception.code, 1)
            self.assertIn("build_windows.py", dll.user32.MessageBoxW.call_args.args[1])
            self.server_type.assert_not_called()

    def test_clean_window_exit_needs_no_alert(self):
        with patch.object(ctypes, "windll", create=True) as dll, patch.object(bridge, "main", side_effect=SystemExit(0)):
            bridge.windowed_main()
            dll.user32.MessageBoxW.assert_not_called()

    def test_native_launch_uses_private_pipe_and_returns_window_exit_code(self):
        self.exe.touch()
        self.page.touch()
        self.run.return_value.returncode = 7
        with self.assertRaises(SystemExit) as result:
            bridge.main()
        self.assertEqual(result.exception.code, 7)
        self.native.assert_called_once_with(self.server, self.exe)
        self.thread.return_value.start.assert_called_once_with()
        self.run.assert_called_once_with(
            [str(self.exe), "--bridge"],
            input=b"http://127.0.0.1:47637/#test-only",
            check=False,
        )
        self.server.shutdown.assert_called_once_with()
        self.server.__exit__.assert_called_once()

    def test_failed_native_launch_also_shuts_down_helper(self):
        self.exe.touch()
        self.page.touch()
        self.run.side_effect = OSError("launch failed")
        with self.assertRaisesRegex(OSError, "launch failed"):
            bridge.main()
        self.run.assert_called_once()
        self.server.shutdown.assert_called_once_with()
        self.server.__exit__.assert_called_once()


if __name__ == "__main__":
    unittest.main()
