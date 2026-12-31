"""Exercise the EXE-owned service from a relocated kit with no Python on PATH.

Only the outer runner and simulated Codex CLI use the build interpreter. The
editor runs in its own temporary profile with the shipping runtime and helper.
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


HERE = Path(__file__).resolve().parent
CHECK = """
(async () => {
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const until=async fn=>{
    for(let n=0;n<320;n++){if(fn())return;await new Promise(r=>setTimeout(r,50))}
    throw Error('Timed out waiting for the editor or chat')
  }
  try{
    await until(()=>ready&&!$('#app').inert)
    check(!linkEnabled&&!engine.playing,'Unexpected access or playback on startup')
    if(SCENARIO==='offline'){
      check(window.kickfoxHelperUnavailable&&!token&&location.protocol==='file:','Missing offline fallback')
      check((await engine.render(mix)).length===1680000,'Offline render failed')
    }else{
      check(token&&location.hostname==='127.0.0.1'&&!location.hash,'No private service')
      check(!(await linkRequest('status')).enabled,'Automatic grant')
      const before=JSON.stringify(mix)
      mixRevision='version-1'
      connectionDialog()
      await enableLink()
      check(linkEnabled&&!dialog.open,'Could not enable test song')
      $('#request').value=request='secret request'
      await sendChat()
      await until(()=>!chatPending)
      const reply=chatTurns.at(-1)
      if(SCENARIO==='no-cli'){
        check(reply.error?.includes('Cannot start Codex')&&!incoming,'Missing CLI error')
        await revokeLink()
      }else{
        check(reply.text==='Ready for review.'&&incoming?.mix.master===-2,reply.error||'Expected staged offer')
        // Leave the grant active. The owner must remove it on shutdown.
      }
      check(!engine.playing&&!proposal&&before===JSON.stringify(mix),'An offer changed the working mix')
    }
    window.chrome.webview.postMessage({test:'ok'})
  }catch(e){window.chrome.webview.postMessage({test:String(e)})}
})()
"""


def exercise(source, folder, scenario):
    kit = folder / "Studio test kit"
    kit.mkdir()
    (folder / "AppData/Local").mkdir(parents=True)
    (folder / "AppData/Roaming").mkdir(parents=True)
    for file in (source.name, "bridge.py", "production.py", "stems.py", "codex_chat.py",
                 "setup_codex.py", "src/tools.json"):
        dest = kit / file
        dest.parent.mkdir(exist_ok=True)
        shutil.copy2(source.parent / file, dest)
    if scenario != "offline":
        shutil.copytree(source.parent / "bridge-runtime", kit / "bridge-runtime")
    script = CHECK.replace("SCENARIO", repr(scenario))
    page = source.with_suffix(".html").read_text(encoding="utf-8")
    (kit / source.with_suffix(".html").name).write_text(
        page.replace("</body>", "<script>" + script + "</script></body>"), encoding="utf-8")

    system = Path(os.environ["SystemRoot"])
    env = dict(os.environ, USERPROFILE=str(folder), HOME=str(folder), TEMP=str(folder),
               TMP=str(folder), LOCALAPPDATA=str(folder), APPDATA=str(folder),
               CODEX_HOME=str(folder / ".codex"), PYTHONHOME="invalid", PYTHONPATH="invalid",
               PATH=os.pathsep.join(map(str, (system / "System32", system))),
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--disable-gpu")
    for key in ("NVM_BIN", "NVM_DIR", "NPM_CONFIG_PREFIX", "WEBVIEW2_USER_DATA_FOLDER"):
        env.pop(key, None)
    if scenario == "chat":
        # Exercise the same per-user fallback used by Explorer on npm systems.
        cli = folder / "npm"
        cli.mkdir()
        env.update(TEST_PYTHON=sys.executable, TEST_WORKER=str(HERE / "codex_chat_test.py"))
        (cli / "codex.cmd").write_text(
            '@echo off\n"%TEST_PYTHON%" -I -B -u "%TEST_WORKER%" --worker packaged\n', encoding="ascii")
    result = subprocess.run([kit / source.name, "--window-test"], cwd=folder, env=env,
                            timeout=65, creationflags=subprocess.CREATE_NO_WINDOW)
    failure = folder / "native-test.txt"
    assert result.returncode == 0, failure.read_text(encoding="utf-8") if failure.exists() else result.returncode
    assert not (folder / ".kickfox/session.json").exists(), "Grant survived shutdown"
    if scenario == "chat":
        assert (folder / ".kickfox").is_dir(), "Expected an isolated pairing"
    print("Packaged Studio passed", scenario, flush=True)


if __name__ == "__main__":
    source = Path(sys.argv[1]).resolve(strict=True)
    for scenario in ("chat", "no-cli", "offline"):
        root = tempfile.TemporaryDirectory(prefix="Studio-package-")
        try:
            exercise(source, Path(root.name), scenario)
        finally:
            # A WebView2 subprocess can briefly keep a profile database open.
            for attempt in range(20):
                try:
                    root.cleanup()
                    break
                except OSError:
                    if attempt == 19:
                        raise
                    time.sleep(.25)
