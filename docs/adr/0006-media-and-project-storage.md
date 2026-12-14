# 6. Media and project storage

## Context

The editor keeps projects that must survive a restart, and works on videos
that can be very large: a 1 GB phone clip, or a 2-hour, 8 GB screen recording.
Nothing may read such a file whole into memory. The same interface code runs
in three web views (WebView2 on Windows, WKWebView on iOS, the Android
WebView), which differ in how they load local files, and the interface must
never be able to name an arbitrary file for the Rust core to read.

A file must be importable, stored, readable by a `<video>` element for the
preview and by Mediabunny for the export, and still there after a restart.
This was the milestone's main technical risk.

## Decision

- **One `Storage` interface** (`src/platform/storage.ts`) for projects and
  media. The app implements it over Rust commands (`createTauriStorage`);
  tests use an in-memory implementation (`createMemoryStorage`). The Rust side
  is plain functions over the app-data folder (`src-tauri/src/storage/`), so
  `cargo test` runs them in a temporary folder.
- **Desktop links files in place; phones copy them in.** On Windows a picked
  video stays where it is (`mode: 'link'`): copying a 2-hour recording would
  double its disk use for nothing. On iOS and Android the picked file is only
  readable while the picker's grant lasts, so it is copied into
  `media/<projectId>/` in chunks with progress and cancel (`mode: 'copy'`).
- **Media is read by URL through Tauri's asset protocol**, with byte ranges, by
  both `<video>` and Mediabunny's `UrlSource`. **An IPC read path**
  (`media_read`, at most 4 MiB a call) is the fallback transport; Mediabunny
  uses it on Android (`transportFor`).
- **A grants registry.** Paths are never accepted from the interface. On
  desktop, `media_pick` opens the dialog in Rust, records the chosen path in
  `grants.json` and allows it in the asset-protocol scope. Every command that
  takes a linked path refuses one that is not in the registry
  (`not-granted`), and re-allows a granted one in the scope after a restart.
  A registry that cannot be read refuses every linked path; one that cannot be
  parsed is moved aside to `grants.json.bad` when the next file is picked,
  rather than overwritten. Project and media ids are 1–64 characters of `[A-Za-z0-9-]`, checked before
  they touch the file system.
- **Project files are written atomically**: to `<id>.json.tmp`, synced, then
  renamed over the old file, so a crash leaves the old project or the new one.
  Writes to the same file, and the steps of one media copy, take turns under a
  lock per file, so two at once cannot tear it.
- A **developer storage check** (`#storage`) imports a file and checks five
  ways of reading it: a range request for the first 16 bytes, one for the last
  16, a `<video>` element seeking to 80 %, and Mediabunny decoding a frame at
  80 % by URL and by IPC. "Check again" repeats them from the saved record
  after a restart.

## Consequences

- A project whose linked file was moved or deleted still opens:
  `accessMedia` returns `null` rather than failing, and the editor can ask the
  person to locate the file.
- Moving a linked file breaks the link; copying on desktop is not offered in
  this milestone.
- A request to the asset protocol without a `Range` header reads the whole file
  into memory, so nothing in the app may fetch a video without one.
- Phones hold a second copy of each imported video until the project is
  deleted or the media is swept.
- Adding a platform-specific transport changes only `Storage.accessMedia`.

## Findings checked while planning

Checked against the installed sources (`tauri` 2.13.1, `wry` 0.58.2,
`mediabunny` 1.66.7) and the Tauri v2 documentation on 2026-12-13.

1. **The asset protocol serves byte ranges.** It answers a `Range` request with
   `206`, `Content-Range` and at most 1 024 000 bytes, exposes `Content-Range`
   to cross-origin `fetch`, and sets `Access-Control-Allow-Origin` to the
   window's origin. A request without `Range` reads the whole file into memory.
   Mediabunny's `UrlSource` always sends `Range` and continues after a short
   response. It needs the `protocol-asset` Cargo feature,
   `assetProtocol.enable`, a scope, and `asset:` / `http://asset.localhost` in
   the content security policy's `img-src`, `media-src` and `connect-src`.
2. **Android is the weak point, and nobody can test it.** A Tauri discussion
   (tauri-apps discussions 12243) reports later range requests failing in the
   Android web view, unresolved. Mediabunny therefore reads through
   `media_read` on Android. `<video>` playback there still depends on the asset
   URL; if it fails on real hardware, the next step is a loopback HTTP server
   in the Rust core, which is not built now.
3. **If the iPhone storage check fails** (`video-element` or `mediabunny-url`):
   switch `transportFor('ios')` to `'ipc'` for Mediabunny, and for `<video>`
   replace the asset URL with a Rust-registered URI scheme
   (`register_asynchronous_uri_scheme_protocol`) that streams ranges without
   the 1 MB cap and always sends `Accept-Ranges`. `Storage.accessMedia` is the
   only place that changes.
4. **Android has no raw request bodies.** Tauri's IPC never uses the custom
   protocol on Android, so each copied chunk arrives as a JSON array of
   numbers; `media_import_append` accepts both forms. The copy works but is
   slow, so chunks are 1 MiB there. Picking through the dialog plugin and
   copying inside Rust is the improvement once someone has a device.

## Evidence

**Windows, 2026-12-13** (release build from `npm run tauri build`, WebView2,
driven by a script through `SOCIAL_SYNC_AUTOMATION_PICKS` and remote
debugging). The file was a 1.1 GB synthetic 1080p60 recording (1 116 825 572
bytes, 19 min 30 s, H.264 and AAC, with its `moov` index at the end of the file
as a camera writes it), linked in place:

| Check            | First run                                          | After closing and reopening the app |
| ---------------- | -------------------------------------------------- | ----------------------------------- |
| `range-head`     | pass: `206`, `Content-Range bytes 0-15/1116825572` | pass, the same                      |
| `range-tail`     | pass: `206`, the last 16 bytes                     | pass, the same                      |
| `video-element`  | pass: 1170.02 s, 1920×1080, seeked to 936.02 s     | pass, the same                      |
| `mediabunny-url` | pass: avc 1920×1080, frame decoded at 936.02 s     | pass, the same                      |
| `mediabunny-ipc` | pass: avc 1920×1080, frame decoded at 936.02 s     | pass, the same                      |

The second run pressed "Check again" with no pick: the path came from the saved
record and the grants registry. Each run of all five checks took about 2 s. No
copy happens on desktop, so no copy speed was measured by the screen. Calling
the commands directly in the same build, copying 256 MiB through
`media_import_append` in 4 MiB raw chunks ran at 18.1 MB/s; the stored file read
back by range through the asset protocol (scope `$APPDATA/media/**/*`) and
through `media_read`; a linked path outside the grants was refused with
`not-granted`, and the ids `../grants` and `..\..\grants.json` with
`invalid-id`.

**Windows, Milestone 1 editor proof, 2026-12-14** (a later release build,
driven the same way through the whole editor; see the
[Milestone 1 proof](../proofs/2026-12-milestone-1-editor.md)). Three videos
were linked in place: a 150 s 1920×1080 base, a 15 s upright video added to
the Video row, and a 20 s clip used for two overlays. The project was saved
("Saved on this device") and the app stopped and started again. The project
was then listed and reopened with every clip in place, and no media was
reported missing. Its 155 s export read all three linked files.

**iOS:** not yet recorded. The evidence is awaited from the iPhone checklist in
the [Milestone 1 proof](../proofs/2026-12-milestone-1-editor.md#ios--not-yet-run):
a phone video's copy with progress, the reopen after closing the app, and the
"Developer: storage check" results.

**Android:** not proven on real hardware.
