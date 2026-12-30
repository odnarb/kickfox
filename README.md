# Kickfox

<img src="assets/kickfox.svg" alt="Kickfox" width="96">

Kickfox is a local music player for Android. Open it to hear one of four original instrumentals or bring your own music. No account, server, ads or subscription. Built with Expo, React Native and TypeScript.

## Listen

- **Play** starts the current song. Tap the artwork to expand it, swipe sideways to skip, or tap the logo to open the library. The queue, position, likes, shuffle, repeat and sort order survive a restart. Playback starts paused unless you enable **Play on launch**.
- **Library → Import** copies MP3, M4A, AAC, WAV or FLAC files selected through the system picker. Codec support varies by device. Byte-identical imports are skipped. Use an `Artist - Song.mp3` filename, basic MP3 tags or **Edit song** to set credits.
- **Fox Mix** builds a queue of up to 30 local songs using likes and listening history. **Recently played** holds 40 distinct songs. **Up next → Save playlist** keeps the current order. Editing a saved playlist or importing files leaves the active queue alone.
- **More → Sleep timer** pauses at the end of this song or after 15, 30, 45 or 60 minutes. End of song takes priority over repeat. A manual track change cancels it. Minute timers use a wall-clock deadline, so suspension can delay the stop. A cold launch clears timers.

## Run locally

Install Node 24 and npm. For Android, use JDK 17, the Android SDK and a device or emulator. Set `JAVA_HOME` and `ANDROID_HOME` before building.

```sh
npm ci
npm run android
```

**Build an installable Android preview** with `npm run android:apk`. The command regenerates the native project and writes `builds/Kickfox-1.0.0-preview.apk`. It runs without Metro. This local build uses a test signature. See the [Android release notes](docs/ANDROID.md) before sharing a build.

**Run in a browser** with `npm run web` or run `npm run preview:build` and open `dist/Kickfox.html` offline. On a wide display the library sits beside the player. With the page focused, Space toggles playback, Left/Right seek ten seconds, Shift+Left/Right change tracks, Up/Down adjust volume and M toggles mute. A packaged desktop application is planned.

## Kickfox Studio

[Studio](studio/README.md) is a separate editor for arranging takes, mixing stems and exporting a song for Kickfox. On Windows, run `python studio/build_windows.py` to build and test the C++/JUCE desktop app. Launch `builds/Kickfox-Studio/Kickfox-Studio.exe`. For a standalone browser build with the same interface, run `python studio/build.py` and open `studio/Kickfox-Studio.html`. Both include Foxfire and work offline.

## Your music and privacy

Native imports are private app copies. Android system backup is disabled. The browser uses IndexedDB and warns if imports are temporary. Clearing site data, uninstalling or changing the browser or local HTML path can make those copies unavailable. Keep the original files.

**Settings → Export backup** saves a JSON file of playlists, favorites and the song references they need. Audio, artwork choices, listening history, Spotify links and the queue stay out of that file. Import the original songs on the new device first, then restore. Kickfox matches by ID or unique title and artist and reports skipped entries. Backups can reveal listening preferences.

**Settings → Import playlist links** optionally loads one Spotify metadata list from a local JSON file. See [the example](tests/links.json) for the format. Its IDs are fictional. A raw array of items also works. The file can contain up to 5,000 unique track or episode IDs within 1 MiB. A playlist ID is optional. Matching title and artist pairs play imported songs in list order. Ambiguous matches are skipped. External links pause playback and open Spotify. There is no Spotify login, download or synchronization.

## Check the build

```sh
npx playwright install chromium
npm run verify
```

Set `CHROMIUM_PATH` to use an existing Chromium browser instead. Verification runs TypeScript, unit tests, three offline browser suites and Android and iOS JavaScript exports. The APK build and device checks are separate.

## Project notes

- [Product scope and desktop plan](docs/PRODUCT.md)
- [Android builds and device testing](docs/ANDROID.md)
- [Design, original recordings and artwork](docs/DESIGN.md)
- [Preliminary name research](docs/NAME-CHECK.md)
- [Manrope font license](assets/Manrope-OFL.txt)
