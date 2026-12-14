# Social Sync

An open-source, cross-platform maker for vertical short-form videos. Build a
1080×1920 short from a talking-head or screen recording, add a clip or image
above the speaker with a source credit, a title banner, captions and music,
then export an MP4 you post by hand to YouTube, TikTok, Instagram, Facebook or
X.

Social Sync never posts for you. There is no account connection and no
scheduling; the app produces the video and a ready-to-copy description.

## Status

Pre-release. The project is at Milestone 0: the app shell, standards and
build pipeline, followed by a proof that video, image and audio can be
composited and exported as MP4 on every platform. There is nothing to install
yet.

## Platforms

- Windows (`.exe` installer)
- Android (`.apk`; built and smoke-checked only, not yet proven on real hardware)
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
