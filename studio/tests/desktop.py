"""Desktop integration. Requires Playwright Chromium, ffmpeg and ffprobe.

Run via studio/verify.py with its WebView2 fixture. Set CHROMIUM_PATH
for a system browser. Both HTTP ports are temporary, with no live model needed.
"""
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge

MODEL = "test/engineer:1b"
REQUEST = "Crossfade the overlap and set the master gain to -3 dB."
TITLE = "Foxfire & Snow (v2)"
ARTIST = "Arc Relay"


class LocalModel(BaseHTTPRequestHandler):
    """An isolated HTTP double that returns one explicit bounded proposal."""

    def log_message(self, *_):
        pass

    def respond(self):
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        self.server.calls.append((self.command, self.path, data))
        local = {"name": MODEL, "size": 100_000_000, "details": {"format": "gguf"}}
        if self.path == "/api/tags":
            payload = {"models": [local, dict(local, name="hidden:cloud", remote_host="remote")]}
        elif self.path == "/api/show":
            payload = dict(local, capabilities=["completion"])
        elif self.path == "/api/generate":
            edits = [{"track": "T1", "fadeOut": 1}, {"track": "T2", "fadeIn": 1},
                     {"track": "master", "gain": -3}]
            payload = {"response": json.dumps({"edits": edits}), "done": True}
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())

    do_GET = do_POST = respond


def check_boundaries(server):
    auth = {"X-Kickfox-Token": server.token}
    for path, headers, code in [
        ("/api/status", {}, 403),
        ("/api/status", dict(auth, Host="other.invalid"), 403),
        ("/api/status", dict(auth, Origin="https://other.invalid"), 403),
        ("/bridge.py", auth, 404),
        ("/api/unknown", auth, 404),
    ]:
        conn = http.client.HTTPConnection(*server.server_address, timeout=5)
        try:
            conn.request("GET", path, headers=headers)
            response = conn.getresponse()
            assert response.status == code and "error" in json.loads(response.read())
            assert "Access-Control-Allow-Origin" not in response.headers
        finally:
            conn.close()


def check_audio(path):
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)
    ]))
    stream, = info["streams"]
    assert (stream["codec_name"], stream["sample_rate"], stream["channels"], stream["bit_rate"]) == (
        "mp3", "48000", 2, "256000")
    tags = info["format"]["tags"]
    assert tags["artist"] == ARTIST and tags["title"] == TITLE
    duration = float(info["format"]["duration"])
    assert abs(duration - 35) < 0.08, duration
    print(f"Verified tagged stereo MP3 at 256 kbps, 48 kHz, {duration:.3f} seconds")


def exercise(page, server, backend, folder):
    base = "http://" + server.local_host
    unexpected = []
    errors = []
    routes = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))

    def guard(route):
        url = urlsplit(route.request.url)
        if url.netloc == server.local_host and url.scheme == "http":
            routes.append((route.request.method, url.path))
            route.continue_()
        else:
            unexpected.append(url.netloc)
            route.abort()

    page.route("**/*", guard)
    page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    page.goto(base + "/#" + server.token)
    expect(page.locator("#timeline .lane")).to_have_count(2, timeout=15000)
    get = page.evaluate
    el = page.locator
    initial = get("mix")
    assert get("dur()") == 35 and len(initial["tracks"]) == 2
    page.get_by_role("button", name="AI engineer").click()
    expect(el("#aiModel")).to_have_value(MODEL)
    expect(el("#aiModel option")).to_have_count(1)
    el("#request").fill(REQUEST)
    el('#aside [data-act="send"]').click()
    expect(el(".reviewList .change")).to_have_count(3)
    expect(el('[data-act="play"]')).to_have_attribute("aria-label", "Pause")
    expect(el('header [data-act="export"]')).to_be_disabled()
    assert get("mix") == initial
    preview = get("audible()")
    assert preview["master"] == -3
    assert preview["tracks"][0]["fadeOut"] == preview["tracks"][1]["fadeIn"] == 1
    el('#compare [data-act="a"]').click()
    assert get("audible()") == initial
    el('#compare [data-act="b"]').click()
    assert get("audible()") == preview
    el('#aside [data-act="keep"]').click()
    assert get("proposal === null") and get("mix") == preview
    assert get("historyBack.length") == 1

    # Only mix instructions and structured measurements reach the local model.
    assert [(method, path) for method, path, _ in backend.calls] == [
        ("GET", "/api/tags"), ("GET", "/api/tags"), ("POST", "/api/show"), ("POST", "/api/generate")]
    data = backend.calls[-1][2]
    assert data["model"] == MODEL and not data["stream"] and data["format"] == "json"
    prompt = data["prompt"]
    assert len(prompt) < 10000 and all(s not in prompt for s in ["Foxfire", "Take A", "Take B", ARTIST, server.token])
    context = json.loads(prompt.splitlines()[-1])
    assert context["request"] == REQUEST
    assert [track["track"] for track in context["tracks"]] == ["T1", "T2"]
    assert all(track["sourceRms"] < 0 for track in context["tracks"])

    el('header [data-act="export"]').click()
    el("#f-title").fill(TITLE)
    el("#f-artist").fill(ARTIST)
    el("#format").select_option("mp3")
    with page.expect_download(timeout=30000) as pending:
        el('dialog [data-act="render"]').click()
    download = pending.value
    assert download.failure() is None
    assert download.suggested_filename == f"{ARTIST} - {TITLE}.mp3"
    dest = folder / "render.mp3"
    download.save_as(dest)
    expect(el("dialog h2")).to_have_text("Render verified")
    assert get("project.exports.length === 1 && !project.exports[0].checked")
    check_audio(dest)
    assert routes.count(("POST", "/api/mp3")) == 1
    assert routes.count(("POST", "/api/ask")) == 1
    assert len(backend.calls) == 4
    assert not unexpected and not errors, (unexpected, errors)
    print("Desktop UI, local model mock, A/B, commit and full-song export passed")


def main():
    assert bridge.ffmpeg_path(), "Install FFmpeg first."
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalModel) as backend, \
            patch.object(bridge, "OLLAMA_PORT", backend.server_port), bridge.StudioServer(port=0, page=Path(os.environ["KF_TEST_PAGE"])) as studio:
        backend.calls = []
        for server in [backend, studio]:
            threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            check_boundaries(studio)
            assert not backend.calls
            with sync_playwright() as runner, tempfile.TemporaryDirectory() as tmp:
                browser = runner.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                         args=["--autoplay-policy=no-user-gesture-required"])
                try:
                    page = browser.new_page(viewport={"width": 1440, "height": 900}, accept_downloads=True)
                    exercise(page, studio, backend, Path(tmp))
                finally:
                    browser.close()
        finally:
            studio.shutdown()
            backend.shutdown()


if __name__ == "__main__":
    main()
