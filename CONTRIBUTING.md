# Contributing

Thanks for helping. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) first.

## Prerequisites

- Node.js and npm (pnpm is not used)
- A stable Rust toolchain with `rustfmt` and `clippy`
- The [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/) for your platform

Install dependencies with `npm install`. Android and iOS projects are generated
in CI, so you do not need those toolchains locally.

## Checks

Run these before opening a pull request; CI runs the same:

```sh
npm run lint
npm run typecheck
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

`npm run format` applies Prettier.

`npm run test:export` encodes real MP4 files through WebCodecs in your
installed Microsoft Edge (headless, through Playwright's `msedge` channel),
because Playwright's own Chromium has no H.264 or AAC encoder. CI runs it in the
Windows job of the Build workflow, whose runner has Edge; run it locally too
when you change `src/engine/`. Its fixtures in
`tests/fixtures/` are rebuilt with `node scripts/make-fixtures.mjs`, which needs
`ffmpeg` and `ffprobe` on your `PATH`. `tests/support/` holds code the browser
tests share: `assetSim.ts` is a Vite plugin, loaded by
`vitest.browser.config.ts`, that serves the fixtures at `/asset-sim/` the way
Tauri's asset protocol serves media (byte ranges of at most 4096 bytes, `416`,
`404`) and logs every request at `/asset-sim/__log`.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`,
`fix:`, `docs:`, `chore:`, `ci:`, `test:`. Keep each commit focused.

## Documentation comments

Every exported TypeScript symbol needs a TSDoc comment, and every public Rust
item and every Tauri command needs a rustdoc comment. ESLint checks TSDoc
syntax.

## Architecture rules

Read [docs/architecture.md](docs/architecture.md). In short: keep project and
layout maths pure, make network calls to third-party sites only from the Rust
core, and put each external source behind one interface with tests against
saved sample responses.

## Licence

By contributing you agree your work is released under the [MIT licence](LICENSE).
Do not add GPL dependencies.
