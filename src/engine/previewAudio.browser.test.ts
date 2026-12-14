import { afterEach, describe, expect, it, vi } from 'vitest';
import { simAccess } from '../../tests/support/simAccess';
import { displaySize } from '../project/geometry';
import { defaultReframe } from '../project/reframe';
import type { MediaEntry, Project } from '../project/schema';
import { defined } from '../project/testHelpers';
import { type AudioOutput, createWebAudioOutput } from './audioOutput';
import { createPreviewAudio, type PreviewAudio } from './previewAudio';

/** bands.mp4: 1 s of picture with no sound. */
const BANDS: MediaEntry = {
  id: 'bands.mp4',
  kind: 'video',
  name: 'bands.mp4',
  durationSeconds: 1,
  codedSize: { width: 320, height: 180 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'bands.mp4' },
};

/** music.mp3: 5 s of a 440 Hz tone. */
const MUSIC: MediaEntry = {
  id: 'music.mp3',
  kind: 'audio',
  name: 'music.mp3',
  durationSeconds: 5,
  codedSize: { width: 1, height: 1 },
  rotation: 0,
  hasAudio: true,
  storage: { kind: 'stored', file: 'music.mp3' },
};

/** A silent 1 s clip with music.mp3 under it, at full volume and without ducking. */
const PROJECT: Project = {
  version: 2,
  id: 'p',
  name: 'Preview sound',
  createdAt: 0,
  updatedAt: 0,
  canvas: { width: 1080, height: 1920, fps: 30 },
  media: [BANDS, MUSIC],
  segments: [
    {
      id: 's1',
      mediaId: BANDS.id,
      sourceStart: 0,
      sourceEnd: 1,
      reframe: defaultReframe(displaySize(BANDS.codedSize, BANDS.rotation)),
    },
  ],
  overlays: [],
  texts: [],
  music: [
    {
      id: 'u1',
      mediaId: MUSIC.id,
      start: 0,
      end: 1,
      sourceStart: 0,
      credit: '',
      fadeIn: 0,
      fadeOut: 0,
    },
  ],
  mix: { voice: 1, overlays: 0.4, music: 1, duck: false },
};

let output: AudioOutput | null = null;
let audio: PreviewAudio | null = null;

afterEach(() => {
  audio?.dispose();
  audio = null;
  output?.close();
  output = null;
});

describe('the preview audio on Web Audio', () => {
  it('schedules the music of a project', async () => {
    output = defined(createWebAudioOutput());
    const schedule = vi.spyOn(output, 'schedule');
    audio = createPreviewAudio(output);
    audio.setProject(PROJECT);
    audio.setAccess(
      new Map([
        [BANDS.id, await simAccess('bands.mp4')],
        [MUSIC.id, await simAccess('music.mp3')],
      ]),
    );
    await audio.start(0);
    expect(audio.position()).not.toBeNull();
    expect(schedule).toHaveBeenCalled();
    const peak = Math.max(
      ...schedule.mock.calls.map(([left]) => left.reduce((m, v) => Math.max(m, Math.abs(v)), 0)),
    );
    // The tone is at 0.25.
    expect(peak).toBeGreaterThan(0.1);
    const [, , at] = defined(schedule.mock.calls[0]);
    expect(at).toBeGreaterThan(0);
    audio.stop();
    expect(audio.position()).toBeNull();
  });

  it('tells its listeners, once, of a sound it cannot open', async () => {
    output = defined(createWebAudioOutput());
    audio = createPreviewAudio(output);
    const told: string[] = [];
    audio.onError((message) => {
      told.push(message);
    });
    audio.setProject(PROJECT);
    // The music's file is an image: its sound cannot be read.
    audio.setAccess(
      new Map([
        [BANDS.id, await simAccess('bands.mp4')],
        [MUSIC.id, await simAccess('card.png')],
      ]),
    );
    await audio.start(0);
    expect(audio.position()).toBeNull();
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^The preview cannot play the sound of "music\.mp3": /);
    // The next start finds the same file, and tells nothing new.
    await audio.start(0);
    expect(told).toHaveLength(1);
  });
});
