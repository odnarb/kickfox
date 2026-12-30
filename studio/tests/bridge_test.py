"""From the kit directory run python tests/bridge_test.py. Uses silence and a mock Ollama."""
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.parse import urlencode
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge


def wav():
    out = io.BytesIO()
    with wave.open(out, "wb") as stream:
        stream.setparams((2, 3, 48000, 0, "NONE", ""))
        stream.writeframes(bytes(6 * 48000))
    return out.getvalue()


class MockOllama(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self):
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        self.server.calls.append((self.path, data))
        local = {"name": "studio/model:7b", "size": 100_000_000, "details": {"format": "gguf"}}
        if self.path == "/api/tags":
            result = {"models": [
                local, dict(local, name="studio/model:cloud"),
                dict(local, name="tiny", size=100),
                dict(local, name="redirect", remote_host="remote"),
                dict(local, name="alias", remote_model="cloud"),
                dict(local, name="bad name"), dict(local, name="../invalid"),
                dict(local, name="studio/remote:8b"),
            ]}
        elif self.path == "/api/show":
            result = dict(local, capabilities=["completion"])
            if data["model"] == "studio/remote:8b":
                result["remote_host"] = "remote"
        elif self.path == "/api/generate":
            if data["prompt"] == "pause":
                self.server.waiting.set()
                self.connection.settimeout(3)
                if self.connection.recv(1) == b"":
                    self.server.cancelled.set()
                return
            if data["prompt"] == "redirect":
                self.send_response(302)
                self.send_header("Location", "/api/prohibited")
                self.end_headers()
                return
            result = {"response": '{"edits":[]}', "done": True}
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())

    do_GET = do_POST = respond


class BridgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        page = Path(folder.name, "Kickfox-Studio.html")
        page.write_bytes(b"<html>test</html>")
        cls.studio = bridge.StudioServer(port=0, page=page)
        cls.backend = ThreadingHTTPServer(("127.0.0.1", 0), MockOllama)
        cls.backend.waiting = threading.Event()
        cls.backend.cancelled = threading.Event()
        for server in [cls.studio, cls.backend]:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            cls.addClassCleanup(server.server_close)
            cls.addClassCleanup(server.shutdown)
        patch = mock.patch.object(bridge, "OLLAMA_PORT", cls.backend.server_port)
        patch.start()
        cls.addClassCleanup(patch.stop)

    def setUp(self):
        self.backend.calls = []

    def request(self, path, body=None, headers=None, code=200):
        default = {"X-Kickfox-Token": self.studio.token}
        if body is not None:
            default["Origin"] = "http://" + self.studio.local_host
            default["Content-Type"] = "audio/wav" if isinstance(body, bytes) else "application/json"
            if isinstance(body, dict):
                body = json.dumps(body)
        default.update(headers or {})
        conn = http.client.HTTPConnection(*self.studio.server_address, timeout=10)
        try:
            conn.request("GET" if body is None else "POST", path, body, default)
            response = conn.getresponse()
            result = response.read()
            self.assertEqual(response.status, code, result[:200])
            self.assertNotIn("Access-Control-Allow-Origin", response.headers)
            if code >= 400:
                self.assertIn("error", json.loads(result))
            if response.headers.get_content_type() == "application/json":
                return json.loads(result)
            return result
        finally:
            conn.close()

    def test_restricted_routes_and_credentials(self):
        self.assertEqual(self.studio.server_address[0], "127.0.0.1")
        self.assertEqual(self.request("/"), b"<html>test</html>")
        self.request("/Kickfox-Studio.html", code=404)
        for path in ["/bridge.py", "/../bridge.py", "/api/unknown"]:
            self.request(path, code=404)
        for headers in [{"Host": "other"}, {"Origin": "null"}, {"Origin": "https://other"},
                        {"X-Kickfox-Token": ""}, {"Sec-Fetch-Site": "cross-site"}]:
            self.request("/api/status", headers=headers, code=403)
        self.request("/api/ask", {}, headers={"Origin": ""}, code=403)
        self.assertFalse(self.backend.calls)

    def test_production_requires_editor_access_and_valid_options(self):
        features = {"effects": [], "stems": False}
        with mock.patch.object(bridge.production, "availability", return_value=features) as available, \
                mock.patch.object(bridge.production, "run", return_value={"effects": []}) as process:
            self.request("/api/production", headers={"X-Kickfox-Token": ""}, code=403)
            available.assert_not_called()
            self.assertEqual(self.request("/api/production"), features)
            self.request("/api/inspect", {}, {"X-Kickfox-Job": "[]"}, code=400)
            # Authentication must fail before reading any audio. Sending the
            # whole WAV while the server closes can reset the socket on Windows.
            self.request("/api/stems", b"", {"X-Kickfox-Token": "", "Content-Length": str(len(wav()))}, code=403)
            self.request("/api/effect", {}, code=415)
            process.assert_not_called()
            options = {"key": "fixture", "index": 0}
            result = self.request("/api/inspect", {}, {"X-Kickfox-Job": json.dumps(options)})
            self.assertEqual(result, {"effects": []})
            self.assertEqual(process.call_args.args[:3], ("inspect", options, b"{}"))

    def test_model_validation(self):
        status = self.request("/api/status")
        self.assertEqual(status["models"], ["studio/model:7b", "studio/remote:8b"])
        for name in ["studio/model:cloud", "missing", "studio/remote:8b", "tiny", "redirect"]:
            self.request("/api/ask", {"model": name, "prompt": "private"}, code=400)
        self.request("/api/ask", {"model": "studio/model:7b", "prompt": ""}, code=400)
        self.request("/api/ask", {"prompt": "private", "model": "studio/model:7b", "url": "other"}, code=400)
        self.request("/api/ask", "{bad", code=400)
        self.assertTrue(all("prompt" not in body for _, body in self.backend.calls))

    def test_local_proposal(self):
        data = {"model": "studio/model:7b", "prompt": "lower this track"}
        self.assertEqual(self.request("/api/ask", data), {"text": '{"edits":[]}'})
        self.assertEqual([route for route, _ in self.backend.calls], ["/api/tags", "/api/show", "/api/generate"])
        sent = self.backend.calls[-1][1]
        self.assertEqual(sent["prompt"], data["prompt"])
        self.assertEqual(sent["format"], "json")
        self.assertFalse(sent["stream"])
        self.request("/api/ask", dict(data, prompt="redirect"), code=502)
        self.assertNotIn("/api/prohibited", [route for route, _ in self.backend.calls])

    def test_abort_stops_generation_request(self):
        conn = http.client.HTTPConnection(*self.studio.server_address, timeout=4)
        conn.request("POST", "/api/ask", json.dumps({"model": "studio/model:7b", "prompt": "pause"}),
                     {"X-Kickfox-Token": self.studio.token, "Origin": "http://" + self.studio.local_host,
                      "Content-Type": "application/json"})
        self.assertTrue(self.backend.waiting.wait(3))
        self.request("/api/ask", {}, code=409)
        conn.close()
        self.assertTrue(self.backend.cancelled.wait(3), "No cancellation sent upstream")
        self.assertTrue(self.studio.job.acquire(timeout=3))
        self.studio.job.release()

    def test_bad_inputs_and_missing_tools(self):
        with mock.patch.object(bridge, "ffmpeg_path", return_value="never-called"):
            self.request("/api/mp3", b"bad wav", code=400)
            self.request("/api/mp3", wav()[:-1], code=400)
            self.request("/api/mp3?title=ok%00bad", b"oops", code=400)
            self.request("/api/mp3?title=a&title=b", b"oops", code=400)
            self.request("/api/mp3", {}, code=415)
            self.request("/api/mp3", b"x", {"Content-Length": str(bridge.WAV_LIMIT + 1)}, code=413)
        with socket.socket() as bound:
            bound.bind(("127.0.0.1", 0))
            with mock.patch.object(bridge, "OLLAMA_PORT", bound.getsockname()[1]), \
                    mock.patch.object(bridge, "ffmpeg_path", return_value=None):
                self.assertEqual(self.request("/api/status"), {"mp3": False, "models": []})
                self.request("/api/mp3", b"no tool", code=503)

    @unittest.skipUnless(bridge.ffmpeg_path() and shutil.which("ffprobe"), "Install ffmpeg and ffprobe")
    def test_mp3_binary_and_tags(self):
        tags = {"title": "Mix & Save №2", "artist": "A / B 'C'"}
        data = self.request("/api/mp3?" + urlencode(tags), wav())
        self.assertTrue(data.startswith(b"ID3"))
        info = json.loads(subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", "pipe:0"], input=data))
        stream = info["streams"][0]
        self.assertEqual((stream["codec_name"], stream["sample_rate"], stream["channels"], stream["bit_rate"]),
                         ("mp3", "48000", 2, "256000"))
        for field, value in tags.items():
            self.assertEqual(info["format"]["tags"][field], value)


if __name__ == "__main__":
    unittest.main(verbosity=2)
