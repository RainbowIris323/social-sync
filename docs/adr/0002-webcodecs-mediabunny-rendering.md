# 2. Render with one canvas compositor, export with WebCodecs and Mediabunny

## Context

Preview and export should look identical, and the app must not ship a GPL
encoder. Phone WebViews differ in what they can encode, and this is unproven.

## Decision

Use one canvas compositor for both preview and export. Export encodes with the
device's built-in encoders through WebCodecs and writes MP4 with Mediabunny
(MPL-2.0). If the device has no AAC encoder (iOS before 26), use Mediabunny's
AAC encoder add-on.

Milestone 0 has a proof gate: a hidden test screen composites a local video, an
image and an audio track for 5 seconds and exports an MP4, plus a 60-second
stress run on real footage. If export fails on a platform, choose a fallback
for that platform before Milestone 1.

### AAC encoder add-on licence

`@mediabunny/aac-encoder` (checked at 1.66.7) is MPL-2.0. It bundles a
WebAssembly build of FFmpeg's native AAC encoder (FFmpeg configured with
`--disable-everything --enable-encoder=aac`, no `--enable-gpl`), which is
LGPL-2.1-or-later; the package ships FFmpeg's licence texts in
`licenses/ffmpeg/`. No GPL code is included, so the add-on is allowed. Builds
that include it must carry FFmpeg's LGPL notice, and they do: the repository's
`THIRD_PARTY_NOTICES.md` names Mediabunny, the add-on and FFmpeg, and the
frontend build (`vite.config.ts`) copies it, together with the add-on's and
FFmpeg's licence texts, into every built app under `licenses/`. The add-on's
README documents how to rebuild the encoder from unmodified FFmpeg source.

The add-on is loaded with a dynamic import only when the device has no native
AAC encoder, so it stays out of the main bundle (about 1.1 MB). It runs in a Web
Worker created from a `blob:` URL and needs `'wasm-unsafe-eval'` in the content
security policy.

## Open decision: reading compressed audio on iOS before 26

**Status: open.** The maintainer decides after the iPhone run in the
[export proof](../proofs/2026-12-milestone-0-export.md).

As far as is known, WebKit added the WebCodecs `AudioEncoder` and
`AudioDecoder` together, in iOS 26. The add-on replaces the missing encoder,
but nothing replaces the missing decoder: without `AudioDecoder`, Mediabunny
can read only uncompressed (PCM) audio, such as most WAV files. MP3, M4A and
the AAC sound track of a phone video cannot be read. The proof screen shows
whether `AudioDecoder` is present, and the export then says that only WAV
audio can be read. Milestone 1 must decode the base video's own AAC track on
every device, so this has to be settled before it is planned.

The options are:

1. **Require iOS 26 or later.** No new code; older iPhones cannot use the app.
2. **Add an audio-decode fallback**, for example a WebAssembly AAC and MP3
   decoder (an LGPL FFmpeg build without GPL parts, like the encoder add-on)
   registered as a Mediabunny custom decoder, or decoding in the Rust core
   with the platform's own decoders.

## Consequences

- Preview and export share code, so they cannot drift apart.
- Android counts as proven only on a real device, not an emulator.
- A fallback, if needed, must be an LGPL FFmpeg build using only platform
  hardware encoders (Media Foundation, VideoToolbox, MediaCodec), or those
  encoders directly. No GPL component such as x264.

**Evidence, 2026-12-13.** An iPhone on iOS 18.7 reported both `AudioEncoder`
and `AudioDecoder` present and exported with the native AAC encoder (see the
[export proof](../proofs/2026-12-milestone-0-export.md)). The question is
therefore about versions older than 18.7, which nobody has tested.

**Evidence, Milestone 1, 2026-12-14.** On Windows (WebView2 158), the editor
decoded the AAC sound of the two videos on the Video row and exported a 155 s
project with AAC-LC stereo 48 kHz sound throughout, in 19.3 s (see the
[Milestone 1 proof](../proofs/2026-12-milestone-1-editor.md)). What the editor
does with sound on iOS has not been tested in Milestone 1. That evidence is
awaited from the iPhone checklist in the same proof (the play and export rows).
The decision above stays open. Until the maintainer decides, a video whose
sound the device cannot decode is imported with the `audio-undecodable`
warning ("This device cannot read this video's sound. The export will be
silent.") and exports without sound.
