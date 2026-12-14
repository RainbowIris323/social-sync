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

## Zod

- Package: [`zod`](https://www.npmjs.com/package/zod) (checked at 4.6.7)
- Use: checking project files when they are opened and before they are saved
- Licence: MIT
- Source: <https://github.com/colinhacks/zod>
