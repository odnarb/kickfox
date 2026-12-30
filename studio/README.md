# Kickfox Studio

2026-12-30 | 6.3 Astra | Pro | Fast mode off

Studio is a Windows x64 desktop app. The C++17/JUCE engine handles playback and rendering. Its WebView2 interface requires the native host. The [Kickfox music player](../README.md) has separate Android and web builds, library storage and playlists.

## Windows desktop

Open **builds/Kickfox-Studio/Kickfox-Studio.exe**. Keep the adjacent editor resource and license notices with the executable. Opening the editor resource directly will only display launch instructions. The executable needs the Microsoft Edge WebView2 Runtime and the x64 Visual C++ runtime. It runs without Python, a local server or an AI connection. Choose the headphones icon to see the JUCE indicator or change output. Studio starts maximized with a standard Windows title bar and resize borders. For an assisted session, launch [Connect-Codex.cmd](Connect-Codex.cmd) after building and follow [the connection guide](MCP-SETUP.md).

[Production tools](PRODUCTION.md) covers multitrack capture, ASIO, offline VST3 effects, measured mastering and local stem separation. [Compose](COMPOSE.md) explains piano roll editing, drum patterns, MIDI and automation.

**Moving an existing song** — Save a portable project with **Ctrl S** in the original editor, then use **Project → Open project file** in the new window. Older browser drafts, direct launches and helper launches can each have a different draft. Before retiring an old copy, export any unsaved song from it. The portable file includes the audio.

To build from source, use Windows x64, Visual Studio 2019 or newer with the C++ desktop workload and a Windows SDK, Git, CMake 3.22+ and Python 3.9+. From the repository root run `python studio/build_windows.py`. The first configuration fetches pinned JUCE and Microsoft WebView2 SDK sources. The script also detects CMake under the Android SDK when it is missing from PATH. CMake accepts local source trees through `FETCHCONTENT_SOURCE_DIR_JUCE` and `FETCHCONTENT_SOURCE_DIR_WEBVIEW2`.

The build runs native mixer, transport and render tests plus two hidden WebView2 runs, one direct and one with the helper. The helper test downloads a 35-second WAV to a temporary folder and checks the saved format, length and audio at both ends. WebView2 needs write access to the temporary folder. Neither test opens an audio device or grants MCP access. To test the current Windows shared audio output separately, run `.work\native\Release\transport_tests.exe --silent-output`. This sends one second of silence with no microphone access or system volume changes.

## Portable engine

The C++17 `kickfox_engine` target builds without a window, WebView2, Python, the device drivers or a running audio interface. It links the JUCE audio basics module. It accepts decoded 48 kHz PCM and mix settings. The full desktop app, device selection and Codex launcher still require Windows x64. The headless build does not open a saved project or start a Linux editor.

Use CMake 3.22+, Git and a C/C++ toolchain. On Linux also install pkg-config. Run from the repository root in a separate build folder. On Windows use a Visual Studio x64 toolchain.

```sh
cmake -S studio/native -B .work/engine -DKICKFOX_BUILD_DESKTOP=OFF -DCMAKE_BUILD_TYPE=Release
cmake --build .work/engine --config Release --parallel 2
ctest --test-dir .work/engine -C Release --output-on-failure
```

CMake fetches the pinned JUCE source on first use. To build offline, pass `-DFETCHCONTENT_SOURCE_DIR_JUCE=/absolute/path/to/JUCE` at configure time with the matching checkout. The three tests cover mixing, transport with simulated capture, and rendering. The last one checks exact equality between a full render and short windows, including the compressor history and a room tail after the input stops.

### Audio path

- [Native adapter](src/native.js) sends decoded mono or stereo PCM to the [C++ host](native/EngineBridge.cpp) through WebView2 shared memory. The engine holds immutable copies keyed by random identifiers. Decoding, waveforms, loudness analysis and 24-bit WAV packaging stay in the shared editor.
- [Mixer](native/Mixer.cpp) processes 48 kHz stereo blocks for playback and full-song rendering. [Transport](native/Transport.cpp) handles looping, seeks, metering and short transitions between edits. The offline worker always excludes the loop and listening compensation. Room uses a short stereo delay network.
- [Windows output](native/Output.cpp) defaults to WASAPI with a shared-mode fallback. Use the headphones menu to select an installed ASIO driver or configure input and buffer size. Recording requires an explicit choice of inputs. Studio stores a separate mono take for each armed channel.
- Native decoded audio is limited to 1 GiB in addition to the project limits below. Studio uses installed ASIO drivers and a separate offline VST3 host. Review the bundled JUCE, ASIO, VST3 and WebView2 notices before distribution.

