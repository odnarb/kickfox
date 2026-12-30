# Kickfox Studio

**Functional requirements and UX design brief** / Working draft 0.1 / Product discovery

## What should a musician be able to finish?

Imagine a musician with two takes of a song, a distracting jump at the join and a phone full of older mixes. By the end of a session they want to hear the right version in the right playlist, with their original recordings still safe.

> **First design decision** / Does Studio earn its place by helping someone finish a song, create one from silence, or simply get existing music onto a phone?

### Recommendation

Prototype **finishing an existing recording** first. We have seen the work it takes to turn stereo recordings into a listenable collection. We have less evidence about how this audience writes music. Give composition a fair test before choosing the first release.

### First assignment for the designer

1. Watch a creator work through a recent song. Identify where time, confidence or creative control was lost.
2. Sketch the two journeys on page 2 at equal fidelity. Include the simpler player-only alternative in the discussion.
3. Return with a recommendation, the evidence against it and the smallest interactive test that could change it. Defer polished screens until that review.

### How to use this brief

| Pages | Decision |
| --- | --- |
| 2-4 | Choose the user problem and check the assumptions. |
| 5-7 | Test the proposed finishing workflow and its acceptance criteria. |
| 8 | Explore a complete composition workflow and decide what can wait. |
| 9-11 | Plan screens, interaction details and design deliverables. |
| 12 | Run usability tests and decide whether to proceed. |

Kickfox Studio is a working name for a desktop companion. Kickfox 1.0 remains the listener. The Studio features, design targets and technology choices below are proposals.

---

## Start with the last song

**Discovery** / Talk to creators before showing the product idea.

### What we know

In one project, a creator finished a batch of stereo instrumentals. The work involved assembling passages, finding harsh notes and long silences, adjusting levels, naming revisions, rendering files and adding them to an existing Android playlist. Those steps required several tools and manual checks.

That example establishes a workflow. It tells us little about market demand, willingness to change tools or how often people need a full production studio.

### Who to observe

**Primary candidate** / An independent creator finishing songs at a computer and checking them on headphones and a phone. Include someone new to audio software and someone who already uses a multitrack editor.

**Comparison group** / A beat maker who starts from silence and a listener who only wants to move a collection. Their problems could require very different products.

### Compare three routes

| Route | Show the same end goal in each story | Evidence that favors it |
| --- | --- | --- |
| A / Finish | Bring in two takes. Repair a seam. Compare versions. Hear the chosen file on a phone. | Repeated rework, uncertain sound or confusion over which mix is current. |
| B / Compose | Start empty. Make a beat and a bass part. Vary the loop. Export a short arrangement and listen on a phone. | The barrier comes before any recording exists. Existing editors already handle finishing. |
| C / Deliver | Keep the current editor. Export files. Add several songs to a saved Kickfox playlist. | Most time is lost after export. A player import improvement may be enough. |

### Interview prompts

- Show the last track you shared or took outside the studio. When did you decide it was ready?
- Which files did you start with? Show where you changed something and how you went back.
- What went wrong on the last revision? How did you know which copy was playing?
- Which part would you still do in your current tools? What would you be unwilling to lose?

**Decision** / Compare the same task in the current tools. Choose one route, narrow it or stop if the existing workflow already works well.

---

## Assumptions to challenge

**Decision log** / All entries are open. Record observed behavior, a decision owner and a date against each before treating it as settled. Use the worksheet in the handoff kit.

