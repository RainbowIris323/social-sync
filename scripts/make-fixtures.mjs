// Builds the tiny media fixtures in tests/fixtures/ with the local ffmpeg and ffprobe.
// Run with `node scripts/make-fixtures.mjs`; commit the results.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';

const outDir = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));
// Each fixture's size limit in bytes; a file not listed has the default.
const defaultMaxBytes = 100_000;
const maxBytesFor = { 'long.mp4': 200_000, 'music-long.mp3': 2_000_000 };

/**
 * Runs ffmpeg quietly, overwriting outputs.
 *
 * @param args - Arguments after the global options.
 */
function ffmpeg(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  });
}

/**
 * Asks ffprobe for stream fields of one kind of stream, one `key=value` line each.
 *
 * @param file - The file to probe.
 * @param streams - The stream selector, for example `v:0` or `a`.
 * @param entries - The `-show_entries` value.
 * @returns ffprobe's output, trimmed.
 */
function probe(file, streams, entries) {
  return execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      streams,
      '-show_entries',
      entries,
      '-of',
      'default=nw=1',
      file,
    ],
    { encoding: 'utf8' },
  ).trim();
}

/**
 * Throws with a message when a condition does not hold.
 *
 * @param condition - The condition to check.
 * @param message - What went wrong.
 */
function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

mkdirSync(outDir, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'social-sync-fixtures-'));