## Demo session

The demo uses two 18-second excerpts of the Kickfox original **Foxfire** by Arc Relay. They share one second of audio. Listen at 0:17, keep an edit and export the full 35 seconds to Kickfox.

## Listen first

1. Open the Windows executable. The editor and demo work offline. Start with your playback volume low.
2. Press **Space**. The demo loops 0:14–0:21. Listen for a sudden jump between 0:17 and 0:18.
3. Try **Tools → Smooth the join**. Toggle A and B without restarting playback. Discard the preview to return to the rough version.
4. Choose **AI engineer → Preview AI demo mix**. This prepared pass uses a one-second blend, subtle low and high shelf cuts, a softer entrance, a longer ending and a protected master. It is available on the original demo. Use the project menu to reopen the demo after saving your work.
5. In **Review**, switch between **A Original** and **B Preview**. **Match loudness** turns down the louder side during monitoring. Uncheck an edit or use its pencil to enter a different value. Studio remeasures the selected changes and suspends matching while the numbers update. Use **Retry** if a render fails.
6. **Keep** applies only the selected changes in one undoable pass. **Decisions** lets you undo or restore individual settings from the last 20 accepted passes. An intervening manual change to the same control takes priority. Save named versions with the history button next to A/B.
7. **Escape** hides the assistant while preserving your preview, draft and listening position. Reopen it with the panel button or Codex in the header. **Discard** explicitly restores your previous playback state and working mix.

## Bring your own audio

Drop WAV or MP3 files, or use **Import audio**. Audition the files and reorder them with the up arrows. Check **Start a new song** to replace the demo. Choose **Arrange sections in order** with a short overlap for adjacent passages. Choose **Layer stems at 0:00** for separate synchronized parts. Label instrument tracks clearly. A mixed stereo recording remains one source.

Drag clips to move them and side grips to trim. The dots adjust fades. The **Clip timing** tab accepts exact times in seconds and changes the track name. Each clip has its own lane. Select one before splitting, duplicating or removing it. Drag controls vertically or use their arrow keys. Double-click a knob to reset. In **Mixer**, choose a channel name to reveal its EQ, compression and room. Drag EQ points vertically to change gain. Hold Shift to fine-tune. Return to **Arrange** and choose **Master → Measure mix** for integrated loudness and sample peak.

| Action | Shortcut |
| --- | --- |
| Arrange / Mixer | 1 / 2 |
| Play or pause / toggle loop | Space / L |
| Compare at the current position | A / B |
| Seek / return to start | Left or right arrow / Home |
| Split / duplicate / remove a focused, selected clip | S / Ctrl D / Delete or Backspace |
| Zoom / fit | Plus or minus / F |
| Unsnap a drag | Hold Shift |
| Undo / redo | Ctrl Z / Ctrl Shift Z |
| Save portable project | Ctrl S |
| Cancel a drag, close a dialog or hide the assistant | Escape |

The latest draft uses the local WebView2 profile when available. Save a **.kickfox** file with Ctrl S to keep the referenced audio, working edit, named versions and accepted mix decisions together. Reopen it from the song menu. The draft may differ between profiles, application paths and ports. Check that your download completed before replacing a draft.

## Ways to get a mix

| Mode | How it works |
| --- | --- |
| Quick tools | A rules-based pass examines source RMS, peak, frequency balance, overlap and track labels. It can balance layers, blend adjacent sections, adjust dynamics, pan and room, and set master headroom. |
| AI engineer · copy and paste | Write a request and press the copy button. Review the generated instructions and paste them into Codex or ChatGPT. Paste the JSON response back into Studio and choose **Preview AI edits**. |
| Chat · Codex | Open **Connect-Codex.cmd** once for setup. In Studio, enable the song, type a request and press **Send**. During review, **Send** asks about the current proposal. The reply may explain or measure it. Finish that review before requesting a replacement. |
| External Codex · MCP | Use **Chat → … → Copy prompt** for a separate local CLI client. The seven Studio tools can inspect the session, measure the mix or a proposed change, analyze sections, isolate or compare tracks, and stage edits. |
| AI engineer · local model | Start the optional desktop helper with an installed local Ollama text model. Choose the model and submit your request. No model is bundled or downloaded. |

