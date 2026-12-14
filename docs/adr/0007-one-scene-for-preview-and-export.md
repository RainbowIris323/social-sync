# 7. One scene for preview and export

## Context

The live preview and the exported MP4 must show the same picture: the clip by
its reframe, the overlays on their layers with rounded corners and credits, and
the text presets. They run in different ways. The preview plays `<video>`
elements in real time and paints on the screen's canvas; the export decodes
frames one by one with Mediabunny and paints them on an offscreen canvas. If
each had its own drawing code, every visual change would have to be made twice,
and the two would drift apart.

The same code runs in three web views. WebKit (the iPhone) does not ship the
2D canvas `filter` property, so a blur cannot rely on it. The app bundles no
font: text uses the system font stacks of the mockup.

## Decision

- **A pure scene description.** `buildScene(project, time)`
  (`src/engine/scene.ts`) returns the draw operations for one moment: a black
  fill of the canvas, the Video row's clip by its reframe, the active overlays
  lowest layer first, each followed by its credit, then the active text. It
  reads only the project, so node tests check it directly.
- **One painter.** `drawScene(ctx, ops, frames)` (`src/engine/paint.ts`) paints
  those operations on any 2D context. Nothing about what is drawn lives in the
  preview player or the exporter.
- **Two frame providers.** The painter asks a `FrameProvider` for the picture of
  each media operation. The preview's provider gives a `<video>` element or an
  image; the export's gives a decoded frame. A provider that has no picture
  returns `null`, and the painter shows a "Missing media" placeholder.
- **Normalised source rectangles.** A media operation names the part of the
  upright frame to draw as fractions of it, so the same scene works for a
  `<video>` element, a decoded frame of any size and a rotated phone video; the
  painter multiplies by the picture's own size.
- **No `ctx.filter`.** The blurred background is drawn at 1/8 and then 1/32 of
  its size into scratch canvases, scaled back up with high-quality smoothing
  and darkened, which looks the same in every web view.
- **System fonts.** Text and credits use the mockup's font stacks, so a
  device's preview and its export use the same font and agree.

## Consequences

- The preview is time-approximate: each `<video>` is kept within
  `SYNC_TOLERANCE_SECONDS` (0.12 s) of the preview clock, and the clock holds
  while the current clip's video seeks or buffers. The export is frame-exact.
- Text may wrap differently on different devices, because each uses its own
  system font; on one device the preview and the export agree.
- A change to how anything looks is made once, in `scene.ts` or `paint.ts`,
  and both the preview and the export follow.
- The painter knows nothing of timing or decoding, so the project exporter
  only has to supply frames.