| ID | Working assumption | Check and consequence |
| --- | --- | --- |
| A1 | Finishing is the recurring problem. | Product watches recent sessions. If creation or transfer dominates, switch to B or C before visual design. |
| A2 | One Windows creator works locally with mouse and keyboard. Android is the listening destination. | Design samples actual devices, working resolutions and audio routes. Reconsider platforms and touch if the work starts on a phone. |
| A3 | Most inputs are stereo mixes. Some users supply separate instrument files, called stems. | Ask to see actual input folders. If isolated parts are essential, prioritize stem alignment and a deeper mixer. |
| A4 | A user wants several songs in one project and separate exports. | Observe a single and a batch. If users work one song at a time, simplify the project and defer batch management. |
| A5 | Suggestions are welcome when a person can audition, change or reject them. | Compare a manual repair and a proposed correction. If automation reduces trust, start with markers and measurements only. |
| A6 | Copying audio into a self-contained project is worth the disk cost. | Engineering estimates size before import. Test a removable drive and a nearly full disk. Explore linked media only if needed. |
| A7 | Guided export and manual phone import provide enough value. | Run the handoff with a real phone. If repeated transfers dominate, prioritize a receiving flow in the player. |
| A8 | A simple instrument and pattern grid would let creators finish an idea. | Test B with a musician and a beginner. If their first move is recording a live part, explore input and monitoring instead. |
| A9 | Local use without an account is viable. | Product checks collaboration, privacy and paid-service needs. Cost, distribution and licensing remain undecided. |

> **Decide before engineering** / Choose the first user, starting material, route and definition of delivery. Decide whether this belongs in Studio or the player. Leave the audio engine, framework and workspace layout open.

---

## Keep songs, clips and versions distinct

**Product model** / Route A is the working example. Designers may change the structure while preserving these distinctions.

### The journey

**Collect** / Choose files and decide which belong together. **Edit** / Hear and repair a specific moment. **Compare** / Keep a version. **Deliver** / Export the chosen songs in order. **Check** / Listen on the destination and return to the same point if something is wrong.

| Object | Meaning in the interface | Rule that prevents mistakes |
| --- | --- | --- |
| Project | Local workspace with media copies, songs, order and output history. | Closing or removing a project leaves external originals and prior exports intact. |
| Song | One intended piece of music, with its own timeline. | Reordering songs changes the listening order. It never joins their audio. |
| Track and clip | A track is a lane with level and mute controls. A clip is a playable part of a source on that lane. | Two sequential clips form a passage. Two overlapping tracks can play together. |
| Version | A named snapshot of one song's edits, mix and processing. | Auditioning a prior version leaves the working edit intact. Make a copy to resume from it. |
| Export | A file rendered from a specific version and format. | A later edit makes the old output visibly out of date. It remains playable. |
| Playlist | An ordered list of references in the listening app. | The playlist contains no audio. Editing it leaves the current queue alone. |

### Illustrative test project

Make **Signal Test** from two stereo clips. Place A at 0:00 and B at 0:17. Each lasts 18 seconds. A one-second overlap gives a 35-second song. Keep **Daybreak** as a second song. Exporting both should produce two titles, even if each song contains many clips.

> **Design question** / If I press Delete, Play or Export right now, which object will change? Keep that answer visible when switching between a batch, a song and a selected passage.

---

## Get from files to a clean edit

**Route A requirements** / The proposed first pilot covers F01-F08, F12 and F16-F21. Test one stereo song through phone playback first. Expand to mixing and collection review only if needed.

| ID | Required behavior | Acceptance example |
| --- | --- | --- |
| F01 | Create, name, save, close and reopen a local project. Show location, storage estimate and write failures. | Reopen offline. Song order, edits and selected version return, paused. A read-only destination offers Save a copy. |
| F02 | Pick or drop WAV and MP3 files. Before copying, audition and group them as separate songs or sequential clips. | Bring in A, B and Daybreak. The user sees two songs and can revise the grouping before confirming. |
| F03 | Report duplicates, corrupt files and insufficient space per item. Keep good items and external originals safe. | A renamed identical file is flagged. A different mix with the same title can be kept. Retry only failed items. |
| F04 | Provide play, pause, seek, time entry, zoom, scroll, a loop range and an output selector. Show which song or range will play. | Enter 0:17, loop the seam, zoom around it and resume from the same time after pausing. |
| F05 | Select, split, trim, move, duplicate and remove clips. Support fine adjustment and optional snapping. | Trim a clip, then reveal the hidden audio again. Moving a clip in time preserves its length. |
| F06 | Control fades and overlap with handles and numeric values. Expose gaps and provide a direct way to audition either side. | A and B overlap by 1.00 s. Apply a crossfade, listen across it and confirm the result still ends at 0:35. |
| F07 | Undo and redo musical edits. Save named versions. Autosave a recoverable working copy independently of exports. | Undo a split. After a forced restart, choose the recovered draft or last save. Both named versions remain available. |
| F08 | Handle missing media and lost output devices without erasing work or unexpectedly playing aloud. | A missing file keeps its place. Relink with preview. Unplugging headphones pauses playback until the user selects an output and resumes. |

