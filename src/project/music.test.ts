import { describe, expect, it } from 'vitest';
import { clampMusic, defaultMusic, hasMusicRoom, musicRoom } from './music';
import { MUSIC_FADE_SECONDS, type MediaEntry, type MusicItem } from './schema';

/** An audio entry of a given length. */
function track(durationSeconds: number, name = 'Sunrise Walk.mp3'): MediaEntry {
  return {
    id: 'a1',
    kind: 'audio',
    name,
    durationSeconds,
    codedSize: { width: 1, height: 1 },
    rotation: 0,
    hasAudio: true,
    storage: { kind: 'stored', file: 'a1.mp3' },
  };
}

/** A music item of `a1` between two times, with its source starting at 0. */
function item(id: string, start: number, end: number, sourceStart = 0): MusicItem {
  return { id, mediaId: 'a1', start, end, sourceStart, credit: '', fadeIn: 0, fadeOut: 0 };
}

describe('defaultMusic', () => {
  it('fills a 10 s video from 0 with a 30 s track, fading out', () => {
    expect(
      defaultMusic({ id: 'u1', media: track(30), music: [], duration: 10, playhead: 4 }),
    ).toEqual({
      id: 'u1',
      mediaId: 'a1',
      start: 0,
      end: 10,
      sourceStart: 0,
      credit: 'Sunrise Walk',
      fadeIn: 0,
      fadeOut: MUSIC_FADE_SECONDS,
    });
  });

  it('ends with a short track, and keeps only the last dot of the name out of the credit', () => {
    const made = defaultMusic({
      id: 'u1',
      media: track(6, 'my.song.v2.wav'),
      music: [],
      duration: 10,
      playhead: 0,
    });
    expect(made).toMatchObject({ start: 0, end: 6, credit: 'my.song.v2' });
  });

  it('starts at the end of the item on 0 when the playhead is inside it', () => {
    const made = defaultMusic({
      id: 'u2',
      media: track(30),
      music: [item('u1', 0, 4)],
      duration: 10,
      playhead: 2,
    });
    expect(made).toMatchObject({ start: 4, end: 10 });
  });

  it('starts at the playhead when 0 is taken but the playhead is free', () => {
    const made = defaultMusic({
      id: 'u2',
      media: track(30),
      music: [item('u1', 0, 4)],
      duration: 10,
      playhead: 6,
    });
    expect(made).toMatchObject({ start: 6, end: 10 });
  });

  it('stops at the next item', () => {
    const made = defaultMusic({
      id: 'u2',
      media: track(30),
      music: [item('u1', 5, 10)],
      duration: 10,
      playhead: 0,
    });
    expect(made).toMatchObject({ start: 0, end: 5 });
  });

  it('goes to the playhead when 0 is free but has too little room before the next item', () => {
    const made = defaultMusic({
      id: 'u2',
      media: track(30),
      music: [item('u1', 0.1, 4)],
      duration: 10,
      playhead: 6,
    });
    expect(made).toMatchObject({ start: 6, end: 10 });
  });

  it('goes after the last item when neither 0 nor the playhead has room', () => {
    const made = defaultMusic({
      id: 'u3',
      media: track(30),
      music: [item('u1', 0.1, 4), item('u2', 5.1, 7)],
      duration: 10,
      playhead: 5,
    });
    expect(made).toMatchObject({ start: 7, end: 10 });
  });

  it('is null when none of 0, the playhead and the end of the last item has room', () => {
    expect(
      defaultMusic({
        id: 'u3',
        media: track(30),
        music: [item('u1', 0.1, 4), item('u2', 5.1, 9.9)],
        duration: 10,
        playhead: 5,
      }),
    ).toBeNull();
    expect(
      hasMusicRoom({
        music: [item('u1', 0.1, 4), item('u2', 5.1, 9.9)],
        duration: 10,
        playhead: 5,
      }),
    ).toBe(false);
  });

  it('is null when the row is full or too little room is left', () => {
    expect(
      defaultMusic({
        id: 'u2',
        media: track(30),
        music: [item('u1', 0, 10)],
        duration: 10,
        playhead: 3,
      }),
    ).toBeNull();
    expect(
      defaultMusic({
        id: 'u2',
        media: track(30),
        music: [item('u1', 0, 9.9)],
        duration: 10,
        playhead: 3,
      }),
    ).toBeNull();
  });
});

describe('musicRoom', () => {
  it('limits an item by its neighbours, 0, the video and the track', () => {
    const music = [item('u1', 0, 2, 9), item('u2', 3, 5, 9), item('u3', 7, 8, 9)];
    expect(musicRoom(music, 'u2', track(30), 10)).toEqual({ earliest: 2, latest: 7 });
    expect(musicRoom(music, 'u3', track(30), 10)).toEqual({ earliest: 5, latest: 10 });
    expect(musicRoom(music, 'u1', track(30), 10)).toEqual({ earliest: 0, latest: 3 });
  });

  it('ends no later than the track allows', () => {
    const music = [item('u1', 1, 3, 4)];
    expect(musicRoom(music, 'u1', track(9), 10)).toEqual({ earliest: 0, latest: 6 });
  });
});

describe('clampMusic', () => {
  it('cuts an item that runs past the end and drops one that starts after it', () => {
    expect(clampMusic([item('u1', 0, 10)], 6)).toEqual([item('u1', 0, 6)]);
    expect(clampMusic([item('u1', 0, 5), item('u2', 7, 9)], 6)).toEqual([item('u1', 0, 5)]);
  });

  it('drops an item with less than the minimum length left, as a music item may not be shorter', () => {
    expect(clampMusic([item('u1', 0, 5.9), item('u2', 5.9, 8)], 6)).toEqual([item('u1', 0, 5.9)]);
    expect(clampMusic([item('u1', 0, 5.7), item('u2', 5.7, 8)], 6)).toEqual([
      item('u1', 0, 5.7),
      item('u2', 5.7, 6),
    ]);
  });

  it('keeps the very same items when all fit', () => {
    const music = [item('u1', 0, 5)];
    expect(clampMusic(music, 6)[0]).toBe(music[0]);
  });
});

describe('hasMusicRoom', () => {
  it('is true on an empty row and false when the row is filled to the end', () => {
    expect(hasMusicRoom({ music: [], duration: 10, playhead: 0 })).toBe(true);
    expect(hasMusicRoom({ music: [item('u1', 0, 10)], duration: 10, playhead: 5 })).toBe(false);
  });

  it('is true when a gap of the minimum length is left, false when it is shorter', () => {
    expect(hasMusicRoom({ music: [item('u1', 0, 8)], duration: 10, playhead: 9 })).toBe(true);
    expect(hasMusicRoom({ music: [item('u1', 0, 9.99)], duration: 10, playhead: 9.99 })).toBe(
      false,
    );
  });
});
