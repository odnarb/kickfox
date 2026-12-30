# Connect Kickfox Studio to Codex on Windows

2026-12-30 | 6.3 Astra | Pro | Fast mode off

Codex can inspect the working mix, measure it and stage changes. Studio keeps playback, approval and export in your hands.

## Windows setup

Use the same Windows account for Studio and a local Windows Codex CLI. You need Python 3.10 or newer. A remote session or separate WSL home cannot read this pairing.

The steps below use the source checkout. If you already have the packaged Windows folder, skip the build, run **Connect-Codex.cmd** beside the executable and use paths relative to that folder. Pick one location for the launcher and its `.venv`. The registration stores absolute paths.

1. Save any current draft as a portable `.kickfox` project and close Studio. From the repository root, run `python studio/build_windows.py`. This builds and tests the Windows app before staging its files together.
2. Open **studio\Connect-Codex.cmd**. On the first run, review the proposed changes and enter **y** to proceed. The helper creates or reuses `studio\.venv`, installs `mcp==1.29.0` there if needed and registers `kickfox-studio` with your user’s Codex CLI. It checks the registration and stops if a conflicting entry exists. Registration alone grants no song access.
3. Leave the helper console open. Studio launches in its normal native window. Open a **fresh local Codex chat** so it can discover the new registration. On later runs, **Connect-Codex.cmd** checks setup again. **Start-Studio.cmd** skips setup and starts the same bridge. Launching the executable alone opens the offline editor.

In Git Bash, run the build and launcher from the checkout root. Chaining the commands stops the launch if the build fails.

```bash
python studio/build_windows.py && cmd.exe //d //c 'studio\Connect-Codex.cmd'
```

## First listen with Foxfire

1. Save any work before choosing **Open Foxfire demo** from the project menu. Pause playback. Choose **Connect Codex → Enable for this song** and close any open dialogs.
2. In **AI engineer**, choose **Draft a crossfade → Copy prompt for Codex**. Paste the prompt into the fresh local chat. It includes the working revision. If copying is blocked, press **Ctrl+C** in the fallback dialog and close it. You can also type a request directly in Codex.

   > Use only the kickfox-studio MCP tools. Read the session and measure that revision. If there are exactly two takes overlapping from 17 to 18 seconds, propose a one-second fade out on the first and a one-second fade in on the second. Leave everything else unchanged. Report the measured loudness and sample peak, then wait for me.

3. Look for the read, measurement and proposal in Studio’s connection panel. A proposal should arrive silently with exactly two edits. Choose **Dismiss** to leave it out or **Audition** to hear it in the 0:14–0:21 loop.
4. Choose **Compare loudness** and **Match listening levels**. Switch between **A** and **B** without restarting. The level jump at 0:17 should disappear. A fresh demo measures about −16.46 LUFS before and −16.87 LUFS after the two fades. The timeline stays at 35 seconds.
5. Choose **Discard** or **Keep mix**. **Ctrl+Z** undoes an accepted pass. To reverse just one control, use **Quick tools → Review mix decisions**. Choose **Disconnect** in the connection panel when finished.

## Mix your own material

Import sections in sequence or align stems. In **AI engineer** choose **Draft a full mix request** or write your own. For example, ask to soften the high frequencies while keeping the bass and master gain unchanged. Copy the prompt after the last manual edit. Codex receives numbers and role hints, so it can only target a piano independently if you supply it as a separate part. Use your ears for final decisions.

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

Pairing ends on disconnect, project replacement, refresh, normal bridge shutdown, one hour of elapsed time or 90 seconds without an editor poll. A suspended session can lose access. Bring Studio forward and enable it again. After a 40-second timeout, check the panel before retrying. Send one command at a time.

**Codex works in Git Bash but the launcher cannot find it.** Run `where.exe codex` in Git Bash and compare the results with the CLI path printed by **Connect-Codex.cmd**. The launcher checks PATH first, then Windows npm and standalone install folders, then NVM's versioned Node folders. When no Node version is active, it prefers the newest numbered NVM version with a Windows Codex launcher. It leaves your Windows PATH unchanged.

If the tools are missing, run `codex mcp get kickfox-studio`. Check the absolute Python and server paths. If you moved the checkout and the entry points to the old copy, remove that registration with `codex mcp remove kickfox-studio`, then rerun **Connect-Codex.cmd**. Leave unrelated configurations alone. If Studio shows **Desktop kit required**, save the song and relaunch through the helper.

## Read-only connection check

After enabling a song, run this from the repository root to isolate a Studio connection problem from Codex tool discovery.

```powershell
studio\.venv\Scripts\python.exe -I studio\check_codex.py
```

The check starts the local MCP server over stdio, verifies its three tools, reads the current revision and measures it. It prints track count, length, integrated loudness and sample peak. It never sends a proposal or calls a model. Disconnect and repeat to verify access is denied. A successful check verifies the bridge and editor. A proposal from your fresh Codex chat verifies the complete client path.

The optional Windows `tests/codex_client.py` check uses an ephemeral Codex app-server thread and a temporary test grant. It sends no model prompt and does not register a server for your user. A real song still requires explicit approval.

[Codex MCP configuration](https://developers.openai.com/codex/mcp) · [Python virtual environments](https://docs.python.org/3/library/venv.html)
