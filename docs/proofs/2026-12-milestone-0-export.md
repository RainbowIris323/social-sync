# Milestone 0 export proof

The Milestone 0 gate asks one question: can a single canvas compositor plus the
device's own encoders (WebCodecs, through Mediabunny) produce a 1080×1920
H.264/AAC MP4 inside the app on every platform? This page records the answer
per platform.

| Platform | Status                                                  |
| -------- | ------------------------------------------------------- |
| Windows  | Proven with synthetic media; real-recording run pending |
| iOS      | 5 s export proven on iOS 18.7; 60 s sync run pending    |
| Android  | Builds in CI; not proven on real hardware               |

## Windows — proven with synthetic media (2026-12-13)

**Setup.** Windows 11, WebView2 (its user agent reports Edge 158). The release build of the app
(`npm run tauri build`) was started with WebView2 remote debugging enabled and
driven through the proof screen by a script: choose the three files, choose the
clip length, press Export, read the result panel. The exported file was then
copied out of the app and inspected with `ffprobe`. The app's content security
policy was active throughout, and the webview console stayed empty in every run.

**Inputs.** Synthetic test media generated with FFmpeg, not real footage:
a 90-second 1920×1080 60 fps H.264 recording (86 MB), a 1280×720 PNG, and a
75-second MP3.

| Run                                    | Export time  | Output size | Audio encoder |
| -------------------------------------- | ------------ | ----------- | ------------- |
| 5 s                                    | 1.2 s        | 3.9 MB      | native        |
| 60 s                                   | 7.5 s        | 51.1 MB     | native        |
| 5 s, `AudioEncoder` removed beforehand | 1.5 s (wall) | 3.9 MB      | add-on        |
| 60 s, recording as Video and Audio     | 7.4 s        | 51.1 MB     | native        |

The third run deletes the browser's `AudioEncoder` before exporting, which
forces the bundled AAC encoder (a WebAssembly worker). That is the encoding
path of a device without a native AAC encoder. It is not the whole picture for
iOS 17 and 18: as far as is known, WebKit added `AudioEncoder` and
`AudioDecoder` together in iOS 26, so those versions also have no audio
decoder, and this run still had one. Without an audio decoder only
uncompressed WAV audio can be read. The export tests cover that case (see
below), and [ADR 0002](../adr/0002-webcodecs-mediabunny-rendering.md) records
the open decision it raises.

`ffprobe` on the 5-second output:

```text
stream|codec_name=h264|profile=High|width=1080|height=1920|r_frame_rate=30/1|duration=5.000000
stream|codec_name=aac|profile=LC|sample_rate=48000|channels=2|duration=5.013333
```

`ffprobe` on the 60-second output:

```text
stream|codec_name=h264|profile=High|width=1080|height=1920|r_frame_rate=30/1|duration=60.000000|nb_frames=1800
stream|codec_name=aac|profile=LC|sample_rate=48000|channels=2|duration=60.010667|nb_frames=2813
```

A frame extracted at 45 s shows the image inside the "above head" slot and the
16:9 recording centre-cropped to fill the vertical frame.

**Automated check.** `npm run test:export` runs 13 tests in headless Edge, all
passing: nine real exports (the standard clip, rotated video, short audio,
streamed inputs, a video file as the audio, an audio file with no audio track,
cover-crop and image-slot pixel checks, the add-on encoder, and the add-on
encoder with no audio decoder and WAV audio), two refused exports (no WebCodecs;
compressed audio with no audio decoder) and two probes of fixture files.

**Not covered.** The "Save copy" button opens a native save dialog that the
script cannot drive, so saving through the dialog has not been exercised. Real
camera or screen-capture footage (variable frame rate, HDR, HEVC) has not been
tried on Windows, and audio/video sync has not been checked, because the
synthetic video and the MP3 were unrelated.

**Still to do on Windows.**

- One 60 s export with a real, long 16:9 recording as both Video and Audio,
  recording the export time, `ffprobe` output and whether speech stays in sync
  with the lips to the end.
- Press "Save copy" once and check that the saved file plays.

## iOS — 5 s export proven (2026-12-13)

The maintainer installed the unsigned `.ipa` through SideStore and ran the 5 s
export on an iPhone. Values are read from screenshots of the proof screen.

