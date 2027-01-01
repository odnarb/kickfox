"""Local Codex, production and MP3 services owned by the Windows editor."""

import base64
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import select
import shutil
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit


# -I excludes the script directory. Both the source and installed kit keep these
# helper modules together. Use the same binary directory as the effect host.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import production

NATIVE = production.BIN / "Kickfox-Studio.exe"
HOST = "127.0.0.1"
PORT = 47637
OLLAMA_PORT = 11434
WAV_LIMIT = 44 + 15 * 60 * 48_000 * 6
MODEL_NAME = re.compile(r"(?:[A-Za-z0-9][A-Za-z0-9._-]*/){0,2}[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?")
CSP = ("default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; "
       "style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; "
       "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")


class Problem(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


@contextlib.contextmanager
def watch_disconnect(client, cancel):
    """Cancel expensive work if a browser closes a request, e.g. via AbortController."""
    finished = threading.Event()

    def watch():
        while not finished.wait(0.15):
            try:
                if not select.select([client], [], [], 0)[0] or client.recv(1, socket.MSG_PEEK):
                    continue
            except (ValueError, OSError):
                pass
            with contextlib.suppress(OSError):
                cancel()
            return

    thread = threading.Thread(target=watch, daemon=True)
    thread.start()
    try:
        yield
    finally:
        finished.set()
        thread.join(timeout=0.3)


def ollama(route, data=None, client=None, timeout=3):
    # Direct connection, no environment proxies, redirects or caller-chosen URLs.
    conn = http.client.HTTPConnection(HOST, OLLAMA_PORT, timeout=timeout)
    try:
        body = json.dumps(data).encode() if data is not None else None
        conn.request("POST" if body else "GET", route, body, {"Content-Type": "application/json"})
        upstream = conn.sock
        watch = (watch_disconnect(client, lambda: upstream.shutdown(socket.SHUT_RDWR))
                 if client is not None else contextlib.nullcontext())
        with watch:
            response = conn.getresponse()
            if response.status != 200:
                raise Problem(502, "Ollama declined the request. Check the selected local model.")
            raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError
        result = json.loads(raw)
        if not isinstance(result, dict) or "error" in result:
            raise ValueError
        return result
    except TimeoutError:
        raise Problem(504, "Ollama took too long. Try a shorter request or a smaller local model.")
    except (http.client.HTTPException, OSError, ValueError, RecursionError):
        raise Problem(503, "Cannot reach a working local Ollama server on port 11434.")
    finally:
        conn.close()


def local_model(info):
    details = info.get("details")
    return (not info.get("remote_model") and not info.get("remote_host")
            and isinstance(details, dict)
            and details.get("format") in ("gguf", "safetensors"))


def models():
    rows = ollama("/api/tags", timeout=1.5).get("models")
    if not isinstance(rows, list):
        raise Problem(502, "Ollama did not return a list of installed models.")
    result = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = row.get("name")
        if (isinstance(name, str) and len(name) <= 200 and MODEL_NAME.fullmatch(name)
                and "cloud" not in name.lower() and ".." not in name
                and isinstance(row.get("size"), int) and row["size"] >= 1_000_000
                and local_model(row)):
            result.append(name)
    return sorted(set(result))


def ask(raw, client):
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or set(data) != {"model", "prompt"}:
        raise Problem(400, "Send just a model and a prompt.")
    prompt, model = data["prompt"], data["model"]
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 64_000:
        raise Problem(400, "Write a request of up to 64,000 characters.")
    if not isinstance(model, str) or model not in models():
        raise Problem(400, "Select an installed local model.")
    # Recheck metadata before submitting any prompt, including for renamed aliases.
    info = ollama("/api/show", {"model": model}, timeout=10)
    if not local_model(info) or "completion" not in (info.get("capabilities") or ["completion"]):
        raise Problem(400, "Choose a local text generation model.")
    result = ollama("/api/generate", {
        "model": model, "prompt": prompt, "stream": False, "format": "json",
        "options": {"temperature": 0.1, "num_predict": 2048},
    }, client=client, timeout=150)
    text = result.get("response")
    if (not isinstance(text, str) or not text.strip() or result.get("done") is not True
            or result.get("done_reason") == "length" or len(text) > 100_000):
        raise Problem(502, "Incomplete reply from Ollama. Try a shorter edit.")
    # Only the app's bounded proposal parser can turn this text into controls.
    return {"text": text}


def ffmpeg_path():
    program = shutil.which("ffmpeg.exe" if sys.platform == "win32" else "ffmpeg")
    if not program or not Path(program).is_absolute():
        return None
    return program


def tags(query):
    params = parse_qs(query, keep_blank_values=True, strict_parsing=True, max_num_fields=2, errors="strict")
    if set(params) - {"title", "artist"} or any(len(values) != 1 for values in params.values()):
        raise Problem(400, "Use only one title and one artist.")
    title = params.get("title", [""])[0].strip() or "Untitled"
    artist = params.get("artist", [""])[0].strip() or "Unknown artist"
    if any(len(value) > 512 or re.search(r"[\x00-\x1f\x7f]", value) for value in (title, artist)):
        raise Problem(400, "Use plain song and artist names up to 512 characters.")
    return title, artist


def encode(wav, query, client):
    title, artist = tags(query)
    program = ffmpeg_path()
    if not program:
        raise Problem(503, "FFmpeg was not found on PATH. Export a WAV instead.")
    # Only accept the canonical PCM format written by Studio. Feed raw samples
    # into a fixed input demuxer so filenames, playlists and URLs have no role.
    header = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", len(wav) - 8, b"WAVE", b"fmt ",
                         16, 1, 2, 48_000, 288_000, 6, 24, b"data", len(wav) - 44) if len(wav) >= 50 else None
    if wav[:44] != header or (len(wav) - 44) % 6:
        raise Problem(400, "Use a stereo 48 kHz, 24-bit PCM WAV from Studio.")
    args = [program, "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe",
            "-f", "s24le", "-ar", "48000", "-ac", "2", "-i", "pipe:0",
            "-c:a", "libmp3lame", "-b:a", "256k", "-id3v2_version", "3",
            "-metadata", "title=" + title, "-metadata", "artist=" + artist,
            "-f", "mp3", "pipe:1"]
    try:
        with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as process:
            with watch_disconnect(client, process.kill):
                try:
                    audio, _ = process.communicate(memoryview(wav)[44:], timeout=180)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate()
                    raise Problem(504, "MP3 export timed out. Try a shorter song.")
            if process.returncode or not audio.startswith(b"ID3"):
                raise Problem(502, "MP3 export failed. Check FFmpeg for libmp3lame support.")
            return audio
    except OSError:
        raise Problem(503, "Cannot run FFmpeg. Check the installation or export a WAV.")


