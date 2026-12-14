# Installing Social Sync on iOS with SideStore

Social Sync for iOS is published as an **unsigned** `.ipa`. It is not on the
App Store and has no developer signature. [SideStore](https://sidestore.io/)
signs it on your iPhone or iPad with your own Apple ID and installs it.

SideStore's own documentation is the authority for setting it up and fixing
problems: <https://docs.sidestore.io/docs/intro>. This page only covers the
Social Sync part.

## Before you start

- Install SideStore by following its
  [prerequisites](https://docs.sidestore.io/docs/installation/prerequisites) and
  [install](https://docs.sidestore.io/docs/installation/install) guides. This
  needs a computer once, an Apple ID and Wi-Fi.
- SideStore installs and refreshes apps through the LocalDevVPN app; keep it
  connected while you do either (see SideStore's prerequisites page).

## Download the .ipa

1. Open the repository's **Actions** tab on GitHub and choose the **Build**
   workflow.
2. Open the most recent successful run for the build you want. While a pull
   request is open, its build is on the **Build** run for the pull request: in
   **Actions → Build**, pick the latest run for the pull request's branch.
   After the pull request is merged, use the latest run on `main`.
3. Under **Artifacts**, download `social-sync-ios-unsigned`. GitHub asks you to
   sign in, and keeps artifacts for 14 days. Once they have expired, someone
   with write access to the repository can press **Run workflow** on the
   **Build** workflow (choosing the branch) to produce a fresh artifact.
4. The download is a `.zip`. Open it in the Files app (tap it to extract) to get
   `social-sync-unsigned.ipa`, and keep it somewhere in Files.

## Add it in SideStore

1. Connect LocalDevVPN.
2. Open SideStore, go to **My Apps** and tap **+**.
3. Choose `social-sync-unsigned.ipa` from Files and wait for SideStore to sign
   and install it.

If something fails, check SideStore's
[common issues](https://docs.sidestore.io/docs/troubleshooting/common-issues)
and [FAQ](https://docs.sidestore.io/docs/faq).

## Limits of a free Apple ID

These come from Apple's rules for free accounts, which SideStore works within
([SideStore FAQ](https://docs.sidestore.io/docs/faq)):

- **Apps expire after 7 days unless refreshed.** SideStore refreshes in the
  background, and you can refresh by hand by tapping the day counter next to an
  app in **My Apps**. An expired app stops opening until it is refreshed or
  reinstalled.
- **At most 3 active apps at a time**, and SideStore itself counts as one, so
  Social Sync leaves room for one more.
- **At most 10 app IDs per week.** Each different app you install uses one.
