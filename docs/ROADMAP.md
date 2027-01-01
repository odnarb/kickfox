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
| **Lossless export** | Low at the encoder boundary. Player compatibility still needs testing. | Compare [JUCE FLAC](https://docs.juce.com/master/classjuce_1_1FlacAudioFormat.html) with the WAV master. Verify decoded sample equality, tags, seek and Android playback. |
| **Time and pitch** | Moderate for an offline render. Live stretching affects latency, automation and timeline alignment. | Audition [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) on drums, piano and sustained chords. Check transients, duration and loop seams. |
| **Disk streaming** | Deep. [Playback](../studio/native/DiskPlayback.cpp), [recording](../studio/native/Capture.cpp) and [project saves](../studio/src/sessions.js) have different timing and retention needs. | Check slow disks, cancellation, recovery and sample accuracy against the original in-memory mixer. |
| **Sequencing engine** | Deep. [Tracktion Engine](https://github.com/Tracktion/tracktion_engine) would touch transport, routing, plug-in state, rendering and project recall. | Reproduce one two-take crossfade and one multitrack session in a standalone prototype. Compare behavior and migration cost before proposing adoption. |

### First results for 0.6

The Windows [offline export worker](../studio/native/DiskRender.cpp) now reads 4,096 frames per lane at a time and uses one mixer for the entire render. The [editor](../studio/src/sessions.js) saves changed media separately from the draft manifest. A five-minute 48 kHz stereo original at 24 bits with four 16-bit stereo stems uses 302.1 MiB of the new 320 MiB project allowance.

The [large project check](../studio/tests/disk_project.py) samples private memory across Studio and WebView2 every 100 ms with `--measure`. The first disk streaming pass added sliced reads and reuse of unchanged media. At `5e17dd3`, import, save and reopen peaked at 4,267.9 MiB in a single run.

The next pass reads standard 48 kHz 16/24-bit mono and stereo WAVs directly from their project bytes and streams the portable project to WebView2. The table shows medians from three paired runs on the same Windows PC, including synthetic fixtures and verification. Both builds ran the same check, which now reads individual samples without expanding whole channels.

| Five-minute project | Live streaming at `2437912` | Direct WAV reads and streamed saves | Peak reduction |
| --- | ---: | ---: | ---: |
| Import, save and reopen | 2,002.4 MiB / 11.1 s | 644.6 MiB / 14.0 s | 67.8% |
| Recover draft after forced exit and export | 1,311.5 MiB / 8.4 s | 772.0 MiB / 9.9 s | 41.1% |

Live playback and analysis share the exporter's immutable disk cache. A separate run with `--playback` passed loop wrap, backward seek and concurrent analysis before export. Native comparisons covered edits, seek fades and slow reads. The Windows output check played one second of silence. Eight synthetic inputs preserved their alignment, and simulated writer stalls and failures preserved the complete prefix of the take.

The [recording recovery test](../studio/tests/take_recovery.py) terminates a synthetic two-input capture and reopens Studio. Both inputs return at their original position after confirmation. Tests cover failed draft writes, duplicate prevention, grouped undo and confirmed discard. Only audio written across all inputs is recoverable. This test covers process exit. Power loss remains unverified.

**Next for streaming.** Test physical multichannel inputs, device unplug and ASIO latency. Profile the extra time spent reading packed samples and assembling portable files. Compressed imports, nonstandard WAVs and review renders still allocate decoded audio.

| Isolated experiment | Result | Decision |
| --- | --- | --- |
| `lab/loudness` | libebur128 matched all 15 defined integrated loudness values across 18 cases. Studio and FFmpeg caught an overload at 20 kHz that libebur128 missed. | Keep Studio's meter. Use the library for independent regression checks. |
| `lab/stretch` | Signalsmith met the requested duration in 12 trials. The default time-only setting preserved test chord peaks within 0.43 cents. A combined pitch and duration change missed by 21.93 cents. | Audition time-only renders against originals before adding an offline preview. |
| `lab/flac` | JUCE level 5 preserved every sample and saved 23% on the music fixture. Tags were missing. The Android decoder probe returned fewer samples than expected on two independent encodes. | Keep WAV as the master. Validate tags and the last seconds in the actual Android player. |
| `lab/tracktion` | Transport, routing and project recall remain coupled to the engine. | Keep the standalone prototype isolated. No migration planned for 0.6. |

### Rules for adopting a library

1. **Compare the same work.** Pin the candidate version and record the machine, driver, buffer size and fixture. Test the 35-second demo, a five-minute multitrack song and an eight-input take. Measure memory, dropouts, latency, save and reopen time, and render speed as applicable. Use blind, loudness-matched listening tests for changes to sound.
2. **Keep projects portable.** Define only the boundary under test. Use Kickfox-owned frame positions, channel layouts and parameter units. Keep vendor objects behind the adapter. If an algorithm changes the sound, preserve the old rendering path or a frozen render for existing projects. Recompute previews before approval.
3. **Make a separate adoption decision.** Record results, regressions, licensing, packaging cost, migration and rollback. Promote a candidate only for a demonstrated benefit with passing project, playback, export and approval tests. Otherwise retain the baseline and discard the experiment.
