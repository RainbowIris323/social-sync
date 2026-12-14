# Using the editor

Social Sync turns videos on your device into one vertical short, 1080 by 1920,
and gives you an MP4 to post yourself. It never posts for you and never goes
online to do its work. The one thing it does with the internet is open
ncs.io in your browser when you ask it to (see "Music from NCS").

## Projects

The home screen lists your projects, newest edit first. Each one has a picture
from its first clip, its length and when you last changed it. Open one to keep
editing. The "More" button on a project lets you rename or delete it.

Everything you do is saved as you go on this device. The top bar says "Saved on
this device" when it is safe. You do not press Save.

## Start a short from a video

Press **New short** (or **New short from a video** the first time) and choose a
video from your device. A screen recording works the same way.

On a computer the video stays where it is, so do not move or delete it while
you are working on the project. On a phone the app **copies** the video into
itself first, because the phone does not let an app keep using a file from your
gallery. The copy shows its progress and has a Cancel button. A long video takes
a moment, and the copy uses as much space as the original.

Formats that work are MP4, MOV and WebM with video your device can play. The
safest choice is H.264, which nearly every phone and computer makes.

Three messages you may see:

- **"This device cannot decode the video's hevc codec. Convert it to H.264 (MP4)
  and try again."** Some phones record in HEVC (also called H.265), and some
  devices cannot play it. The app tells you before copying anything. Convert the
  video to H.264, or set your camera to record in the most compatible format,
  and choose it again.
- **"This is an HDR video. Its colours may look flatter here than in your
  gallery."** This is a warning, not a refusal. The video is used, but HDR
  colours are squeezed into normal ones, so they can look duller.
- **"This video is too short to use. Choose one at least 0.2 seconds long."** No
  clip or overlay can be shorter than that.

You may also be told that a video has no sound, or that the device cannot read
its sound. Either way the video is still used, and the export is silent where
there is no sound.

## The preview and the timeline

The preview shows your short as it will be exported. Press play under it to
watch. The timeline below has a row for your videos (Video), a row for each
layer of overlays (Overlay 1, Overlay 2 and so on), a row for Text and, once
you add music, a row for Music.

- **Select** a clip by pressing it. The details of the selected clip show in the
  bar above the timeline, and on a wide window in the panel on the right.
- **Scrub** by dragging along the ruler at the top of the timeline. The preview
  follows.
- **Split** cuts the selected video clip in two at the playhead. Move the
  playhead into the clip first.
- **Trim** by dragging the handles at either end of the selected clip.
- **Delete** removes the selected clip or item.
- **Undo** and **Redo** are in the top bar. Every edit is one step, and a drag is
  one step however long it was. A short message with Undo also appears after
  some changes.

## Add more videos and change their order

Press **Add video** after the last clip in the Video row and choose another
video. It joins the end. To change the order, select a clip and press **Move
earlier** or **Move later** in the clip's details.

## Reframe each clip

Your videos are usually wide and the short is tall, so each clip has its own
**Reframe**. Select a clip and press **Reframe**, then choose how it fills the
screen:

- **Crop to fill** fills the whole screen with part of the picture. Drag the
  frame to choose what stays in view, and use the zoom slider to come in closer.
- **Fit with blur** shows the whole picture, with a blurred copy of it filling
  the rest. You can switch the background to **Dark** instead.
- **Stacked** splits the screen into two parts, the top and the bottom, each
  showing a part of the picture you drag into place. Turn off **Second part**
  to use a blurred copy below instead.

Press **Apply** to keep the change or **Cancel** to leave things as they were.

## Overlays

An overlay is a video or an image that sits on top of your clip, by default
above the speaker's head. Press **Overlay**, then **Choose a video or image**
(or pick one from "Recent on this device"), and set:

- **Part to use**, for a video: which stretch of it plays.
- **Crop** to the slot: drag to move the crop and use the zoom to change it.
- **Source credit**: who made the clip or image. It shows at the bottom left of
  the overlay, and it goes into your description when you export.

