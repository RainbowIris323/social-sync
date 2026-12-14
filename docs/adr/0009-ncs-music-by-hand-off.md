# 9. NCS music by hand-off

Status: Accepted, 2026-12-14.

## Context

[NoCopyrightSounds](https://ncs.io/) (NCS) releases music that independent
creators may use for free if they credit the track. The original design, and
the approved mockup of the editor, showed an NCS browser inside the app, with a
search field, filter chips and a list of tracks to preview and add.

NCS's [usage policy](https://ncs.io/usage-policy) lets independent creators use
its music on YouTube, Twitch, Facebook, Instagram, Snapchat and TikTok when they
credit the track. As the maintainer read it on 2026-12-14, the credit has this
form:

```text
Song: Artist - Title [NCS Release]
Music provided by NoCopyrightSounds
Free Download/Stream: https://ncs.io/<track>
```

and on TikTok, Instagram and YouTube Shorts the creator also tags
`@nocopyrightsounds` and `#ncs`.

NCS's [terms](https://ncs.io/usage-policy/terms), in the section "Using ncs.io
fairly", ask people not to misuse the site, and name downloading in bulk or by
automated means, scraping, using bots, and getting round limits or security. As
read on the same date, the site's `robots.txt` disallows its download address,
and NCS has no public programming interface for its library.

## Decision

- **The app never reads ncs.io.** It makes no request to NCS or any other
  third-party site. It only asks the system to open
  `https://ncs.io/free-music` in the system browser (`NCS_URL` and
  `openExternal`, `src/platform/openExternal.ts`), from the "Open ncs.io" button
  in the Music sheet.
- **The person does the download.** They choose a track on the site, download
  it in the browser, and press "Copy credit" on the track's page. In the app
  they press "Choose a music file" in the Music sheet to pick the downloaded
  file, and paste the credit into the music item's "Credit, added to your
  description" field. The app takes the file like any other music file and
  keeps the credit as the person typed it.
- **The description carries the credit.** The export's description lists each
  music item's credit once under `Music:`, and, when a credit names
  NoCopyrightSounds in any letter case, ends with the line
  `@nocopyrightsounds #ncs` (`buildDescription`, `src/project/description.ts`).
  The app does not know which platform the person will post to, so the line is
  there for every NCS credit; the person may delete it where it does not apply.
- **The opener is narrow.** The app's capability for the main window allows
  `opener:allow-open-url` for `https://ncs.io/*` only
  (`src-tauri/capabilities/default.json`), and `tauri-plugin-opener` is
  registered on every platform (`src-tauri/src/lib.rs`). If the system cannot
  open the address, the app says "Couldn't open the browser. Go to
  ncs.io/free-music."

This departs from the design and the mockup, which showed an in-app library.
The design was revised on 2026-12-14 (builder's call 4), and the Music sheet is
built as the revised design says, with the mockup's visual patterns but without
its search field, filter chips or track list.

## Consequences

- Adding NCS music takes more steps than an in-app library would: open the site,
  download, come back, choose the file, paste the credit. It works the same on a
  computer and a phone, and it keeps working when NCS changes its site.
- The app cannot tell that a file is an NCS track, or that the pasted credit
  matches it. It trusts what the person pastes. The tag line appears only when a
  credit contains "NoCopyrightSounds"; a track with no credit adds nothing to
  the description.
- A credit is not permission. Whether a track may be used on a given platform is
  for the person to check against NCS's current policy; the README says the
  same of any music.
- An in-app NCS library stays possible only with NCS's written permission or an
  official programming interface. If NCS offers either, this decision can be
  revisited.
- The app's own network use stays at none for music. The Milestone 2 proof
  records that the web view made no request to ncs.io during the run; it did not
  press "Open ncs.io".

## Alternatives rejected

- **Read the site's pages and download links from the app.** It is against the
  terms ("scraping", "by automated means"), the site disallows its download
  address to robots, and it would break whenever the site changes.
- **Bundle tracks with the app.** That would be redistributing the tracks. The
  usage policy is for creators who use a track in their own videos.
- **Wait for permission before building any music.** Music files from the device
  work for any source, so Milestone 2 does not depend on NCS at all.
