import { ABOVE_HEAD_SLOT, TITLE_CENTER } from './layout';
import { defaultReframe } from './reframe';
import { MIX_DEFAULTS, type Project } from './schema';

/**
 * Builds the project that tests in every task use, called 'My short'.
 *
 * Media m1 is the video "talk.mp4" (10 s, 1920 by 1080, with audio), m2 the video "clip.mp4"
 * (8 s, 1920 by 1080) and m3 the image "card.png" (320 by 180). The Video row has s1 (m1, 2 to 5 s)
 * and s2 (m1, 8 to 10 s), each with the default reframe. Overlay o1 shows m2 on layer 0 from 1 to 3 s,
 * starting 4 s into the video, with the credit 'Channel A'. Text t1 is the title 'BIG NEWS' from 0 to 5 s.
 *
 * @returns A new project, so a test may change it freely.
 */
export function sampleProject(): Project {
  const reframe = defaultReframe({ width: 1920, height: 1080 });
  return {
    version: 2,
    id: 'p1',
    name: 'My short',
    createdAt: 1_000,
    updatedAt: 2_000,
    canvas: { width: 1080, height: 1920, fps: 30 },
    media: [
      {
        id: 'm1',
        kind: 'video',
        name: 'talk.mp4',
        durationSeconds: 10,
        codedSize: { width: 1920, height: 1080 },
        rotation: 0,
        hasAudio: true,
        storage: { kind: 'stored', file: 'm1.mp4' },
      },
      {
        id: 'm2',
        kind: 'video',
        name: 'clip.mp4',
        durationSeconds: 8,
        codedSize: { width: 1920, height: 1080 },
        rotation: 0,
        hasAudio: false,
        storage: { kind: 'stored', file: 'm2.mp4' },
      },
      {
        id: 'm3',
        kind: 'image',
        name: 'card.png',
        durationSeconds: 0,
        codedSize: { width: 320, height: 180 },
        rotation: 0,
        hasAudio: false,
        storage: { kind: 'stored', file: 'm3.png' },
      },
    ],
    segments: [
      { id: 's1', mediaId: 'm1', sourceStart: 2, sourceEnd: 5, reframe },
      { id: 's2', mediaId: 'm1', sourceStart: 8, sourceEnd: 10, reframe },
    ],
    overlays: [
      {
        id: 'o1',
        mediaId: 'm2',
        layer: 0,
        start: 1,
        end: 3,
        sourceStart: 4,
        crop: { x: 0, y: 0, width: 1, height: 1 },
        frame: { ...ABOVE_HEAD_SLOT },
        credit: 'Channel A',
        muted: true,
      },
    ],
    texts: [
      {
        id: 't1',
        role: 'title',
        text: 'BIG NEWS',
        start: 0,
        end: 5,
        center: { ...TITLE_CENTER },
        scale: 1,
        styleId: 'banner',
      },
    ],
    music: [],
    mix: { ...MIX_DEFAULTS },
  };
}

/**
 * Builds {@link sampleProject} with sound added: media a1 is the audio "song.mp3" (30 s), and
 * music u1 plays it from its 3 s mark over 1 to 4 s of the 5 s video, with a half-second fade in
 * and a 1.5 s fade out and the credit 'Artist - Song'. The mix is not the default: voice 1.2,
 * overlays 0.5, music 0.3, no ducking.
 *
 * @returns A new project, so a test may change it freely.
 */
export function sampleProjectWithMusic(): Project {
  const project = sampleProject();
  return {
    ...project,
    media: [
      ...project.media,
      {
        id: 'a1',
        kind: 'audio',
        name: 'song.mp3',
        durationSeconds: 30,
        codedSize: { width: 1, height: 1 },
        rotation: 0,
        hasAudio: true,
        storage: { kind: 'stored', file: 'a1.mp3' },
      },
    ],
    music: [
      {
        id: 'u1',
        mediaId: 'a1',
        start: 1,
        end: 4,
        sourceStart: 3,
        credit: 'Artist - Song',
        fadeIn: 0.5,
        fadeOut: 1.5,
      },
    ],
    mix: { voice: 1.2, overlays: 0.5, music: 0.3, duck: false },
  };
}
