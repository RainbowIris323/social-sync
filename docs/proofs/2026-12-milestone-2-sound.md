# Milestone 2 sound proof

The Milestone 2 gate asks whether a short can carry music under the voice in
the installed app on each platform. That means adding a music file to the
Music row, crediting it, setting the volumes, hearing the mix in the preview,
and exporting a 1080×1920 H.264/AAC MP4 whose sound carries the music and whose
description carries the credit. This page records the answer per platform.

| Platform | Status                                                                                    |
| -------- | ----------------------------------------------------------------------------------------- |
| Windows  | Proven by script with synthetic test media; hearing the preview is a hand check, not done |
| iOS      | Builds in CI; not yet run on a device                                                     |
| Android  | Builds in CI; not yet run on a device                                                     |

## Windows — proven by script with synthetic media (2026-12-14)

**Setup.** Windows 11 (build 10.0.26300), WebView2 158.0.4370.61. The release
build of the app (`npm run tauri build`, built from this branch) was started by
[`scripts/proof-m2.mjs`](../../scripts/proof-m2.mjs) with WebView2 remote
debugging on port 9333 and `SOCIAL_SYNC_AUTOMATION_PICKS` holding the base and
then the music, so "New short" took the base and the Music sheet's "Choose a
music file" took the music, without a dialog. The script shares its driver
with the Milestone 1 proof ([`scripts/lib/app-driver.mjs`](../../scripts/lib/app-driver.mjs)):
the same port, the same clean-up on Ctrl+C or SIGTERM, a time limit on every
wait, and the same way of copying the exported file out of the page. It drove
the interface by accessible name through Playwright, and checked the files with
`ffprobe` and `ffmpeg` after the app had stopped.

The command, with placeholder paths:

```text
node scripts/proof-m2.mjs --base <recording> --music tests/fixtures/music.mp3 --out <output folder>
```

`--tone` was left at its default, 440 Hz.

**Inputs.** Synthetic test media generated with FFmpeg, not real footage or a
real song. The script records only their names and sizes; the rest of this
table was read by hand with `ffprobe`.

| Flag      | File                                                         | What it is                                                                                                                        |
| --------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `--base`  | `short-5s.mp4`                                               | FFmpeg's moving colour-bar test pattern with a tone: H.264 High 1920×1080 30 fps, 5.067 s; AAC-LC mono 48 kHz; 3.6 MB             |
| `--music` | [`tests/fixtures/music.mp3`](../../tests/fixtures/music.mp3) | A 440 Hz sine at amplitude 0.25, 44.1 kHz mono MP3, 5.0 s, 20 KB ([`scripts/make-fixtures.mjs`](../../scripts/make-fixtures.mjs)) |

**The base is quiet at 440 Hz.** Its own tone is near 330 Hz. With the same
filter the script uses (`bandpass` at Q 10, then `volumedetect`), the script
read the base at −36.5 dB mean at 440 Hz and the music file at −15.5 dB.
Measured by hand with the same filter, the base reads −21.1 dB at 330 Hz: what
passes at 440 Hz is the edge of its 330 Hz tone, 15 dB down.

**What the script did**, in one launch of the app, with every check passing
(26 of 26). This run was made on the build with the final review's fixes.

1. Read the diagnostics log on the projects home: no entries.
2. "New short" with the base: the project is named `short-5s`, has one Video
   clip, and is 0:05.1 long.
3. Straight after the project opened, pressed Play: the readout moved from
   0:00.0 to 0:00.1 after about 0.2 s. After one second more, pressed Pause (it
   read 0:01.2). Went back to the projects and read the diagnostics log: still
   no entries, so the sound had started (a sound that fails to start records an
   entry). Opened the project again from the list.
4. Exported it before any music was added, and copied the file out
   (`no-music.mp4`).