**Review point** / A single stereo file offers whole-mix controls. Independent drum and piano faders require separate sources. For the initial pilot, show a single lane and sequential clips. Add aligned tracks with F09.

---

## Hear what a change actually did

**Route A requirements** / Test F12 in the first pilot. F09-F11 and F13-F15 are proposed follow-ups. Preserve musical intent, especially quiet passages.

| ID | Required behavior | Acceptance example |
| --- | --- | --- |
| F09 | Import aligned tracks with gain, pan, mute, solo and meters. Provide clip gain and a master output meter. | With two independent files, solo one and hear only it. Clear solo to restore the mix. Show why a muted lane is silent. |
| F10 | Offer reversible equalization, compression and peak limiting. Show processing order, bypass, reset and editable settings. | Reduce a harsh band, bypass EQ alone, then undo the adjustment. Other settings and timing survive. |
| F11 | Mark a passage for a local level or EQ adjustment with smooth boundaries. | Soften one sharp phrase. Audition before, during and after the selection. Unselected audio outside the ramps sounds unchanged. |
| F12 | Compare the working mix with a named snapshot at the same playhead and optionally matched listening level. | Switch A/B mid-loop without restarting. The level correction is monitor-only. Turning it on leaves export settings unchanged. |
| F13 | Show measured loudness, true peak and unusually quiet regions with locations and plain-language interpretation. | Jump to a flagged ending. The user can keep an intentional rest, shorten the tail or mark it reviewed. An unavailable measurement reads as pending. |
| F14 | Review an ordered collection, choose the version of each song and audition transitions between songs. | Reorder two songs. A quiet piano piece can stay gentler than a dance track. Neither file is silently normalized or concatenated. |
| F15 | Leave a timestamped note, revisit it and mark the issue resolved. Flag changed versions for review. | A note about a hard cut returns to the right version and moment. A newer edit does not inherit a false approval. |

### Principles for assisted work

**Measure first.** A true peak is an estimate of the signal peak between samples. Integrated loudness describes perceived level over a passage or song. Show units, scope and measurement status. Avoid a universal quality score.

**Suggest second.** Automatic repair is a later experiment. Show what would change, where and why. Offer preview, adjust, apply and dismiss. Auditioning alone must never commit an edit.

---

## Deliver the right version

**Route A requirements** / The desktop can prove what it wrote. Kickfox 1.0 has no receiver that reports library or listening status back to Studio.

| ID | Required behavior | Acceptance example |
| --- | --- | --- |
| F16 | Choose the song set, version, order, output folder and format. Offer a WAV master and a tagged MP3 listening copy. | Two songs in both formats yield four audio files. The preview shows titles, artist, format, destination and estimated size. |
| F17 | Check name collisions and invalid paths before writing. Default to a new name. Keep filename and tags consistent. | A second mix becomes Artist - Signal Test (v2).mp3 with a matching title tag. The previous file remains intact. |
| F18 | Render from a fixed snapshot. Show per-file progress, cancel and retry. Verify readable outputs, durations and metadata. | With one failure in 21 songs, retain 20 successful files and retry just one. Cancel leaves no partial file reported as ready. |
| F19 | Offer a local folder with MP3s, an ordered track list and optional compatible playlist JSON. Keep project internals out. | Reopen the folder offline. The package includes only chosen masters and selected metadata. Opening the folder needs no account. |
| F20 | Give separate guidance for a new playlist and adding to an existing playlist. Keep the chosen destination and revision visible. | The designer can walk through either path below. Disconnected or wrong phone leaves the export available for later. |
| F21 | Let the creator confirm a phone listening check or return to the edit to revise it. | A copied file remains marked awaiting review until a person confirms. A re-export starts a new check. |

