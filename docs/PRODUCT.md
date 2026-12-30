# Kickfox 1.0

Kickfox is for a single listener who wants to find a song, continue a queue and organize a collection offline. The Android app is the first release target. The browser build doubles as the desktop preview. Expo also exports an iOS bundle. A physical iPhone build still needs verification.

## Where the code lives

- [Queue state](../src/queue.ts), [playlist synchronization](../src/playlistSync.ts), [mix selection](../src/mix.ts), [backup merging](../src/backup.ts) and [catalog matching](../src/catalogMatch.ts) are independent of the interface and operating system.
- [Playback](../src/usePlayer.ts) maps the queue to an Expo audio playlist. Android can advance playback and handle transport keys while the application is in the background. The app temporarily disconnects Android media controls during structural queue edits so controllers see a consistent timeline.
- [Imports](../src/imports.ts) copy selected files into app storage on native platforms. [Browser storage](../src/importStore.ts) uses IndexedDB. [JSON selection](../src/jsonFiles.ts) and [backup file export](../src/backupFiles.ts) handle platform file access.
- [App](../App.tsx) owns navigation, preferences and keyboard shortcuts. [Now playing](../src/NowPlaying.tsx) and [Library](../src/Library.tsx) share a player and support portrait, landscape and wide layouts.

## Desktop follow-up

1. Start with the wide browser player. Validate the shortcuts, system media controls, window resizing and focus behavior with keyboard-only use.
2. Choose a native host after measuring local library size, memory use and supported codecs on the first target operating system. Keep the queue, mix, matching and backup formats shared.
3. Add native folder selection and file references with a repair flow for moved files. Keep Android sandbox copies and existing browser imports usable.
4. Verify migration, sleep and wake, headset controls, packaging, code signing and updates before distributing an installer.

There is no desktop executable, hosted service, cloud library or account integration in 1.0.

## Kickfox Studio

The [original requirements and UX handoff](STUDIO.md) explored creating and finishing music. [Studio](../studio/README.md) implements the finishing workflow as a separate Windows C++/JUCE editor. Its WebView2 interface shares the arrangement, mixer, assistant, keyboard shortcuts and project format with the standalone browser build. A rendered audio file and optional playlist backup are the handoff to the existing player. Listening on Android still requires manual confirmation.
