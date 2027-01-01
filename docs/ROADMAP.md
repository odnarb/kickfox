# Kickfox roadmap

**Direction** — Make Studio the place to finish a song, Player the place to hear it in daily life, and Cloud an optional way to connect people and devices.

The [Windows editor](../studio/README.md) is at 0.5. The [Android and web player](PRODUCT.md) is at 1.0. The milestones below are Studio targets. Cloud, subscription tiers and library experiments are proposals. The current handoff uses [manual export and import](../README.md#take-a-mix-to-android).

## Studio milestones

| Target | Work | How we'll know it works |
| --- | --- | --- |
| **0.6 · Audio foundation** | Stream media to and from disk. Add incremental saves, crash recovery, FLAC export, verified loudness and true-peak metering, parametric EQ, compression and limiting. | Keep a five-minute original and four full-length stems together. Edit, recover after a forced exit, reopen and render the approved mix. Compare measurements against an independent reference. |
| **0.7 · Production** | Add live VST3 chains, buses, sends, sidechains, overdubbing, latency compensation, time stretching, pitch editing, instruments and automation. | Record over playback on a physical interface, measure alignment, reopen a plug-in chain and recover gracefully when a plug-in is missing. |
| **0.8 · AI engineer** | Compare a reference track, flag masking, suggest arrangement and genre-aware changes, and offer multiple edits for a selected passage. | Audition candidates at matched loudness. Keep one change, undo it and verify that a stale proposal cannot alter a newer revision. |
| **0.9 · Connected listening** | Pair devices by QR code, transfer over local Wi-Fi, compare versions on Android and return timestamped notes. Pilot private sync and revocable review links. | Retry an interrupted transfer without duplicates. Preserve the old version and active queue. Return feedback to the correct revision. |
| **1.0 · Release** | Test hardware, migration and recovery. Prepare a signed installer, updates, licensing review and a musician beta. Add accounts and billing only if the service pilot warrants them. | A new user can install, finish a mix, review it on a phone, update Studio and reopen the original project. Local editing and playback keep working offline. |

### Remaining work for 0.6

Windows disk playback, recording, incremental drafts, take recovery, WAV and FLAC export, independent 48 kHz meter checks and the [new mixer controls](../studio/README.md#mixer-processing) are in the preview. The five-minute original and four stems passed edit, portable save, forced exit, recovery, playback and render with all three processors active.

1. **Hardware and storage.** The mono WASAPI unplug and reconnect check passed. Run [sustained capture on one physical multichannel interface](../studio/README.md#source-and-checks), then disconnect and check the recovered audio and channel order. Verify ASIO operation and repeat playback, recording and project transfers on a physically slow drive.
2. **Release candidate.** Audition real sessions at matched volume on speakers and headphones. Verify older projects on the packaged Windows build, check a clean install and confirm the release version before publishing 0.6.

The local phone review experiment can run alongside this work. Live plug-in chains, buses and overdubbing remain in 0.7.

## Music as a Service

**First experiment alongside 0.6** — Send an approved render to a paired phone on the same network. A listener leaves “bass covers the piano” at 2:14. Studio opens that moment in the exact revision, even if a newer mix exists. The creator can request a change, compare it and decide what to keep.

Start with the existing export history and player import flow. Track transfer, import and listener confirmation separately. A successful copy cannot establish that someone listened. Compare this workflow with manual transfer on a real phone. Measure time to first playback, correctly linked notes and whether musicians return for a second revision.

### Business hypothesis

Offer services around music people create or bring themselves. A licensed streaming catalog is outside this plan. Treat the monthly prices below as examples for customer interviews only.

| Tier | Proposed value |
| --- | --- |
| **Player and Studio · Free** | Local playback, editing, recording, export and direct device transfer. |
| **Plus · $9** | Private sync across networks, version history and backup. |
| **Pro · $19** | Metered hosted processing for stems, AI assistance and mastering. |
| **Teams · $39+** | Shared projects, client reviews, access controls and approvals. |

Validate repeated use, willingness to pay and cost per stored or processed song before buying infrastructure. Make uploads opt-in, explain retention and deletion, and keep cloud access separate from [per-song Codex consent](../studio/MCP-SETUP.md). A reviewer or AI suggestion never commits an edit on the creator's behalf.

## Library lab

Keep the C++ and JUCE engine, existing interfaces and Python processing tools. Consider Go for a future service or Rust for a measured, isolated need.

Start each experiment in a separate worktree with its own build directory, test profile and disposable project copies. Keep candidate dependencies out of the shipping build. Run the same test through each implementation. Add a shared adapter only when two implementations need it.

| Experiment | How tightly coupled? | First comparison |
| --- | --- | --- |
| **Loudness** | Low for an independent checker. Replacing the meter also affects mastering and AI decisions. | Run [libebur128](https://github.com/jiixyj/libebur128) beside [Studio's meter](../studio/src/analysis.js) on identical PCM. Investigate disagreements against reference signals. |
| **Lossless export** | Low at the encoder boundary. Player compatibility varies. | [Native FLAC](../studio/native/FlacExport.cpp) passes decoded sample and tag checks. The Samsung seek test now checks the actual audio after a seek. Repeat on more Android decoders. |
| **Time and pitch** | Moderate for an offline render. Live stretching affects latency, automation and timeline alignment. | Audition [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) on drums, piano and sustained chords. Check transients, duration and loop seams. |
| **Disk streaming** | Deep. [Playback](../studio/native/DiskPlayback.cpp), [recording](../studio/native/Capture.cpp) and [project saves](../studio/src/sessions.js) have different timing and retention needs. | Check slow disks, cancellation, recovery and sample accuracy against the original in-memory mixer. |
| **Sequencing engine** | Deep. [Tracktion Engine](https://github.com/Tracktion/tracktion_engine) would touch transport, routing, plug-in state, rendering and project recall. | Reproduce one two-take crossfade and one multitrack session in a standalone prototype. Compare behavior and migration cost before proposing adoption. |

### First results for 0.6

**Mixer verification.** The [native mixer](../studio/native/Mixer.cpp) shares three-band parametric EQ, stereo compression and compensated true-peak limiting across playback, analysis and exports. Existing projects retain their fixed settings until edited. Tests cover undo, saved versions, individual AI review decisions, short loops, page stalls and the last frame. The [five-source test](../studio/tests/disk_project.py) with `--processors --playback` also checks live reduction meters and compares selected 24-bit WAV frames to region renders.

The [lossless export test](../studio/tests/flac_export.py) uses a 12 kHz signal whose samples stay below −6 dBFS while its reconstructed peaks exceed −6 dBTP. At a −6 dBTP ceiling, FFmpeg measured −6.1 dBTP. The decoded FLAC matched the WAV across 576,013 stereo frames. This is a 48 kHz regression check. Other reconstruction filters and lossy encoders can produce different peaks.

The Windows [offline export worker](../studio/native/DiskRender.cpp) now reads 4,096 frames per lane at a time and uses one mixer for the entire render. The [editor](../studio/src/sessions.js) saves changed media separately from the draft manifest. A five-minute 48 kHz stereo original at 24 bits with four 16-bit stereo stems uses 302.1 MiB of the new 320 MiB project allowance.

The [large project check](../studio/tests/disk_project.py) samples private memory across Studio and WebView2 every 100 ms with `--measure`. The first disk streaming pass added sliced reads and reuse of unchanged media. At `5e17dd3`, import, save and reopen peaked at 4,267.9 MiB in a single run.

The next pass reads standard 48 kHz 16/24-bit mono and stereo WAVs directly from their project bytes and streams the portable project to WebView2. The table shows medians from three paired runs on the same Windows PC, including synthetic fixtures and verification. Both builds ran the same check, which now reads individual samples without expanding whole channels.

| Five-minute project | Live streaming at `2437912` | Direct WAV reads and streamed saves | Peak reduction |
| --- | ---: | ---: | ---: |
| Import, save and reopen | 2,002.4 MiB / 11.1 s | 644.6 MiB / 14.0 s | 67.8% |
| Recover draft after forced exit and export | 1,311.5 MiB / 8.4 s | 772.0 MiB / 9.9 s | 41.1% |

Live playback and analysis share the exporter's immutable disk cache. A separate run with `--playback` passed loop wrap, backward seek and concurrent analysis before export. The Windows output check played one second of silence.

**Storage stalls.** The [playback test](../studio/native/DiskTests.cpp) drained the read buffer ten times and checked 1,000 silent callbacks with no timeline advance. Playback resumed at the expected sample with its short fade. Truncating a temporary file stopped playback. The [recording test](../studio/native/RecordingTests.cpp) held one writer through 30 two-second queue fills. All 23,040,000 synthetic samples across eight inputs matched. Overflow, a channel-six write failure and a device error with a full buffer preserved only the audio shared by all inputs. Both tests passed five consecutive runs. The tests control the stalls on real temporary files, so they do not measure drive throughput.

**Device removal.** The Windows WASAPI probe detected a physical FIFINE USB microphone unplug during capture, reported the interruption and confirmed the named endpoint disappeared. After reconnection the same input delivered 48,000 frames at 48 kHz. The probe discarded all input without monitoring. A simulated interface separately verified channel order and recovery after input loss.

The [recording recovery test](../studio/tests/take_recovery.py) terminates a synthetic two-input capture and reopens Studio. Both inputs return at their original position after confirmation. Tests cover failed draft writes, duplicate prevention, grouped undo and confirmed discard. Only audio written across all inputs is recoverable. This test covers process exit. Power loss remains unverified.

**Processing speed.** Source analysis now decodes 16,384 samples at a time and measures RMS, peak and the three frequency bands in one pass. The native render worker wakes the editor after each packet. The editor meters the shared samples directly before releasing them.

An isolated Node comparison rotated the three implementations through the same five-minute 24-bit stereo buffer and four 16-bit stem passes, with input preparation outside the timer. Median analysis time was 2.70 s at `2437912`, 4.69 s at `c4105df` and 1.97 s with the combined pass. All measurements matched exactly.

The later full-project comparison ran under different conditions from the first table. Compare columns within each table. The figures below are medians from three completed pairs. One additional control run reached the 60-second timeout and the pair was repeated.

| Five-minute project | Memory pass at `c4105df` | Combined analysis and native notification |
| --- | ---: | ---: |
| Import, save and reopen | 653.3 MiB / 31.2 s | 670.0 MiB / 32.8 s |
| Recover draft and export | 796.5 MiB / 13.6 s | 735.7 MiB / 9.2 s |

One instrumented run spent 20.2 s writing the first 302 MiB draft, 1.27 s analyzing the sources and 0.17 s on the subsequent edit-only save. The first write was highly sensitive to storage load.

**First draft save.** The [Windows draft store](../studio/native/DraftStore.cpp) now writes immutable source files in 4 MiB packets on a separate worker. Each file is flushed before a strict IndexedDB transaction publishes the edit, recording identity and source references. Web Locks serialize the operation across editor windows. Unchanged sources are reused. Cleanup runs only after commit. A failure leaves the previous draft in place.

Three fresh paired runs used the same five-minute fixture and disposable offline profiles. These medians include the editor and WebView2. The first row isolates the draft write itself, excluding the debounce and portable project download. Disk load varied considerably. The old first write took 2.99–14.85 s and the new one took 0.49–0.60 s.

| Five-minute project | Chunked drafts at `5337384` | Native draft files |
| --- | ---: | ---: |
| First draft write | 12.35 s | 0.56 s |
| Import, save and reopen | 664.3 MiB / 22.5 s | 645.7 MiB / 10.4 s |
| Recover draft and export | 738.9 MiB / 7.1 s | 699.8 MiB / 5.9 s |

The [relaunch test](../studio/tests/draft_recovery.js) interrupts a replacement during its first file and again after the last write but before publication. Both launches must recover the previous project and recording identity. It also checks failed migration from a chunked draft, metadata edits during a save, changed bytes under the same source ID, orphan cleanup and damaged audio. The normal helper-enabled EXE separately wrote the first draft in 0.59 s and recovered all five sources after forced exit. These tests exercise application crashes. Hardware power loss remains untested.

**Portable transfers.** A project stays marked unsaved until WebView2 confirms the matching download and the song still has the same edits. Tests cover a real WebView2 download, delayed and out-of-order completion, failed saves and a disconnected read. Compressed imports, nonstandard WAVs and review renders still allocate decoded audio.

**FLAC export.** Studio uses the existing JUCE dependency at level 5 with UTF-8 title and artist tags. It decodes each complete file on the Windows worker and checks its format, frame count and per-channel checksums before download. [Desktop regression tests](../studio/tests/flac_export.py) compare the downloaded files with FFmpeg and FFprobe. Both 576,013 and 5,664,000 stereo frames matched the 24-bit WAV masters exactly.

**Android playback.** On a Samsung SM-G970U running API 31, a temporary Kickfox build played the same 118-second Studio export at zero app volume using Expo Audio, Media3 1.9.1 and Samsung's FLAC decoder. The file hash matched the desktop export. Android AudioTrack reported all 5,664,000 frames delivered at 48 kHz on uninterrupted playback. The player displayed the expected Unicode credits and 1:58 duration. The test supplied the file directly to the import flow with Studio's artist and title filename. It skipped the system picker and did not test embedded-tag fallback or audible quality.

The original 113-second seek delivered 236,800 frames through the end. Media3 skipped the 3,200 frames remaining in the block containing the target. The [Android player](ANDROID.md#local-flac-seeking) now reads one extra block and trims decoded PCM at the requested time. The same phone delivered all 240,000 expected frames. At 113, 113.123, 115.2, 116.001 and 117.5 seconds the PCM through the end matched the corresponding FFmpeg reference exactly. Active forward and backward seeks to 60 and 2 seconds also matched. These checks used a muted, isolated build with test-only checksums.

Separately, the stock Android file reader fed the same codec 1,267 packets and missed the last 3,328 frames on uninterrupted playback. Feeding all 1,383 frame-aligned packets matched the complete 16-bit reference. Media3's extractor matched every packet and both tags in the desktop JVM check. Other Android players may still behave differently.

**Meter checks.** [Sixteen deterministic cases](../studio/tests/meter_reference.test.cjs) compare integrated loudness and sample peak to fixed libebur128 1.2.6 references. Whole-buffer and streamed results agree exactly. The five intersample overload cases agree with FFmpeg within 0.06 dB, including a pair at the very end and a 20 kHz signal. These tests cover the 48 kHz editor path. The UI continues to label true peak as an estimate.

| Isolated experiment | Result | Decision |
| --- | --- | --- |
| `lab/loudness` | libebur128 matched all 15 defined integrated loudness values across 18 cases. Studio and FFmpeg caught an overload at 20 kHz that libebur128 missed. | Keep Studio's meter. Use the library for independent regression checks. |
| `lab/stretch` | Signalsmith met the requested duration in 12 trials. The default time-only setting preserved test chord peaks within 0.43 cents. A combined pitch and duration change missed by 21.93 cents. | Audition time-only renders against originals before adding an offline preview. |
| `lab/flac` | JUCE level 5 preserved every sample and saved 23% on the music fixture. The original experiment lacked tags and revealed Android packet issues. | Adopted for optional Windows export with tags and round-trip checks. Keep WAV as the default. |
| `lab/tracktion` | Transport, routing and project recall remain coupled to the engine. | Keep the standalone prototype isolated. No migration planned for 0.6. |

### Rules for adopting a library

1. **Compare the same work.** Pin the candidate version and record the machine, driver, buffer size and fixture. Test the 35-second demo, a five-minute multitrack song and an eight-input take. Measure memory, dropouts, latency, save and reopen time, and render speed as applicable. Use blind, loudness-matched listening tests for changes to sound.
2. **Keep projects portable.** Define only the boundary under test. Use Kickfox-owned frame positions, channel layouts and parameter units. Keep vendor objects behind the adapter. If an algorithm changes the sound, preserve the old rendering path or a frozen render for existing projects. Recompute previews before approval.
3. **Make a separate adoption decision.** Record results, regressions, licensing, packaging cost, migration and rollback. Promote a candidate only for a demonstrated benefit with passing project, playback, export and approval tests. Otherwise retain the baseline and discard the experiment.