| Item                          | 5 s run                                       |
| ----------------------------- | --------------------------------------------- |
| iOS version (from user agent) | iPhone OS 18_7; model not recorded            |
| H.264 encode, AAC encode      | yes, yes                                      |
| AudioEncoder, AudioDecoder    | present, present                              |
| H.264 codec string            | avc1.640028                                   |
| Inputs                        | a `.mov` video, a `.jpeg` image, `.mp4` audio |
| Result                        | 1080×1920, avc1.640028, mp4a.40.2, 5.0 s      |
| Audio encoder                 | native                                        |
| Size, export time             | 3.6 MB, 2.6 s                                 |
| Plays in the app              | yes                                           |
| Share / save to Photos        | button shown; the iOS share sheet opened      |
| Errors or stall               | none reported                                 |

Two things this run settles:

- The High-profile H.264 encode does not stall in the iOS 18.7 web view.
- iOS 18.7 has both `AudioEncoder` and `AudioDecoder`, so the earlier belief
  that every iOS version before 26 lacks them is wrong for 18.7. Older versions
  remain unknown (see [ADR 0002](../adr/0002-webcodecs-mediabunny-rendering.md)).

A copy of the clip shared onward from the phone was inspected with `ffprobe`:
H.264, AAC, 5.0 s, 150 frames. That copy was 720×1280 Baseline in a `.mov`,
meaning the app it was shared through re-encoded it, so it confirms a playable
clip with sound but is not the original export.

**Still to do on iOS.** The 60 s run with the same talking clip as Video and
Audio (the sync check), and saving the original file to Photos to confirm it
plays there.

### How to run it

To run the proof, install the app as described in
[install-sidestore.md](../install-sidestore.md) and open
**Developer: export proof**. Before exporting, write down everything under
"This device": H.264 and AAC encode, whether `AudioEncoder` and `AudioDecoder`
are present, the H.264 codec string, and the user agent (it names the iOS
version).

1. **5 s run.** Choose a video, a photo and an audio file from the phone,
   choose 5 s and press Export.
2. **60 s run (sync check).** Choose a talking clip at least 60 s long as the
   **Video** and the same clip again as the **Audio**, a photo as the Image,
   choose 60 s and press Export. Because the sound comes from the same
   recording, lips and speech must stay together to the end of the result.

While exporting, the screen shows the stage beside the percentage. If it stops
moving, a notice appears after 20 s ("No progress for 20 s"); wait a minute
more, then record the stage and percentage it stopped at. Any error, including
errors from outside the export, appears in the red box. Write down or screenshot
any red text before tapping Share or Save copy: those buttons clear the box.

If the audio is refused with "This device can only read uncompressed WAV
audio", record that (it answers the open question in ADR 0002), then repeat
the run with a WAV file as the Audio so that the video path is still tested.

After each export, tap **Share / save to Photos** and choose "Save Video", then
play the clip in the Photos app; this is the check that it plays in the phone's
gallery, and the saved file can later be sent to a computer for `ffprobe`. If
the button does not appear, the web view cannot share files, and the in-app
player on the result is the check.

Record:

| Item                                                     | 5 s | 60 s |
| -------------------------------------------------------- | --- | ---- |
| iPhone model and iOS version                             |     |      |
| "This device" lines (encode, AudioEncoder, AudioDecoder) |     |      |
| H.264 codec string                                       |     |      |
| Resolution, video codec, audio codec, duration           |     |      |
| Audio encoder (native or addon)                          |     |      |
| Export time                                              |     |      |
| Plays with sound in Photos (or in the app)               |     |      |
| Lips and speech in sync to the end (60 s run)            |     |      |
| Stage and percentage if it stalled                       |     |      |
| Any error text shown                                     |     |      |

If the export fails or stalls, the decision named in the design applies: choose
a native fallback for iOS (hardware encoders only, no GPL components) before
Milestone 1 is planned.

## Android — builds only

The debug APK builds in CI with the expected package name and all four CPU
types. No one has run it on a phone; an emulator would not prove hardware
encoding. It stays "not proven on real hardware" until someone tests it on a
device and adds the same table as above.
