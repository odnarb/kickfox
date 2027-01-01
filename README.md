<!-- 2026-12-31 | 6.3 Astra | Pro | Fast mode off -->

<h1 align="center">
  <img src="docs/images/kickfox.svg" width="100%" alt="Kickfox — Music Player and Studio">
</h1>

<p align="center">
  <strong>Mix on Windows. Listen offline on Android or the web.</strong>
</p>

<p align="center">
  <a href="#kickfox-studio">Studio</a> &nbsp; · &nbsp;
  <a href="#music-player">Player</a> &nbsp; · &nbsp;
  <a href="#take-a-mix-to-android">To Android</a> &nbsp; · &nbsp;
  <a href="#documentation">Docs</a>
</p>

## Kickfox Studio

Record takes, edit MIDI and mix stems offline on Windows x64. With [Codex](studio/MCP-SETUP.md) enabled, you can preview a suggested mix and keep only the edits you like.

![Codex proposes two one-second fades and a master gain cut. The user deselects the cut, switches between A Current and B Preview, then keeps both fades.](docs/images/studio-review.gif)

*Both fades are kept. Master gain stays at 0.0 dB.*

Scripted Codex demo with test waveforms · 10 seconds, silent · [Full Studio screenshot](docs/images/studio.png)

### Try the crossfade offline

1. Open `Kickfox-Studio.exe` ([build instructions](#build-studio-on-windows)). If another song opens, choose **Project → Open Foxfire demo**.
2. Press **Space**. Listen for the jump in volume where the two takes overlap at **0:17**.
3. Choose **Tools → Smooth the join**. This offline tool suggests just the two fades. Switch between **A Current** and **B Preview** while the loop plays.
4. Select the changes you want and choose **Keep**. You can undo either fade separately in **Decisions**.

For optional Codex chat, sign in to the Windows Codex CLI and choose **Codex → Enable for this song**. Access starts off for each song.

### Build Studio on Windows

Studio uses C++17 and JUCE. Install the [Windows prerequisites](studio/README.md#windows-desktop), then build, test and launch from the repository root in PowerShell.

```powershell
python studio/build_windows.py
.\builds\Kickfox-Studio\Kickfox-Studio.exe
```

Keep the application folder together. After the first build, double-click `Kickfox-Studio.exe` to launch. The local helper starts automatically. Hold **Shift** at launch to open Studio without it.

## Music player

Play four [original instrumentals](docs/DESIGN.md#music-and-artwork) or add your own files with **Library → Import**. Kickfox remembers your queue and playback position. No account, ads or subscription.

**Try it in a browser.** Install Node.js 24 and npm, then run these commands from the repository root.

```sh
npm ci
npm run web
```

For Android builds, [set up the SDK and JDK 17](docs/ANDROID.md#local-preview). After `npm ci`, choose a target.

| Target | Command |
| --- | --- |
| Android device or emulator | `npm run android` |
| [Test-signed APK](docs/ANDROID.md#local-preview) in `builds/` | `npm run android:apk` |
| Offline web player at `dist/Kickfox.html` | `npm run preview:build` |

[![Foxfire by Arc Relay in the web player, with playback controls beside the local library and Fox Mix.](docs/images/player.jpg)](docs/images/player.jpg)

<details>
<summary><strong>Fox Mix, sleep timer and shortcuts</strong></summary>

**Fox Mix** builds a queue of up to 30 songs from likes and listening history. Choose **Up next → Save playlist** to keep that order. **More → Sleep timer** stops at the end of a song or after 15, 30, 45 or 60 minutes.

Tap the artwork to expand it, swipe sideways to skip, or tap the fox to open the library. On the web, use **Space** to play or pause, **← / →** to seek ten seconds, **Shift + ← / →** to skip tracks, **↑ / ↓** for volume and **M** to mute.

</details>

<details>
<summary><strong>Imports, backups and privacy</strong></summary>

Import MP3, M4A, AAC, WAV or FLAC where supported. Kickfox skips identical copies. Set credits with an `Artist - Song.mp3` filename, MP3 tags or **Edit song**.

**Keep your originals.** Android stores private copies with system backup disabled. The web player uses IndexedDB. Uninstalling, clearing site data or moving the offline HTML file can make imports unavailable.

**Settings → Export backup** saves playlists, favorites and song references in JSON. It excludes audio, artwork choices, history, Spotify links and the queue. Treat backups as private. Import the originals before restoring on a new device. Kickfox matches IDs or unique title and artist pairs.

**Settings → Import playlist links** reads [Spotify metadata](tests/links.json) from a local JSON file of up to 5,000 unique IDs and 1 MiB. Unique matches play from your library. Other links open Spotify. Kickfox never signs in to Spotify, downloads tracks or syncs playlists.

</details>

## Take a mix to Android

1. In Studio, choose **Export mix**. Save a 24-bit WAV, a lossless FLAC with title and artist tags, or a smaller MP3 with [FFmpeg](studio/README.md#local-services).
2. Copy the file to your phone and select it in **Kickfox → Library → Import**.
3. To add the song to an existing playlist, open it and choose **Edit playlist**.

## Documentation

[Studio roadmap](docs/ROADMAP.md) · [Music as a Service](docs/ROADMAP.md#music-as-a-service) · [Library lab](docs/ROADMAP.md#library-lab)

| Player | Studio |
| --- | --- |
| [Product and architecture](docs/PRODUCT.md) | [Studio guide](studio/README.md) |
| [Android builds and testing](docs/ANDROID.md) | [Recording, effects and mastering](studio/PRODUCTION.md) |
| [Artwork, music and identity](docs/DESIGN.md) | [Piano roll, drums and MIDI](studio/COMPOSE.md) |
| [Name research](docs/NAME-CHECK.md) · [Manrope license](assets/Manrope-OFL.txt) | [Codex and MCP setup](studio/MCP-SETUP.md) |

<details>
<summary><strong>Verify a build</strong></summary>

**Player.** After `npm ci`, run `npx playwright install chromium` or set `CHROMIUM_PATH` to an installed browser. Run `npm run verify` for type checks, unit tests, an offline web build, three browser suites and Android and iOS JavaScript exports. [Device testing](docs/ANDROID.md) is separate.

**Studio.** The Windows build tests the native engine, window and packaged startup. Follow the [Studio verification guide](studio/README.md#source-and-checks) for the portable editor, chat and MCP tests.

</details>
