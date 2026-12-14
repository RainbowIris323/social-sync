# Milestone 3 images and links proof

The Milestone 3 gate asks whether a picture or clip can be brought into a short
in the installed app without leaving it. That means searching Openverse and
Wikimedia Commons for an image and adding a result with its credit, fetching a
video or image from a direct file link, refusing a link that is not a file or
not `https`, adding a pasted or dropped image, and exporting a 1080×1920
H.264/AAC MP4 whose description carries the image's full attribution and the
link's site. This page records the answer per platform.

| Platform | Status                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Windows  | Proven by script against a local stand-in for every outside service; the real services are left to a hand check that has not been done yet |
| iOS      | This milestone's code had not been through CI when this record was written; not yet run on a device                                        |
| Android  | This milestone's code had not been through CI when this record was written; not yet run on a device                                        |

## Windows — proven by script with a local stand-in (2026-12-14)

**Setup.** Windows 11 (build 10.0.26300), WebView2 158.0.4370.61. The release
build of the app (`npm run tauri build`, built from this branch at commit
`d1c360a`, after the fixes from the branch's review) was started by
[`scripts/proof-m3.mjs`](../../scripts/proof-m3.mjs), through the driver the
earlier proofs share ([`scripts/lib/app-driver.mjs`](../../scripts/lib/app-driver.mjs)):
WebView2 remote debugging on port 9333, the base video queued in
`SOCIAL_SYNC_AUTOMATION_PICKS`, the same clean-up on Ctrl+C or SIGTERM, a time
limit on every wait, and the same way of copying the exported file out of the
page.

Before the app, the script starts a stand-in server,
[`scripts/lib/stub-sources.mjs`](../../scripts/lib/stub-sources.mjs), on
`127.0.0.1` at a free port, and passes its origin to the app in
`SOCIAL_SYNC_AUTOMATION_ORIGIN`. With that set, the Rust core asks the stand-in
in place of Openverse (`/openverse/v1/images/`) and Wikimedia Commons
(`/commons/w/api.php`), and lets links to exactly that origin through its
https-only and public-address rules. The stand-in answers with the saved
responses in `src-tauri/tests/fixtures/sources/`, every thumbnail and file link
rewritten to its own `/files/card.png`, and serves `/files/clip.mp4`
(`tests/fixtures/landscape.mp4`), `/files/page.html` (a small web page) and
`/files/slow.mp4` (sends the 25.7 KiB fixture video, declaring 1 MiB, then
nothing until the client goes away). It gives the first Openverse result a
made-up title, creator and landing page ("Mountain lake at dawn" by Ann
Example, `https://example.org/photos/1`), so no real person's name is in the
run or in this record, and it answers the Commons search only for a
`generator=search` request. It records every request's path, query
and `User-Agent`, and answers anything else with 404, which fails check 12. The
link pane accepts the stand-in's `http` origin only because the app was
launched with the automation variable: the core reports that origin to the
page, and without it every `http` link gets the https sentence.

The script drove the interface by accessible name through Playwright, with the
exceptions its header lists: the image results are the buttons of the results
grid and a result's credit is read from its credit line (their names come from
catalogue text); a fetch's own Cancel is found inside its progress card (the
sheet's footer has another Cancel); the description and the exported file are
read out of the page as in the earlier proofs; the paste and the drops are page
events (`ClipboardEvent`, `DragEvent` with a `DataTransfer`) dispatched on the
window; and the project's media folder is listed on disk. It checked the file
with `ffprobe` after the app had stopped.

The command, with placeholder paths:

```text
node scripts/proof-m3.mjs --base <video> --out <output folder>
```

**Input.** `--base` was `short-5s.mp4`, the synthetic clip of the Milestone 2
proof: FFmpeg's moving colour-bar test pattern with a tone, H.264 High
1920×1080 30 fps, 5.067 s, AAC-LC mono 48 kHz, 3.6 MB. The pasted and dropped
image is [`tests/fixtures/card.png`](../../tests/fixtures/card.png); the dropped
text file is made by the script.

**What the script did**, in one launch, with every check passing (47 of 47).
A statement marked _(observed)_ is read from the run's `run.json` after the
run, not a pass-or-fail check of the script:

