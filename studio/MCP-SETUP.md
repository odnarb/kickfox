# Connect Kickfox Studio to Codex on Windows

2026-12-30 | 6.3 Astra | Pro | Fast mode off

Write to Codex in Studio's **AI engineer** panel. The first message starts a temporary conversation using your local Codex sign-in. Codex can inspect the current mix, measure candidate changes and offer a preview. You control playback, approval and export.

## Windows setup

Use the same Windows account for Studio and a local Windows Codex CLI. Use Python 3.10 or newer and a signed-in CLI with isolated dynamic tools (the protocol used by Codex 0.180.0). A remote session or separate WSL home cannot read this pairing.

The steps below use the source checkout. If you already have the packaged Windows folder, skip the build, run **Connect-Codex.cmd** beside the executable and use paths relative to that folder. Pick one location for the launcher and its `.venv`. The registration stores absolute paths.

1. Save any current draft as a portable `.kickfox` project and close Studio. From the repository root, run `python studio/build_windows.py`. This builds and tests the Windows app before staging its files together.
2. Open **studio\Connect-Codex.cmd**. On the first run, review the proposed changes and enter **y** to proceed. The helper creates or reuses `studio\.venv`, installs `mcp==1.29.0` there if needed and registers `kickfox-studio` with your user’s Codex CLI. It checks the registration and stops if a conflicting entry exists. Registration alone grants no song access.
3. After setup, double-click **Start-Studio.cmd** to open the desktop editor. The helper runs in the background when the environment includes `pythonw.exe`. The executable alone still opens the offline editor. To see helper diagnostics instead, set `KICKFOX_CONSOLE=1` before launching.

If you already connected successfully, keep your existing registration. Rebuild, then use **Start-Studio.cmd** in the same directory as before. The embedded conversation uses the Studio tool definitions directly. The optional external MCP adapter remains available to separate local clients.

In Git Bash, run the build and launcher from the checkout root. Chaining the commands stops the launch if the build fails.

```bash
python studio/build_windows.py && cmd.exe //d //c 'studio\Connect-Codex.cmd'
```

## Chat in Studio

Open or import a song first. Choose **Connect Codex → Enable for this song**, then type in **Chat**. Choose **Send** or press Enter. Shift+Enter inserts a line break. Each message uses your Codex account and applicable usage limits. There is no separate API key field.

- **Check levels & headroom** fills a measurement request. Press **Send** to get an analysis.
- For a change, describe your goal and what to preserve. For example, “Try a warmer tone without making the song any louder. Measure it and explain the tradeoff.”
- Studio requires the embedded assistant to read the current revision, measure the mix and measure the exact candidate before staging. The comparison shows integrated loudness, estimated true peak and sample peak. A manual edit invalidates stale measurements. Request a fresh preview after editing.
- During a pending proposal or audition, **Send** asks a question about the review. Studio supplies the selected and skipped parameters, listening side and available levels at send time. This turn can measure audio and explain the proposal. It cannot stage a replacement, even if the review closes during the reply. Choose **Review pending changes** to finish the decision before requesting a different mix.
- **Stop** interrupts the current reply and resets model context. Earlier messages remain visible until disconnect. The last 30 exchanges are displayed in this window. Selecting a track or hiding the assistant keeps your draft and expanded readings. **Latest** returns to new replies. Changing songs, disconnecting or reloading clears the conversation and unsent draft. Studio never writes the transcript to a project or autosave.
- **Chat → … → Copy prompt** is an optional fallback for a separate local CLI conversation. Open a fresh Codex session after updating its tools. The CLI has its own conversation and other permissions.

Studio launches `codex app-server` over local pipes with a temporary isolated thread. Only the seven Studio operations below are offered to that thread. Studio checks the isolation acknowledgement before sending the message. If your CLI lacks this feature, update the Windows CLI or use the copy option. If Codex reports that it cannot start a turn, check your local sign-in and usage limits. Chat does not join an existing web or terminal conversation.

## First listen with Foxfire

1. Save any work before choosing **Open Foxfire demo** from the project menu. Pause playback. Choose **Connect Codex → Enable for this song** and close any open dialogs.
2. In **Chat**, choose **Draft a crossfade → Send**. Codex can compare the current and proposed audio levels before offering any edits.
3. Look for the read, measurement and proposal in Studio’s connection panel. A proposal should arrive silently with exactly two edits. Choose **Dismiss** to leave it out or **Audition** to hear it in the 0:14–0:21 loop.
4. Turn on **Match loudness**. After a manual adjustment, matching resumes when the new measurements are ready. The monitor correction stays out of exports. Switch between **A** and **B** without restarting. The level jump at 0:17 should disappear. A fresh demo measures about −16.46 LUFS before and −16.87 LUFS after the two fades. The timeline stays at 35 seconds.
5. Choose **Discard** or **Keep**. **Ctrl+Z** undoes an accepted pass. Open **Decisions** to undo or restore one accepted control. The original chat receipt records what you kept and shows the current active count separately. Choose **Disconnect** in the connection panel when finished.

