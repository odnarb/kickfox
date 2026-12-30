# Connect Kickfox Studio to Codex on Windows

Milestone 2 workstation setup. The [Milestone 1 tests](README.md#source-and-checks) run in isolation without registration.

Codex can inspect a mix, measure it and suggest changes. You decide when to listen, what to keep and what to export.

## Register once

Build the Windows editor with `python studio/build_windows.py` or the standalone browser edition with `python studio/build.py`. Use a local Windows installation of the Codex CLI and Python 3.10 or newer. Run Studio and Codex under the same Windows account. Use Windows for both processes. Separate WSL or remote hosts cannot share the grant.

Open PowerShell in the folder containing `Start-Studio.cmd`. Check the Python version before continuing. The commands create an isolated environment, download the tested MCP SDK and register the local server using absolute paths.

```powershell
py -3 --version
codex --version
py -3 -m venv .venv
$python = (Resolve-Path ".\.venv\Scripts\python.exe").Path
$server = (Resolve-Path ".\kickfox_mcp.py").Path
& $python -m pip install "mcp==1.29.0"
codex mcp add kickfox-studio -- $python $server
codex mcp get kickfox-studio
```

Keep `bridge.py`, `kickfox_mcp.py`, `Kickfox-Studio.html` and `src\tools.json` in their original layout. Start a fresh local Codex session. Registration makes the tools discoverable. Each song still requires your permission.

## Try the Foxfire demo

1. Launch `Start-Studio.cmd` and leave its console open. Save any existing draft before choosing **Open Foxfire demo** from the project menu.
2. Pause playback. Choose **Connect Codex → Enable for this song**. Close any open dialogs.
3. Send this prompt in Codex.

   > Use only the kickfox-studio MCP tools. Read the session and measure the working mix. If two takes overlap from 17 to 18 seconds, propose a one-second fade out on the first and a one-second fade in on the second. Leave everything else alone. Report the measured loudness and wait for my review.

4. In Studio, inspect the two edits. **Dismiss** leaves them out. **Audition** plays the join. Switch between **A** and **B**, then choose **Discard** or **Keep mix**. A kept proposal is one undo step.
5. Open the Codex connection panel to check recent requests and choose **Disconnect**.

## What crosses the connection

| Tool | Scope |
| --- | --- |
| `get_session` | Working revision, stable track IDs, role hints, selection, timing, loop, controls and source measurements. |
| `measure_mix` | Full working mix at that revision. Reports duration, channels, sample rate, integrated LUFS, sample peak, RMS and three band levels. |
| `propose_mix` | Stages absolute control values for human review. Requires the revision, a unique `requestId` and one edit per affected track or master. |

Audio, file paths and track names stay out of these tool responses. Codex may send the returned measurements and settings to its model. Other tools available to Codex have separate permissions.

A changed mix requires a fresh revision from `get_session`. Retry an identical proposal with its original ID. A duplicate acknowledges the earlier request without staging it again. Use a new ID for a new proposal or a fresh audition after dismissal.

## Access and recovery

The bridge listens on `127.0.0.1`. Enabling creates a temporary grant in `%USERPROFILE%\.kickfox\session.json`. Windows protects its secret with user-scoped DPAPI. Other local programs running as you may use this grant. Keep it private. Only one pairing is active per home.

Pairing ends on disconnect, project replacement, refresh, normal bridge shutdown, one hour of elapsed time or 90 seconds without a browser poll. A suspended tab can lose access. Bring Studio forward and enable it again. After a 40-second timeout, check the panel before retrying. Send one command at a time.

If tools are missing, check `codex mcp get kickfox-studio` and the two absolute paths. If you moved the kit, run `codex mcp remove kickfox-studio` and repeat setup. If Studio says **Desktop kit required**, open `Start-Studio.cmd`.

## Test coverage

The isolated SDK and browser tests cover discovery, pairing, measurement, silent staging, retry, review and revocation. Live client pairing and workstation testing remain open.

[Codex MCP configuration](https://developers.openai.com/codex/mcp) · [Python virtual environments](https://docs.python.org/3/library/venv.html)