### Android 1.0 today

1. **Both paths** / Copy the MP3s by a user-chosen method. In Kickfox use Library > Import. Identical audio files are skipped when all bytes match. A changed render may appear alongside an older one.
2. **New playlist** / Import audio first, then use Settings > Restore backup with the JSON. Matching uses an ID or a unique title and artist. Resolve ambiguous or missing matches before retrying.
3. **Existing playlist** / Open it, choose Edit playlist, add the versions in order and save. Restoring changed contents under the same name can create a numbered copy. Check the saved count and play the intended version.

**Future integration** / Direct send and append would require selection of a trusted device, receiving software, permission, conflict review and confirmation from the phone. Keep this concept separate from today's flow.

---

## Give creation a fair test

**Route B alternative** / A creator with no files needs an instrument within reach. Storyboard this at the same fidelity as route A. These are conditional requirements if writing music wins.

| ID | Minimum behavior to test | Prototype evidence |
| --- | --- | --- |
| C01 | Start with tempo, bars, count-in, metronome and looping. | The user hears a pulse and changes tempo without losing the pattern. |
| C02 | Choose a compact drum kit. Place, clear, accent and audition steps. Duplicate a pattern and vary it. | Make a four-bar beat and a second ending. Editing the variation leaves the first pattern intact. |
| C03 | Choose a bass or keys sound, audition it and enter notes in a piano roll. Edit pitch, length, timing and velocity. | Build a bass part with mouse or keyboard. Undo quantization and hear the old timing. No external controller is required. |
| C04 | Expose a small set of sound controls with an audible preview and reset. | Shape a bass tone with filter, envelope and modulation depth. Recover the starting sound without deleting the notes. |
| C05 | Arrange patterns on separate lanes, mute and balance parts, then render the result. | Turn four bars into an intro, main section and ending. Reopen with instruments and notes intact. Use the export path on page 7. |

### Later bets and their triggers

- **Recording** / If the first action is plugging in an instrument, replace the grid test with input selection, permission, meter, monitoring, count-in, record, retake and recovery.
- **Deeper mixing** / Repeated manual rides or complex routing justify automation lanes, effect sends, sidechain controls and plug-in support. Specify recall and missing plug-in behavior first.
- **Generation** / If finding a starting idea is the barrier, explore an AI brief, length, source permissions, provider and cost disclosure, cancel, take comparison and explicit insertion. Ask before uploading audio. Keep local editing usable offline.
- **Delivery** / If file handling dominates, test a player-side batch append with preview, skipped duplicates, order, retry and undo before building a desktop editor.

> **Avoid a premature bundle** / A recording studio, instrument library, generative service and device sync each add a separate failure surface. Only the chosen route gets detailed design in the first round.

---

## What the designer should draw

**UX inventory** / These are scenarios and states. Combine them into as few workspaces as needed. If A wins, prototype U2, U3, U5, U7 and U8 with one song first.