1. The core reported the stand-in's origin as its automation origin. "New
   short" made a project from the base (`short-5s`, one Video clip, 0:05.1).
2. Opened Overlay ("Add overlay"), chose "Images", searched `mountain lake`: 8
   results. All 8 thumbnails were decoded pictures 320 px wide 0.02 s after the
   results showed (the check fails past 10 s). The line about Openverse and
   Wikimedia Commons was on screen. _(Observed:)_ 3 results were from
   Openverse and 5 from Commons; the Openverse record from Wikimedia is left
   out by the core on purpose.
3. The stand-in saw one Openverse search and one Commons search, each with the
   user agent `SocialSync/0.1.0 (https://github.com/RainbowIris323/social-sync)`.
   _(Observed:)_ the Openverse query carried
   `license_type=commercial,modification` and `mature=false`.
4. Pressed the first result, "Mountain lake at dawn": a draft appeared with the
   credit `Ann Example · Public domain`, the result's own credit line. "Add to
   slot": one overlay. The script then pressed the overlay on the timeline to
   clear the selection, since with an overlay selected the Overlay tool opens
   "Edit overlay".
5. "From link" with `<origin>/files/clip.mp4`, Fetch: a draft with "Part to
   use", credited `127.0.0.1`. "Add to slot": two overlays.
6. "From link" with `<origin>/files/page.html`: the core fetched it and refused
   it with "This link is a web page or another kind of file, not a video or
   image. Download the file yourself, then use From file." No draft; the
   project's media folder held the same two files as before.
7. "From link" with `<origin>/files/slow.mp4`: the progress card read 3 %, its
   status row said "Fetching the file", and a `.part` file was in the media
   folder. Pressed the card's Cancel: the progress went 0.03 s later, no draft
   was made, the stand-in saw the app close the connection, and the media
   folder held the same two files, with no `.part` file.
8. "From link" with `http://example.com/a.mp4`: "Only links that start with
   https:// can be fetched." The stand-in's request count stayed at 14.
9. With no sheet open and nothing selected, a paste carrying the PNG was
   dispatched on the window: its default was prevented, the "Add overlay"
   sheet opened with a draft, "Add to slot": three overlays.
10. The same with a drag-over and a drop: both defaults prevented, a draft,
    "Add to slot": four overlays. A drop of a text file showed the toast "Only
    a video or an image can be added this way." and opened no sheet.
11. Exported (1.5 s for the 5.1 s project) and copied the file out
    (`m3-windows.mp4`, 3 904 723 bytes). The description was:

    ```text
    short-5s

    Clips used:
    "Mountain lake at dawn" by Ann Example. Licence: Public domain (https://creativecommons.org/publicdomain/mark/1.0/). Source: https://example.org/photos/1
    127.0.0.1
    ```

    The pasted and dropped images have no credit, so they add no line.

12. Back on the projects home the diagnostics log still had no entries. The web
    view logged no errors and made no request off the app's own hosts while the
    script was attached. The stand-in saw 14 requests, all ones it serves: the
    two searches, 9 of `/files/card.png`, and one each of the clip, the page and
    the slow file. _(Observed:)_ of the 9 on `/files/card.png`, the 8 thumbnails
    came with the API user agent and the picked image with `SocialSync/0.1.0`.

The script's own output (the step timings left out):

