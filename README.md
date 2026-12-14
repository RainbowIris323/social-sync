# Social Sync

An open-source, cross-platform maker for vertical short-form videos. Build a
1080×1920 short from a talking-head or screen recording, add a clip or image
above the speaker with a source credit, a title banner, captions and music,
then export an MP4 you post by hand to YouTube, TikTok, Instagram, Facebook or
X.

Social Sync never posts for you. There is no account connection and no
scheduling; the app produces the video and a ready-to-copy description.

## Status

Pre-release. Milestone 1 is built: the editor turns local videos into a 1080×1920
short with a reframe per clip, overlays with credits, a title and text, saved
projects and an MP4 export, with a ready-to-copy description. Captions, music
and clips from links come in later milestones. There is nothing to install yet.
On Windows a script has driven the built app through the editor from end to end
([Milestone 1 proof](docs/proofs/2026-12-milestone-1-editor.md)). iOS and
Android build in CI and are not yet proven on real hardware for this milestone.
[Using the editor](docs/using-the-editor.md) explains how it works.

## Platforms

- Windows (`.exe` installer)
- Android (`.apk`; built in CI; never run on a device)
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

## Licence

[MIT](LICENSE).