A video overlay that has sound plays it, in the preview and in the export: see
"Overlay sound" below.

Press **Add to slot** to place it. An overlay plays where the playhead is and
for as long as the part you chose. Drag it on the timeline to move it. Select it
and drag its ends to change how long it shows. To change one later, select it
and press **Overlay**.

**A credit is not permission.** Naming the source is good practice, but it does
not give you the right to reuse someone's clip. What you publish is your
decision and your responsibility, so check the licence or terms first.

### Layers

Overlays that show at the same moment sit on separate layers. Open an overlay
and use **Bring forward** and **Send backward** to change which one is on top.
At most **four overlays** can show at the same moment. A phone can decode only a
few videos at the same time, and the preview and the export both need each
overlay's video running. If a spot already has four, move the playhead or delete
one.

## Title and text

Press **Text** and choose **Title banner** or **Free text**, then type your
words. The title sits across the bottom edge of the overlay slot. Free text can
be dragged anywhere on the preview, and dragged by a corner to resize. Pick a
look from the four styles: Banner, Tape, Outline and Shadow. Press **Done** to
finish. On the timeline, drag text to move it, or select it and drag its
ends to change how long it shows.

## Add music

Press **Music** in the tool bar and then **Choose a music file** ("MP3, M4A or
WAV from this device"). On a computer the file stays where it is, as a video
does; on a phone the app copies it in, with progress and a Cancel button.

The music goes on its own row, Music, and the app selects it and closes the
sheet. A new piece of music:

- starts at the very beginning, at the playhead or right after the last piece:
  the first of these, in that order, where the row is free and has room for at
  least 0.2 seconds of music;
- runs to the end of the file, the end of the video or the next piece of music,
  whichever comes first;
- fades out over its last 1.5 seconds (less if it is shorter).

If no room is left, the toast says **The music track is full. Remove or shorten
a track first.** Music files you already added to this project are listed under
"In this project" in the same sheet, each with an **Add** button.

A file is refused, with a sentence, when it has no sound in it (**This file has
no sound in it. Choose a music file.**), when the device cannot read its sound
(**This device cannot read this file's** and the codec's name **sound. Convert it
to MP3 or M4A and try again.**) or when it is under one second long (**This sound
is too short to use. Choose one at least 1 second long.**).

With a piece of music selected, its details show in the bar above the timeline
(on a wide window, in the panel on the right):

- **Credit, added to your description**: see "Music from NCS". Until you change
  it, it holds the file's name without its extension.
- **Fade in** and **Fade out**: each is on or off, and on means 1.5 seconds. A
  new piece starts with Fade out on.
- **Split** cuts it in two at the playhead (the first part then ends without a
  fade out, and the second starts without a fade in), and **Delete** removes it.

On the timeline, drag the selected music to move it and drag its ends to trim
it. Trimming the start moves the part of the file that plays with it, so the
music stays in step with the video. Music cannot overlap other music, and it
cannot be dragged past the end of the video or trimmed past the ends of its
file.

## Music from NCS

[NCS](https://ncs.io/) (NoCopyrightSounds) lets creators use its music for free
on YouTube, Twitch, Facebook, Instagram, Snapchat and TikTok if they credit the
track. Social Sync does not browse or download from NCS: the site's terms do not
allow downloading by automated means ([why](adr/0009-ncs-music-by-hand-off.md)).
You do the download, and the app carries the credit.

1. In the Music sheet, press **Open ncs.io**. Your browser opens NCS's page of
   free music. If it cannot open, the app says **Couldn't open the browser. Go to
   ncs.io/free-music.**
2. Find a track and download it there.
3. On the track's page, press **Copy credit**.
4. Back in Social Sync, press **Choose a music file** and pick the file you
   downloaded.
5. With the music selected, paste the credit into **Credit, added to your
   description**. It is kept when you leave the field.

When you export, the description lists the credit under **Music:**, and, because
the credit names NoCopyrightSounds, adds the line `@nocopyrightsounds #ncs` at
the end. NCS asks creators to tag its account and `#ncs` on TikTok, Instagram
and YouTube Shorts; the app does not know where you will post, so the line is
always there for an NCS credit, and you can delete it from your post where it is
not needed. Any other music's credit is listed under **Music:** the same way,
without the tag line.

The app cannot tell that a file came from NCS or that the credit you paste
belongs to it. **A credit is not permission:** check NCS's usage policy for the
platform you post to.

## Volumes

Press **Volume** in the tool bar. The sheet has three sliders, each from 0 % to
150 %:

- **Your voice**: the sound of the clips on the Video row. It starts at 100 %.
- **Overlay clips**: the sound of video overlays that have sound. It starts
  at 40 %.
- **Music**: it starts at 18 %.

Opening the sheet does not pause the preview, and the sheet has its own Play and
Pause button, left of **Done**, so that you can listen while you change a
volume. Press **Done** to close it. You can move a slider while the preview
plays and hear the change a moment later (under a second). Each change, or a whole drag,
is one step for **Undo**. The volumes are saved with the project and used by the
export.

If the voice, the overlay clips and the music are all turned up, the sum would
be louder than a file can hold. The app bends the loudest peaks smoothly so
that they stay inside the limit instead of breaking up; very high volumes can
still sound crowded.

### Lower music while you talk

In the Volume sheet, **Lower music while you talk** ("Music dips under speech,
rises in pauses") is on by default. While the voice is speaking, the music drops
to half its level, quickly, and comes back more slowly in the pauses. It listens
to the voice at the volume you set, so a voice at 0 % does not lower the music.
Switch it off to keep the music at a steady level.

## Overlay sound

A video overlay that has sound plays it, at the **Overlay clips** volume. To
silence one overlay, select it and turn **Sound** off in its details; turn it
back on to hear it again. The switch is not there for an image or for a video
without sound. Overlays in projects made before music was added stay silent
until you turn **Sound** on.

## What the sound cannot do yet

- **One music row.** Music pieces sit one after another or with gaps, never at
  the same time.
- **Music does not loop.** A short file ends where the file ends, and the rest
  of the video has no music unless you add another piece after it.
- **Music does not move when you cut the video.** Cutting or deleting part of
  the Video row does not shift the music; it keeps its place on the timeline.
  If the video becomes shorter than the music, the music is cut at the new end,
  and a piece that would be left shorter than 0.2 seconds is removed. A longer
  video does not stretch the music.
- **A device without an audio decoder.** On a device whose web view has no audio
  decoder, the preview plays only the sound of the Video row's current clip,
  without the volumes, the music or the overlay sound. That device can read only
  uncompressed WAV sound: it refuses MP3 and M4A music, and the export leaves
  out any sound it cannot read, so a video's sound can be missing from the
  export.
- **Sound that will not start.** If the device does not let the preview's sound
  start, it takes more than about 3 seconds, or it stops on an error, the
  preview plays on without sound; if one file's sound cannot be read, it plays
  without that file's sound. Either way a short message over the timeline says
  why, and the reason is also in the diagnostics list. To try the sound again,
  press Pause and then Play. If the preview stops by itself with the
  message **This device did not let the video start. Press Play again.**, press
  Play again. The export is not affected.
- **What has been tried.** Milestone 2's sound has been proven by a script on
  Windows. No script can hear, so listening to the preview, the volumes and the
  dip on a real recording is still a hand check, and nothing has yet been run on
  an iPhone or an Android phone. See the
  [Milestone 2 proof](proofs/2026-12-milestone-2-sound.md).

## Export

Press **Export** in the top bar. The export starts at once and shows a progress
ring, then three steps: checking the device, rendering the video and sound, and
writing the file. The file is an MP4 with H.264 video and AAC sound: the
voice, the unmuted overlays and the music, mixed as the preview plays them, and
exactly as long as the Video row.

- **Length limit.** A computer can export up to 15 minutes, a phone up to
  5 minutes. A longer short is not exported, and the sheet tells you its length.
- **Missing files.** If a video or image the project uses was moved or deleted,
  the export does not start and the sheet names the file. Locate it, or remove
  it from the project (see "If a file is missing" below).
- **Keep the app open.** Leave Social Sync in front until it finishes. On a
  phone, switching to another app can stop the export. If that happens the
  sheet says it was interrupted and offers **Try again**. The screen is kept
  awake while it works.
- **Stopping.** Closing the sheet stops the export. Nothing is saved.
- **If no progress shows** for 20 seconds, the sheet says the export may be
  stuck. Close it to stop, and try again.

When it finishes, the sheet says **Your short is ready**, with a player so you
can check it before you post.

### Share or save

- **Share** (on phones, and wherever the device offers it) opens the system
  share sheet, from which you can save the video to your photos or send it to
  an app.
- **Save copy** (on a computer) asks where to put the file. Afterwards the sheet
  shows **Saved to** and the place, and **Show in folder** opens it.

On a phone whose web view cannot share files (this may include Android, which
has not been tried on a phone yet), neither button appears and the sheet says
**This device can't share or save the video from the app yet.** The finished
video cannot be taken out of the app there yet, and closing the sheet discards
it.

The file is named after the project.

### The description

Under the player is a description ready to paste into your post. It starts with
the project's name, followed by **Clips used:** and the source credit of each
overlay, one per line (each name once, however many overlays use it), then
**Music:** and the credit of each piece of music (each once, in timeline order),
and, if a music credit names NoCopyrightSounds, `@nocopyrightsounds #ncs`. A
part is left out when it has nothing to list. Press
**Copy** to put it on your clipboard. If the device will not let the app copy,
the text is selected and the button says **Select and copy**, so you can copy it
yourself. The count under it shows how many characters it is, for platforms that
limit them.

## If a file is missing

On a computer a project uses each video, image and music file where it is; on a
phone it uses its own copy. If a file the project uses was moved, renamed or
deleted, the project still opens. A bar under the top bar names it:
**Missing file:** and the file's name, or **Can't read** and the name with the
reason when the file is there but cannot be opened. The preview shows a grey
"Missing media" box where a missing video or image would be, and plays without
the sound of a missing file. **Export** does not start until the file is found
or removed. Each file has two buttons:

- **Locate** lets you choose the file again, or another copy of it. On a phone
  the new file is copied into the app first, with its progress and a Cancel
  button. The file must be the same kind (a video for a video, an image for an
  image, a music file for a music file). A video must also have the same shape,
  so that your reframes and crops still fit, and a video or music file must be
  at least as long as the part of it your project uses.
  If it is not, the bar says why and nothing changes. Once it fits, the file's
  line goes away. Locating is not an edit, so there is nothing to undo.
- **Remove from project** takes the file out, with every clip, overlay and
  piece of music that uses it, as one step that **Undo** brings back. Removing a Video clip closes
  its gap, as **Delete** does, so overlays and text that sat only over it go
  too. It is not offered when the
  file is behind every clip on the Video row, because a short needs at least
  one clip: locate that file instead.

If a video stops playing in the preview, the same bar says
**"name" stopped playing** and why. Press **Reload** to look for the file and
open it again.

## If something goes wrong

When something fails, the app says so in a sentence: in the bar under the top
bar, in a message over the timeline, or in the export sheet. Many of these
offer a way to carry on, such as **Locate**, **Reload** or **Try again**.

If the top bar says **Couldn't save your changes**, the project file still holds
the last version that was saved. The app also checks each version before saving
it, and does not write one it could not open again; the reason is then in the
list below. Each change after that is tried again.

The app also keeps a list of what went wrong since it was started. To see it,
go back to the projects home and press **Developer: diagnostics** at the foot of
the screen. It shows the app's version and the platform it runs on, then the
recorded errors, newest first, each with the time it happened (the last 50 are
kept). If you report a problem, copy the version line and the errors around the
time it happened, and say what you were doing. The list is cleared when the app
closes, so copy it before you quit.
