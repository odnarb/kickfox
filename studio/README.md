# Kickfox Studio

Studio edits one song at a time. The Windows app uses a C++17 and JUCE audio engine and hosts the existing editor in WebView2. The standalone browser edition uses Web Audio. Both editions share the same interface, editing commands and project format. The [Kickfox player](../README.md) has its own build and storage.

## Windows desktop

Open **builds/Kickfox-Studio/Kickfox-Studio.exe**. Keep the adjacent HTML and notices in that folder. The executable needs the Microsoft Edge WebView2 Runtime and the x64 Visual C++ runtime. It runs without Python, a local server or an AI connection. Choose the headphones icon to see the JUCE indicator or change output.

**Moving an existing song** — Save a portable project with **Ctrl S** in the original editor, then use **Project → Open project file** in the new window. The browser, standalone executable and optional loopback launcher can each have a different local draft. The portable file includes the audio.

To build from source, use Windows x64, Visual Studio 2019 or newer with the C++ desktop workload and a Windows SDK, Git, CMake 3.22+ and Python 3.9+. From the repository root run `python studio/build_windows.py`. The first configuration fetches pinned JUCE and Microsoft WebView2 SDK sources. The script also detects CMake under the Android SDK when it is missing from PATH. CMake accepts local source trees through `FETCHCONTENT_SOURCE_DIR_JUCE` and `FETCHCONTENT_SOURCE_DIR_WEBVIEW2`.

The build runs native mixer and transport tests plus two hidden WebView2 runs, one standalone and one with the helper. The helper test downloads a 35-second WAV to a temporary folder and checks the saved format, length and audio at both ends. WebView2 needs write access to the temporary folder. Neither test opens an audio device or grants MCP access. To test the current Windows shared audio output separately, run `.work\native\Release\transport_tests.exe --silent-output`. This sends one second of silence with no microphone access or system volume changes.

### Audio path

- [Native adapter](src/native.js) sends decoded mono or stereo PCM to the [C++ host](native/EngineBridge.cpp) through WebView2 shared memory. The engine holds immutable copies keyed by random identifiers. Decoding, waveforms, loudness analysis and 24-bit WAV packaging stay in the shared editor.
- [Mixer](native/Mixer.cpp) processes 48 kHz stereo blocks for playback and full-song rendering. [Transport](native/Transport.cpp) handles looping, seeks, metering and short transitions between edits. The offline worker always excludes the loop and listening compensation. Room uses a delay network and may have a slightly different tail from the browser convolution.
- [Windows output](native/Output.cpp) opens WASAPI on first play. It requests low-latency shared mode first and retries ordinary shared mode. If the device changes, check the headphones menu before resuming.
- Native decoded audio is limited to 1 GiB in addition to the project limits below. The desktop build has no ASIO driver or VST3 host. Review the bundled JUCE and WebView2 notices before distribution.

## Browser edition

