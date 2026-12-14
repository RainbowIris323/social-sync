# 4. Image and music sources

## Context

Google's image-search service is closed to new users and shuts down on
1 Jan 2027. NCS has no official service. Both depend on sites that can change
without notice.

## Decision

For images, use built-in search of Openverse, Wikimedia Commons and Pexels, with
credit filled in automatically, plus paste, drag or share-in of any image or
image link. Each user enters their own free Pexels key; Pexels stays hidden
until a key is present. On iOS, only paste and the file/photo picker are
supported (no share extension).

For NCS music, read the ncs.io site (search page and track download link)
behind one small module.

## Consequences

- Openverse and Wikimedia Commons need no key.
- The NCS reader can break when the site changes; isolating it keeps the fix to
  one place.
- All third-party requests are made by the Rust core, each source behind its
  own interface with tests against saved sample responses.
