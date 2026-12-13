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

## Consequences

- Preview and export share code, so they cannot drift apart.
- Android counts as proven only on a real device, not an emulator.
- A fallback, if needed, must be an LGPL FFmpeg build using only platform
  hardware encoders (Media Foundation, VideoToolbox, MediaCodec), or those
  encoders directly. No GPL component such as x264.
