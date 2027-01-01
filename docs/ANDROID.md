# Android builds and verification

## Local preview

The app ID is `com.odnarb.kickfox`. Version 1.0.0 uses version code 1. The local preview targets ARM64 phones and x86-64 emulators. Its minimum API is 24 and its target API is 36.

1. Install Node 24, JDK 17 and Android SDK Platform 37, Build Tools 37.0.0, NDK 27.1.12297006 and CMake 3.22.1. Set `JAVA_HOME` and `ANDROID_HOME`. Put the JDK and platform tools on PATH.
2. Run `npm ci`, then `npm run android:apk`. The generated `android/` directory is disposable. Keep native changes in [app.json](../app.json) or a config plugin. On Windows, [the CMake plugin](../scripts/withWindowsCMake.cjs) limits generated object paths for Ninja. Use a short checkout path if your directory is deeply nested.
3. Install the preview on a test device with `adb install -r builds/Kickfox-1.0.0-preview.apk`. No development server is needed. For live development, use `npm run android`.

The preview uses the Expo template's Android debug key with a release-mode bundle. It is for local testing. A production signature normally requires uninstalling a test-signed build with the same ID. Save your originals, playlist links and library backup first.

## Local FLAC seeking

The [Expo plugin](../scripts/withFlacSeek.cjs) connects the [Android build](../scripts/flac-seek.gradle) to the playlist's ExoPlayer builder. Expo compiles `expo-audio` from source on Android. The build customizes a generated copy, leaving the installed package unchanged. After upgrading Expo Audio or Media3, verify the builder hook and repeat the on-device check. The current integration targets Expo Audio 58.0.12 and Media3 1.9.1.

For a local FLAC, [the media source](../player-native/KickfoxSources.kt) requests one block of preroll using the file's STREAMINFO. The player clock keeps the requested position. [The renderer](../player-native/KickfoxRenderers.kt) trims the overlapping decoded buffer once, using the actual output sample rate and frame size. It leaves whole earlier buffers to Media3. Seek requests still have millisecond resolution.

After prebuild, run `gradlew.bat :expo-audio:testDebugUnitTest --tests expo.modules.audio.FlacSeekTest` from `android/` on Windows. [Regression cases](../tests/flac-seek/FlacSeekTest.kt) cover the 113-second seek, short final blocks, invalid headers, several PCM layouts and 44.1, 48 and 96 kHz.

For the device check, export the [118-second Studio fixture](../studio/tests/flac_export.py) with `--long`. In a muted test build, seek during playback and while paused. Compare the PCM accepted by the audio sink with an independent decode sliced at each requested position. At 113 seconds expect 240,000 stereo frames through the end. A correct playhead or elapsed time alone cannot confirm this. See the [Samsung results](ROADMAP.md#first-results-for-06).

## Release checklist

- Verify the package registration and signing credentials. Use the production profile in [eas.json](../eas.json) for a signed Android App Bundle. Keep private credentials outside the repository. Increment versionCode on subsequent releases.
- Check the final manifest and signature with Android Build Tools. Playback needs the foreground media service. The app uses the document picker and blocks microphone, broad audio library, external storage and overlay permissions.
- Check a fresh install and an upgrade on physical Android hardware. Try speaker, wired and Bluetooth playback. Include headset removal, phone calls, audio focus interruptions, screen lock and notification controls.
- Import local and cloud-provider files, select a duplicate and cancel the picker. Try low storage, unavailable files, a large library and an unreadable recording. Verify the original survives removal from Kickfox.
- Play an import while a prior media session is active. Shuffle twice, change the queue, skip from the notification, seek, pause and force-stop. Reopen and check the title, position and paused state. Verify timer expiry with repeat enabled.
- Confirm backup sharing and restore on a second device. Check TalkBack, large text, reduced motion and rotation. Review store materials and data disclosures before submission.

## Local verification for 1.0

The Android 16 x86-64 emulator exercised installation, cold start, system file import, background media controls, current track metadata, shuffle while playing, landscape rotation and paused-position restoration after force-stop. The emulator ran without speaker output. Physical audio quality, hardware routing, store signing and Play distribution remain separate checks.
