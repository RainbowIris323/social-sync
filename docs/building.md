# Building Social Sync

Social Sync is one Tauri 2 app built for three platforms. Windows builds run
locally; the Android and iOS apps are built by GitHub Actions, because the
maintainer's development machine has no Android SDK and no Mac.

## Prerequisites

The [Tauri prerequisites page](https://v2.tauri.app/start/prerequisites/) is the
authority; this is the short version for this project.

- **All platforms:** Node.js 24 (LTS) and npm, and a stable Rust toolchain with
  `rustfmt` and `clippy`.
- **All platforms, for the speech engine:** CMake and libclang (LLVM). The Rust
  core builds whisper.cpp, a C++ library, from source through the `whisper-rs`
  crate; it is the core's only C or C++ dependency, so a plain `cargo build`
  now needs CMake and a C++ compiler. bindgen (through `whisper-rs-sys`) needs
  libclang to write the Rust bindings; the crate's ready-made bindings are for
  64-bit Linux and do not compile on Windows.
- **Windows:** Microsoft C++ Build Tools ("Desktop development with C++") and
  WebView2 (preinstalled on Windows 10 and 11). CMake must be on the `PATH`, or
  the `CMAKE` variable must name `cmake.exe` (the Build Tools' own copy lives
  under `Common7\IDE\CommonExtensions\Microsoft\CMake`). For libclang, install
  LLVM into `C:\Program Files\LLVM` or the Build Tools component "C++ Clang
  Compiler for Windows"; bindgen looks in both, or set `LIBCLANG_PATH`.
- **Linux:** the WebKitGTK 4.1 packages listed on the Tauri prerequisites page,
  and `cmake` and `libclang-dev`. Linux is not a shipped platform; CI only needs
  them to compile the Rust crate.
- **Android:** JDK 17, the Android SDK (platform, platform-tools, build-tools,
  command-line tools) and the NDK, with `JAVA_HOME`, `ANDROID_HOME` and
  `NDK_HOME` set, and the Rust targets `aarch64-linux-android`,
  `armv7-linux-androideabi`, `i686-linux-android` and `x86_64-linux-android`.
- **iOS:** a Mac with full Xcode (not only the command line tools), CocoaPods,
  XcodeGen, and the Rust target `aarch64-apple-ios`.

## Building on Windows

```sh
npm ci
npm run tauri build
```

The NSIS installer is written to `src-tauri/target/release/bundle/nsis/`
(`Social Sync_<version>_x64-setup.exe`). `npm run tauri dev` runs the app with
hot reload instead.

The checks that CI runs are listed in [CONTRIBUTING.md](../CONTRIBUTING.md).

### Driving the built app from a script

Scripts that drive the built app (the milestone proofs) cannot click through a
native file dialog. When the environment variable
`SOCIAL_SYNC_AUTOMATION_PICKS` holds a `;`-separated list of absolute paths,
each "choose a file" on desktop (the `media_pick` command) returns the next
path from the list without showing the dialog, and returns nothing once the
list is used up. The path is still recorded in the grants registry and allowed
in the asset protocol, exactly as a picked file is. Leave the variable unset in
normal use.

Scripts must not reach the real image services or real sites either. When
`SOCIAL_SYNC_AUTOMATION_ORIGIN` holds an origin of the exact form
`http://127.0.0.1:<port>` (a port and nothing after it), the Rust core reads it
at start and:

- asks `<origin>/openverse/v1/images/` in place of Openverse and
  `<origin>/commons/w/api.php` in place of Wikimedia Commons;
- lets links on exactly that origin through its `https`-only and
  public-address checks;
- reports the origin to the interface through the `automation_origin` command,
  so that the "From link" pane takes an `http` link on that origin as well.

Any other value, such as `localhost` or another address, is ignored, and
without the variable the link pane takes only `https` links.
[ADR 0010](adr/0010-fetching-images-and-links.md) says why only `127.0.0.1` is
accepted. Leave this variable unset in normal use too.

To let a script reach the web view, start the app with
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` and connect
with Playwright's `chromium.connectOverCDP('http://127.0.0.1:9333')`.

### The Milestone 1 proof script

`scripts/proof-m1.mjs` drives the release build through the editor from end to
end, the way the [Milestone 1 proof](proofs/2026-12-milestone-1-editor.md)
records. Before running it you need:

- Windows;
- the dependencies installed with `npm ci`, which brings Playwright;
- a release build from `npm run tauri build`;
- FFmpeg's `ffprobe` on the `PATH`, to check the result;
- port 9333 free, so close any running copy of the app first.

Run it from the repository's root:

```sh
node scripts/proof-m1.mjs --base <16:9 recording, at least 2 minutes> --base2 <second video> --clip <video> --out <directory>
```

`--base2` should be a video of another size or orientation than `--base`.
The script starts `src-tauri/target/release/social-sync.exe` with
`SOCIAL_SYNC_AUTOMATION_PICKS` and `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` set as
above; the pick queue holds `--base`, `--base2` and
`--clip`, in that order. It makes and edits a short, exports it, stops the app,
starts it again and checks that the project reopens as it was left. It prints
one line per step and exits with a non-zero code at the first check that does
not hold. It writes these files to the output directory:

- `m1-windows.mp4`: the exported short;
- `description.txt`: the description the export sheet shows;
- `run.json`: the step timings, the export time, the diagnostics log at the
  start and end of each launch, and the clips before and after the restart (file
  names only, no paths);
- `preview-3s.png`: the middle of the preview at 3 s, the part whose colours
  the script counts, and a screenshot of the page for a step that failed.

It always stops the app it started, also on Ctrl+C, and every wait has a time
limit. It never deletes projects, so each run leaves its project in the app.
Then, from the output directory, check the file with:

```sh
ffprobe -v error -show_entries stream=codec_name,profile,width,height,r_frame_rate,duration,sample_rate,channels -of compact m1-windows.mp4
```

"Save copy", "Show in folder" and watching the result for lip sync need a
person; the proof lists them.

### The Milestone 2 proof script

`scripts/proof-m2.mjs` drives the same release build through adding music, the
volumes and an export, the way the
[Milestone 2 proof](proofs/2026-12-milestone-2-sound.md) records. It needs what
the Milestone 1 script needs (Windows, `npm ci`, a release build, `ffprobe` and
`ffmpeg` on the `PATH`, port 9333 free), and shares its driving code in
`scripts/lib/app-driver.mjs`. Run it from the repository's root:

```sh
node scripts/proof-m2.mjs --base <video> --music <audio file> --out <directory> [--tone <Hz>]
```

- `--base`: a video to make the short from. Choose one whose own sound is quiet
  at the tone's frequency.
- `--music`: an audio file that carries the tone, such as
  `tests/fixtures/music.mp3`.
- `--out`: the directory the files are written to.
- `--tone`: the frequency to measure, in Hz; 440 unless given.

The pick queue holds `--base` and then `--music`. The script makes a short and
exports it without music, adds the music through the Music sheet, credits it,
sets Music to 60 % with "Lower music while you talk" off, exports again, and
checks the second file with `ffprobe` and `ffmpeg`: 1080×1920 H.264, AAC-LC
48 kHz stereo, each as long as the project, with clearly more energy at the tone
than the first export. It also checks the description and that the web view made
no request to ncs.io. It prints pass or fail for each check and exits with 0
only when all pass. It writes `no-music.mp4`, `m2-windows.mp4`,
`description.txt`, `run.json` and some screenshots to the output directory. It
never presses "Open ncs.io" and, like the Milestone 1 script, never deletes
projects. It cannot hear: listening to the preview is a hand check.

### The Milestone 3 proof script

`scripts/proof-m3.mjs` drives the same release build through image search, a
file from a link, paste and drop, and an export, the way the
[Milestone 3 proof](proofs/2026-12-milestone-3-images-and-links.md) records. It
needs Windows, `npm ci`, a release build from `npm run tauri build`, FFmpeg's
`ffprobe` on the `PATH` and port 9333 free, and shares its driving code in
`scripts/lib/app-driver.mjs`. There is no npm script for it. Run it from the
repository's root:

```sh
node scripts/proof-m3.mjs --base <video> --out <directory>
```

- `--base`: a video to make the short from. Its path must not contain `;`.
- `--out`: the directory the files are written to.

Before the app, the script starts a stand-in server,
`scripts/lib/stub-sources.mjs`, on `127.0.0.1` at a free port, and starts the
app with that origin in `SOCIAL_SYNC_AUTOMATION_ORIGIN` and `--base` in
`SOCIAL_SYNC_AUTOMATION_PICKS`. The stand-in answers with the saved responses in
`src-tauri/tests/fixtures/sources/` and serves the files the checks fetch, so no
request goes to a real site. The script's header comment lists its twelve
checks. It prints pass or FAIL for each and exits with 0 only when all pass. It
writes `m3-windows.mp4`, `description.txt`, `run.json` and some screenshots to
the output directory, and, like the earlier scripts, never deletes projects.
Searching the real services, a real link, a paste from a browser and a drop from
Explorer are hand checks.

## How CI builds the apps

Two workflows live in `.github/workflows/`:

- **`ci.yml`** runs on pushes to `main` and on pull requests: `npm run lint`,
  `npm run typecheck` and `npm test` on Ubuntu, and `cargo fmt --check`,
  `cargo clippy -- -D warnings` and `cargo test` on Ubuntu with Tauri's Linux
  packages. `npm run test:export` is not part of it: it needs an installed
  Microsoft Edge, so it runs in the Windows job of `build.yml`, before the
  installer is built.
- **`build.yml`** runs on pushes to `main`, on pull requests and on manual
  dispatch, and produces three artifacts, each kept for 14 days:

| Artifact                   | Contents                   | Runner           |
| -------------------------- | -------------------------- | ---------------- |
| `social-sync-windows`      | NSIS installer (`.exe`)    | `windows-latest` |
| `social-sync-android`      | `social-sync-debug.apk`    | `ubuntu-latest`  |
| `social-sync-ios-unsigned` | `social-sync-unsigned.ipa` | `macos-26`       |

To download one, open the repository's **Actions** tab, pick a successful
**Build** run and scroll to **Artifacts**. GitHub serves each artifact as a
`.zip` and asks you to sign in first.

The Android and iOS projects (`src-tauri/gen/android`, `src-tauri/gen/apple`)
are git-ignored and generated fresh in every run with `tauri android init` and
`tauri ios init`.

### The speech engine's build settings

whisper.cpp is compiled for every target (`cfg(speech_engine)` in
`src-tauri/build.rs` and the `whisper-rs` dependency's target in `Cargo.toml`
name them; narrowing both leaves the engine out of a target, and the app then
says captions are not available). `whisper-rs-sys` passes every `GGML_*`,
`WHISPER_*` and `CMAKE_*` variable to whisper.cpp's CMake build.
`src-tauri/.cargo/config.toml` holds the settings every build needs:

- `GGML_NATIVE=OFF`, so ggml is not tuned to the building machine's processor.
  x86 builds then require AVX2, FMA and F16C, which nearly every Windows 11
  computer has.
- On Windows, a static C runtime (`+crt-static`), so whisper.cpp's C++ library
  is linked in and the app does not need the Visual C++ Redistributable
  (`MSVCP140.dll`).
- `IPHONEOS_DEPLOYMENT_TARGET=17.0` for the cargo build inside Xcode, equal to
  `bundle.iOS.minimumSystemVersion` in `tauri.conf.json`. The minimum iOS
  version is 17.0 from Milestone 4 on.

The CI jobs install or check CMake and libclang. The Android job also gives
bindgen the NDK's sysroot for each target (`BINDGEN_EXTRA_CLANG_ARGS_<target>`),
builds whisper.cpp for API level 24 (`CMAKE_SYSTEM_VERSION`, the app's
`minSdkVersion`), and copies each ABI's `libc++_shared.so` from the NDK into the
generated project's `jniLibs` after `tauri android init`, because whisper.cpp
links the shared C++ library and Android does not provide it. A local Android
build needs the same.

### Android

The job installs JDK 17, uses the Android SDK and the NDK pinned in
`build.yml` (`NDK_VERSION`), adds the four Android Rust targets, then runs:

```sh
npm run tauri android init
npm run tauri android build -- --apk --debug
```

Without `--split-per-abi`, Tauri builds one **universal** APK containing all
four ABIs. It is a debug build, so Gradle signs it with the Android debug key
and it installs without a release keystore. The job sets
`CARGO_PROFILE_DEV_STRIP=debuginfo`: with the Rust debug info left in, the
universal APK came to about 450 MB. The job prints `aapt2 dump badging`
for the APK, fails unless the package name is `io.github.rainbowiris323.socialsync`,
checks the signature with `apksigner verify`, and fails unless each of the
four ABIs has the app's library and `libc++_shared.so`.

To install it, copy the `.apk` to the device and open it (Android asks you to
allow installs from that source), or run `adb install social-sync-debug.apk`.

Each CI run signs the APK with a fresh debug key, because the runner generates
a new one every time. Android refuses an update signed with a different key, so
uninstall an installed build before installing a newer one.

### iOS (unsigned)

iOS builds come out **unsigned** and are installed through
[SideStore](install-sidestore.md), which signs them on the phone with the
installer's own Apple ID. No Apple Developer Program membership or signing
secret is involved.

The job runs on `macos-26` with its default Xcode, adds the `aarch64-apple-ios`
Rust target and XcodeGen, then runs:

```sh
npm run tauri ios init
npm run tauri ios build -- --target aarch64 --no-sign
```

`--no-sign` (Tauri CLI 2.13) archives the app with code signing disabled and
zips the archived `.app` as `Payload/Social Sync.app` into an `.ipa`, skipping
Xcode's export step, which is the part that needs a signing identity.

Calling `xcodebuild` directly with `CODE_SIGNING_ALLOWED=NO` does not work on
its own: the generated project's Rust build phase runs `tauri ios xcode-script`,
which fetches its options from a local server that only a running
`tauri ios build` or `tauri ios dev` provides, and stops with an error
otherwise.

The job then unzips the `.ipa` and fails unless it holds exactly one
`Payload/*.app` whose main executable is arm64 only and built for the iOS
device platform (`lipo`, `vtool`), and whose `Info.plist` has
`CFBundleIdentifier` `io.github.rainbowiris323.socialsync` and the usage strings below
(`PlistBuddy`).

This route works. It was proven on the `macos-26` runner (Xcode 26.6, iOS SDK
26.5, Tauri CLI 2.13.1) in December 2026. The build takes about five minutes.
`tauri ios init` and `tauri ios build` only warn that no code signing
certificate or development team is set. The CLI writes
`src-tauri/gen/apple/build/arm64/Social Sync.ipa`. It holds an unsigned
`Payload/Social Sync.app` whose main executable is a thin arm64 binary for the
iOS platform (minimum iOS 15.0 then; 17.0 since Milestone 4), and the usage
strings below are present in its `Info.plist`. Running it on a real device through SideStore is checked
separately, in the milestone's device proof.

### iOS usage strings

`<input type="file">` on iOS offers the photo library and "Take Photo or
Video". iOS ends an app that reaches for the camera, microphone or photo library
without a usage string, so `src-tauri/Info.ios.plist` adds
`NSCameraUsageDescription`, `NSMicrophoneUsageDescription` and
`NSPhotoLibraryUsageDescription`. The Tauri CLI merges that file into the
generated `Info.plist`; edit it there, never in `src-tauri/gen/apple`.

No Android manifest permissions are added. Picking an existing file through the
system picker grants access to that file alone; whether the picker also offers
the camera without a `CAMERA` permission has not been checked on a device.

## Adding Android Studio later

When a machine with Android Studio is available:

1. Install Android Studio and, in its SDK Manager, the Android SDK Platform,
   Platform-Tools, Build-Tools, Command-line Tools and NDK (Side by side).
2. Set `JAVA_HOME` (Android Studio's bundled JBR works), `ANDROID_HOME` and
   `NDK_HOME` as described on the Tauri prerequisites page, and add the four
   Android Rust targets with `rustup target add`.
3. Run `npm run tauri android init`, then `npm run tauri android dev` to run on
   an emulator or a USB-connected device, or open the project with
   `npm run tauri android build -- --open`.
4. Once the generated project needs local changes (icons, manifest entries,
   signing), remove `src-tauri/gen/android` from `.gitignore` and commit it, and
   drop `tauri android init` from `build.yml`.

The same applies to iOS and `src-tauri/gen/apple` once a Mac is available.
