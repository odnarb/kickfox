# Kickfox Studio

Studio is a Windows x64 desktop app. The C++17/JUCE engine handles playback and rendering. Its WebView2 interface requires the native host. The [Kickfox music player](../README.md) has separate Android and web builds, library storage and playlists.

## Windows desktop

Double-click **builds/Kickfox-Studio/Kickfox-Studio.exe**. Keep the whole folder together, including `bridge-runtime`, the editor, helper files, tools and license notices. WebView2 and the x64 Visual C++ runtime are required. The EXE starts the local helper in the background using its bundled Python runtime and closes it on exit. No startup script or Python installation is needed for the editor or chat.

For chat, use your signed-in Windows Codex CLI. Open a song, choose **Codex → Enable for this song**, then send a message. Access starts off. Studio starts Codex on the first message. Using a separate MCP client is optional. See [Codex setup](MCP-SETUP.md).

Drag the title bar between **Mixer** and **Codex** to move the window. Double-click there to maximize or restore, or click the fox for the Windows system menu. At 1140 logical pixels or narrower, **More** (⋯) contains Save, Import and Export. It also shows the full project name. Use **F11** for immersive mode and **Exit immersive** beside the meter to return. Maximizing alone keeps the caption visible.

The custom window has a 780 × 600 logical pixel minimum. The compact review target is 860 × 720. Narrower Snap slots can be unavailable at higher display scales. For the standard Windows frame, start Studio with the environment variable `KICKFOX_STOCK_FRAME=1`. High contrast at startup also selects this fallback. Keep it available while testing physical displays, Snap Layouts and assistive technology.

[Production tools](PRODUCTION.md) covers multitrack capture, ASIO, offline VST3 effects, measured mastering and local stem separation. [Compose](COMPOSE.md) explains piano roll editing, drum patterns, MIDI and automation.

**Existing drafts** — Double-click uses the same draft as the former helper launcher when the normal port is available. Hold **Shift** while opening the EXE or use `Kickfox-Studio.exe --offline` to recover an older offline draft. Save the song with **Ctrl S**, relaunch normally and use **Project → Open project file**. The project includes its audio. Studio leaves the two draft stores separate.

To build from source, use Windows x64, Visual Studio 2019 or newer with the C++ desktop workload and a Windows SDK, Git, CMake 3.22+ and a full Windows x64 CPython 3.10+ installation. Use a current patched interpreter for releases because the build packages its runtime and standard library. From the repository root run `python studio/build_windows.py`. The first configuration fetches pinned JUCE and Microsoft WebView2 SDK sources. The script also detects CMake under the Android SDK when it is missing from PATH. CMake accepts local source trees through `FETCHCONTENT_SOURCE_DIR_JUCE` and `FETCHCONTENT_SOURCE_DIR_WEBVIEW2`.

The build runs native mixer, transport, render and caption geometry tests and hidden WebView2 checks for offline editing, the legacy helper, and a relocated package with the EXE-owned helper. The helper test downloads a 35-second WAV to a temporary folder and checks the saved format, length and audio at both ends. WebView2 needs write access to the temporary folder. The package test uses a temporary test account directory and a simulated Codex process. It checks consent, staged suggestions, revocation, a missing CLI and offline fallback. No user project, grant or audio device is required. To test the current Windows shared audio output separately, run `.work\native\Release\transport_tests.exe --silent-output`. This sends one second of silence with no microphone access or system volume changes.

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