# The browser credential and the opt-in MCP credential are separate. The latter
# only authorizes four bounded messages for the paired tab to interpret.
PAIR_FILE = Path.home() / ".kickfox" / "session.json"
PAIR_TTL = 3600
POLL_TTL = 90
CALL_TIMEOUT = 40
TOKEN_ID = re.compile(r"[A-Za-z0-9_:-]{1,128}")


def private_path(path, directory=False):
    info = path.lstat()
    if not (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode):
        raise ValueError("Unexpected pairing path type")
    if os.name == "nt":
        if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Use a local pairing folder")
    elif info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Use a private pairing folder")


def user_secret(value, opening=False):
    # Older Python on Windows can ignore mkdir mode. Also seal the token to
    # the signed-in Windows user via DPAPI, with no interactive prompts.
    if os.name != "nt":
        return value
    import ctypes as ct
    from ctypes.wintypes import DWORD

    class Blob(ct.Structure):
        _fields_ = [("length", DWORD), ("data", ct.c_void_p)]

    data = base64.b64decode(value, validate=True) if opening else value.encode("ascii")
    source = ct.create_string_buffer(data)
    incoming = Blob(len(data), ct.cast(source, ct.c_void_p))
    outgoing = Blob()
    api = ct.windll.crypt32
    operation = api.CryptUnprotectData if opening else api.CryptProtectData
    if not operation(ct.byref(incoming), None, None, None, None, 1, ct.byref(outgoing)):
        raise ct.WinError()
    try:
        result = ct.string_at(outgoing.data, outgoing.length)
        return (result if opening else base64.b64encode(result)).decode("ascii")
    finally:
        ct.windll.kernel32.LocalFree(ct.c_void_p(outgoing.data))