```text
pass  1. the core reports the stub's origin as its automation origin (http://127.0.0.1:56427)
pass  1. a project is made from the base through an automated pick (short-5s, one Video clip)
pass  2. the search shows at least 6 results (8)
pass  2. within 10 s every thumbnail is a picture with a natural width above 0 (320, 320, 320, 320, 320, 320, 320, 320; 0.023 s)
pass  2. the line about Openverse and Wikimedia Commons is on screen
pass  3. the stub saw exactly one Openverse search request (1), with the API user agent (SocialSync/0.1.0 (https://github.com/RainbowIris323/social-sync))
pass  3. the stub saw exactly one Commons search request (1), with the API user agent (SocialSync/0.1.0 (https://github.com/RainbowIris323/social-sync))
pass  4. the first result is "Mountain lake at dawn"
pass  4. a draft appears and its credit field holds the result's credit ("Ann Example · Public domain")
pass  4. after Add to slot the timeline has one overlay
pass  5. a draft with its part to use appears, credited "127.0.0.1" ("127.0.0.1")
pass  5. after Add to slot the timeline has two overlays
pass  6. the web-page sentence is shown ("This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.
OK")
pass  6. the core asked the stub for the page
pass  6. no draft is made
pass  6. the project's media folder has no new file (3be0d95e-c9cb-4cbd-9d5d-3aeae439a3b0.png, 7473d5a8-2a2b-4976-a04c-c20ee0ad8389.mp4)
pass  7. while the fetch runs, its .part file is in the project's media folder (3be0d95e-c9cb-4cbd-9d5d-3aeae439a3b0.png, 7473d5a8-2a2b-4976-a04c-c20ee0ad8389.mp4, b17dbb55-d178-4729-a091-639218883714.mp4.part)
pass  7. before Cancel the status row says "Fetching the file"
pass  7. after Cancel the progress goes within 2 s (0.03 s)
pass  7. no draft is made
pass  7. the stub saw the app close the connection
pass  7. no .part file, and no other new file, is left in the project's media folder (3be0d95e-c9cb-4cbd-9d5d-3aeae439a3b0.png, 7473d5a8-2a2b-4976-a04c-c20ee0ad8389.mp4)
pass  8. the https sentence is shown ("Only links that start with https:// can be fetched.
OK")
pass  8. the stub's request count has not changed (14, then 14)
pass  9. the paste event carries the PNG
pass  9. the paste's default is prevented
pass  9. the overlay sheet opens with a draft of the pasted image
pass  9. after Add to slot the timeline has three overlays
pass  10. the drop event carries the PNG
pass  10. the dragover's and the drop's defaults are prevented (the window does not open the file)
pass  10. the overlay sheet opens with a draft of the dropped image
pass  10. after Add to slot the timeline has four overlays
pass  10. a dropped text file shows the toast "Only a video or an image can be added this way."
pass  10. no sheet opens for the text file
pass  11. the result's player loads (no error given)
pass  the export handed an MP4 Blob to the player
pass  the whole file was written
pass  11. the description carries the picked result's full attribution line
pass  11. the description has the line "127.0.0.1"
pass  12. the diagnostics log gained no entries
pass  12. the web view logged no errors
pass  12. the web view made no request off the app's own hosts while the script was attached ()
pass  12. the stub saw no request it does not serve ()
pass  11. the export's picture is H.264 1080×1920 (h264 1080×1920)
pass  11. the export's sound is AAC-LC 48 kHz stereo (aac LC 48000 Hz, 2 channels)
pass  11. the export's picture (5.066667 s) is within 0.1 s of the project's length (5.1 s)
pass  11. the export's sound (5.077333 s) is within 0.1 s of the project's length (5.1 s)
pass: 47 of 47 checks passed
export: 1.5 s for 5.1 s, 3904723 bytes
stub: 14 requests
```

(A sentence shown in a refusal card is read with the card's "OK" button, hence
the `OK` after it.)

**The exported file**, read by hand after the run with
`ffprobe -v error -show_entries stream=codec_name,profile,width,height,r_frame_rate,duration,sample_rate,channels -of compact <output folder>/m3-windows.mp4`:

```text
stream|codec_name=h264|profile=High|width=1080|height=1920|r_frame_rate=30/1|duration=5.066667
stream|codec_name=aac|profile=LC|sample_rate=48000|channels=2|r_frame_rate=0/0|duration=5.077333
```

**Screenshots** (for a person to look at; the script does not judge them): the
Images pane with its results at 1280×800 and with the web view set to 390×844
(`images-1280.png`, `images-390.png`; the web view took the phone size), the
link pane while it fetched the slow file (`link-fetching-1280.png`) and its
refusal of the outside link (`link-refusal-1280.png`).