- [Native adapter](src/native.js) sends decoded mono or stereo PCM to the [C++ host](native/EngineBridge.cpp) through WebView2 shared memory, up to ten seconds per packet. The first playback, analysis or export stages each source in an exclusive temporary file. Later jobs share the same immutable 48 kHz float data. Windows removes files after the last user releases them or the process exits.
- [Live playback](native/DiskPlayback.cpp) reads ahead on a background thread. Each lane has eight 4,096-frame pages plus four reserved for loop starts and outgoing seek fades. The device callback only copies available samples and runs the mixer. If the reader falls behind, playback waits at the missing frame and resumes with a fade. A read failure stops playback.
- [Windows export](native/DiskRender.cpp) reads 4,096 frames per lane at a time. The editor receives up to ten seconds per transfer, meters across block boundaries and checks every WAV block before download.
- [FLAC export](native/FlacExport.cpp) encodes the same 24-bit samples at JUCE compression level 5. Studio adds UTF-8 title and artist tags, then decodes the temporary file and compares the length and both channel checksums. The editor receives verified data in packets of up to 1 MiB. Leave room on the temporary drive for a second copy during download.
- [Mixer](native/Mixer.cpp) processes 48 kHz stereo blocks for playback and full-song rendering. [Transport](native/Transport.cpp) handles looping, seeks, metering and short transitions between edits. The offline worker always excludes the loop and listening compensation. Room uses a short stereo delay network.
- [Windows output](native/Output.cpp) defaults to WASAPI with a shared-mode fallback. Use the headphones menu to select an installed ASIO driver or configure input and buffer size. Recording requires an explicit choice of inputs. Studio stores a separate mono take for each armed channel.
- [Recording](native/Capture.cpp) uses a two-second queue per input and a separate disk writer. Eight inputs use about 2.93 MiB for the sample queue. The [Windows recording store](native/TakeStore.cpp) tracks the original input numbers and start frame. After stop or recovery, one-second packets become mono 24-bit WAVs. The store keeps the audio until the draft transaction commits or the user discards the take.
- Studio checks the open endpoints when Windows reports a device change. Losing an active endpoint, a driver error or two seconds without audio callbacks interrupts the stream. The editor shows a [partial take decision](PRODUCTION.md#record-a-take) after pending writes finish. The disk worker can finish an outstanding Windows I/O call before it stops.
- Studio uses installed ASIO drivers and a separate offline VST3 host. Review the bundled JUCE, ASIO, VST3 and WebView2 notices before distribution.

## Demo session

The demo uses two 18-second excerpts of the Kickfox original **Foxfire** by Arc Relay. They share one second of audio. Listen at 0:17, keep an edit and export the full 35 seconds to Kickfox.

## Listen first

1. Open the Windows executable. The editor and demo work offline. Start with your playback volume low.
2. Press **Space**. The demo loops 0:14–0:21. Listen for a sudden jump between 0:17 and 0:18.
3. Try **Tools → Smooth the join**. Toggle A and B without restarting playback. Discard the preview to return to the rough version.
4. Choose **AI engineer → Preview AI demo mix**. This prepared pass uses a one-second blend, subtle low and high shelf cuts, a softer entrance, a longer ending and a protected master. It is available on the original demo. Use the project menu to reopen the demo after saving your work.
5. With **Review** open, switch between **A Current** and **B Preview** in the transport. **Match loudness** turns down the louder side during monitoring. Uncheck an edit or use its pencil to enter a different value. Studio remeasures the selected changes and suspends matching while the numbers update. Use **Retry** if a render fails.
6. **Keep** applies only the selected changes in one undoable pass. **Decisions** lets you undo or restore individual settings from the last 20 accepted passes. An intervening manual change to the same control takes priority. Save named versions with the history button next to A/B.
7. With temporary menus and immersive mode closed, **Escape** hides the assistant while preserving your preview, draft and listening position. Reopen it with the panel button or Codex in the header. **Discard** explicitly restores your previous playback state and working mix.

## Bring your own audio

Drop WAV or MP3 files, or use **Import audio**. Audition the files and reorder them with the up arrows. Check **Start a new song** to replace the demo. Choose **Arrange sections in order** with a short overlap for adjacent passages. Choose **Layer stems at 0:00** for separate synchronized parts. Label instrument tracks clearly. A mixed stereo recording remains one source.

Drag clips to move them and side grips to trim. The dots adjust fades. The **Clip timing** tab accepts exact times in seconds and changes the track name. Each clip has its own lane. Select one before splitting, duplicating or removing it. Drag controls vertically or use their arrow keys. Double-click a knob to reset. In **Mixer**, choose a channel name to open its [processing controls](#mixer-processing). Return to **Arrange** and choose **Master → Measure mix** for integrated loudness and sample peak.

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
| Toggle immersive mode with the integrated caption | F11 |
| Windows system menu | Alt Space |
| Close a menu or dialog, cancel a drag, leave immersive mode or hide the assistant | Escape |

Wait for **Draft saved** before closing. Recovery restores the last completed save in the current WebView2 profile. Older inline and chunked drafts upgrade on the next successful save. Normal and offline launches use separate audio folders in that profile, `Kickfox-Draft-Local` and `Kickfox-Draft-Offline`. Temporary helper ports keep their browser-only drafts.

Studio writes changed sources to new files, checks each packet on recovery and reuses unchanged audio. It flushes new files before committing the edit and recording identity, then removes unreferenced files. If a draft cannot be read, Studio opens the demo with autosave paused. Reopen Studio or choose a saved project. Confirming a replacement will retire the protected draft.

If Studio exits mid-take, check the [recording recovery prompt](PRODUCTION.md#recover-an-unfinished-recording) on the next launch or choose **Project → Recover recordings**. You choose which recording to use and whether to add it to the current song. Only complete frames written across all inputs are available. Audio still in the queue can be lost.

Save a **.kickfox** file with Ctrl S to keep the referenced audio, working edit, named versions and accepted mix decisions together. Reopen it from the song menu. Check that the download completed before replacing a draft. Keep a portable copy before returning to an older Studio build. Older builds cannot read the incremental draft store and have lower project size limits.

## Ways to get a mix

| Mode | How it works |
| --- | --- |
| Quick tools | A rules-based pass examines source RMS, peak, frequency balance, overlap and track labels. It can balance layers, blend adjacent sections, adjust dynamics, pan and room, and set master headroom. |
| AI engineer · copy and paste | Write a request and press the copy button. Review the generated instructions and paste them into Codex or ChatGPT. Paste the JSON response back into Studio and choose **Preview AI edits**. |
| Chat · Codex | Choose **Codex → Enable for this song**, type a request and press **Send**. During review, **Send** asks about the current proposal. The reply may explain or measure it. Finish that review before requesting a replacement. |
| External Codex · MCP | Use **Chat → … → Copy prompt** for a separate local CLI client. The seven Studio tools can inspect the session, measure the mix or a proposed change, analyze sections, isolate or compare tracks, and stage edits. |
| AI engineer · local model | Start the optional desktop helper with an installed local Ollama text model. Choose the model and submit your request. No model is bundled or downloaded. |

Try “make the bass heavier,” “soften the high frequencies,” “give the piano more space,” “pan track 2 left 25%,” or “fade out 2s.” Instrument-specific space needs an identifiable separate part. For compound requests use **AI engineer**. With a specific artistic goal, mention what should remain untouched.

For a pasted or local request the model receives your typed instruction, anonymous track IDs, role hints, numeric settings, timing and whole-source measurements. It does not hear the audio. Review free text before sharing it. The Studio proposal interface accepts bounded changes to mix controls and fades. Its tools cannot run commands, delete clips, commit edits, export files or transfer audio. Other permissions granted to a client are separate. Untrusted responses are parsed as data. Listen before accepting any suggestion.

### Inspect a passage

Enable Codex for the song, select a range and choose **Inspect selected range** before your first message. For ranges longer than a minute the starter selects the first 60 seconds for analysis. You can also type a time interval in any follow-up. Ask for the current and proposed levels over the same passage. Expand **Section readings** for the measurements from that turn. **At request** records the mix at the time of the question. Numbered trials distinguish different candidate edits. **Offered** identifies the one submitted for review.

The chat keeps up to 30 recent turns in memory for the open connection. Disconnecting clears them from Studio. They are excluded from project saves. See [measurement semantics and limits](MCP-SETUP.md#read-a-section).

## Local services

The EXE starts an isolated copy of the helper on `127.0.0.1:47637` or a free port if another window is open. Each window has a private connection. A fallback port has separate drafts. Studio passes the session URL over a pipe and stops the helper and its children when you exit. If the helper cannot start, Studio opens the offline editor.

The optional [local stem model](PRODUCTION.md#optional-model-setup) uses a separate environment for its machine learning dependencies. A local build under `builds/Kickfox-Studio` can use the source checkout's existing model.

- For direct local AI, start Ollama with an installed compatible local text model on 127.0.0.1 port 11434 before opening the helper. Refresh Studio after saving if no model appears.
- For MP3, put an FFmpeg build with libmp3lame on PATH. WAV and FLAC export work offline without FFmpeg.
- The mix assistant sends measurements and control values. Stem separation passes audio to a local model only when you choose that tool. FFmpeg receives WAV bytes locally when you request MP3.

## Check the master

Choose **Quick tools → Mastering** or **Tools → Mastering**. Inspect the full working mix, then set a loudness goal and a true-peak ceiling. **Preview gain** checks a fresh native render without playing or committing it. If a goal would exceed the ceiling, the preview favors the ceiling and reports the achievable loudness. Adjusting a fader after this check invalidates the measurements.

The true-peak meter estimates intersample peaks at four times the 48 kHz sample rate. The spectrum summarizes 31 third-octave bands from up to 64 windows across the song. Point to a band or use the arrow keys to read its level. These measurements describe the rendered mix before encoding. A lossy encode can change its peak.

## Deliver to Kickfox

**Export mix** opens a check of the current version, full duration, audible tracks, solo and mute counts, master gain and any pending proposal. The playback loop, monitor matching and unapproved edits are excluded. Finish an active audition before exporting. Studio renders the entire working song. It reports integrated loudness, sample peak and estimated true peak on the rendered master before encoding. It checks stereo decoding and duration before requesting a download through WebView2. Use the suggested revision suffix or choose a new one. The app checks its own history. WebView2 handles disk name conflicts and final placement.

| Format | When to choose it |
| --- | --- |
| WAV | Default stereo master at 48 kHz, 24-bit PCM. Use it when exact playback timing across devices matters. |
| FLAC | Lossless stereo at 48 kHz, 24 bits with title and artist tags. Compression varies with the material. [Kickfox on a Samsung](../docs/ROADMAP.md#first-results-for-06) delivered the full 118-second export and matched the reference audio after seeking. Keep the suggested filename so Kickfox recognizes the credits. |
| MP3 | Tagged 256 kbps listening copy. Requires FFmpeg and may include encoder padding. |

Copy the file to Android. In Kickfox use **Library → Import**. Add it to an existing playlist with **Edit playlist**. To create a one-song playlist you can instead restore the exported playlist JSON after importing the audio. Confirm playback on the actual phone before marking it checked.

## Boundaries

One local song, up to 64 lanes, 20 minutes of arrangement, 15 minutes for MP3, 32 files per import, 96 MiB per imported file and 320 MiB of encoded media per project. Portable project files can be up to 460 MiB including base64 and metadata. Keep source backups.

Budget up to 1 GiB for the native source cache plus room for recordings, drafts, active jobs and final files. The editor reads standard 48 kHz mono and stereo 16/24-bit PCM WAVs directly from the project bytes. Other sample rates, extra WAV chunks and compressed sources still use the browser decoder. Saving streams the existing project format in chunks. Large saves show progress and can be canceled. Opening reads large embedded audio fields in 1 MiB slices and reuses exact matches in the current session. Unusually escaped fields use the full JSON parser. Review renders, downloads and MP3 verification can still use memory proportional to duration. Closing the export dialog cancels the job and discards the partial result.

VST3 processing renders a new clip for review. Live inserts, automatic beat alignment, batch album export and automatic phone sync remain outside this build.

## Mixer processing

Press **2** and select a channel. **Equalizer** and **Compressor** open detailed controls. The back arrow returns to the channel overview. Use the sliders or type a value and press Enter. The same settings apply to playback, measurements, WAV and FLAC. A complete EQ drag takes one undo.

| Control | How to use it |
| --- | --- |
| **Equalizer** | Drag a point horizontally for frequency and vertically for gain. Hold Shift for precision. The low shelf spans 30–500 Hz, the bell 100–12,000 Hz and the high shelf 2–20 kHz. Each has ±12 dB of gain and Q from 0.3 to 4. Raising Q narrows the bell or adds resonance at the shelf transition. **Spectrum** overlays the unprocessed source. **Flat EQ** zeroes gain and keeps frequency and Q. |
| **Compressor → Adjustable** | Set the threshold (−60 to 0 dB), ratio (1:1 to 20:1), attack (0.1–100 ms) and release (10–1,000 ms). Both channels follow the louder side. Raise **Blend** above 0% to hear compression. At 100% you hear only the compressed signal. The meter shows the reduction after blending. |
| **Master → Limiter → True peak** | Turn on **Enabled** or **Guard**, then set a ceiling from −12 to 0 dBTP and release from 10 to 1,000 ms. Bypassing Guard keeps the settings. The 4× detector uses 255 frames of compensated lookahead at 48 kHz. Check the exported master before lossy encoding, which can change peaks. |

The gain-reduction plots show five seconds of live readings. A seek or live control change starts fresh dynamics state, with the previous sound fading out over 4 ms. Offline region measurements include earlier audio to match a full render.

Existing projects keep the original 150 Hz and 6 kHz shelves, 1 kHz bell, **Classic** compression and **Soft clip** guard unless changed. Soft clip limits samples to −1 dBFS. Switching back to Classic or Soft clip clears the corresponding adjustable settings. Undo restores them. The room send adds a short stereo reverb and tails stop at the song boundary.

## Milestones 2–5 verification

These are the original Windows results for Studio 0.5 before integration with the revised Codex launcher. The workstation test used the Foxfire project. The native editor and helper exported a 35-second, 48 kHz, 24-bit stereo WAV. A Windows Codex app-server discovered the three MCP tools in a temporary session, measured the mix, staged a silent preview and rejected stale edits and access after disconnect. A physical Samsung phone imported the exported WAV in Kickfox. The import acknowledgement does not confirm a listening check.

- Windows shared output processed 48,000 silent frames. The driver reported a 448-frame buffer and 9.33 ms output latency on this workstation. Round-trip latency was not measured.
- Synthetic channel tests cover capture bounds and alignment. The [relaunch test](tests/take_recovery.py) terminates a two-input writer and checks the actual Windows recovery dialog, a failed draft save, successful restore, grouped undo, reopen and confirmed discard. A test VST3 gain processor verified parameter changes, 37 samples of delay compensation and the last sample of both channels.
- Piano roll edits, drum patterns, MIDI interchange, automation, project recovery and undo passed. Local mastering measured −14.02 LUFS on the demo with a −14 target. The real Demucs model produced four aligned parts. Ollama-specific tests used simulated replies.
- No human listening result was recorded during this run. Physical input, ASIO driver operation and device unplug recovery need separate checks. The automated suite never starts a live input device or checks off a phone review.

## Source and checks

**Native build** — Run `python studio/build_windows.py` on Windows to exercise the actual C++ mixer, transport and EXE startup with and without the helper. CMake packs the editor into its binary directory. The WebView2 resource is staged with the executable. Only the Windows app can play or render a project.

**Storage and device checks** — The native build runs [playback stalls](native/DiskTests.cpp) and [recording stress](native/RecordingTests.cpp) with temporary files, deterministic delays and synthetic inputs. The capture test compares every sample after 30 queue fills. It also checks overflow, failed writes, device removal during a backlog, recovery of inputs 1 and 3, and reopening. The project tests cover slow and interrupted transfers, and WebView2 confirms an actual portable save in an isolated profile.

For a supervised WASAPI unplug test, close other audio work and run these commands from the repository root. Use the exact input name printed by the first command. The probe opens the named input and stereo output, discards all samples and sends silence to the output. It never starts during the automated suite.

```powershell
$probe = '.\.work\native\Release\transport_tests.exe'
& $probe --list-inputs
$inputName = Read-Host 'Exact WASAPI input name'
& $probe --test-disconnect $inputName
# Unplug when the probe reports callbacks. Reconnect after it confirms removal.
& $probe --test-input $inputName
```

The disconnect probe allows 45 seconds. The reconnect probe requires 48,000 frames. For the separate multichannel check, use a single interface with two independent inputs and stereo output at 48 kHz. Arm **Inputs 1 + 2**. Feed each input separately, then together. Check channel order, duration and alignment after a sustained take, an unplug, a partial save and a project reopen.

**Lossless export** — The native build runs [a desktop download test](tests/flac_export.py) for WAV and FLAC using identical synthetic stereo audio. Install FFmpeg and FFprobe to enable independent checks of every 24-bit sample, the final frame and Unicode credits. Without them the test checks the native verification result, header, tags and download.

Run `python studio/tests/flac_export.py builds/Kickfox-Studio/Kickfox-Studio.exe --processors` to repeat the intersample test. The sample peaks stay below −6 dBFS before limiting. The reconstructed peaks cross −6 dBTP. Studio checks the output against its own meter and the runner checks the decoded FLAC with FFmpeg when installed.

To recreate the 118-second Android test file, run `python studio/tests/flac_export.py builds/Kickfox-Studio/Kickfox-Studio.exe --long --output test.flac`. Choose an unused file name. This checks the Windows downloads and leaves a synthetic test file on the PC.

**Meter calibration** — Run `node --test studio/tests/meter_reference.test.cjs` to check integrated LUFS and sample peak against fixed libebur128 references. The suite also checks true peaks against known crests and, when available, live FFmpeg readings. It includes silence, gating thresholds and intersample overloads at chunk boundaries. Formal compliance testing remains separate.

**Large project check** — Run `python studio/tests/disk_project.py builds/Kickfox-Studio/Kickfox-Studio.exe` with several GiB free. Add `--measure` with psutil installed to sample private memory across Studio and WebView2. Add `--playback` to exercise looping, a backward seek and concurrent analysis through a simulated audio callback. Add `--processors` to check EQ and compression on all five tracks, true-peak limiting, reduction meters and selected PCM frames through the last sample. The test imports a five-minute original and four stems, keeps a mix change, reopens a portable project and checks the recovered draft after terminating its isolated test process. It verifies the stereo WAV and export history without opening audio devices or using your own WebView2 profile. Run the same command with `--interrupt` for the smaller CTest recovery scenario covering two forced exits during draft replacement, failed migration and corruption.

**Portable checks** — From the repository root use Node 24, Python 3.10+, FFmpeg and ffprobe. The runner detects a default Windows Chrome installation. Set `CHROMIUM_PATH` for a different Chromium executable, or install Chromium through Playwright.

```powershell
npm ci
python -m venv studio\.venv
studio\.venv\Scripts\python.exe -m pip install -r studio\requirements-test.txt
studio\.venv\Scripts\python.exe studio\verify.py
```

The portable tests use an isolated WebView2 test double that acknowledges native messages and returns a calibration signal. They exercise selection, editing, session persistence, handoff, encoders, permission checks, the official MCP SDK and rejection of launches outside the desktop host. The test double is excluded from the editor package. Real playback, render fidelity and Windows driver behavior require the native checks. The optional `--player` switch checks the player import path with the test WAV after `npm run preview:build`.

The portable suite also checks composition, MIDI, pattern persistence, recording controls, section order, metering, mastering, chat and preview parity. It drives the app-server protocol against a simulated subprocess and the editor with a scripted assistant. Real Windows account access and model quality require a live test. Pairing uses a temporary directory. No tool registration or model download is part of the default tests. Run `studio/tests/codex_client.py` with the same Python environment and the Windows Codex CLI for an optional app-server test. `studio/tests/production_test.py --stems` requires a configured local model. The optional `--fixture` argument accepts a compiled test VST3 bundle.

**Installed Codex check** — With a signed-in CLI, run `builds/Kickfox-Studio/bridge-runtime/python.exe -I -B -S studio/tests/codex_startup.py --kit builds/Kickfox-Studio --minimal-path` from the checkout. This checks local sign-in and isolated tool startup without sending a message or opening a song.

**Windows frame checks** — After building, run `python studio/tests/window_frame.py` from the repository root in a graphical Windows session with the test dependencies installed. This opens a temporary native window and captures its caption and editor under `.work/frameless/window`. The test uses the actual JUCE playback callback without a device, an isolated draft store and scripted replies. Check the restored and maximized images alongside 860 × 720 Review, Chat, overflow and the immersive view. Window messages and geometry tests cannot establish real drag and Snap behavior, cross-monitor scaling, Narrator output or audible continuity.

**UI review gallery** — With the test requirements and Chromium installed, run `python studio/tests/ui_gallery.py --output .work/ui-v2-gallery` from the root. The script captures 47 full-resolution PNGs and a JSON manifest. It covers import, four-channel mixing, recording, instruments, effects, mastering, connection, review at seven sizes, questions during audition, independent undo, export and recovery from an interrupted reply. The manifest includes the five scripted turns from the full approval.

The gallery uses a fresh browser profile, the bundled demo and generated test signals. It simulates the desktop host, input devices, effects, stem availability and Codex. Calibration readings illustrate the interface. Use the native checks to verify the actual render. The gallery never opens a user's project or sends a model request.

**Next acceptance run** — Use the Windows app with a real output device. Enable Codex for the demo, request the two fades in [MCP-SETUP.md](MCP-SETUP.md), compare A and B at matched levels, keep one adjustment and undo it. Render the restored mix and verify the 35-second file. Then repeat with two of your own sections.

The headphone fox, wordmark, Foxfire artwork and demo recording come from Kickfox 1.0. The build embeds the [Manrope license](../assets/Manrope-OFL.txt) and [Lucide license](assets/Lucide-LICENSE.txt) with the assets. Open **Output and shortcuts → Help and shortcuts → License notices** in the editor.