def read_pairing():
    private_path(PAIR_FILE.parent, True)
    private_path(PAIR_FILE)
    with PAIR_FILE.open("rb") as file:
        data = json.loads(file.read(8192))
    if not isinstance(data, dict) or data.get("format") != "kickfox-mcp-1":
        raise ValueError("Unexpected session format")
    return data


def write_pairing(record):
    directory = PAIR_FILE.parent
    directory.mkdir(mode=0o700, exist_ok=True)
    private_path(directory, True)
    if PAIR_FILE.exists():
        read_pairing()  # Never replace an unrelated local file.
    fd, temp = tempfile.mkstemp(dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="ascii") as file:
            json.dump(record, file)
        os.replace(temp, PAIR_FILE)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(temp)


def check_tool(tool, args):
    # Enforce the capability boundary even if a client bypasses the SDK.
    invalid = Problem(400, "Invalid mix command or settings.")
    if not isinstance(args, dict):
        raise invalid
    if tool == "get_session" and not args:
        return
    regions = {"measure_region": (), "measure_track": ("track",), "compare_tracks": ("track", "other")}
    if not isinstance(tool, str) or tool not in ("measure_mix", "measure_preview", "propose_mix", *regions):
        raise invalid
    if not isinstance(args.get("revision"), str) or not TOKEN_ID.fullmatch(args["revision"]):
        raise invalid
    if tool == "measure_mix":
        if set(args) != {"revision"}:
            raise invalid
        return
    if tool in regions:
        ids = regions[tool]
        keys = {"revision", "start", "end", *ids}
        if set(args) not in (keys, keys | {"edits"}):
            raise invalid
        if any(type(args[k]) not in (int, float) or not 0 <= args[k] <= 1200.001 for k in ("start", "end")):
            raise invalid
        if not .1 - 1e-9 <= args["end"] - args["start"] <= 60 + 1e-9:
            raise invalid
        if any(not isinstance(args[k], str) or args[k] == "master" or
               not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", args[k]) for k in ids):
            raise invalid
        if len(set(args[k] for k in ids)) != len(ids):
            raise invalid
        if "edits" not in args:
            return
    elif tool == "measure_preview":
        if set(args) != {"revision", "edits"}:
            raise invalid
    elif (set(args) != {"revision", "requestId", "edits"}
          or not isinstance(args["requestId"], str) or not TOKEN_ID.fullmatch(args["requestId"])):
        raise invalid
    if not isinstance(args["edits"], list) or not 1 <= len(args["edits"]) <= 65:
        raise invalid
    bounds = {"gain": (-60, 12), "pan": (-1, 1), "low": (-12, 12), "mid": (-12, 12),
              "high": (-12, 12), "compress": (0, 100), "space": (0, 100),
              "lowHz": (30, 500), "midHz": (100, 12000), "highHz": (2000, 20000),
              "lowQ": (.3, 4), "midQ": (.3, 4), "highQ": (.3, 4),
              "threshold": (-60, 0), "ratio": (1, 20), "attack": (.1, 100), "release": (10, 1000),
              "fadeIn": (0, 1200), "fadeOut": (0, 1200)}
    master_bounds = {"gain": bounds["gain"], "ceiling": (-12, 0), "limiterRelease": (10, 1000)}
    seen = set()
    for edit in args["edits"]:
        if not isinstance(edit, dict) or len(edit) < 2:
            raise invalid
        track = edit.get("track")
        if not isinstance(track, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", track) or track in seen:
            raise invalid
        seen.add(track)
        for key, value in edit.items():
            if key == "track" or (track == "master" and key == "limit" and isinstance(value, bool)):
                continue
            ranges = master_bounds if track == "master" else bounds
            if key not in ranges:
                raise invalid
            lo, hi = ranges[key]
            if type(value) not in (int, float) or not lo <= value <= hi:
                raise invalid


class ChatTurn:
    """One request bound to the original song grant, even during reconnects."""

    def __init__(self, pairing, session, data):
        self.pairing = pairing
        self.session = session
        self.key = pairing.key
        self.revision = data["revision"]
        self.prompt = data["prompt"].strip()
        self.state = {"id": data["turnId"], "status": "running", "text": ""}
        self.read = self.measured = False
        self.preview = None
        self.staged = False
        # Clients may reuse a request ID after dismissing an earlier offer.
        # Keep retries idempotent within a turn and independent across turns.
        self.offer_id = "chat-" + secrets.token_urlsafe(18)

    def update(self, **changes):
        with self.pairing.lock:
            if self.pairing.chat is self:
                self.state.update(changes)

    def tool(self, name, args):
        # Dynamic tools use the same queue, allowlist and revision checks as
        # external MCP. Only a measured candidate may become a chat offer.
        try:
            check_tool(name, args)
            if name != "get_session" and (not self.read or args["revision"] != self.revision):
                raise RuntimeError("Read the requested revision before using mix tools.")
            if name == "propose_mix":
                if self.staged:
                    raise RuntimeError("There is already a proposal for this turn.")
                if not self.measured or sorted(args["edits"], key=lambda e: e["track"]) != self.preview:
                    raise RuntimeError("Call measure_mix and measure_preview with the exact proposed edits first.")
            self.update(activity=name)
            wire_args = dict(args, requestId=self.offer_id) if name == "propose_mix" else args
            response = self.pairing.call(self.key, {"tool": name, "args": wire_args}, None, turn=self)
        except Problem as error:
            raise RuntimeError(str(error)) from None
        if "error" in response:
            raise RuntimeError(response["error"])
        result = response["result"]
        if result.get("revision") != self.revision:
            raise RuntimeError("The song changed. Stop and ask for a new request.")
        if name == "get_session":
            self.read = True
        elif name == "measure_mix":
            self.measured = True
        elif name == "measure_preview":
            self.preview = sorted(result["edits"], key=lambda e: e["track"])
        elif name == "propose_mix":
            self.staged = True
            result = dict(result, requestId=args["requestId"])
        self.update(activity="")
        return result

    def run(self):
        try:
            text = self.session.turn(self.prompt, self.revision, self.tool,
                                     lambda part: self.update(text=part[:16384]))
            self.update(status="done", text=text[:16384])
        except RuntimeError as error:
            self.update(status="error", error=str(error)[:400])
        except Exception:
            self.update(status="error", error="Codex stopped unexpectedly. Reconnect or use Copy prompt.")


class Pairing:
    def __init__(self, port):
        self.port = port
        self.lock = threading.Lock()
        self.key = self.pending = self.page = self.last_seen = self.expires = None
        self.chat = self.session = None

    def _end_chat(self):
        # Called with the pairing lock held. Invalidate the turn before
        # releasing its worker or an old request could target the next song.
        self.chat = None
        if self.pending and "chatId" in self.pending["command"]:
            self.pending["reply"] = {"error": "Request stopped."}
            self.pending["event"].set()
            self.pending = None
        if self.session:
            session, self.session = self.session, None
            threading.Thread(target=session.close, daemon=False).start()

    def _chat_request(self, data):
        if (not self.key or self.page != data["pageId"]
                or data.get("grantId") != self.identity):
            raise Problem(403, "Reconnect Codex for this song.")
        if data["action"] == "cancelChat":
            if self.chat and data.get("turnId") == self.chat.state["id"]:
                self._end_chat()
            return
        if (set(data) != {"action", "pageId", "grantId", "revision", "prompt", "turnId"}
                or any(not isinstance(data[k], str) or not TOKEN_ID.fullmatch(data[k])
                       for k in ("revision", "turnId"))
                or not isinstance(data["prompt"], str) or not data["prompt"].strip()
                or len(data["prompt"]) > 1500):
            raise Problem(400, "Send a message of up to 1,500 characters.")
        if self.chat:
            if self.chat.state["id"] == data["turnId"]:
                return  # Duplicate POST after a lost acknowledgement.
            if self.chat.state["status"] == "running":
                raise Problem(409, "Wait for the current reply or stop it first.")
        if not self.session:
            from codex_chat import ChatSession
            self.session = ChatSession()
        self.chat = ChatTurn(self, self.session, data)
        threading.Thread(target=self.chat.run, daemon=True).start()

    def _drop(self):
        if not self.key:
            return
        self._end_chat()
        self.key = self.page = self.last_seen = self.expires = None
        if self.pending:
            self.pending["reply"] = {"error": "Studio disconnected."}
            self.pending["event"].set()
            self.pending = None
        with contextlib.suppress(OSError, ValueError):
            if read_pairing().get("id") == self.identity:
                PAIR_FILE.unlink()

    def _expire(self):
        if not self.key:
            return
        if (time.time() * 1000 >= self.expires or time.monotonic() >= self.deadline
                or time.monotonic() - self.heartbeat >= POLL_TTL):
            self._drop()
            return
        try:
            if read_pairing().get("id") != self.identity:
                self._drop()
        except (OSError, ValueError):
            self._drop()

    def close(self):
        with self.lock:
            self._drop()

    def expire(self):
        with self.lock:
            self._expire()

    def browser(self, data):
        if not isinstance(data, dict):
            raise Problem(400, "Pairing requires a browser tab ID.")
        action, page = data.get("action"), data.get("pageId")
        if not isinstance(page, str) or not TOKEN_ID.fullmatch(page):
            raise Problem(400, "Invalid browser tab ID.")
        with self.lock:
            self._expire()
            command = None
            if action == "enable":
                self._drop()
                secret = secrets.token_urlsafe(32)
                identity = secrets.token_urlsafe(16)
                expiry = int((time.time() + PAIR_TTL) * 1000)
                try:
                    write_pairing({"format": "kickfox-mcp-1", "port": self.port, "id": identity,
                                   "expiresAt": expiry, "secret": user_secret(secret)})
                except (OSError, ValueError):
                    raise Problem(503, "Cannot create the private pairing file in your .kickfox folder.")
                self.key, self.page, self.identity, self.expires = secret, page, identity, expiry
                self.heartbeat = time.monotonic()
                self.deadline = self.heartbeat + PAIR_TTL
            elif action in ("chat", "cancelChat"):
                self._chat_request(data)
            elif action == "disable":
                self._drop()
            elif action not in ("status", "poll", "result"):
                raise Problem(400, "Unknown pairing action.")
            active = self.key is not None and page == self.page
            if action == "poll" and active:
                self.heartbeat = time.monotonic()
                if self.pending and not self.pending["sent"]:
                    command = self.pending["command"]
                    self.pending["sent"] = True
            elif action == "result":
                pending = self.pending
                if not active or not pending or not pending["sent"] or data.get("id") != pending["command"]["id"]:
                    raise Problem(409, "That command is no longer pending.")
                if isinstance(data.get("error"), str) and data["error"]:
                    pending["reply"] = {"error": data["error"][:500]}
                elif isinstance(data.get("result"), dict):
                    pending["reply"] = {"result": data["result"]}
                else:
                    raise Problem(400, "A result or error is required.")
                self.pending = None
                pending["event"].set()
            return {"enabled": active, "grantId": self.identity if active else None,
                    "chat": self.chat.state.copy() if active and self.chat else None,
                    "lastSeen": self.last_seen if active else None,
                    "expiresAt": self.expires if active else None, "command": command}

    def call(self, key, raw, client, *, turn=None):
        with self.lock:
            self._expire()
            if not self.key or not secrets.compare_digest(self.key.encode(), key.encode()):
                raise Problem(403, "Enable Codex in the current Studio window.")
            if turn is not None and self.chat is not turn:
                raise Problem(409, "This request has ended.")
            data = raw if turn is not None else json.loads(raw)
            if not isinstance(data, dict) or set(data) != {"tool", "args"}:
                raise Problem(400, "Expected a mix command.")
            check_tool(data["tool"], data["args"])
            if self.pending:
                raise Problem(409, "Another command is pending. Wait for it to finish.")
            self.last_seen = int(time.time() * 1000)
            job = {"command": dict(data, id=secrets.token_urlsafe(16)), "sent": False,
                   "event": threading.Event(), "reply": None}
            if turn is not None:
                job["command"]["chatId"] = turn.state["id"]
            self.pending = job
        watcher = watch_disconnect(client, job["event"].set) if client is not None else contextlib.nullcontext()
        with watcher:
            job["event"].wait(CALL_TIMEOUT)
        with self.lock:
            if self.pending is job:
                self.pending = None
            if job["reply"] is None:
                raise Problem(504, "No reply from Studio. Bring the paired window to the foreground.")
            return job["reply"]


class Handler(BaseHTTPRequestHandler):
    timeout = 30
    protocol_version = "HTTP/1.1"
    # Flush small replies together so the status and body arrive in one write.
    wbufsize = 8192

    def log_message(self, *_):
        # Keep filenames, prompts, URLs and tags out of console logs.
        pass

    def reply(self, code, result, content_type="application/json; charset=utf-8"):
        if isinstance(result, dict):
            result = json.dumps(result).encode()
        self.send_response(code)
        if code >= 400:
            # A rejected request can leave unread bytes. Never reuse that socket.
            self.send_header("Connection", "close")
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(result)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(result)
        self.wfile.flush()
        if sys.platform == "win32" and code >= 400 and self.command == "POST":
            # Windows can reset the connection when rejecting unread POST data.
            # Send the error first, then discard a bounded amount without parsing.
            self.connection.shutdown(socket.SHUT_WR)
            self.connection.settimeout(0.2)
            self.rfile.read1(64 * 1024)

    def body(self, content_type, maximum):
        if self.headers.get_content_type() != content_type:
            raise Problem(415, "Expected " + content_type + ".")
        sizes = self.headers.get_all("Content-Length", [])
        if len(sizes) != 1 or not sizes[0].isdigit() or "Transfer-Encoding" in self.headers:
            raise Problem(411, "Expected one Content-Length.")
        size = int(sizes[0])
        if size > maximum:
            message = "This operation supports up to 15 minutes of audio." if maximum == WAV_LIMIT else "Shorten the request."
            raise Problem(413, message)
        body = self.rfile.read(size)
        if not body or len(body) != size:
            raise Problem(400, "The request body was missing or incomplete.")
        return body

    def dispatch(self):
        host = self.server.local_host
        origins = self.headers.get_all("Origin", [])
        if self.command == "GET" and ("Transfer-Encoding" in self.headers
                                      or self.headers.get_all("Content-Length", []) not in ([], ["0"])):
            raise Problem(400, "GET requests cannot include a body.")
        if self.command == "POST" and self.path == "/api/mcp/call":
            keys = self.headers.get_all("X-Kickfox-Pair", [])
            if self.headers.get_all("Host") != [host] or origins or "Sec-Fetch-Site" in self.headers or len(keys) != 1:
                raise Problem(403, "Use the paired desktop client.")
            reply = self.server.pairing.call(keys[0], self.body("application/json", 64 * 1024), self.connection)
            return self.reply(200, reply)
        if (self.headers.get_all("Host") != [host]
                or (origins and origins != ["http://" + host])
                or (self.command == "POST" and not origins)
                or self.headers.get("Sec-Fetch-Site", "none") not in ("none", "same-origin")):
            raise Problem(403, "Use the local Studio window.")
        if self.command == "GET" and self.path == "/":
            return self.reply(200, self.server.page.read_bytes(), "text/html; charset=utf-8")
        if not self.path.startswith("/api/"):
            raise Problem(404, "Unknown route.")
        tokens = self.headers.get_all("X-Kickfox-Token", [])
        if len(tokens) != 1 or not secrets.compare_digest(tokens[0].encode(), self.server.token.encode()):
            raise Problem(403, "Save your work and reopen Kickfox Studio.")
        # Use a distinct JSON polling path. A bare /mcp can be treated as a stream.
        if self.command == "POST" and self.path == "/api/mcp/session":
            data = json.loads(self.body("application/json", 256 * 1024))
            return self.reply(200, self.server.pairing.browser(data))
        if self.command == "GET" and self.path == "/api/status":
            try:
                installed = models()
            except Problem:
                installed = []
            return self.reply(200, {"mp3": bool(ffmpeg_path()), "models": installed})
        request = urlsplit(self.path)
        if self.command == "GET" and self.path == "/api/production":
            return self.reply(200, production.availability())
        if self.command != "POST" or request.path not in ("/api/ask", "/api/mp3", "/api/stems", "/api/inspect", "/api/effect"):
            raise Problem(404, "Unknown route.")
        if not self.server.job.acquire(blocking=False):
            raise Problem(409, "A desktop request is already running. Try again shortly.")
        try:
            if self.path in ("/api/stems", "/api/inspect", "/api/effect"):
                config = self.headers.get("X-Kickfox-Job", "{}")
                if len(config) > 16384:
                    raise Problem(413, "Too many processing controls.")
                options = json.loads(config)
                if not isinstance(options, dict):
                    raise Problem(400, "Expected processing options.")
                data = self.body("application/json", 64) if self.path == "/api/inspect" else self.body("audio/wav", WAV_LIMIT)
                try:
                    audio = production.run(self.path[5:], options, data, self.connection, watch_disconnect)
                except RuntimeError as failure:
                    raise Problem(422, str(failure))
                if isinstance(audio, dict):
                    return self.reply(200, audio)
                return self.reply(200, audio, "audio/wav")
            if self.path == "/api/ask":
                result = ask(self.body("application/json", 256 * 1024), self.connection)
                return self.reply(200, result)
            if request.path == "/api/mp3":
                result = encode(self.body("audio/wav", WAV_LIMIT), request.query, self.connection)
                return self.reply(200, result, "audio/mpeg")
            raise Problem(404, "Unknown route.")
        finally:
            self.server.job.release()

    def handle_request(self):
        try:
            try:
                self.dispatch()
            except Problem as error:
                self.reply(error.code, {"error": str(error)})
            except (ValueError, RecursionError, TypeError):
                self.reply(400, {"error": "Invalid request. Check the input and try again."})
            except FileNotFoundError:
                self.reply(500, {"error": "Rebuild the Windows editor with python studio/build_windows.py."})
        except OSError:
            self.close_connection = True  # The client left or cancelled.

    do_GET = do_POST = do_OPTIONS = handle_request


class StudioServer(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR could permit two listeners on the same port.
    allow_reuse_address = sys.platform != "win32"

    def __init__(self, port=PORT, page=None):
        self.page = page if page is not None else NATIVE.with_suffix(".html")
        self.token = secrets.token_urlsafe(32)
        self.job = threading.Lock()
        super().__init__((HOST, port), Handler)
        self.local_host = "%s:%d" % self.server_address
        self.pairing = Pairing(self.server_port)

    def service_actions(self):
        self.pairing.expire()

    def server_close(self):
        if hasattr(self, "pairing"):
            self.pairing.close()
        super().server_close()


def serve_editor():
    """Report readiness to the owning EXE. EOF means the editor closed."""
    try:
        server = StudioServer()
    except OSError:
        server = StudioServer(port=0)
    with server:
        # Never expose the browser credential in a terminal or command line.
        if sys.stdin.isatty() or sys.stdout.isatty():
            raise SystemExit("Open Kickfox-Studio.exe instead.")
        worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .1}, daemon=True)
        worker.start()
        try:
            print("http://" + server.local_host + "/#" + server.token, flush=True)
            sys.stdin.buffer.read(1)
        finally:
            server.shutdown()
            worker.join()


def native_window(server, executable, *, test=False):
    """Pass the private URL through a pipe and close the relay with its window."""
    args = [str(executable), "--bridge"]
    if test:
        args.append("--self-test")
    url = "http://" + server.local_host + "/#" + server.token
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        return subprocess.run(args, input=url.encode("ascii"), check=False).returncode
    finally:
        server.shutdown()


def main():
    if not NATIVE.is_file() or not NATIVE.with_suffix(".html").is_file():
        sys.exit("Keep Kickfox-Studio.exe and its adjacent Kickfox-Studio.html together. From source, run python studio/build_windows.py.")
    try:
        server = StudioServer()
    except OSError:
        server = StudioServer(port=0)
        print("The usual port is busy. This window has separate autosaves. Open a saved project file.")
    with server:
        print("Keep this helper open. It stops when the Studio window closes.", flush=True)
        sys.exit(native_window(server, NATIVE))


def windowed_main():
    """Show startup errors even when pythonw has no console."""
    import ctypes

    try:
        main()
    except SystemExit as status:
        if not status.code:
            return
        message = (status.code if isinstance(status.code, str)
                   else "The Studio window closed unexpectedly. Check your Windows build.")
    except OSError:
        message = "Cannot open Studio. Check the desktop installation and local port access."
    ctypes.windll.user32.MessageBoxW(None, message, "Kickfox Studio", 0x10)
    raise SystemExit(1)


if __name__ == "__main__":
    if sys.argv[1:] == ["--serve"]:
        serve_editor()
    elif sys.platform == "win32" and sys.argv[1:] == ["--windowed"]:
        windowed_main()
    else:
        main()