| View | Required design and states | Trace |
| --- | --- | --- |
| U1 / Projects | First open, recent project, save location, autosave status, recovery comparison, unavailable disk and relink. | F01, F07-F08 |
| U2 / Bring in audio | Drop zone and file picker, waveform preview, grouping and order, duplicates, missing files, progress and partial success. | F02-F03 |
| U3 / Song editor | Track headers, overview, ruler, playhead, range, clips and transport. Show a zoomed seam, overlap handles, numeric edits, selection scope, undo and lost audio output. | F04-F08 |
| U4 / Mixer | One stereo mix and several independent tracks. Include meters, gain, pan, solo, mute, bypass, reset, overload and a local correction. | F09-F11 |
| U5 / Compare | Time-aligned A/B, version name, matched monitoring, analysis in progress, quiet-tail marker, dismiss, note and return. | F07, F12-F15 |
| U6 / Collection | One song, 21 songs, long titles, order changes, selected revision, transition audition, incomplete review and stale exports. | F14-F16 |
| U7 / Export | Selection summary, format and tags, conflict resolution, running, cancel, partial failure, retry, verification and reveal folder. | F16-F19 |
| U8 / Phone check | Desktop instructions alongside the current Android steps. Show fresh import, existing playlist, duplicate, missing match, offline phone and revision requested. | F19-F21 |
| U9 / Preferences | Output device and test, accessible controls, default paths, meter settings and project recovery. Include unplugged device and unwritable folder. | F01, F04, F08, F13, F16 |
| U10 / Creation study | One storyboard covering kit, grid, instrument, note editor, pattern variation, arrangement and export. Include a wrong note and undo. | C01-C05 |

**Design boundary** / Use the current phone UI as a reference. Put hypothetical receiver screens in a separate concept flow. Each failure state needs a reason, retained work and an actionable next step.

---

## Prototype the seam

**Interaction study** / Use real audio for this exercise. A static waveform cannot show whether a repair sounds right.

### Annotate a single edit

Use the two Signal Test clips. A spans 0:00-0:18. B spans 0:17-0:35. The one-second shared region is the edit. Start playback just before it and loop through both sides. The user should always be able to identify the range, the object receiving the edit and what Play will do.

| Action | Pointer behavior | Keyboard and accessible equivalent |
| --- | --- | --- |
| Inspect | Click the ruler to seek. Drag the ruler to set a range. Zoom around the pointer or selection. | Focus the time field to seek. Enter start and end values. Offer labeled zoom controls and a fit command. |
| Select and move | Select the clip body. Drag to move it with a time preview. Distinguish a snapped move from a free one. | List clips by lane and time. Move by a displayed increment or enter an exact start. Announce lane and position. |
| Trim and blend | Edge handles adjust source bounds. Drag a fade handle to blend the overlap. Keep hit areas distinct at low zoom. | Edit clip in, out, fade and overlap values. Check bounds and offer an undoable reset. |
| Listen | Keep transport visible. Distinguish playhead, loop and edit selection. Label which version is audible. | Space plays or pauses. L toggles loop. Text fields keep typed keys. Escape cancels a drag or closes the top layer. |
| Recover | Show the affected object in Undo. Provide clear cancel and restore actions. | Ctrl+Z undoes. Ctrl+Shift+Z redoes. Return focus to the originating control when a dialog closes. |

### What to test in sound

Use the two level-matched files in the kit's Practice/Compare folder. Start at 0:14, play through 0:21 and let the participant repeat either version. Alternate which plays first. If the prototype cannot play aligned audio, let the facilitator switch files and label simulated controls. Confirm timing later in an engineering prototype.

---

## The design package

**Deliverables** / Give product and engineering an editable source, links to runnable prototypes, decision notes and a short list of unresolved risks.

### Work in three reviews

| Review | What to bring | Exit decision |
| --- | --- | --- |
| 1 / Problem | Current workflow map with real pain points and baseline timings. Two four-frame storyboards A and B. One sketch of C. Annotate assumptions and one reason each concept might fail. | Product chooses a primary user, starting material, one route and a measurable outcome, or asks for more evidence. |
| 2 / Behavior | Task flow, information architecture and grayscale interactive prototype of the selected route. Include one success, one mistake, recovery and a keyboard path. Test with audio. | Design and engineering agree on editing scope, feasibility, failure recovery and any features to defer. |
| 3 / Handoff | High-fidelity core frames, reusable components and variants, token sheet, shortcut map, copy, motion and accessibility annotations. Include test recordings or findings with permission. | Every in-scope requirement maps to a frame, interaction, test and named owner. Open questions have a disposition. |