## Mix your own material

Import sections in sequence or align stems. In **Chat** choose **Draft a full mix request** or write your own. For example, ask to soften the high frequencies while keeping the bass and master gain unchanged. Press **Send** after the last manual edit. Codex receives numbers and role hints, so it can only target a piano independently if you supply it as a separate part. Use your ears for final decisions.

## What crosses the connection

| Tool | Scope |
| --- | --- |
| `get_session` | Working revision, stable track IDs, role hints, selection, timing, loop, controls and source measurements. |
| `measure_mix` | Full working mix at that revision. Reports duration, channels, sample rate, integrated LUFS, sample peak, estimated true peak, RMS, three broad band levels and a sampled 31-band spectrum. |
| `measure_preview` | Renders a proposed set of edits against the same revision. Returns the same measurements and the exact normalized edits. Leaves the working mix and any pending offer untouched. |
| `measure_region` | One interval of master output with the working mute and solo switches. |
| `measure_track` | One isolated channel over the same timeline, after track processing and before the master. Use a stable `track` ID. |
| `compare_tracks` | Two isolated channels, identified by `track` and `other`. Returns individual levels, correlations, summed power changes and shared spectral bands. |
| `propose_mix` | Stages absolute control values for human review. Requires the revision, a unique `requestId` and one edit per affected track or master. |

Audio, file paths and track names stay out of these tool responses. Your typed messages and tool results go to the model. Leave private information out of your messages. Any separately connected MCP client has its own permissions. It can stage a proposal without the embedded chat's measurement requirement, but only you can keep changes.

A changed mix requires a fresh revision from `get_session`. Retry an identical proposal with its original ID. A duplicate acknowledges the earlier request without staging it again. Use a new ID for a new proposal or a fresh audition after dismissal.

## Read a section

Try “Measure 17–18 seconds, compare the two clips for bass cancellation and check how a one-second crossfade would change the same passage. Leave the mix unchanged.”

All three section tools require the working `revision` and absolute timeline `start` and `end` in seconds. Use 0.1 to 60 seconds inside the song. The end is exclusive. Times round to the nearest 48 kHz frame. Omit `edits` for the working mix or use the same absolute edits as `measure_preview` to test a candidate. A section result cannot replace the required full-song measurements for a chat offer. The tools never play audio, seek the transport, stage changes or alter a pending preview.

- A master reading includes the active mix and master processing. Isolation overrides mute and solo on a temporary copy, includes track EQ, pan, fades, dynamics and room, and bypasses master gain and limiting. Use an imported muted reference as an isolated track. Changes to other tracks or the master will have no effect on that reading.
- The native engine processes earlier audio to preserve effect history. It only sends the requested window and up to 16 context frames on either side to the local editor. A short window late in a song may take longer than one near the beginning.
- Single-section and track readings include integrated LUFS when at least one 400 ms block clears the gate, sample and estimated 4× true peak, RMS, three bands and a sampled third-octave spectrum. Peak time is the absolute sample-peak position. The loudest and quietest windows use 100 ms RMS. Crest is sample peak relative to RMS. Mono change compares the RMS of (L+R)/2 with the stereo RMS. A negative value can reflect width or cancellation.
- For a pair, correlation compares aligned samples in matching channels. The sum change compares actual summed power to the sum of each channel's independent power. Around +3.01 dB indicates equal, identical signals. Zero dB indicates no net reinforcement. A negative result indicates net cancellation. Bass uses the same 200 Hz low-pass as the band meter. Unavailable ratios return null.
- Up to five shared third-octave bands are ordered by the quieter of the two levels. Each must be within 15 dB of its track's RMS and at least −80 dBFS. This is a cue to listen. Energy at the same frequency can occur at different times, so it cannot prove perceptual masking.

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

The check starts the local MCP server over stdio, verifies its seven tools, reads the current revision and measures it. It prints track count, length, integrated loudness, sample peak and estimated true peak. It never sends a proposal or calls a model. Disconnect and repeat to verify access is denied. A successful check verifies the bridge and editor. Send a message in Studio to verify the local app-server path as well.

The optional Windows `tests/codex_client.py` check uses an ephemeral Codex app-server thread and a temporary test grant. It sends no model prompt and does not register a server for your user. A real song still requires explicit approval.

[Codex MCP configuration](https://developers.openai.com/codex/mcp) · [Python virtual environments](https://docs.python.org/3/library/venv.html)
