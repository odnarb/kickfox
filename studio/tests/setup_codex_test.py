"""Check first-run and repeat setup without accessing the user's Codex configuration."""
from contextlib import ExitStack, redirect_stdout
import io
import json
import os
from pathlib import Path, PureWindowsPath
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
        self.which = ctx.enter_context(patch.object(setup.shutil, "which", return_value="codex.exe"))
        self.home = base / "Windows User"
        ctx.enter_context(patch.object(Path, "home", return_value=self.home))
        ctx.enter_context(patch.dict(os.environ, {k: "" for k in
                          ("APPDATA", "LOCALAPPDATA", "NVM_BIN", "NVM_DIR", "NPM_CONFIG_PREFIX")}))
        self.read = ctx.enter_context(patch.object(setup.subprocess, "check_output", return_value=b"[]"))
        self.run = ctx.enter_context(patch.object(setup.subprocess, "run"))
        self.prompt = ctx.enter_context(patch("builtins.input", return_value="y"))
        self.transport = dict(type="stdio", command=str(setup.PYTHON), args=[str(setup.SERVER)])

    def listing(self, enabled=True):
        return json.dumps([dict(name=setup.NAME, enabled=enabled, transport=self.transport)])

    def shim(self, directory, name="codex.cmd"):
        directory.mkdir(parents=True, exist_ok=True)
        (directory / name).touch()
        return str(directory / name)

    def test_explorer_discovers_nvm_and_preserves_parent_path(self):
        self.which.return_value = None
        versions = self.home / ".nvm" / "versions" / "node"
        self.shim(versions / "v24.9.0" / "bin")
        folder = versions / "v24.21.0" / "bin"
        cli = self.shim(folder)
        self.shim(versions / "v26.0.0" / "bin", "node.exe")
        self.shim(versions / "v26.0.1" / "bin", "codex")
        self.shim(versions / "v99-old" / "bin")
        original = os.environ.get("PATH", "")
        self.read.side_effect = [b"[]", b"[]", self.listing()]
        with patch.object(setup, "installed", return_value=True):
            setup.setup()
        self.run.assert_called_once()
        self.assertEqual(self.run.call_args.args[0], [cli, "mcp", "add", setup.NAME, "--",
                         str(setup.PYTHON), "-I", "-B", str(setup.SERVER)])
        for call in [*self.read.call_args_list, self.run.call_args]:
            self.assertEqual(call.args[0][0], cli)
            self.assertEqual(call.kwargs["env"]["PATH"], str(folder) + os.pathsep + original)
        self.assertEqual(os.environ.get("PATH", ""), original)

    def test_path_takes_priority_over_npm_and_nvm(self):
        os.environ["APPDATA"] = str(self.home / "AppData" / "Roaming")
        fallback = self.shim(Path(os.environ["APPDATA"]) / "npm")
        self.which.side_effect = [None, "active/codex.cmd"]
        self.assertEqual(setup.find_codex(), "active/codex.cmd")
        self.which.side_effect = None
        self.which.return_value = None
        self.assertEqual(setup.find_codex(), fallback)

    def test_explicit_node_locations_and_standalone(self):
        self.which.return_value = None
        for variable, suffix, executable in [
                ("NVM_DIR", "versions/node/v22.10.1/bin", "codex.cmd"),
                ("NVM_BIN", "", "codex.cmd"), ("NPM_CONFIG_PREFIX", "", "codex.cmd"),
                ("LOCALAPPDATA", "Programs/OpenAI/Codex/bin", "codex.exe")]:
            base = self.home / variable
            with self.subTest(variable), patch.dict(os.environ, {variable: str(base)}):
                self.assertEqual(self.shim(base / suffix, executable), setup.find_codex())

    def test_missing_or_unsafe_shim_stops_before_registration(self):
        self.which.return_value = None
        with self.assertRaisesRegex(ValueError, "where.exe codex"):
            setup.setup()
        os.environ["NVM_BIN"] = str(self.home / "bad&path")
        self.shim(Path(os.environ["NVM_BIN"]))
        with self.assertRaisesRegex(ValueError, "metacharacters"):
            setup.setup()
        self.read.assert_not_called()
        self.run.assert_not_called()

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
        self.run.return_value.returncode = 0
        for flags in ([], ["-B"], ["-I", "-B"]):
            with self.subTest(flags=flags):
                self.transport["args"] = [*flags, str(setup.SERVER)]
                self.read.return_value = self.listing()
                self.run.reset_mock()
                setup.setup()
                self.prompt.assert_not_called()
                self.run.assert_called_once()
                self.assertIn("-c", self.run.call_args.args[0])

    def test_existing_b_only_windows_registration_needs_no_changes(self):
        root = PureWindowsPath(r"C:\Studio checkout\studio")
        python = root / ".venv/Scripts/python.exe"
        server = root / "kickfox_mcp.py"
        self.transport["command"] = str(python)
        with patch.multiple(setup, Path=PureWindowsPath, PYTHON=python, SERVER=server):
            for script in (str(server), server.as_posix()):
                with self.subTest(script=script):
                    self.transport["args"] = ["-B", script]
                    self.read.return_value = self.listing()
                    self.assertTrue(setup.registered("codex.exe"))
        self.prompt.assert_not_called()
        self.run.assert_not_called()

    def test_b_only_still_requires_enabled_stdio_and_matching_paths(self):
        self.transport["args"] = ["-B", str(setup.SERVER)]
        cases = [self.listing(False)]
        for change in (dict(type="http"), dict(command="other.exe"),
                       dict(args=["-B", "other.py"]), dict(args=["-c", str(setup.SERVER)]),
                       dict(args=["-B", str(setup.SERVER), "extra"]), dict(args=[]),
                       dict(args=[None])):
            with patch.dict(self.transport, change):
                cases.append(self.listing())
        for data in cases:
            with self.subTest(data=data), self.assertRaises(ValueError):
                self.read.return_value = data
                setup.setup()
        self.prompt.assert_not_called()
        self.run.assert_not_called()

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
