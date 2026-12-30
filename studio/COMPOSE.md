# Compose in Kickfox Studio

Open **Compose** on an empty project to start a part. A new part can start at zero or at the playhead. Select an instrument clip and reopen Compose to edit its source or choose **New part** for a separate track. When you apply an edit, other copies and saved versions keep their previous sound. Editing a trimmed clip shows its entire underlying pattern and preserves its trim where possible.

## Enter a part

- Choose Electric keys, Round bass, Glass pad or Studio kit. Play a row label to hear its sound. Arrow keys move between focused pitches. Filter, Attack and Vibrato shape pitched sounds. The kit uses Filter and Attack.
- Draw on the piano roll, drag a note to move it or pull its right edge to resize it. Use the numeric fields for exact values. A quarter note is 480 ticks. Start ticks are relative to the displayed bar. Right-click or press Delete to erase a selected note.
- To enter notes by keyboard, choose a time on the beat ruler, fill in pitch, start, length and velocity and press **+ Note**. Focus the grid and use arrow keys to move the note. Shift with left or right resizes it. Alt uses single ticks.
- Tap a drum step to toggle it. Shift-click places or toggles an accent. Ctrl-click selects an existing hit to change its velocity.
- **Copy bar** appends a variation. **Clear bar** removes notes that start in that bar. **Quantize** snaps all starts to the current grid. Undo and redo inside Compose affect this pattern. After applying, Studio undo restores the previous mix.

## Hear and arrange

Click the beat ruler to seek within a bar. Space plays or pauses while the grid has focus. Count-in plays one bar from the beginning. Count-in, click and loop affect preview only. The preview plays this part alone.

Click the automation graph to add a point. Drag a point to move it. Click a point to inspect it, enter a value and press **+** to set it or **−** to remove it. Set an initial point at tick zero to control the starting value. Volume runs from 0 to 127. Pan runs from 0 at the left through 64 at center to 127 at the right. Ramps interpolate between points.

Use **Add track** or **Apply pattern** before closing Compose to keep the part. Closing without applying discards pending edits. Studio stores the notes, instrument settings and automation with rendered 48 kHz stereo audio. Move, trim, duplicate, mix and export it like any other clip. Tempo belongs to each pattern. A new track initially takes the tempo of the first instrument in the arrangement.

## MIDI interchange

Use **Import MIDI** to choose one track and channel from a type 0 or 1 Standard MIDI File with beat-based timing. A single part loads automatically into an empty pattern. Multichannel arrangements require a separate import per part. Studio uses 4/4, the first tempo, notes, velocities and volume and pan controls. It maps common instrument families to its internal sounds and channel 10 to the kit. Tempo maps, sustain, expressive controllers and external sound banks are outside this import.

**Export MIDI** writes the current pattern as type 0 at 480 ticks per quarter note. It includes the tempo, program, note events and CC 7 and 10 points. Other players may interpret points as steps. Save a Studio project to retain synthesis controls, exact automation and audio.

Limits per part are 40–240 BPM, 64 bars, 2,048 notes, 2,048 points per automation lane and 900 cumulative note-seconds. MIDI input is limited to 2 MB.