Try “make the bass heavier,” “soften the high frequencies,” “give the piano more space,” “pan track 2 left 25%,” or “fade out 2s.” Instrument-specific space needs an identifiable separate part. For compound requests use **AI engineer**. With a specific artistic goal, mention what should remain untouched.

For a pasted or local request the model receives your typed instruction, anonymous track IDs, role hints, numeric settings, timing and whole-source measurements. It does not hear the audio. Review free text before sharing it. The Studio proposal interface accepts bounded changes to mix controls and fades. Its tools cannot run commands, delete clips, commit edits, export files or transfer audio. Other permissions granted to a client are separate. Untrusted responses are parsed as data. Listen before accepting any suggestion.

### Inspect a passage

Enable Codex for the song, select a range and choose **Inspect selected range** before your first message. For ranges longer than a minute the starter selects the first 60 seconds for analysis. You can also type a time interval in any follow-up. Ask for the current and proposed levels over the same passage. Expand **Section readings** for the measurements from that turn. **At request** records the mix at the time of the question. Numbered trials distinguish different candidate edits. **Offered** identifies the one submitted for review.

The chat keeps up to 30 recent turns in memory for the open connection. Disconnecting clears them from Studio. They are excluded from project saves. See [measurement semantics and limits](MCP-SETUP.md#read-a-section).

## Optional Windows launcher

Run **Start-Studio.cmd** with Python 3.9 or later for the optional local services, including offline VST3 processing and MP3 encoding. The Codex adapter needs Python 3.10 or later. Local stem separation has [its own setup](PRODUCTION.md#optional-model-setup). It starts the same Windows executable with an optional helper. The helper exits with build instructions if the desktop installation is incomplete.

With a configured Windows virtual environment, the helper uses `pythonw.exe` in the background. If the launcher falls back to a terminal, leave it open. The helper serves the editor to the native window on loopback at port 47637 or a free fallback port. The executable receives its temporary URL through a private pipe. Closing Studio stops the helper.

- For direct local AI, start Ollama with an installed compatible local text model on 127.0.0.1 port 11434 before opening the helper. Refresh Studio after saving if no model appears.
- For MP3, put an FFmpeg build with libmp3lame on PATH. WAV export needs neither the launcher nor FFmpeg.
- The mix assistant sends measurements and control values. Stem separation passes audio to a local model only when you choose that tool. FFmpeg receives WAV bytes locally when you request MP3.

## Check the master

Choose **Quick tools → Mastering** or **Tools → Mastering**. Inspect the full working mix, then set a loudness goal and a true-peak ceiling. **Preview gain** checks a fresh native render without playing or committing it. If a goal would exceed the ceiling, the preview favors the ceiling and reports the achievable loudness. Adjusting a fader after this check invalidates the measurements.

The true-peak meter estimates intersample peaks at four times the 48 kHz sample rate. The spectrum summarizes 31 third-octave bands from up to 64 windows across the song. Point to a band or use the arrow keys to read its level. These measurements describe the rendered mix before encoding. A lossy encode can change its peak.

## Deliver to Kickfox

**Export mix** opens a check of the current version, full duration, audible tracks, solo and mute counts, master gain and any pending proposal. The playback loop, monitor matching and unapproved edits are excluded. Finish an active audition before exporting. Studio renders the entire working song. It reports integrated loudness, sample peak and estimated true peak on the rendered master before encoding. It checks stereo decoding and duration before requesting a download through WebView2. Use the suggested revision suffix or choose a new one. The app checks its own history. WebView2 handles disk name conflicts and final placement.

The WAV master is 48 kHz, stereo, 24-bit PCM. The optional MP3 is tagged at 256 kbps and may include encoder padding. Use WAV for exact timing. Copy the file to Android yourself. In Kickfox use **Library → Import**. Add it to an existing playlist with **Edit playlist**. To create a one-song playlist you can instead restore the exported playlist JSON after importing the audio. Confirm playback on the actual phone before marking it checked.

## Boundaries

One local song, up to 64 lanes, 20 minutes of arrangement, 15 minutes for MP3, 32 files per import, 96 MiB per file and 192 MiB of encoded media per project. Long sessions and many stereo layers can use much more RAM after decoding. Keep source backups. Closing a render discards its result, although a native render already in progress can finish in memory.

The three-band EQ uses shelves at 150 Hz and 6 kHz and a 1 kHz bell. Compression uses a linked stereo detector. Room adds a short stereo reverb and tails stop at the song boundary. Peak guard is a soft clipper with a −1 dBFS sample ceiling. It provides no true-peak guarantee. The demo measures the decoded source, including its quiet passages. A clipped source cannot be repaired by turning down the output.

VST3 processing renders a new clip for review. Live inserts, automatic beat alignment, batch album export and automatic phone sync remain outside this build.

## Milestones 2–5 verification

These are the original Windows results for Studio 0.5 before integration with the revised Codex launcher. The workstation test used the Foxfire project. The native editor and helper exported a 35-second, 48 kHz, 24-bit stereo WAV. A Windows Codex app-server discovered the three MCP tools in a temporary session, measured the mix, staged a silent preview and rejected stale edits and access after disconnect. A physical Samsung phone imported the exported WAV in Kickfox. The import acknowledgement does not confirm a listening check.

- Windows shared output processed 48,000 silent frames. The driver reported a 448-frame buffer and 9.33 ms output latency on this workstation. Round-trip latency was not measured.
- Synthetic channel tests verified capture bounds and alignment. The recording UI test used two simulated inputs. A test VST3 gain processor verified parameter changes, 37 samples of delay compensation and the last sample of both channels.
- Piano roll edits, drum patterns, MIDI interchange, automation, project recovery and undo passed. Local mastering measured −14.02 LUFS on the demo with a −14 target. The real Demucs model produced four aligned parts. Ollama-specific tests used simulated replies.
- No human listening result was recorded during this run. Physical input, ASIO driver operation and device unplug recovery need separate checks. The automated suite never starts a live input device or checks off a phone review.

## Source and checks

**Native build** — Run `python studio/build_windows.py` on Windows to exercise the actual C++ mixer, transport and both desktop launch paths. CMake packs the editor into its binary directory. The WebView2 resource is staged with the executable. Only the Windows app can play or render a project.

**Portable checks** — From the repository root use Node 24, Python 3.10+, FFmpeg and ffprobe. The runner detects a default Windows Chrome installation. Set `CHROMIUM_PATH` for a different Chromium executable, or install Chromium through Playwright.

```powershell
npm ci
python -m venv studio\.venv
studio\.venv\Scripts\python.exe -m pip install -r studio\requirements-test.txt
studio\.venv\Scripts\python.exe studio\verify.py
```

The portable tests use an isolated WebView2 test double that acknowledges native messages and returns a calibration signal. They exercise selection, editing, session persistence, handoff, encoders, permission checks, the official MCP SDK and rejection of launches outside the desktop host. The test double is excluded from the editor package. Real playback, render fidelity and Windows driver behavior require the native checks. The optional `--player` switch checks the player import path with the test WAV after `npm run preview:build`.

The portable suite also checks composition, MIDI, pattern persistence, recording controls, section order, metering, mastering, chat and preview parity. It drives the app-server protocol against a simulated subprocess and the editor with a scripted assistant. Real Windows account access and model quality require a live test. Pairing uses a temporary directory. No tool registration or model download is part of the default tests. Run `studio/tests/codex_client.py` with the same Python environment and the Windows Codex CLI for an optional app-server test. `studio/tests/production_test.py --stems` requires a configured local model. The optional `--fixture` argument accepts a compiled test VST3 bundle.

**UI review gallery** — With the test requirements and Chromium installed, run `python studio/tests/ui_gallery.py --output .work/ui-v2-gallery` from the root. The script captures 47 full-resolution PNGs and a JSON manifest. It covers import, four-channel mixing, recording, instruments, effects, mastering, connection, review at seven sizes, questions during audition, independent undo, export and recovery from an interrupted reply. The manifest includes the five scripted turns from the full approval.

The gallery uses a fresh browser profile, the bundled demo and generated test signals. It simulates the desktop host, input devices, effects, stem availability and Codex. Calibration readings illustrate the interface. Use the native checks to verify the actual render. The gallery never opens a user's project or sends a model request.

**Next acceptance run** — Use the Windows app with a real output device. Enable Codex for the demo, request the two fades in [MCP-SETUP.md](MCP-SETUP.md), compare A and B at matched levels, keep one adjustment and undo it. Render the restored mix and verify the 35-second file. Then repeat with two of your own sections.

The headphone fox, wordmark, Foxfire artwork and demo recording come from Kickfox 1.0. The build embeds the [Manrope license](../assets/Manrope-OFL.txt) and [Lucide license](assets/Lucide-LICENSE.txt) with the assets. Open **Output and shortcuts → Help and shortcuts → License notices** in the editor.