From the repository root run `python studio/build.py`. The build uses only the Python standard library. Open **studio/Kickfox-Studio.html** for the offline editor or [Design-Review.html](Design-Review.html) for nine interactive examples at four sizes. The examples start fresh and never access your draft. Rebuild after editing the files in **studio/src/**.

The demo uses two 18-second excerpts of the Kickfox original **Foxfire** by Arc Relay. They share one second of audio. Listen at 0:17, keep an edit and export the full 35 seconds to Kickfox.

## Listen first

1. Open the desktop executable or the standalone HTML in Chromium. The editor and demo work offline. Start with your playback volume low.
2. Press **Space**. The demo loops 0:14–0:21. Listen for a sudden jump between 0:17 and 0:18.
3. Try **Quick tools → Smooth the join**. Toggle A and B without restarting playback. Discard the preview to return to the rough version.
4. Choose **AI engineer → Preview AI demo mix**. This prepared pass uses a one-second blend, subtle low and high shelf cuts, a softer entrance, a longer ending and a protected master. It is available on the original demo. Use the project menu to reopen the demo after saving your work.
5. Choose **Compare loudness**, then **Match listening levels**. This turns down the louder side for monitoring only. Switch between the loop and **Play full song**. Uncheck any change, or use its pencil to see what it does and enter a different value.
6. **Keep mix** creates one undoable change. **Review mix decisions** lets you undo or restore individual settings from the last 20 accepted passes. An intervening manual change to the same control takes priority. Save named versions with the history button next to A/B.

## Bring your own audio

Drop WAV or MP3 files, or use **Import audio**. Audition the files and reorder them with the up arrows. Check **Start a new song** to replace the demo. Choose **Arrange sections in order** with a short overlap for adjacent passages. Choose **Layer stems at 0:00** for separate synchronized parts. Label instrument tracks clearly. A mixed stereo recording remains one source.

Drag clips to move them and side grips to trim. The dots adjust fades. The **Clip timing** tab accepts exact times in seconds and changes the track name. Each clip has its own lane. Select one before splitting, duplicating or removing it. Drag controls vertically or use their arrow keys. Double-click a knob to reset. In **Mixer**, choose a channel name to reveal its EQ, compression and room. Drag EQ points vertically to change gain. Hold Shift to fine-tune. Return to **Arrange** and choose **Master → Measure mix** for integrated loudness and sample peak.

| Action | Shortcut |
| --- | --- |
| Arrange / Mixer | 1 / 2 |
| Play or pause / toggle loop | Space / L |
| Compare at the current position | A / B |
| Seek / return to start | Left or right arrow / Home |
| Split / duplicate / remove | S / Ctrl D / Delete |
| Zoom / fit | Plus or minus / F |
| Unsnap a drag | Hold Shift |
| Undo / redo | Ctrl Z / Ctrl Shift Z |
| Save portable project | Ctrl S |
| Cancel drag, preview or dialog | Escape |

The latest draft uses browser storage when available. Save a **.kickfox** file with Ctrl S to keep the referenced audio, working edit, named versions and accepted mix decisions together. Reopen it from the song menu. The draft may differ across browsers, file locations and ports. Check that your download completed before replacing a draft.

## Four ways to get a mix

| Mode | How it works |
| --- | --- |
| Quick tools | A rules-based pass examines source RMS, peak, frequency balance, overlap and track labels. It can balance layers, blend adjacent sections, adjust dynamics, pan and room, and set master headroom. |
| AI engineer · copy and paste | Write a request and press the copy button. Review the generated instructions and paste them into Codex or ChatGPT. Paste the JSON response back into Studio and choose **Preview AI edits**. |
| Connect Codex · MCP | Follow [MCP-SETUP.md](MCP-SETUP.md). Enable the song with the launcher open. The local tool can measure and propose. You control playback, approval and export. |
| AI engineer · local model | Start the optional desktop helper with an installed local Ollama text model. Choose the model and submit your request. No model is bundled or downloaded. |

Try “make the bass heavier,” “soften the high frequencies,” “give the piano more space,” “pan track 2 left 25%,” or “fade out 2s.” Instrument-specific space needs an identifiable separate part. For compound requests use **AI engineer**. With a specific artistic goal, mention what should remain untouched.

For a pasted or local request the model receives your typed instruction, anonymous track IDs, role hints, numeric settings, timing and whole-source measurements. It does not hear the audio. Review free text before sharing it. The Studio proposal interface accepts bounded changes to mix controls and fades. Its tools cannot run commands, delete clips, commit edits, export files or transfer audio. Other permissions granted to a client are separate. Untrusted responses are parsed as data. Listen before accepting any suggestion.

## Optional Windows launcher

Run **Start-Studio.cmd** with Python 3.9 or later for MCP, local Ollama or MP3 encoding. It opens the native window when the desktop build is present. Otherwise it opens the standalone editor in your browser. Use `python bridge.py --native` or `python bridge.py` from this folder to select explicitly.

Keep the helper terminal open. It serves the editor on loopback at port 47637 or a free fallback port. The native window receives its temporary URL through a private pipe. Keep the URL private. Closing the native window stops the helper. For the browser launcher press Ctrl C in the terminal.

- For direct local AI, start Ollama with an installed compatible local text model on 127.0.0.1 port 11434 before opening the helper. Refresh Studio after saving if no model appears.
- For MP3, put an FFmpeg build with libmp3lame on PATH. WAV export needs neither the launcher nor FFmpeg.
- The helper never installs dependencies or sends audio to a model. FFmpeg receives WAV bytes locally when you request MP3.

## Deliver to Kickfox

**Export mix** renders the whole working song, including solo and mute. It checks sample peaks, stereo decoding and duration before requesting a browser download. Use the suggested revision suffix or choose a new one. The app checks its own history. Your browser handles disk name conflicts and final placement.

The WAV master is 48 kHz, stereo, 24-bit PCM. The optional MP3 is tagged at 256 kbps and may include encoder padding. Use WAV for exact timing. Copy the file to Android yourself. In Kickfox use **Library → Import**. Add it to an existing playlist with **Edit playlist**. To create a one-song playlist you can instead restore the exported playlist JSON after importing the audio. Confirm playback on the actual phone before marking it checked.

## Boundaries

One local song, up to 64 lanes, 20 minutes of arrangement, 15 minutes for MP3, 32 files per import, 96 MiB per file and 192 MiB of encoded media per project. Long sessions and many stereo layers can use much more RAM after decoding. Keep source backups. Closing a render discards its result, although a browser render already in progress can finish in memory.

The three-band EQ uses shelves at 150 Hz and 6 kHz and a 1 kHz bell. Compression uses a linked stereo detector. Room adds a short stereo reverb and tails stop at the song boundary. Peak guard is a soft clipper with a −1 dBFS sample ceiling. It provides no true-peak guarantee. The demo measures the browser’s decoded source, including its quiet passages. A clipped source cannot be repaired by turning down the output.

No stem separation, automatic beat alignment, piano roll, drum sequencer, live recording, plug-in host, batch album export or automatic phone sync is included.

## Source and checks

From the repository root, use Node 24, Python 3.10+, FFmpeg and ffprobe. Install the root npm dependencies and the isolated Python test dependencies. The runner detects a default Windows Chrome installation. Set `CHROMIUM_PATH` for another Chromium executable, or install Chromium through Python Playwright.

```powershell
npm ci
python -m venv studio\.venv
studio\.venv\Scripts\python.exe -m pip install -r studio\requirements-test.txt
studio\.venv\Scripts\python.exe studio\verify.py
```

To include playback in the real browser player, run `npm run preview:build` and then `studio\.venv\Scripts\python.exe studio\verify.py --player`. The test imports the approved WAV and playlist into a fresh profile, reloads and checks that playback advances. It leaves the phone check pending.

The suite rebuilds the editor. It covers audio processing, partial imports, drafts, manual overrides, full-song export, visual layout, a simulated Ollama service and the three-tool MCP adapter through the official SDK. Pairing uses a temporary directory. No tool registration or model download is part of the tests. Milestone 2 covers the Windows launcher, live Codex pairing, audio hardware and listening on Android.

The headphone fox, wordmark, Foxfire artwork and demo recording come from Kickfox 1.0. The build embeds the [Manrope license](../assets/Manrope-OFL.txt) and [Lucide license](assets/Lucide-LICENSE.txt) with the assets. Open **Output and shortcuts → Help and shortcuts → License notices** in the editor.