**What the run found.** The first run of the script stopped at check 5: after
"Add to slot" the new overlay is selected, and with an overlay selected the
Overlay tool opens "Edit overlay", as designed. That was a fault in the script,
which now clears the selection after adding. Before the proof could run at all,
one change to the app was needed: the link pane refused every `http` link
before asking the core, so no link to the stand-in could be fetched. The app now
asks the core for the automation origin (`automation_origin`, none in ordinary
use) and the link pane takes an `http` link on exactly that origin, with no user
name or password; every other link is refused as before, and the core still
checks each link itself. After the branch's review the script was made
stricter (check 7 asserts the status row before Cancel, check 2 fails when the
thumbnails take more than 10 s) and the record was re-run on a new build; every
check passed on the first run.

**The earlier proofs still pass on the same build.**
[`scripts/proof-m1.mjs`](../../scripts/proof-m1.mjs), with the inputs on the
[Milestone 1 page](2026-12-milestone-1-editor.md): 34 of 34 checks passed; the
export took 17.8 s for 2:35.1. [`scripts/proof-m2.mjs`](../../scripts/proof-m2.mjs),
with the inputs on the [Milestone 2 page](2026-12-milestone-2-sound.md): 26 of
26 checks passed; the exports took 1.6 s and 1.5 s, and the tone readings were
the same as in its record (−36.6 dB without music, −20.9 dB with it).

**What the script does not cover.**

- **No request to the real services was made by any automated check.** Whether
  Openverse and Wikimedia Commons answer as the saved responses do today, and
  whether their thumbnails and files arrive, is on the hand checklist below.
- The stand-in serves every thumbnail and file from one origin, so the core's
  rules for the real hosts (redirects kept to each service's hosts, Wikimedia's
  file hosts and limits, the public-address check) were not exercised here; the
  core's tests cover them against local servers. On the stand-in, Commons
  thumbnails were fetched with the Openverse service's client (both send the
  same user agent).
- A Commons result was not picked, so the stand-in's `titles=` answer was not
  used; the result picked was from Openverse.
- Check 8 shows that the stand-in saw no request and the web view made none; it
  cannot see a request the core might have sent to `example.com` itself. The
  interface refused the link before calling the core, as its tests pin.
- The paste and the drops were page events made by the script, not the
  operating system's clipboard or a drag from Explorer, and "Paste an image"
  was not pressed.
- A stalled body that fails after 30 s, a file over the size caps, a service
  that is busy and "More results" are not part of this script; the core's and
  the interface's tests cover them.
- Nothing was run on an iPhone or an Android phone.
- The phone width was set on the web view's viewport, not by narrowing the
  window.
- Each run leaves its project in the app; the script deletes nothing.

**For the maintainer to do by hand on Windows — not done in this run.**

- One real search: in "Add overlay" → "Images", search for something, see
  thumbnails from both services, pick one, and check its credit and, after
  export, its attribution line in the description.
- One real direct link: fetch an `https` link to an MP4 or a JPG on a real
  site, and see it added with the site as its credit.
- Paste from a browser's "Copy image": copy a picture in a browser, then press
  Ctrl+V in the editor (and once with "Paste an image").
- Drop from Explorer: drag an image or a video file from Explorer onto the
  editor; the app must not navigate to the file.

## iOS — not yet run

CI builds the three apps on every push to a pull request; the iOS app is the
`social-sync-ios-unsigned` artifact of the **Build** workflow. This milestone's
code, which adds a TLS library to the phone builds, had not been through CI
when this record was written, so whether it builds for iOS is not recorded here.
No one has run Milestone 3 on an iPhone yet. To run it,
install the `.ipa` as described in
[install-sidestore.md](../install-sidestore.md) and go through this checklist.

| iPhone check                                                                     | Result      |
| -------------------------------------------------------------------------------- | ----------- |
| iPhone model and iOS version                                                     | not yet run |
| "Images": search, see thumbnails, pick a result; its credit is filled in         | not yet run |
| "Paste an image" after copying a picture in Safari or Photos: a draft appears    | not yet run |
| "From link" with a direct `https` link to an MP4 or a JPG: it is fetched         | not yet run |
| Export: the description carries the picked image's attribution and the link site | not yet run |

## Android — not yet run

CI builds the debug APK on every push to a pull request. This milestone's code,
which adds a TLS library to the phone builds, had not been through CI when this
record was written, so whether it builds for Android is not recorded here. No
one has run Milestone 3 on an Android phone. It
stays "not yet run on a device" until someone tests it on one.
