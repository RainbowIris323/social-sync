# 2. Render with one canvas compositor, export with WebCodecs and Mediabunny

## Context

Preview and export should look identical, and the app must not ship a GPL
encoder. Phone WebViews differ in what they can encode, and this is unproven.

## Decision

Use one canvas compositor for both preview and export. Export encodes with the
device's built-in encoders through WebCodecs and writes MP4 with Mediabunny
(MPL-2.0). If audio encoding is missing (iOS 17/18), add Mediabunny's AAC
encoder add-on.

Milestone 0 has a proof gate: a hidden test screen composites a local video, an
image and an audio track for 5 seconds and exports an MP4, plus a 60-second
stress run on real footage. If export fails on a platform, choose a fallback
for that platform before Milestone 1.

### AAC encoder add-on licence

`@mediabunny/aac-encoder` (checked at 1.66.7) is MPL-2.0. It bundles a
WebAssembly build of FFmpeg's native AAC encoder (FFmpeg configured with
`--disable-everything --enable-encoder=aac`, no `--enable-gpl`), which is
LGPL-2.1-or-later; the package ships FFmpeg's licence texts in
`licenses/ffmpeg/`. No GPL code is included, so the add-on is allowed. Release
builds that include it must carry FFmpeg's LGPL notice, and the add-on's README
documents how to rebuild the encoder from unmodified FFmpeg source.

The add-on is loaded with a dynamic import only when the device has no native
AAC encoder, so it stays out of the main bundle (about 1.1 MB). It runs in a Web
Worker created from a `blob:` URL and needs `'wasm-unsafe-eval'` in the content
security policy.

## Consequences

- Preview and export share code, so they cannot drift apart.
- Android counts as proven only on a real device, not an emulator.
- A fallback, if needed, must be an LGPL FFmpeg build using only platform
  hardware encoders (Media Foundation, VideoToolbox, MediaCodec), or those
  encoders directly. No GPL component such as x264.
