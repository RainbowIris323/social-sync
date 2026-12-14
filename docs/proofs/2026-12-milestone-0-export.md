# Milestone 0 export proof

The Milestone 0 gate asks one question: can a single canvas compositor plus the
device's own encoders (WebCodecs, through Mediabunny) produce a 1080×1920
H.264/AAC MP4 inside the app on every platform? This page records the answer
per platform.

| Platform | Status                                    |
| -------- | ----------------------------------------- |
| Windows  | Proven (results below)                    |
| iOS      | Pending the maintainer's run on an iPhone |
| Android  | Builds in CI; not proven on real hardware |

## Windows — proven (2026-12-13)

**Setup.** Windows 11, WebView2 (Edge 159 engine). The release build of the app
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

The third run deletes the browser's `AudioEncoder` before exporting, which
forces the bundled AAC encoder (a WebAssembly worker). That is the path a
device without a native AAC encoder takes, such as iOS 17 and 18.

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

**Automated check.** `npm run test:export` runs eight real exports in headless
Edge (rotation, short audio, streamed inputs, the add-on encoder, the
unsupported case); all pass.

**Not covered.** The "Save copy" button opens a native save dialog that the
script cannot drive, so saving through the dialog has not been exercised. Real
camera or screen-capture footage (variable frame rate, HDR, HEVC) has not been
tried on Windows.

## iOS — pending

The unsigned `.ipa` builds in CI and passes the package checks (arm64 iOS
executable, bundle identifier, usage strings). Nothing has run on a device yet.

To run the proof, install the app as described in
[install-sidestore.md](../install-sidestore.md), open
**Developer: export proof**, and for both the 5 s and the 60 s clip length
choose a video, a photo and an audio file from the phone and press Export.
Record:

| Item                                           | 5 s | 60 s |
| ---------------------------------------------- | --- | ---- |
| iPhone model and iOS version                   |     |      |
| "This device" line (H.264 encode, AAC encode)  |     |      |
| Resolution, video codec, audio codec, duration |     |      |
| Audio encoder (native or addon)                |     |      |
| Export time                                    |     |      |
| Plays with sound, in sync to the end           |     |      |
| Any error text shown                           |     |      |

If the export fails or stalls, the decision named in the design applies: choose
a native fallback for iOS (hardware encoders only, no GPL components) before
Milestone 1 is planned.

## Android — builds only

The debug APK builds in CI with the expected package name and all four CPU
types. No one has run it on a phone; an emulator would not prove hardware
encoding. It stays "not proven on real hardware" until someone tests it on a
device and adds the same table as above.
