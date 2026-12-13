# 3. No automatic posting

## Context

The app was inspired by a closed iOS app that posts for the user. TikTok blocks
personal posting tools, X charges per post, and every platform needs a
developer account.

## Decision

Social Sync produces the finished video and never posts. The user posts by hand.
After export the app shows the file, a ready-to-copy description (source
credits, the NCS credit text, hashtags), and a share button on phones or "show
in folder" on PC.

## Consequences

- No account connection, no scheduling and no image or text posts.
- No developer accounts, API keys for posting, or per-post costs.
- The export sheet carries the credit text, so manual posting stays easy and
  correct.
