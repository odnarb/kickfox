# Kickfox Studio 0.5 for Windows

2026-12-30 | 6.3 Astra | Pro | Fast mode off

Keep the folder together and double-click **Kickfox-Studio.exe**. It starts the bundled local helper for Codex, VST3 effects, stem separation, optional Ollama models and MP3 export. The helper listens only on loopback and closes with the editor. Embedded chat uses your signed-in Windows Codex CLI and sends messages, settings and measurements only after you enable the song and send a request.

The Windows build needs the x64 Visual C++ runtime and Microsoft Edge WebView2. Hold Shift while opening Studio for the offline editor and older offline drafts. Use **Ctrl S** and **Project → Open project file** to move a project with its audio.

## Record a take

1. In **Audio settings** (headphones), choose WASAPI shared output or an installed ASIO driver. Choose a buffer or Automatic. Open the panel during playback to check the actual buffer size, driver latency and any available dropout count.
2. Pause at the desired start. Open the red **Record inputs** control or **Tools → Record inputs**. Select the input, then arm up to eight different channels from a single interface. With ASIO the input and output use the same driver.
3. Select **Start recording**. Watch the input meters and stop before clipping. **Stop and keep** creates one aligned mono track per armed input. Undo removes the take as a group. Use **Discard** to reject it. Save the project to keep the audio.

Recording uses 48 kHz. Choose devices that support that rate. The transport stays paused during capture. Direct monitoring and overdubbing are outside this build. A background writer saves each input in the Windows account’s local Studio folder. The recording limit depends on the remaining timeline and the project's 320 MiB media budget. Leave room for the 32-bit recovery audio in addition to the 24-bit project files.

**Slow disk** appears when a second of audio is waiting to be written. The buffer holds two seconds per input. If the next block will not fit, a write fails or the device disconnects, Studio stops capture. Leave Studio open while **Saving recording** shows the time written across all inputs. If the take was interrupted, **Keep partial take** preserves the complete frames shared by every input. **Discard** removes them.

After a disconnect, reconnect the device, open **Record inputs** and choose **Refresh**. Check the input, stereo output and channel numbers before starting another take. Studio never resumes recording automatically.

When saving a portable project, wait for **Project saved**. A canceled or failed download leaves unsaved edits marked for saving. If you edit the song during the download, save again to include the newer edits.

### Recover an unfinished recording

After an unexpected exit, reopen Studio under the same Windows account. Check the recording time, duration, inputs and starting position. Choose **Restore tracks** to put all available inputs back into the matching draft. A single Undo removes them together.

If the song is different, choose **Later**, open the intended song and use **Project → Recover recordings**. **Add to this song** explicitly places the take in the open song. **Discard…** asks before deleting the selected recovery copy. Studio skips recordings still open in other windows.

Studio keeps the files in `%LOCALAPPDATA%\Kickfox\Studio\Recordings` until the draft with the added tracks is saved or you discard the take. If draft storage fails, save a portable project with **Ctrl S**. Check that it reopens correctly before discarding the recovery copy. Keep project backups because the automatic draft is replaced when you work on another song.

Recovery needs at least 10 ms of complete audio across all armed inputs. A crash can lose the unwritten tail in the two-second queue. A power failure or damaged disk may lose more.

## Build a part

[Compose](COMPOSE.md) includes a piano roll, step drums, MIDI file exchange, four instruments and volume and pan automation. Choose **Compose** for the selected pattern or **Tools → New pattern** to layer a different part. MIDI import reads one part at a time, in 4/4, with the first tempo. The project keeps both editable notes and rendered audio.

## Arrange and finish

- **Tools → Arrange sections** treats tracks as sequential clips. Choose track order, rising energy or a build followed by a quieter ending. Specify crossfade length. This moves layered stems apart, so use this on separate sections. Start times and both fades appear in the review list.
- **Tools → Mastering** measures the full song, displays its spectrum and checks a master gain change against your loudness target and true-peak ceiling. **Preview gain** preserves all other settings, including the current Peak guard switch. Review the rendered LUFS and estimated dBTP before choosing **Keep**.
- **Tools → Mix and master** can rebalance tracks or leave channel settings alone. Choose a loudness target and compare the measured full mix with the preview. The guard uses the selected [master limiter](README.md#mixer-processing). Check measured LUFS, estimated true peak and the live gain reduction, then listen for lost dynamics.
- The default assistant uses local analysis. When a supported local Ollama text model is installed and running, Studio offers it for section order and mixing suggestions. The editor validates the returned data. No suggestions are kept automatically. Codex pairing is documented in [MCP setup](MCP-SETUP.md).
- **Tools → VST3 effects** lists trusted x64 effects installed under the Windows Common Files VST3 folder. Studio loads only the effect you choose. Plug-ins run as your Windows account in a separate process. Install effects from sources you trust. Adjust normalized parameters, render, listen, and choose whether to keep the new audio. Undo restores the previous source. This offline stereo workflow compensates for reported latency and preserves the clip length. It excludes effect tails beyond the clip, live inserts, plug-in windows, instruments and sidechains.
- **Tools → Separate stems** uses the local HDemucs model to estimate drums, bass, vocals and other instruments for the selected clip. Choose the parts you need. Listen to the returned stems before keeping them. The original stays muted in the session and undo reverses the operation. Instrument bleed is possible. Long jobs can be cancelled. Processing accepts clips from 0.1 seconds to 15 minutes and respects the project media budget of 320 MiB.

## Optional model setup

On a new installation, open PowerShell in the folder containing **Kickfox-Studio.exe**. Use Python 3.11 x64. These commands create a local environment and fetch CPU dependencies and model weights. The weights are about 319 MiB. No song is sent to the model provider. Skip the environment creation step when the folder already has a compatible environment.

```powershell
py -3.11 -m venv .venv
$python = (Resolve-Path .venv\Scripts\python.exe).Path
& $python -m pip install --upgrade pip
& $python -m pip install "numpy<2.3"
& $python -m pip install --index-url https://download.pytorch.org/whl/cpu "torch==2.7.1+cpu" "torchaudio==2.7.1+cpu"
& $python -I stems.py --prepare
```

Reopen Studio after setup. FFmpeg on PATH enables optional MP3 export. Without the optional model, the other local editing, mastering, MIDI and recording tools remain available.