5. Opened the Music sheet and pressed "Choose a music file". The sheet closed,
   the Music row appeared with one clip named
   `Music: music, 0:00.0 to 0:05.0`, selected. (A music clip is named after its
   credit, which starts as the file's name without its extension.)
6. Typed this credit into the Music panel's "Credit, added to your
   description", in the form NCS's "Copy credit" gives:

   ```text
   Song: Test Artist - Test Song [NCS Release]
   Music provided by NoCopyrightSounds
   Free Download/Stream: https://ncs.io/test
   ```

   When the field lost the focus, the clip was renamed
   `Music: Song: Test Artist - Test Song [NCS Release], 0:00.0 to 0:05.0`.

7. Opened the Volume sheet, set "Music" to 60 % with the keyboard, switched
   "Lower music while you talk" off, and pressed "Done". The sheet then read
   "Your voice" 100 %, "Overlay clips" 40 %, "Music" 60 %, the switch off.
8. Pressed Play with the music in the project: after 1 s the readout had moved
   from 0:00.0 to 0:01.0. Pressed Pause: it still read 0:01.0 one second later.
9. Exported again and copied the file out (`m2-windows.mp4`). The description
   was:

   ```text
   short-5s

   Music:
   Song: Test Artist - Test Song [NCS Release]
   Music provided by NoCopyrightSounds
   Free Download/Stream: https://ncs.io/test

   @nocopyrightsounds #ncs
   ```

   It carries the credit and the line `@nocopyrightsounds #ncs`.

10. Closed the sheet, went back to the projects (the project was listed) and
    read the diagnostics log again: still no entries. The web view logged no
    errors in the console.
11. The script recorded every request the web view made while it was attached:
    none went to ncs.io. The script never pressed "Open ncs.io" and made no
    network request of its own.

**The exported file.** Both exports took 1.6 s for the 5.1 s project, and each
is 4 044 189 bytes (the AAC encoder writes frames of a fixed size; checked by
hand, the two files' MD5 sums differ). The script reads the streams with
`ffprobe` in JSON; after the run, this command was run by hand on the recorded
export, `ffprobe -v error -show_entries stream=codec_name,profile,width,height,r_frame_rate,duration,sample_rate,channels -of compact <output folder>/m2-windows.mp4`:

```text
stream|codec_name=h264|profile=High|width=1080|height=1920|r_frame_rate=30/1|duration=5.066667
stream|codec_name=aac|profile=LC|sample_rate=48000|channels=2|r_frame_rate=0/0|duration=5.077333
```

| Expected                                          | Found                                              |
| ------------------------------------------------- | -------------------------------------------------- |
| `h264`, `1080x1920`                               | yes                                                |
| `aac`, `LC`, `48000`, 2 channels                  | yes                                                |
| Both lengths within 0.1 s of the project's 0:05.1 | 5.067 s and 5.077 s; the base's picture is 5.067 s |

The sound stream is 10.7 ms longer than the picture: less than one AAC frame
(1 024 samples, 21.3 ms), as in the Milestone 1 export. The script cannot tell
from `ffprobe` whether the mix itself is exactly as long as the Video row; the
export's browser test "mixes music under the clip, cut at the end of the video"
checks the sound's length to within one video frame.

**The music is in the export's sound.** Mean volume near 440 Hz
(`bandpass=f=440:width_type=q:width=10,volumedetect`):

| File                     | Reading  |
| ------------------------ | -------- |
| The base                 | −36.5 dB |
| The music file           | −15.5 dB |
| `no-music.mp4`           | −36.6 dB |
| `m2-windows.mp4`         | −20.9 dB |
| Rise with music          | 15.7 dB  |
| Rise the script requires | 10 dB    |

The music at 60 % should read about 4.4 dB under the file (20·log10 0.6),
−19.9 dB, before its 1.5 s fade-out lowers the mean; −20.9 dB fits. At the
default 18 % it would have read about 10 dB lower (both by arithmetic, not
measured). Measured by hand over the whole band, `volumedetect` gives −21.1 dB
mean for `no-music.mp4` and −18.0 dB for `m2-windows.mp4`.

**Screenshots** (for a person to look at; the script does not judge them):
the Music panel with the music clip selected, the Music sheet and the Volume
sheet, at 1280×800 and with the web view set to 390×844
(`music-panel-1280.png`, `music-sheet-1280.png`, `volume-sheet-1280.png`, and
the same at `390`). The web view took the phone size from the debugging
connection. At 390 px the Music panel is the "Selected clip" sheet, which
covers the timeline, so that picture does not show the Music row.

**What the run found.** The run recorded here passed every check at the first
attempt, and found no defect in the app. (Before the final review, a first
version of the script had stopped because it expected the music clip to be
named after the file with its extension; the app names it after the item's
credit, which starts as the file's name without its extension. That was a fault
in the script, which now checks that the name starts with `Music:`.)

**A large recording.** The same script, on the same build, was run once more
with a 2:30.1 recording (`recording-150s.mp4`: H.264 1920×1080, AAC mono
44.1 kHz, 145 MB) as the base, so that the first clip is slow to load. Play
straight after opening moved the readout after about 0.2 s and the diagnostics
log gained no entry; 25 of 26 checks passed. The one that failed is the tone
check: the 5 s of music is a thirtieth of the 150 s sound that `volumedetect`
averages, so the music export read −33.1 dB against −36.5 dB without music, a
rise of 3.4 dB. That is the check's averaging, not the app; both exports took
16.3 s and were 150.07 s of picture and 150.06 s of sound.

**The Milestone 1 proof still passes.** Its driving code moved, unchanged, into
`scripts/lib/app-driver.mjs`. After that move, and before the final review's
fixes, `scripts/proof-m1.mjs` was run once more with the inputs on the
[Milestone 1 page](2026-12-milestone-1-editor.md): 34 of 34 checks passed; the
export took 17.3 s for 2:35.1, and `ffprobe`, run by hand on its export, read
the same streams and lengths as in the Milestone 1 record. The driver has not
changed since, so it was not run again.

**What the script does not cover.**

- **No script can hear.** The script did not check that the preview is
  audible, that the voice and the music can both be heard, or that the volumes
  and the dip change what is heard. Play and Pause were checked by the readout
  only, and that the sound started by the diagnostics log. Hearing the preview
  is on the Windows hand checklist below.
- **The first clip was not slow enough.** On this computer the web view had
  the clip ready at Play even with the large recording: a build without the
  final review's fix for a sound held while it starts also passed the "Play
  straight after opening" check. So the case of a clip that cannot play on at
  Play was not reached in either run; the tests of `previewAudio.ts` and
  `previewPlayer.ts` cover it.
- Nothing was run on an iPhone or an Android phone.
- "Lower music while you talk" was switched off for the tone check, so the dip
  in the export was not measured. The fades, Split and Delete on the Music row,
  overlay sound, and music longer or shorter than the video are not part of
  this script.
- "Open ncs.io" was not pressed: it would open the system browser. The check
  that the app makes no request to ncs.io covers the web view's requests while
  the script was attached, not requests the native side could make.
- The inputs are tones, not speech and a song: whether the mix sounds right
  was not judged.
- The phone width was set on the web view's viewport, not by narrowing the
  window.
- Each run leaves its project in the app; the script deletes nothing.

**For the maintainer to do by hand on Windows — not done in this run.**

- In a project with a recording that has speech and a music file, press Play
  and hear the voice and the music together in the preview.
- In the Volume sheet, move "Your voice", "Overlay clips" (with an overlay that
  has sound) and "Music" in turn during playback, and hear each change.
- With "Lower music while you talk" on, hear the music dip while the person
  talks and rise in the pauses.

## iOS — not yet run

The iOS app builds in CI (the `social-sync-ios-unsigned` artifact of the
**Build** workflow). No one has run Milestone 2 on an iPhone yet. To run it,
install the `.ipa` as described in
[install-sidestore.md](../install-sidestore.md) and go through this checklist.

| iPhone check                                                                                                               | Result      |
| -------------------------------------------------------------------------------------------------------------------------- | ----------- |
| iPhone model and iOS version                                                                                               | not yet run |
| Choose an MP3 from Files with "Choose a music file": it lands on the Music row                                             | not yet run |
| Hear voice and music in the preview with the silent switch on, and with it off                                             | not yet run |
| Move each volume during playback: the change is heard within a second                                                      | not yet run |
| "Lower music while you talk": the dip is audible while the person talks                                                    | not yet run |
| Seek while the preview is playing: the sound follows within a second                                                       | not yet run |
| Press Play straight after opening a project: sound and picture start together                                              | not yet run |
| Seek far ahead, then Play: the sound starts                                                                                | not yet run |
| Lock the phone while the preview plays, unlock: Play works again                                                           | not yet run |
| Take a call or trigger Siri while the preview plays, come back: Play works again                                           | not yet run |
| If Play flips back to paused with the message about the video not starting, press Play again and say whether it then plays | not yet run |
| Add music, then trim the video shorter than the music: the export is as long as the video                                  | not yet run |
| Export, "Share" → "Save Video", and play it in Photos: voice and music are heard                                           | not yet run |
| The description shows the music credit (and `@nocopyrightsounds #ncs` for an NCS credit)                                   | not yet run |

## Android — builds only

The debug APK builds in CI. No one has run Milestone 2 on an Android phone. It
stays "not yet run on a device" until someone tests it on one.
