"""Exercise the isolated app-server protocol over pipes. No CLI, account or network."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import codex_chat as chat
import bridge


def worker(mode):
    def send(**obj):
        print(json.dumps(obj), flush=True)

    def receive(method):
        msg = json.loads(input())
        assert msg["method"] == method
        return msg

    init = receive("initialize")
    assert init["params"]["capabilities"]["experimentalApi"]
    send(id=init["id"], result={"userAgent": "fixture"})
    receive("initialized")
    start = receive("thread/start")
    p = start["params"]
    assert p["baseInstructions"] and p["developerInstructions"]
    assert p["ephemeral"] and p["isolatedDynamicTools"] and p["environments"] == []
    assert p["sandbox"] == "read-only" and p["approvalPolicy"] == "never"
    assert all(t["type"] == "function" and t["inputSchema"]["type"] == "object" for t in p["dynamicTools"])
    assert {t["name"] for t in p["dynamicTools"]} == chat.NAMES
    assert "secret request" not in json.dumps(p)
    if mode == "unsupported":
        send(id=start["id"], result={"thread": {"id": "thread"}})
        # No user text should ever be sent to a host missing the isolation flag.
        input()
        raise AssertionError("unexpected turn")
    send(id=start["id"], result={"thread": {"id": "thread"}, "isolatedDynamicTools": True})
    for n in (1, 2):
        turn = receive("turn/start")
        assert turn["params"]["threadId"] == "thread"
        text = turn["params"]["input"][0]["text"]
        assert "secret request" in text and f"version-{n}" in text
        tid = f"turn-{n}"
        ids = {"threadId": "thread", "turnId": tid}
        send(id=turn["id"], result={"turn": {"id": tid}})
        if mode == "hang":
            send(method="item/agentMessage/delta", params=dict(ids, itemId="status", delta="Waiting"))
            time.sleep(15)
            return
        if mode == "error":
            send(method="turn/completed", params={"threadId": "thread", "turn": {
                "id": tid, "status": "failed", "error": {"message": "private server output"}}})
            return
        if mode == "malformed":
            print("private malformed server output", flush=True)
            return
        if mode == "approval":
            send(id=31, method="item/commandExecution/requestApproval", params=ids)
            return
        if mode == "unrelated":
            ids["threadId"] = "elsewhere"
        if mode == "stale":
            ids["turnId"] = "previous"
        if mode in ("mix", "changed", "alternatives", "packaged", "cancel_pending") or (mode.startswith("budget") and n == 1):
            def tool(name, ok=True, **args):
                send(id=25, method="item/tool/call",
                     params=dict(ids, callId=name, tool=name, arguments=args))
                reply = json.loads(input())
                assert reply["id"] == 25 and reply["result"]["success"] == ok
                payload = json.loads(reply["result"]["contentItems"][0]["text"])
                assert ("error" in payload) != ok
                return payload

            if mode == "cancel_pending":
                # The bridge can reject the pending request before it stops
                # this subprocess. Cancellation must never return a session.
                tool("get_session", ok=False)
                return
            revision = "version-1"
            offer = dict(revision=revision, requestId="offer-1", edits=[{"track": "master", "gain": -2}])
            if mode == "packaged":
                assert tool("get_session")["revision"] == revision
                tool("measure_mix", revision=revision)
                tool("propose_mix", ok=False, **offer)
                tool("measure_preview", revision=revision, edits=offer["edits"])
                assert tool("propose_mix", **offer)["status"] == "staged"
                send(method="item/completed", params=dict(ids, item={
                    "id": "msg", "type": "agentMessage", "text": "Ready for review."}))
                send(method="turn/completed", params={"threadId": "thread", "turn": {"id": tid, "status": "completed"}})
                return
            if mode.startswith("budget"):
                for i in range(1, chat.MAX_CALLS + 1):
                    result = tool("get_session")
                    left = chat.MAX_CALLS - i
                    if left <= chat.WARN_REMAINING:
                        assert result["studioCallsRemaining"] == left
                    else:
                        assert "studioCallsRemaining" not in result
                for _ in range(chat.MAX_DENIALS):
                    denied = tool("propose_mix", ok=False, **offer)
                    assert denied["studioCallsRemaining"] == 0 and "did not run" in denied["error"]
                if mode == "budget_loop":
                    tool("get_session")  # Ignore the budget repeatedly. The worker must be stopped.
                    raise AssertionError("Unbounded Studio tool loop")
                send(method="item/completed", params=dict(ids, item={
                    "id": "msg", "type": "agentMessage", "text": "Partial comparison. No offer."}))
                send(method="turn/completed", params={"threadId": "thread", "turn": {"id": tid, "status": "completed"}})
                continue
            if mode == "alternatives":
                tool("get_session")
                tool("measure_mix", revision=revision)
                windows = [dict(revision=revision, start=a, end=b)
                           for a, b in [(14, 17), (17, 18), (18, 21)]]
                for region in windows:
                    tool("measure_region", **region)
                for track in ("a", "b"):
                    tool("measure_track", track=track, **windows[1])
                tool("compare_tracks", track="a", other="b", **windows[1])
                for gain in (-2, -1, -3):
                    edits = [{"track": "master", "gain": gain}]
                    for region in windows:
                        tool("measure_region", edits=edits, **region)
                    tool("measure_preview", revision=revision, edits=edits)
                # The first trial won, but the third trial was measured last.
                tool("propose_mix", ok=False, **offer)
                tool("measure_preview", revision=revision, edits=offer["edits"])
                assert tool("propose_mix", **offer)["status"] == "staged"
                send(method="item/completed", params=dict(ids, item={
                    "id": "msg", "type": "agentMessage", "text": "Review"}))
                send(method="turn/completed", params={"threadId": "thread", "turn": {"id": tid, "status": "completed"}})
                return
            tool("get_session", ok=mode == "mix")
            tool("measure_mix", ok=mode == "mix", revision=revision)
            tool("propose_mix", ok=False, **offer)  # No preview yet.
            if mode == "mix":
                tool("measure_region", revision=revision, start=17, end=18, edits=offer["edits"])
                tool("measure_track", revision=revision, start=17, end=18, track="a")
                tool("compare_tracks", revision=revision, start=17, end=18, track="a", other="b")
                tool("propose_mix", ok=False, **offer)  # Section stats do not qualify as full preview.
                tool("measure_preview", ok=False, revision="stale", edits=offer["edits"])
                measured = tool("measure_preview", revision=revision,
                                edits=[{"track": "master", "gain": -2.001}])
                assert measured["edits"] == offer["edits"]
                tool("propose_mix", ok=False, **dict(offer, edits=[{"track": "master", "gain": 7}]))
                assert tool("propose_mix", **offer)["status"] == "staged"
                tool("propose_mix", ok=False, **dict(offer, requestId="offer-2"))
            send(method="item/completed", params=dict(ids, item={
                "id": "msg", "type": "agentMessage", "text": "Review" if mode == "mix" else "Song changed"}))
            send(method="turn/completed", params={"threadId": "thread", "turn": {"id": tid, "status": "completed"}})
            return
        tool = "run_shell" if mode == "unknown" else "get_session"
        send(id=31, method="item/tool/call", params=dict(ids, callId="check", tool=tool, arguments={}))
        reply = json.loads(input())
        assert reply["id"] == 31
        result = reply["result"]
        assert result["success"] == (mode != "tool_error")
        assert result["contentItems"][0]["type"] == "inputText"
        payload = json.loads(result["contentItems"][0]["text"])
        if mode == "tool_error":
            assert payload == {"error": "Stale revision"}
        else:
            assert payload == {"revision": f"version-{n}"}
        send(method="item/agentMessage/delta", params=dict(ids, turnId="old", itemId="old", delta="irrelevant"))
        send(method="item/agentMessage/delta", params=dict(ids, itemId="msg", delta="Peak "))
        send(method="item/agentMessage/delta", params=dict(ids, itemId="msg", delta="−2 dB"))
        send(method="item/completed", params=dict(ids, item={
            "id": "msg", "type": "agentMessage", "text": "Peak −2 dBTP"}))
        send(method="turn/completed", params={"threadId": "thread", "turn": {"id": tid, "status": "completed"}})


class ChatTests(unittest.TestCase):
    def setUp(self):
        self.mode = "ok"
        self.launcher = patch.object(chat, "_launch", side_effect=self.launch)
        self.launches = self.launcher.start()
        self.addCleanup(self.launcher.stop)
        self.client = chat.ChatSession()
        self.addCleanup(self.client.close)
        self.call = Mock(return_value={"revision": "version-1"})
        self.parts = []

    def launch(self, cwd):
        self.process = subprocess.Popen(
            [sys.executable, "-I", "-B", "-u", str(Path(__file__).resolve()), "--worker", self.mode],
            cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        return self.process

    def ask(self, n=1):
        return self.client.turn("secret request", f"version-{n}", self.call, self.parts.append)

    def test_stream_and_continue_one_conversation(self):
        self.assertEqual(self.ask(), "Peak −2 dBTP")
        self.assertEqual(self.parts, ["Peak ", "Peak −2 dB", "Peak −2 dBTP"])
        self.call.assert_called_once_with("get_session", {})
        self.call.return_value = {"revision": "version-2"}
        self.assertEqual(self.ask(2), "Peak −2 dBTP")
        self.assertEqual(self.call.call_count, 2)
        self.launches.assert_called_once()
        self.client.close()
        self.assertIsNotNone(self.process.poll())
        self.assertFalse(Path(self.launches.call_args.args[0]).exists())
        with self.assertRaisesRegex(RuntimeError, "disconnected"):
            self.ask()

    def test_validation_error_goes_back_to_codex(self):
        self.mode = "tool_error"
        self.call.side_effect = RuntimeError("Stale revision")
        self.assertEqual(self.ask(), "Peak −2 dBTP")

    def test_budget_reports_remaining_denies_extra_edits_and_resets_on_same_thread(self):
        self.mode = "budget"
        self.assertEqual(self.ask(), "Partial comparison. No offer.")
        self.assertEqual(self.call.call_count, chat.MAX_CALLS)
        self.assertTrue(all(c.args == ("get_session", {}) for c in self.call.call_args_list))
        self.assertEqual(self.call.return_value, {"revision": "version-1"})
        self.call.return_value = {"revision": "version-2"}
        self.assertEqual(self.ask(2), "Peak −2 dBTP")
        self.launches.assert_called_once()

    def test_repeated_overruns_still_stop_the_worker(self):
        self.mode = "budget_loop"
        with self.assertRaisesRegex(RuntimeError, "per-message limit"):
            self.ask()
        self.assertEqual(self.call.call_count, chat.MAX_CALLS)
        self.assertIsNotNone(self.process.poll())

    def test_isolation_required_before_prompt(self):
        self.mode = "unsupported"
        with self.assertRaisesRegex(RuntimeError, "isolated"):
            self.ask()
        self.call.assert_not_called()
        self.mode = "ok"
        self.assertEqual(self.ask(), "Peak −2 dBTP")
        self.assertEqual(self.launches.call_count, 2)

    def test_fail_closed_and_do_not_surface_server_details(self):
        for mode in ("unknown", "approval", "unrelated", "stale", "error", "malformed"):
            with self.subTest(mode=mode), self.assertRaises(RuntimeError) as raised:
                self.mode = mode
                self.ask()
            self.assertNotIn("private", str(raised.exception))
            self.assertIsNotNone(self.process.poll())
        self.call.assert_not_called()
        self.assertEqual(self.parts, [])

    def test_stop_while_waiting_for_message(self):
        self.mode = "hang"
        event = threading.Event()
        errors = []

        def run():
            try:
                self.client.turn("secret request", "version-1", self.call, lambda text: event.set())
            except RuntimeError as exc:
                errors.append(str(exc))

        thread = threading.Thread(target=run)
        thread.start()
        self.assertTrue(event.wait(5))
        with self.assertRaisesRegex(RuntimeError, "Wait"):
            self.ask()
        self.client.close()
        thread.join(6)
        self.assertFalse(thread.is_alive())
        self.assertEqual(errors, ["Studio chat disconnected."])
        self.assertIsNotNone(self.process.poll())

    def test_timeout_stops_worker(self):
        self.mode = "hang"
        with patch.object(chat, "TURN_TIMEOUT", .4), self.assertRaisesRegex(RuntimeError, "timed out"):
            self.ask()
        self.assertIsNotNone(self.process.poll())

    def test_launch_uses_fixed_arguments_and_the_cli_shim(self):
        self.launcher.stop()
        with patch.object(chat.setup_codex, "find_codex", return_value="codex.cmd"), \
                patch.object(chat.setup_codex, "codex_environment", return_value={"PATH": "shim"}), \
                patch.object(subprocess, "Popen") as popen:
            chat._launch("neutral")
            self.assertEqual(popen.call_args.args[0], ["codex.cmd", "app-server", "--listen", "stdio://"])
            self.assertEqual(popen.call_args.kwargs["cwd"], "neutral")
            self.assertEqual(popen.call_args.kwargs["env"], {"PATH": "shim"})

    def pairing(self, mode):
        self.mode = mode
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        grant = patch.object(bridge, "PAIR_FILE", Path(directory.name) / "session.json")
        grant.start()
        self.addCleanup(grant.stop)
        pair = bridge.Pairing(12345)
        self.addCleanup(pair.close)
        token = pair.browser(dict(action="enable", pageId="test"))["grantId"]
        request = dict(action="chat", pageId="test", grantId=token, turnId="request",
                       prompt="secret request", revision="version-1")
        return pair, request

    def test_wrong_or_expired_grants_do_not_start_codex(self):
        pair, request = self.pairing("mix")
        for field in ("grantId", "pageId"):
            with self.assertRaises(bridge.Problem):
                pair.browser({**request, field: "different"})
        pair.deadline = time.monotonic() - 1
        with self.assertRaises(bridge.Problem):
            pair.browser(request)
        self.launches.assert_not_called()

    def exercise_bridge(self, mode):
        pair, request = self.pairing(mode)
        pair.browser(request)
        pair.browser(request)  # Lost acknowledgement, identical retry.
        seen = []
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            poll = pair.browser(dict(action="poll", pageId="test"))
            command, state = poll["command"], poll["chat"]
            if state["status"] != "running":
                self.assertEqual(state["status"], "done", state)
                self.assertEqual(state["text"], "Song changed" if mode == "changed" else "Review")
                self.launches.assert_called_once()
                return seen
            if not command:
                time.sleep(.005)
                continue
            self.assertEqual(command["chatId"], request["turnId"])
            seen.append(command["tool"])
            result = {"revision": "version-2" if mode == "changed" else "version-1"}
            if command["tool"] == "measure_preview":
                result["edits"] = (command["args"]["edits"] if mode == "alternatives"
                                   else [{"track": "master", "gain": -2}])
            if command["tool"] == "propose_mix":
                self.assertEqual(command["args"]["edits"], [{"track": "master", "gain": -2}])
                result["status"] = "staged"
            pair.browser(dict(action="result", pageId="test", id=command["id"], result=result))
        self.fail("Timed out waiting for Studio calls")

    def test_transport_through_real_bridge_stages_only_measured_edits(self):
        self.assertEqual(self.exercise_bridge("mix"),
                         ["get_session", "measure_mix", "measure_region", "measure_track",
                          "compare_tracks", "measure_preview", "propose_mix"])

    def test_transport_through_real_bridge_rejects_changed_song(self):
        self.assertEqual(self.exercise_bridge("changed"), ["get_session"])

    def test_three_alternatives_allow_rechecking_an_earlier_winner_after_eighteen_calls(self):
        seen = self.exercise_bridge("alternatives")
        self.assertEqual(len(seen), 22)
        self.assertEqual(seen.count("measure_region"), 12)
        self.assertEqual(seen.count("measure_preview"), 4)
        self.assertEqual(seen.count("propose_mix"), 1)
        self.assertEqual(seen[-2:], ["measure_preview", "propose_mix"])

    def test_cancel_pending_bridge_tool_rejects_late_reply(self):
        pair, request = self.pairing("cancel_pending")
        pair.browser(request)
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            command = pair.browser({"action": "poll", "pageId": "test"})["command"]
            if command:
                break
            time.sleep(.005)
        self.assertIsNotNone(command)
        stopped = pair.browser(dict(action="cancelChat", pageId="test", grantId=request["grantId"],
                                    turnId=request["turnId"]))
        self.assertIsNone(stopped["chat"])
        self.assertTrue(stopped["enabled"])
        self.assertIsNone(pair.pending)
        with self.assertRaises(bridge.Problem):
            pair.browser(dict(action="result", pageId="test", id=command["id"], result={}))
        self.process.wait(timeout=7)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--worker":
        worker(sys.argv[2])
    else:
        unittest.main()
