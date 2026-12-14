# 8. One mix for preview and export

Status: Accepted, 2026-12-14.

## Context

Milestone 2 gives a short three kinds of sound: the voice (the sound of the
clips on the Video row), the sound of video overlays, and music. Each has its
own volume, and the music can dip while the person talks. The exported file and
the live preview must sound the same, or the person cannot judge the mix before
exporting.

They run in different ways. The export reads each sound file with Mediabunny,
mixes it and hands the result to the AAC encoder, as fast as it can. The preview
runs in real time in a web view. In Milestone 1 the preview's sound was the
current clip's `<video>` element, and the export carried only the Video row's
sound.

Playing sound through the elements has three limits. An element's volume goes
from 0 to 1, and the app lets a volume go to 150 %. On iOS the web view does not
let a page set an element's volume. And dipping the music under speech needs the
voice's samples, which an element does not give.

## Decision

- **One mix plan.** `mixParts(project, audio)` (`src/project/mix.ts`) is pure. It
  lists the parts of sound that play and when: the Video row's clips, each
  video overlay whose "Sound" switch is on, and each music item, each cut to
  what its file can decode and to the timeline.
- **One mixer.** `createMixer` (`src/engine/mixer.ts`) decodes the parts with
  Mediabunny as 48 kHz stereo, applies each part's own fade, scales each group
  by its volume (0 to 150 %; the defaults are voice 100 %, overlay clips 40 %,
  music 18 %), ducks the music under the voice, and soft-clips the sum so it
  stays inside -1 to 1 (`src/engine/mixMath.ts`). Ducking measures the voice
  after its volume, over 10 ms windows, and takes the music down to half its
  level, quickly (0.15 s) and back up slowly (0.6 s). A timeline time `t` is
  frame `round(t × 48000)`, and the mix is exactly as long as the Video row.
- **The export writes the mixer's output** to the encoder
  (`src/engine/exportProject.ts`, `exportSound.ts`).
- **The preview plays the same mixer's output.** `createPreviewAudio`
  (`src/engine/previewAudio.ts`) keeps about 0.6 s of mixed sound decoded ahead
  and schedules it on the Web Audio API (`src/engine/audioOutput.ts`). Every
  `<video>` element in the preview is muted; the elements give the picture
  only. The preview's clock follows the sound's clock, and never moves back.
  Changing a volume or the ducking changes the mixer's settings from its next
  block; changing what is heard (a part moved, a sound switched on) rebuilds the
  mix from the time being heard, once nothing heard has changed for 0.15 s
  (`REBUILD_SETTLE_SECONDS`), so the mix plays on through a drag. The Volume
  sheet does not pause the preview and has its own Play and Pause button, so a
  change can be heard while it is made.
- **The picture waits for the sound to start.** Pressing Play starts the sound
  inside the tap, where a web view allows it. The playhead stays still until the
  sound has started, then the videos run. Once the sound has started, it is
  held while the current clip's video catches up (seeks or buffers), and runs
  on with it; a sound still starting is never held, because a web view such as
  Chromium leaves a start pending when it is stopped straight after it was
  asked to start. On an iPhone the page's audio session is set to `playback`,
  where the web view has one, so the silent switch does not mute the preview.
- **Sound that cannot start does not stop the picture.** If the device does not
  start the sound within a second, a decode fails, or no block is scheduled
  within 3 seconds (`START_TIMEOUT_SECONDS`), the preview records the error in
  the diagnostics list, shows it in a message in the editor, and plays without
  sound on its own clock. Pause works as usual and the next Play tries again.
- **A fallback for a web view without Web Audio or without `AudioDecoder`.**
  `useEditor.ts` makes the preview's sound only when the web view has an
  `AudioDecoder` and Web Audio. Without them there is no mixed preview, the
  elements are not muted, and the current Video-row clip's own sound is heard
  with the wall clock as before. This is the one place the preview does not use
  the mix.

## Consequences

- What the person hears in the preview is made by the code that makes the
  exported sound, so a change to the mix is made once, in `mix.ts`, `mixMath.ts`
  or `mixer.ts`. The preview and the export still differ in their clock and in
  how they read the files.
- **Play starts a little late.** The preview opens the sound files and decodes
  the first stretch before anything moves. A seek while playing does the same.
  On a phone this takes longer than on a computer.
- **A change is heard after a short delay.** Sound already scheduled keeps its
  old settings, so a volume moved during playback is heard within about 0.6 s,
  not at once.
- **The sound is decoded in JavaScript** while the preview plays, next to the
  videos' own decoding. Only the start waits for the sound. During playback the
  output's clock runs on whatever has been decoded, and the picture follows that
  clock; a block mixed too late plays at once from the frame that belongs to
  now, its late start skipped. A very slow device can therefore drop stretches of sound,
  but the picture does not wait for them.
- **The fallback path is a second way to play sound.** On a web view with no
  audio decoder only uncompressed (WAV) sound can be read by the app. The
  preview there plays the Video row's current clip with its own sound and none
  of the volumes, the music or the overlay sound. The export reads only the
  sound it can decode: a compressed track it cannot decode is left out, and
  music in MP3 or M4A is refused on import. So on such a device the preview and
  the export can differ.
- The mix can be checked by script: browser tests
  (`src/engine/mixer.browser.test.ts`) read the mixer's output directly, and the
  export's browser tests check the exported file's sound.
  Whether the preview is audible is a hand check, as the
  [Milestone 2 proof](../proofs/2026-12-milestone-2-sound.md) records.

## Alternatives rejected

- **Play the sound through the `<video>` elements and set each element's
  volume.** It cannot go above 100 %, cannot be set on iOS, cannot duck, and is
  a second implementation of the mix that would drift from the export's.
- **Route each element through Web Audio and mix there.** It would give
  volumes and ducking in the preview, but the export would still be mixed by
  other code, so the two could differ.
- **Render the whole mix before playing.** It would be exact, but a long short
  would make the person wait before the first play and after each edit.
