# Social Sync

An open-source, cross-platform maker for vertical short-form videos. Build a
1080×1920 short from a talking-head or screen recording, add a clip or image
above the speaker with a source credit, a title banner, music under your voice
and captions, then export an MP4 you post by hand to YouTube, TikTok, Instagram, Facebook or
X.

Social Sync never posts for you. There is no account connection and no
scheduling; the app produces the video and a ready-to-copy description.

## Status

Pre-release. Milestones 1, 2 and 3 are built. The editor turns local videos
into a 1080×1920 short with a reframe per clip, overlays with credits, a title
and text, saved projects and an MP4 export with a ready-to-copy description. An
overlay can come from:

- a video or image file on your device;
- image search of [Openverse](https://openverse.org/) and
  [Wikimedia Commons](https://commons.wikimedia.org/), with the credit filled in
  and a full credit line added to the description;
- a direct `https` link to a video or image file, which the app fetches and
  keeps in the project;
- a pasted or dropped image or video, or "Paste an image" on a phone.

The Rust core makes every request to another site, with checks on the address,
the size and the kind of file
([why](docs/adr/0010-fetching-images-and-links.md)). The app also carries sound
and music:

- music files (MP3, M4A or WAV) on a Music row, each with a credit that goes
  into the description;
- NCS music by hand-off: the app opens ncs.io in your browser, you download a
  track and choose the file, and you paste NCS's credit, which the export's
  description carries with `@nocopyrightsounds #ncs`. The app never reads
  ncs.io ([why](docs/adr/0009-ncs-music-by-hand-off.md));
- a volume each for your voice, overlay clips and music, with "Lower music while
  you talk";
- sound from video overlays, with a switch for each;
- a preview that plays the same mix the export writes
  ([why](docs/adr/0008-one-mix-for-preview-and-export.md)).

Not built yet: captions and silence cutting, Pexels image search, clips from
video sites such as YouTube (a link must lead to the file itself), GIFs, and
sharing into the app from another app on a phone. There is nothing to install
yet.

On Windows a script has driven the built app from end to end for each milestone
([Milestone 1 proof](docs/proofs/2026-12-milestone-1-editor.md),
[Milestone 2 proof](docs/proofs/2026-12-milestone-2-sound.md),
[Milestone 3 proof](docs/proofs/2026-12-milestone-3-images-and-links.md)). No
script can hear, so listening to the preview is a hand check that has not been
done yet. No automated check contacts the real image services: the Milestone 3
script uses a stand-in on the same computer, and a search of the real services
is a hand check that has not been done yet either. CI builds the iOS and Android
apps on every push to a pull request; Milestone 3's code had not been through
CI when its proof was written. Neither app has been run on an iPhone or an
Android phone for any milestone.
[Using the editor](docs/using-the-editor.md) explains how it works.

## Platforms

- Windows (`.exe` installer)
- Android (`.apk`, built by CI; never run on a device)
- iOS (unsigned `.ipa`, installed through SideStore)

All three are built from one TypeScript/React interface and one Rust core with
[Tauri 2](https://tauri.app/).

## Quick start

Prerequisites: Node.js, npm, and a stable Rust toolchain. On Windows you also
need the Microsoft C++ build tools and WebView2; see the
[Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev     # run the app with hot reload
npm run tauri build   # build the installer
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the checks to run before a pull
request and [docs/architecture.md](docs/architecture.md) for how the code is
organised.

[docs/building.md](docs/building.md) covers the prerequisites for each platform
and how CI builds the Android and iOS apps. To put the iOS build on an iPhone or
iPad, see [docs/install-sidestore.md](docs/install-sidestore.md).

## Credit is not permission

Showing a source credit on a clip or image is good practice, but it is not the
same as permission to reuse it. What you publish is your decision and your
responsibility. Check the licence or terms of anything you include, and the
credit requirements of any music you use.

The credit lines the app fills in for an image from a search come from the
service's record. They are a convenience, not legal advice: licences differ from
image to image, and Wikimedia Commons results are not filtered by licence at
all, so check each one before you post.

Social Sync uses Openverse and Wikimedia Commons and is endorsed by neither.

## Licence

[MIT](LICENSE).
