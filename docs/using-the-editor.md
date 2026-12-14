# Using the editor

Social Sync turns videos on your device into one vertical short, 1080 by 1920,
and gives you an MP4 to post yourself. It never posts for you and never goes
online to do its work.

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
layer of overlays (Overlay 1, Overlay 2 and so on) and a row for Text.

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

Overlay clips play without their sound, in the preview and in the export: the
sheet says so for a video. The sound your short carries is the sound of the
clips on the Video row.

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

## Export

Press **Export** in the top bar. The export starts at once and shows a progress
ring, then three steps: checking the device, rendering the video and sound, and
writing the file. The file is an MP4 with H.264 video and AAC sound.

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
overlay, one per line (each name once, however many overlays use it). Press
**Copy** to put it on your clipboard. If the device will not let the app copy,
the text is selected and the button says **Select and copy**, so you can copy it
yourself. The count under it shows how many characters it is, for platforms that
limit them.

## If a file is missing

On a computer a project uses each video and image where it is; on a phone it
uses its own copy. If a file the project uses was moved, renamed or deleted,
the project still opens. A bar under the top bar names it:
**Missing file:** and the file's name, or **Can't read** and the name with the
reason when the file is there but cannot be opened. The preview shows a grey
"Missing media" box where it would be, and **Export** does not start until the
file is found or removed. Each file has two buttons:

- **Locate** lets you choose the file again, or another copy of it. On a phone
  the new file is copied into the app first, with its progress and a Cancel
  button. The file must be the same kind (a video for a video, an image for an
  image). A video must also have the same shape, so that your reframes and
  crops still fit, and be at least as long as the part of it your project uses.
  If it is not, the bar says why and nothing changes. Once it fits, the file's
  line goes away. Locating is not an edit, so there is nothing to undo.
- **Remove from project** takes the file out, with every clip and overlay that
  uses it, as one step that **Undo** brings back. Removing a Video clip closes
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
