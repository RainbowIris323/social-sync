# Milestone 1 editor proof

The Milestone 1 gate asks whether the editor works end to end in the installed
app on each platform. That means making a short from local videos, editing it
(reframe, split, delete, undo, a second video, overlays with a credit, a
title), exporting a 1080×1920 H.264/AAC MP4 with its description, and finding
the project as it was left after the app is closed and opened again. This page
records the answer per platform.

| Platform | Status                                                                           |
| -------- | -------------------------------------------------------------------------------- |
| Windows  | Proven end to end by script with synthetic test media; hand checks pending       |
| iOS      | Builds in CI; not proven on real hardware for this milestone (checklist not run) |
| Android  | Builds in CI; not proven on real hardware                                        |

## Windows — proven by script with synthetic media (2026-12-14)

**Setup.** Windows 11 (build 10.0.26300), WebView2 158.0.4370.61. The release
build of the app (`npm run tauri build`) was started by
[`scripts/proof-m1.mjs`](../../scripts/proof-m1.mjs) with WebView2 remote
debugging on port 9333 and `SOCIAL_SYNC_AUTOMATION_PICKS` holding the three
input files, so each "choose a file" took the next one without a dialog (see
[building.md](../building.md#the-milestone-1-proof-script)). The script drove
the interface by accessible name through Playwright, stopped the app, started
it again and checked the project. The script did not turn off the app's
content security policy. From the moment it attached to the web view, the
console logged no errors or warnings in either launch: the script collects
both and fails on an error. The diagnostics log had no entries at the start
and the end of each launch. That log is held in memory for one launch, so the
script compares it at both ends of each launch instead of assuming it empty.

**Inputs.** Synthetic test media generated with FFmpeg, not real footage. All
three files show FFmpeg's moving colour-bar test pattern with a tone.

| Flag      | File                 | What it is                                                                                                                                                                                   |
| --------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--base`  | `recording-150s.mp4` | The first 150 s of the Milestone 0 synthetic 90 s test recording repeated end to end, so its picture restarts at 90 s. H.264 High 1920×1080 60 fps, 150.06 s; AAC-LC mono 44.1 kHz; 144.8 MB |
| `--base2` | `portrait-15s.mp4`   | The test pattern generated upright: H.264 High 1080×1920 30 fps, 15.0 s; AAC-LC mono 44.1 kHz; 11.2 MB                                                                                       |
| `--clip`  | `broll-20s.mp4`      | The test pattern: H.264 High 1920×1080 30 fps, 20.0 s; AAC-LC mono 48 kHz; 14.6 MB                                                                                                           |

**What the script did**, in order, with every check passing (34 of 34):

1. "New short" with the base: the project is named `recording-150s` and has one
   Video clip.
2. Reframe "Fit with blur", Apply; Reframe "Crop to fill", Apply (on Take 1).
3. Selected Take 1, moved the playhead to 0:10.0 and pressed Split, then moved it
   to 0:20.0 and pressed Split; selected Take 2 (0:10.0 to 0:20.0) and pressed
   Delete; Undo brought back three clips and Redo left two.
4. "Add video" with the second file: it became Take 3, at the end, selected.
   "Move earlier" made it Take 2 (from 0:10.0), and Reframe "Fit with blur",
   Apply, was applied to it.
5. At 0:02.0, Overlay: chose the clip, set the credit to `Proof Channel` and
   "Crop zoom" to 150, "Add to slot". The script tapped the overlay again to
   clear the selection, then opened Overlay again ("Add overlay"), chose the
   clip from "Recent on this device", and pressed "Add to slot": a row
   "Overlay 2" appeared. It selected the first overlay and pressed
   "Bring forward", which put it on the top row.
6. Text: "Title banner" with the words `Proof run`, Done.
7. At 0:03.0 the preview was not blank. The script cleared the selection and
   waited for the toast to go, so that nothing the page draws over the preview
   was counted. It then took a screenshot of the middle of the preview only:
   from 10 % to 90 % of its width and from 40 % to 85 % of its height, clear of
   the rounded corners, the overlay slot, the title and the toast's place. With
   each channel reduced to 16 levels, that part had 49 colours; the check needs
   at least 16, and a picture of one colour gives 1.
8. Pressed Export and waited for "Your short is ready". The player in the sheet
   loaded the result at 1080×1920 and 155.072 s, within 0.1 s of the project's
   2:35.1. The script read the description and copied the exported file out of
   the page (see "What the script does not cover").
9. Closed the sheet, waited for "Saved on this device", went back to the
   projects: the project was listed.
10. Stopped the app, started it again: the project was listed first (newest) of
    the 14 projects in the list, and reopened. It had three Video clips, two
    overlays on two rows with the credited one in front, one title, and no
    missing media. Every clip's name, place and length was the same as before
    the restart:

    ```text
    Video: Take 1, 0:00.0 to 0:10.0
    Video: Take 2, 0:10.0 to 0:25.0
    Video: Take 3, 0:25.0 to 2:35.1
    Overlay 2: Proof Channel clip, 0:02.0 to 0:07.0
    Overlay 1: broll-20s.mp4, 0:02.0 to 0:07.0
    Text: Title banner, 0:00.0 to 2:35.1
    ```

11. With the title selected, the Text sheet's "Words" box read `Proof run`;
    the script closed the sheet with Cancel.
12. With a Video clip selected, at an app width of 1280 px the "Selected clip"
    inspector showed and the transport's "Clip details" button did not. With the
    web view set to 390 px wide, the inspector was gone and the button
    "Clip details, Video: Take 1" showed: the phone layout.

**Timings** (from the script's `run.json`; every step not listed took under
1 s):

| Step                                                                                        | Time   |
| ------------------------------------------------------------------------------------------- | ------ |
| "New short" to the editor, with the 150 s base                                              | 0.5 s  |
| Overlay: choose the clip, credit, Crop zoom 150, Add to slot                                | 1.5 s  |
| Preview check at 3 s (includes waiting for the toast to go and 2 s for the preview to draw) | 5.5 s  |
| **Export**, from pressing Export to "Your short is ready"                                   | 18.4 s |
| Copying the file out of the page (test instrumentation, 1 MiB reads)                        | 10.3 s |
| Reopening the project from the list after the restart                                       | 0.1 s  |
| Whole script, both launches                                                                 | 42.5 s |

The export took 18.4 s for a project 2:35.1 long, about eight times faster
than real time. The file is 139 530 767 bytes (139.5 MB).

`ffprobe -v error -show_entries stream=codec_name,profile,width,height,r_frame_rate,duration,sample_rate,channels -of compact m1-windows.mp4`:

```text
stream|codec_name=h264|profile=High|width=1080|height=1920|r_frame_rate=30/1|duration=155.066667
stream|codec_name=aac|profile=LC|sample_rate=48000|channels=2|r_frame_rate=0/0|duration=155.072000
```

| Expected                                            | Found                                    |
| --------------------------------------------------- | ---------------------------------------- |
| `h264`, `1080x1920`, `30/1`                         | yes (4 652 frames)                       |
| `aac`, `48000`, 2 channels                          | yes                                      |
| Both durations within 0.1 s of the project's length | 155.067 s and 155.072 s against 155.06 s |

The project's length is 10 s + 15 s + 130.06 s = 155.06 s. The last clip runs
from 20 s to the end of the base, whose length `ffprobe` gives as
`duration=150.056576`. The editor shows the length as 2:35.1.

The sound is present in all three Video clips: FFmpeg's `volumedetect` gives a
mean of −21.1 dB over 0–10 s, 10–25 s and 25–155 s. Frames taken from the file
at 3 s, 15 s and 60 s show the overlay in the slot with its credit and the
`Proof run` title, the upright clip, and the 16:9 base cropped to fill.

The description, as `description.txt`:

```text
recording-150s

Clips used:
Proof Channel
```

**What the run found.** Two runs of this script failed at Export with
"Processing the video failed: Failed to construct 'VideoFrame': VideoFrames
can't be created from tainted sources." The blur's scratch canvases were
shared between the preview and the export. The preview draws cross-origin video
from the asset protocol into them, which taints them, and the export drew from
them when it blurred the "Fit with blur" clip, so its frame could no longer be
turned into a `VideoFrame`. This was fixed in `f8d63e9`, before the run
recorded here. Before those two runs, one run had failed because clicking
"Add video" at the end of the Video row had scrolled the timeline, leaving the
ruler position for 0:02.0 off screen. That was a fault in the script, which now
scrolls the timeline back before each seek. After the fix the script passed
every check. The script was then made stricter: a preview check that a blank
picture fails, the title's words, the result's length, and time limits on
every wait. It was run once more, and that run is the one recorded on this
page.

**What the script does not cover.**

- The playhead has no control with an accessible name. The ruler is a
  pointer-only scrubber hidden from assistive technology, so the script moves
  the playhead by pressing the ruler at a position, and checks the transport's
  time readout. This step is not driven by name, and it is a known
  accessibility gap: there is no way to move the playhead from the keyboard.
- The description is read from the text element inside the region named
  "Description", which has no role of its own, so that its line breaks are
  kept. This is the second step not driven by accessible name.
- "Save copy" and "Show in folder" open a native dialog and the file manager,
  which the script cannot drive. It copies the exported file out of the page
  instead. Before Export it wraps `URL.createObjectURL` to keep the Blob, because
  the content security policy blocks `fetch` of a `blob:` address, and puts the
  original back after the copy.
- No one played the result to judge picture and sound together; the frames
  and sound levels above were checked with FFmpeg. The inputs are synthetic,
  with a tone and no speech, so speech against lips could not be judged.
- The phone layout was checked by setting the web view's viewport to 390 px,
  not by narrowing the window.
- Drags (trimming, moving clips, dragging windows and overlays on the preview),
  the "Stacked" reframe, image overlays, free text, text styles and missing
  media are not part of this script. Missing media was tested on Windows by a
  similar script while that feature was built, not in this run.
- Each run leaves its project in the app; the script deletes nothing.

**For the maintainer to do by hand — not done in this run.**

- In the project the script made, press "Save copy", save, then "Show in
  folder", and play the saved file.
- Run the script again with a real 16:9 recording with speech, at least two
  minutes long, as `--base`, and a second real video of another size or
  orientation as `--base2`. Play the saved result and confirm speech stays in
  step with the lips to the end.
- Narrow the app's window below 900 px and confirm the phone layout appears.

## iOS — not yet run

The iOS app builds in CI (the `social-sync-ios-unsigned` artifact of the
**Build** workflow). No one has run Milestone 1 on an iPhone yet. To run it,
install the `.ipa` as described in
[install-sidestore.md](../install-sidestore.md), go through the checklist
below, and add screenshots of anything that differs from the
[mockup](../design/mockups/editor.html).

| iPhone check                                                                                                                                                                               | Result      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| iPhone model and iOS version                                                                                                                                                               | not yet run |
| New short from a video shot upright on the phone: copy progress shown; preview upright                                                                                                     | not yet run |
| New short from a 16:9 recording: Crop to fill, Fit with blur and Stacked each look right; dragging the windows works                                                                       | not yet run |
| Timeline: select, scrub, split, trim both ends, delete, undo, redo with a finger                                                                                                           | not yet run |
| Add a second video from the phone and move it earlier: the cut between the two files plays without a stall, with sound from both                                                           | not yet run |
| Split a clip and delete the middle part: the jump cut inside one file plays without a stall                                                                                                | not yet run |
| Overlay: add a video and a photo; set part, crop and credit; drag and resize on the preview                                                                                                | not yet run |
| Two, then four video overlays at the same moment: all play in the preview and in the export; a fifth is refused with the message; "Bring forward" / "Send backward" change which is on top | not yet run |
| Title and free text: add, restyle (Banner, Tape, Outline, Shadow), drag, resize                                                                                                            | not yet run |
| Play: picture and sound in step; overlays appear at the right time                                                                                                                         | not yet run |
| Export a project of at least 60 s: time taken; step and percentage if it stalled                                                                                                           | not yet run |
| Result plays in the sheet; "Share" → "Save Video"; plays with sound in Photos; lips in step at the end                                                                                     | not yet run |
| Description shows the credit; "Copy" pastes correctly in Notes                                                                                                                             | not yet run |
| Switch to another app for 10 s during an export: what the sheet shows on return                                                                                                            | not yet run |
| Close the app from the app switcher, reopen: the project is listed and opens as it was left                                                                                                | not yet run |
| "Developer: storage check" and "Developer: diagnostics" text                                                                                                                               | not yet run |
| Any picked video that was refused, and the message shown                                                                                                                                   | not yet run |

## Android — builds only

The debug APK builds in CI. No one has run Milestone 1 on an Android phone; an
emulator would not prove hardware encoding or the asset protocol's range
requests (see [ADR 0006](../adr/0006-media-and-project-storage.md)). It stays
"not proven on real hardware" until someone tests it on a device.

## Known limits

- **Export length.** A computer exports up to 15 minutes, a phone up to
  5 minutes; a longer short is refused with its length.
- **At most four overlays at once.** Phones can run only a few video decoders
  at the same time, so a fifth overlay at the same moment is refused.
- **Overlay sound is not mixed.** The export's sound comes from the Video row
  only; an overlay's own sound is left out.
- **Copied media on phones.** iOS and Android copy each imported video into the
  app's storage, so a project holds a second copy of its videos until the
  project is deleted or the media is swept.
- **Linked files on desktop.** On Windows a project links to the original
  files. Moving or renaming one shows "Missing file" until it is located again.
- **Saving and sharing.** "Save copy" and "Show in folder" exist on desktop
  only; "Share" appears only where the system can share files. On a phone whose
  web view cannot share files (this may include Android, which has not been run
  on hardware), the finished video cannot be taken out of the app yet: the sheet
  says so, and closing it discards the file.
- **No keyboard seeking.** The playhead can be moved only by pointer, on the
  ruler or an empty part of a row.
- **iPhone findings:** none yet; the checklist above has not been run.