### Visual direction

Carry over the headphone fox, Manrope headings, midnight navy #0C1733, coral #FF7443, paper #FCFCFF and mist #B6C3DC. Reserve the brightest accent for the main action or current point of attention. Use tabular time values. Let waveforms occupy the working area. Treat the brand as a starting point for contrast and legibility tests.

### Layout and accessibility

- Show 1440 x 900 and 1280 x 720 desktop layouts, a wide 1920 x 1080 variant and a narrow or scaled window. Define panel collapse order. Keep transport, selection and access to details available.
- Specify visible focus, names and values for all controls, a logical tab order, alternatives to dragging, text equivalents for waveforms and non-color cues for clipping, mute and selection. Check high contrast, enlarged text and reduced motion.
- Include enabled, disabled with reason, hover, focused, pressed, selected, busy and error variants where applicable. Use readable labels for unfamiliar audio terms and avoid continuously announcing moving meters.

**Suggested file organization** / Start here, research, flows, working screens, components, prototype, findings and decisions. Link frame names to the U and F or C identifiers. Use the designer's preferred tool.

---

## Decide with a listening test

**Evaluation plan** / These are proposed targets. No user study or product performance test has been run.

Recruit five initial participants spanning occasional creators and practiced editors. Include keyboard-only use. Start with a recent task in their own workflow, alternate the order of A and B, and ask them to think aloud. Test the chosen path again after revision.

| Test | Task given to the participant | Observe or verify |
| --- | --- | --- |
| T1 / Group | “These two files form one piece. Daybreak is a separate song. Set up the project.” | Two songs, correct order, intact originals. Record time to first sound and grouping errors. |
| T2 / Repair | “The join at 0:17 needs work. Try a change, hear both versions, then keep the one you prefer.” | Correct scope, repeatable comparison and undo. Ask what will be exported. Result lasts 0:35 for a one-second overlap. |
| T3 / Recover | “A project closed unexpectedly and one file moved. Get back to the version you trusted.” | Find the saved or recovered edit. Relink without changing another song. No silent substitution. |
| T4 / Deliver | “Make a phone copy and a master. One render fails. Fix it without replacing the prior mix.” | Correct versions, no false completion. In a simulated batch of 21, retry the single failure. |
| T5 / Listen | “Put the new mix after the six songs already on this phone. Keep the old version.” | Saved playlist grows to seven, in order. Listener identifies the intended revision and their previous queue stays intact. |
| T6 / Compose | “Make a beat and bass part. Give the last four bars a different ending and keep the first idea.” | For B, test independent variation, undo, replay and export. Ask which step required another tool. |

### When to advance

Aim for four of five participants to complete the chosen core journey unprompted. Stop and revise for any loss of work, unintended overwrite, wrong-device delivery or misleading success. Compare time and errors with the baseline. Treat five sessions as qualitative evidence. Assign each failure an owner and retest it.

### Technical checks before committing

Engineering should test responsive scrubbing on a five-minute stereo file, playback during edits, relinking, repeatable rendering, cancellation, a 21-song export and Android import on real hardware. Record device, buffer, latency, dropouts and storage use. Set performance budgets from the results. Choose an engine and distribution model after those checks.

**Reference material** / Player behavior comes from Kickfox 1.0 at 2320f06. See [product scope](PRODUCT.md), [brand assets](DESIGN.md), [Android notes](ANDROID.md), [file naming](../src/filenames.ts), [duplicate detection](../src/importSelection.ts) and [playlist restore](../src/backup.ts).
