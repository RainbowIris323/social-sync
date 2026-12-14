# Third-party notices

Social Sync is released under the [MIT licence](LICENSE). The built app also
contains the following third-party software, under its own licence. The full
licence texts ship inside the app, in its frontend bundle under `licenses/`, and
are copied there from the installed packages by the build (`vite.config.ts`).

## Mediabunny

- Package: [`mediabunny`](https://github.com/Vanilagy/mediabunny) (checked at
  1.66.7)
- Use: reading input media and writing the exported MP4
- Licence: Mozilla Public License 2.0 (MPL-2.0); text in
  `licenses/mediabunny/LICENSE`
- Source: <https://github.com/Vanilagy/mediabunny>

## Mediabunny AAC encoder add-on

- Package: [`@mediabunny/aac-encoder`](https://www.npmjs.com/package/@mediabunny/aac-encoder)
  (checked at 1.66.7)
- Use: encoding AAC audio on devices whose web view has no AAC encoder; loaded
  only on those devices
- Licence: Mozilla Public License 2.0 (MPL-2.0); text in
  `licenses/aac-encoder/LICENSE`
- Source: <https://github.com/Vanilagy/mediabunny/tree/main/packages/aac-encoder>

### FFmpeg AAC encoder, inside the add-on

The add-on contains a WebAssembly build of [FFmpeg](https://ffmpeg.org/)'s
native AAC encoder. FFmpeg is licensed under the GNU Lesser General Public
License version 2.1 or later (LGPL-2.1-or-later). This build enables no GPL,
version 3 or nonfree components.

- Licence texts: `licenses/aac-encoder/ffmpeg/COPYING.LGPLv2.1` and
  `licenses/aac-encoder/ffmpeg/LICENSE.md`
- Source and rebuild instructions: the add-on's README (section "Building and
  development" and "Provenance") names the unmodified FFmpeg commit, the
  Emscripten version and the exact commands, so the encoder can be rebuilt
  from source or replaced with a modified FFmpeg.

## reqwest

- Package: [`reqwest`](https://crates.io/crates/reqwest) (Rust crate, checked at
  0.12.28)
- Use: searching image services and fetching images and files from links, in
  the Rust core only
- Licence: MIT or Apache-2.0, at your option (the app uses it under the MIT
  licence)
- Source: <https://github.com/seanmonstar/reqwest>

## ring

- Package: [`ring`](https://crates.io/crates/ring) (Rust crate, checked at
  0.17.14, through reqwest's TLS support)
- Use: the cryptography behind secure (https) connections
- Licence: Apache-2.0 and ISC, both apply (parts of the code come from
  BoringSSL under the ISC licence)
- Source: <https://github.com/briansmith/ring>

## rustls-webpki

- Package: [`rustls-webpki`](https://crates.io/crates/rustls-webpki) (Rust
  crate, checked at 0.103.17, through reqwest's TLS support)
- Use: checking a site's certificate on secure (https) connections
- Licence: ISC
- Source: <https://github.com/rustls/webpki>

## subtle

- Package: [`subtle`](https://crates.io/crates/subtle) (Rust crate, checked at
  2.6.1, through reqwest's TLS support)
- Use: constant-time comparisons inside the TLS code
- Licence: BSD-3-Clause
- Source: <https://github.com/dalek-cryptography/subtle>

## Tauri opener plugin

- Packages: [`tauri-plugin-opener`](https://crates.io/crates/tauri-plugin-opener)
  (Rust crate, checked at 2.7.3, in the build for every platform) and
  [`@tauri-apps/plugin-opener`](https://www.npmjs.com/package/@tauri-apps/plugin-opener)
  (checked at 2.7.3)
- Use: showing a saved export in its folder on desktop, and opening
  `https://ncs.io/free-music` in the system browser on every platform
- Licence: MIT or Apache-2.0, at your option (the app uses it under the MIT
  licence)
- Source: <https://github.com/tauri-apps/plugins-workspace>

## Tokio

- Package: [`tokio`](https://crates.io/crates/tokio) (Rust crate, checked at
  1.54.2; Tauri already uses it)
- Use: waiting on the network, time-outs and cancelling a fetch, in the Rust
  core
- Licence: MIT
- Source: <https://github.com/tokio-rs/tokio>

## untrusted

- Package: [`untrusted`](https://crates.io/crates/untrusted) (Rust crate,
  checked at 0.9.0, through reqwest's TLS support)
- Use: reading certificate data safely inside the TLS code
- Licence: ISC
- Source: <https://github.com/briansmith/untrusted>

## webpki-roots

- Package: [`webpki-roots`](https://crates.io/crates/webpki-roots) (Rust crate,
  checked at 1.0.12, through reqwest's TLS support)
- Use: the bundled list of certificate authorities a secure (https) connection
  is checked against, the same on every platform
- Licence: CDLA-Permissive-2.0 (the data comes from Mozilla's CA list)
- Source: <https://github.com/rustls/webpki-roots>

## whisper.cpp and ggml

- Package: [whisper.cpp](https://github.com/ggml-org/whisper.cpp) 1.8.3 with
  its ggml library, C and C++ source bundled in `whisper-rs-sys` and compiled
  into the Rust core
- Use: turning speech into words with times, on the device, for captions
- Licence: MIT
- Source: <https://github.com/ggml-org/whisper.cpp>

## whisper-rs

- Packages: [`whisper-rs`](https://crates.io/crates/whisper-rs) (Rust crate,
  checked at 0.16.0) and
  [`whisper-rs-sys`](https://crates.io/crates/whisper-rs-sys) (Rust crate,
  checked at 0.15.0, through whisper-rs)
- Use: calling whisper.cpp from the Rust core
- Licence: Unlicense (public domain dedication)
- Source: <https://codeberg.org/tazz4843/whisper-rs>

## Zod

- Package: [`zod`](https://www.npmjs.com/package/zod) (checked at 4.6.7)
- Use: checking project files when they are opened and before they are saved
- Licence: MIT
- Source: <https://github.com/colinhacks/zod>
