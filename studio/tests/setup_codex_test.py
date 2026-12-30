"""Check first-run and repeat setup without accessing the user's Codex configuration."""
from contextlib import ExitStack, redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import setup_codex as setup


class SetupTests(unittest.TestCase):
    def setUp(self):
        ctx = ExitStack()
        self.addCleanup(ctx.close)
        base = Path(ctx.enter_context(tempfile.TemporaryDirectory())) / "Studio test"
        base.mkdir()
        env = base / ".venv"
        ctx.enter_context(patch.multiple(setup, NATIVE=base / "Studio.exe", ENV=env,
                                         PYTHON=env / "Scripts" / "python.exe", SERVER=base / "server.py"))
        for f in (setup.NATIVE, setup.NATIVE.with_suffix(".html"), setup.SERVER):
            f.touch()
        ctx.enter_context(redirect_stdout(io.StringIO()))
        ctx.enter_context(patch.object(setup.shutil, "which", return_value="codex.exe"))
        self.read = ctx.enter_context(patch.object(setup.subprocess, "check_output", return_value=b"[]"))
        self.run = ctx.enter_context(patch.object(setup.subprocess, "run"))
        self.prompt = ctx.enter_context(patch("builtins.input", return_value="y"))
        self.transport = dict(type="stdio", command=str(setup.PYTHON), args=[str(setup.SERVER)])

    def listing(self, enabled=True):
        return json.dumps([dict(name=setup.NAME, enabled=enabled, transport=self.transport)])

    def test_build_required_first(self):
        setup.NATIVE.with_suffix(".html").unlink()
        with self.assertRaisesRegex(ValueError, "build_windows"):
            setup.setup()
        self.read.assert_not_called()
        self.run.assert_not_called()

    def test_cancel_before_any_writes(self):
        self.prompt.return_value = ""
        with self.assertRaisesRegex(SystemExit, "Cancelled"):
            setup.setup()
        self.run.assert_not_called()

    def test_first_run_and_readback(self):
        self.transport["args"] = ["-I", "-B", str(setup.SERVER)]
        self.read.side_effect = [b"[]", b"[]", self.listing()]
        with patch.object(setup, "installed", side_effect=[False, True]):
            setup.setup()
        self.prompt.assert_called_once()
        create, install, register = [c.args[0] for c in self.run.call_args_list]
        self.assertEqual(create[-2:], ["venv", str(setup.ENV)])
        self.assertEqual(install[-3:], ["pip", "install", "mcp==1.29.0"])
        self.assertEqual(register, ["codex.exe", "mcp", "add", setup.NAME, "--", str(setup.PYTHON),
                                    "-I", "-B", str(setup.SERVER)])

    def test_legacy_registration_reused_without_prompt_or_download(self):
        setup.PYTHON.parent.mkdir(parents=True)
        setup.PYTHON.touch()
        (setup.ENV / "pyvenv.cfg").touch()
        self.read.return_value = self.listing()
        self.run.return_value.returncode = 0
        setup.setup()
        self.prompt.assert_not_called()
        self.run.assert_called_once()
        self.assertIn("-c", self.run.call_args.args[0])

    def test_conflicts_and_malformed_inventory_stop_setup(self):
        disabled = self.listing(False)
        self.transport["args"] = ["different.py"]
        for listing in (disabled, self.listing(), "{}", "invalid"):
            with self.subTest(listing=listing), self.assertRaises(ValueError):
                self.read.return_value = listing
                setup.setup()
        self.prompt.assert_not_called()
        self.run.assert_not_called()

    def test_unconfirmed_registration_fails(self):
        with patch.object(setup, "installed", return_value=True), self.assertRaisesRegex(ValueError, "verified"):
            setup.setup()


if __name__ == "__main__":
    unittest.main()