try {
  // 1 s, 320×180 test pattern with a stereo 48 kHz AAC tone.
  const landscape = join(outDir, 'landscape.mp4');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30'],
    ...['-c:a', 'aac', '-ac', '2', '-b:a', '64k'],
    ...['-shortest', '-movflags', '+faststart', landscape],
  ]);

  // 1 s, coded 320×180, left half red and right half blue, no audio. Displayed upright
  // (rotated 90° clockwise) the red half is on top and the blue half at the bottom.
  const unrotated = join(scratch, 'unrotated.mp4');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=30:duration=1'],
    ...['-vf', 'drawbox=x=160:y=0:w=160:h=180:color=blue:t=fill'],
    ...['-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30', unrotated],
  ]);
  // ffmpeg's -display_rotation is counter-clockwise, so -90 means 90° clockwise, the
  // metadata a phone writes for portrait footage. Stream copy keeps the coded frames as they are.
  const rotated = join(outDir, 'rotated.mp4');
  ffmpeg([
    '-display_rotation',
    '-90',
    '-i',
    unrotated,
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    rotated,
  ]);

  // 1 s, 320×180, no audio: red left quarter, green middle half, blue right quarter. Cover-cropped
  // to 9:16 only the green middle survives; stretched, red and blue would show at the sides.
  const bands = join(outDir, 'bands.mp4');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=30:duration=1'],
    ...[
      '-vf',
      'drawbox=x=80:y=0:w=160:h=180:color=lime:t=fill,drawbox=x=240:y=0:w=80:h=180:color=blue:t=fill',
    ],
    ...['-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30'],
    ...['-movflags', '+faststart', bands],
  ]);

  // 320×180 still image.
  const card = join(outDir, 'card.png');
  ffmpeg(['-f', 'lavfi', '-i', 'smptebars=size=320x180', '-frames:v', '1', card]);

  // 2 s, 440 Hz mono sine at 22.05 kHz (small, and exercises resampling and upmixing).
  const tone = join(outDir, 'tone.wav');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=22050:duration=2'],
    ...['-ac', '1', '-c:a', 'pcm_s16le', tone],
  ]);

  // 30 s, 320×180: red for 0–10 s, lime for 10–20 s, blue for 20–30 s, with a 440 Hz mono AAC tone
  // at 44.1 kHz (unlike landscape.mp4's 48 kHz stereo, so exports mix sound formats). A keyframe
  // every second keeps seeks short, as a phone's footage would.
  const long = join(outDir, 'long.mp4');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=30:duration=30'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=30'],
    ...[
      '-vf',
      "drawbox=x=0:y=0:w=320:h=180:color=lime:t=fill:enable='between(t,10,20)'," +
        "drawbox=x=0:y=0:w=320:h=180:color=blue:t=fill:enable='gte(t,20)'",
    ],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30', '-g', '30'],
    ...['-c:a', 'aac', '-ac', '1', '-b:a', '32k'],
    ...['-shortest', '-movflags', '+faststart', long],
  ]);

  // 2 s, 320×180, variable frame rate: the gaps between frames alternate 1/30 s and 1/10 s (30
  // frames, 15 a second on average), as phone footage's timing drifts. Sound is a stereo 48 kHz
  // AAC tone, so an export must keep it in step at a constant 30 fps.
  const vfr = join(outDir, 'vfr.mp4');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2'],
    ...['-vf', "setpts='(floor(N/2)*4+mod(N,2))/(30*TB)'", '-fps_mode', 'vfr', '-frames:v', '30'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30'],
    ...['-c:a', 'aac', '-ac', '2', '-b:a', '64k'],
    ...['-t', '2', '-movflags', '+faststart', vfr],
  ]);

  // 2 s, 320×180, whose video track starts 0.4 s after its sound, as phone footage without an
  // edit list starting at zero can: red until 1 s, then blue. The sound is silent until 1 s, then
  // a stereo 48 kHz 440 Hz tone, so the picture changes and the tone starts together at 1 s.
  // -itsoffset makes ffmpeg write an empty edit before the video, which readers honour.
  const offset = join(outDir, 'offset.mp4');
  ffmpeg([
    ...['-itsoffset', '0.4', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=30:duration=1.6'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2'],
    ...['-map', '0:v', '-map', '1:a'],
    ...['-vf', "drawbox=x=0:y=0:w=320:h=180:color=blue:t=fill:enable='gte(t,1)'"],
    ...['-af', "volume=volume=0:enable='lt(t,1)'"],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30', '-g', '30'],
    ...['-c:a', 'aac', '-ac', '2', '-b:a', '64k'],
    ...['-movflags', '+faststart', offset],
  ]);

  // 5 s, 440 Hz sine at amplitude 0.25, 44.1 kHz mono MP3: music as a download would be, at a
  // rate and channel count the export must convert. A low bitrate keeps it small.
  const musicTone = 'aevalsrc=0.25*sin(2*PI*440*t):s=44100';
  const music = join(outDir, 'music.mp3');
  ffmpeg([
    ...['-f', 'lavfi', '-i', `${musicTone}:d=5`],
    ...['-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k', music],
  ]);

  // 2 s of the same sound in stereo, with an ID3 title and an embedded 64×64 PNG cover, as NCS
  // downloads have: the cover must not make the file a video.
  const cover = join(scratch, 'cover.png');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=64x64', '-frames:v', '1', cover]);
  const musicArt = join(outDir, 'music-art.mp3');
  ffmpeg([
    ...['-f', 'lavfi', '-i', `${musicTone}:d=2`, '-i', cover],
    ...['-map', '0:a', '-map', '1:v'],
    ...['-ac', '2', '-c:a', 'libmp3lame', '-b:a', '32k', '-c:v', 'png'],
    ...['-id3v2_version', '3', '-metadata', 'title=Fixture Tone'],
    ...['-metadata:s:v', 'comment=Cover (front)', '-disposition:v', 'attached_pic', musicArt],
  ]);

  // 200 s, 44.1 kHz stereo MP3 at 64 kbit/s with an ID3 title and the same embedded cover, as long
  // as a whole NCS download: a tone at 0.25 whose pitch tells the position, 200 Hz from 0 s and
  // 100 Hz higher every 10 s (so 1700 Hz from 150 s to 160 s). The bitrate keeps it under 2 MB.
  const musicLong = join(outDir, 'music-long.mp3');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'aevalsrc=0.25*sin(2*PI*(200+100*floor(t/10))*t):s=44100:d=200'],
    ...['-i', cover, '-map', '0:a', '-map', '1:v'],
    ...['-ac', '2', '-c:a', 'libmp3lame', '-b:a', '64k', '-c:v', 'png'],
    ...['-id3v2_version', '3', '-metadata', 'title=Fixture Steps'],
    ...['-metadata:s:v', 'comment=Cover (front)', '-disposition:v', 'attached_pic', musicLong],
  ]);

  // 5 s, 880 Hz sine, 48 kHz stereo AAC in an M4A.
  const musicM4a = join(outDir, 'music.m4a');
  ffmpeg([
    ...['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=5'],
    ...['-ac', '2', '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', musicM4a],
  ]);

  const rotatedVideo = probe(rotated, 'v:0', 'stream=width,height:stream_side_data=rotation');
  check(
    rotatedVideo.split(/\r?\n/).join(' ') === 'width=320 height=180 rotation=-90',
    `rotated.mp4 must be coded 320×180 with rotation -90 (90° clockwise), got: ${rotatedVideo}`,
  );
  check(probe(rotated, 'a', 'stream=codec_name') === '', 'rotated.mp4 must have no audio track');
  check(
    probe(landscape, 'a', 'stream=codec_name') === 'codec_name=aac',
    'landscape.mp4 must have an AAC audio track',
  );
  const longAudio = probe(long, 'a', 'stream=codec_name,sample_rate,channels');
  check(
    longAudio.split(/\r?\n/).join(' ') === 'codec_name=aac sample_rate=44100 channels=1',
    `long.mp4 must have a mono 44.1 kHz AAC track, got: ${longAudio}`,
  );

  const vfrRates = probe(vfr, 'v:0', 'stream=r_frame_rate,avg_frame_rate');
  const rate = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(vfrRates)?.[1];
  check(
    rate('r_frame_rate') !== undefined && rate('r_frame_rate') !== rate('avg_frame_rate'),
    `vfr.mp4 must have a variable frame rate (r_frame_rate ≠ avg_frame_rate), got: ${vfrRates}`,
  );
  const vfrAudio = probe(vfr, 'a', 'stream=codec_name,sample_rate,channels');
  check(
    vfrAudio.split(/\r?\n/).join(' ') === 'codec_name=aac sample_rate=48000 channels=2',
    `vfr.mp4 must have a stereo 48 kHz AAC track, got: ${vfrAudio}`,
  );

  // Checked as the app reads it: Mediabunny must see the video start about 0.4 s after the sound
  // (whose first timestamp is a little below 0: the AAC encoder's priming).
  const offsetInput = new Input({ source: new FilePathSource(offset), formats: ALL_FORMATS });
  try {
    const videoStart = await (await offsetInput.getPrimaryVideoTrack())?.getFirstTimestamp();
    const audioStart = await (await offsetInput.getPrimaryAudioTrack())?.getFirstTimestamp();
    check(
      videoStart !== undefined &&
        audioStart !== undefined &&
        Math.abs(videoStart - 0.4) < 0.02 &&
        Math.abs(audioStart) < 0.05,
      `offset.mp4 must start its video at 0.4 s and its sound at 0 s, got: ${String(videoStart)} and ${String(audioStart)}`,
    );
    process.stdout.write(
      `offset.mp4 starts: video ${String(videoStart)} s, audio ${String(audioStart)} s\n`,
    );
  } finally {
    offsetInput.dispose();
  }

  const musicAudio = probe(music, 'a', 'stream=codec_name,sample_rate,channels');
  check(
    musicAudio.split(/\r?\n/).join(' ') === 'codec_name=mp3 sample_rate=44100 channels=1',
    `music.mp3 must be a mono 44.1 kHz MP3, got: ${musicAudio}`,
  );
  const artAudio = probe(musicArt, 'a', 'stream=codec_name,channels');
  check(
    artAudio.split(/\r?\n/).join(' ') === 'codec_name=mp3 channels=2',
    `music-art.mp3 must be a stereo MP3, got: ${artAudio}`,
  );
  const artCover = probe(
    musicArt,
    'v',
    'stream=codec_name,width,height:stream_disposition=attached_pic',
  );
  check(
    artCover.split(/\r?\n/).join(' ') ===
      'codec_name=png width=64 height=64 DISPOSITION:attached_pic=1',
    `music-art.mp3 must embed a 64×64 PNG cover, got: ${artCover}`,
  );
  const artTitle = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format_tags=title', '-of', 'default=nw=1:nk=1', musicArt],
    { encoding: 'utf8' },
  ).trim();
  check(artTitle === 'Fixture Tone', `music-art.mp3 must have a title tag, got: ${artTitle}`);
  const musicLongAudio = probe(musicLong, 'a', 'stream=codec_name,sample_rate,channels');
  check(
    musicLongAudio.split(/\r?\n/).join(' ') === 'codec_name=mp3 sample_rate=44100 channels=2',
    `music-long.mp3 must be a stereo 44.1 kHz MP3, got: ${musicLongAudio}`,
  );
  const longCover = probe(musicLong, 'v', 'stream=codec_name:stream_disposition=attached_pic');
  check(
    longCover.split(/\r?\n/).join(' ') === 'codec_name=png DISPOSITION:attached_pic=1',
    `music-long.mp3 must embed a PNG cover, got: ${longCover}`,
  );
  const m4aAudio = probe(musicM4a, 'a', 'stream=codec_name,sample_rate,channels');
  check(
    m4aAudio.split(/\r?\n/).join(' ') === 'codec_name=aac sample_rate=48000 channels=2',
    `music.m4a must be a stereo 48 kHz AAC, got: ${m4aAudio}`,
  );

  // Checked as the app reads it: Mediabunny must see the cover-art MP3 as sound, 2 s long.
  const artInput = new Input({ source: new FilePathSource(musicArt), formats: ALL_FORMATS });
  try {
    const artTrack = await artInput.getPrimaryAudioTrack();
    const artSeconds = artTrack ? await artTrack.computeDuration() : 0;
    check(
      Math.abs(artSeconds - 2) < 0.1,
      `music-art.mp3 must have 2 s of sound, got: ${String(artSeconds)}`,
    );
  } finally {
    artInput.dispose();
  }

  // And the long MP3 must be read as 200 s of sound.
  const longInput = new Input({ source: new FilePathSource(musicLong), formats: ALL_FORMATS });
  try {
    const longTrack = await longInput.getPrimaryAudioTrack();
    const longSeconds = longTrack ? await longTrack.computeDuration() : 0;
    check(
      Math.abs(longSeconds - 200) < 0.1,
      `music-long.mp3 must have 200 s of sound, got: ${String(longSeconds)}`,
    );
  } finally {
    longInput.dispose();
  }

  for (const file of [
    landscape,
    rotated,
    bands,
    card,
    tone,
    long,
    vfr,
    offset,
    music,
    musicArt,
    musicLong,
    musicM4a,
  ]) {
    const { size } = statSync(file);
    const maxBytes = maxBytesFor[basename(file)] ?? defaultMaxBytes;
    check(
      size < maxBytes,
      `${file} is ${String(size)} bytes, over the ${String(maxBytes)}-byte limit`,
    );
    process.stdout.write(`${file}: ${String(size)} bytes\n`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
