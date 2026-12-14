import { describe, expect, it } from 'vitest';
import { applyEdit, type EditAction } from './edits';
import { sampleProjectWithMusic } from './sampleProject';
import {
  MIX_DEFAULTS,
  parseProject,
  type MediaEntry,
  type MusicItem,
  type Project,
} from './schema';
import { defined } from './testHelpers';

/**
 * The music project: a 5 s video; track a1 is 30 s long; music u1 plays a1 from its 3 s mark on
 * 1 to 4 s of the video.
 */
function base(): Project {
  return sampleProjectWithMusic();
}

/** The project's first music item. */
function u1(project: Project): MusicItem {
  return defined(project.music[0]);
}

/** Makes a music item of a1. */
function item(id: string, start: number, end: number, sourceStart = 0): MusicItem {
  return { id, mediaId: 'a1', start, end, sourceStart, credit: '', fadeIn: 0, fadeOut: 0 };
}

/** The audio entry a1 of a project. */
function a1(project: Project): MediaEntry {
  return defined(project.media.find((m) => m.id === 'a1'));
}

/** Applies an edit and checks that the result is a valid project that needs no repair. */
function apply(project: Project, action: EditAction): Project {
  const next = applyEdit(project, action);
  expect(parseProject(JSON.parse(JSON.stringify(next)))).toMatchObject({ ok: true, repairs: [] });
  return next;
}

describe('addMusic', () => {
  it('adds the item and a media entry that the table lacks', () => {
    const project = { ...base(), music: [], media: base().media.filter((m) => m.id !== 'a1') };
    const next = apply(project, { type: 'addMusic', music: item('u9', 0, 5), media: a1(base()) });
    expect(next.music).toEqual([item('u9', 0, 5)]);
    expect(next.media.map((m) => m.id)).toContain('a1');
  });

  it('refuses an overlap, a time outside the video, a source before 0 and a non-audio media', () => {
    const project = base();
    const media = a1(project);
    const refused = [
      item('u9', 3, 5),
      item('u9', 4, 6),
      item('u9', 5, 5.1),
      item('u9', 4.5, 4.6),
      item('u9', -1, 1),
      item('u9', 0, 0.5, -1),
    ];
    for (const music of refused) {
      expect(applyEdit(project, { type: 'addMusic', music, media })).toBe(project);
    }
    const video = defined(project.media.find((m) => m.id === 'm1'));
    expect(applyEdit(project, { type: 'addMusic', music: item('u9', 4, 5), media: video })).toBe(
      project,
    );
  });

  it('refuses music that runs past the end of its track', () => {
    const project = { ...base(), music: [], media: base().media.filter((m) => m.id !== 'a1') };
    const short = { ...a1(base()), durationSeconds: 3 };
    const music = item('u9', 4, 5, 2.5);
    expect(applyEdit(project, { type: 'addMusic', music, media: short })).toBe(project);
    expect(
      applyEdit(project, { type: 'addMusic', music: item('u9', 4, 5, 2), media: short }),
    ).not.toBe(project);
  });
});

describe('updateMusic', () => {
  it('changes the credit and the fades, keeping fades inside the item', () => {
    const project = base();
    const next = apply(project, {
      type: 'updateMusic',
      id: 'u1',
      patch: { credit: 'New', fadeIn: 1, fadeOut: -2 },
    });
    expect(u1(next)).toMatchObject({ credit: 'New', fadeIn: 1, fadeOut: 0 });
    const long = apply(project, { type: 'updateMusic', id: 'u1', patch: { fadeIn: 99 } });
    expect(u1(long).fadeIn).toBe(3);
  });

  it('gives back the same project for no change or an unknown id', () => {
    const project = base();
    expect(applyEdit(project, { type: 'updateMusic', id: 'u1', patch: { fadeIn: 0.7 } })).not.toBe(
      project,
    );
    expect(
      applyEdit(project, { type: 'updateMusic', id: 'u1', patch: { credit: u1(project).credit } }),
    ).toBe(project);
    expect(applyEdit(project, { type: 'updateMusic', id: 'nope', patch: { credit: 'x' } })).toBe(
      project,
    );
  });
});

describe('setMix', () => {
  it('changes some gains and limits them to 0 up to the maximum', () => {
    const project = { ...base(), mix: { ...MIX_DEFAULTS } };
    const next = apply(project, { type: 'setMix', patch: { music: 9, voice: -1, duck: false } });
    expect(next.mix).toEqual({ voice: 0, overlays: 0.4, music: 1.5, duck: false });
  });

  it('gives back the same project when nothing changes', () => {
    const project = { ...base(), mix: { ...MIX_DEFAULTS } };
    expect(applyEdit(project, { type: 'setMix', patch: { music: MIX_DEFAULTS.music } })).toBe(
      project,
    );
  });
});

describe('updateOverlay and addOverlay with audio', () => {
  it('can mute and unmute an overlay', () => {
    const project = base();
    const next = apply(project, { type: 'updateOverlay', id: 'o1', patch: { muted: false } });
    expect(defined(next.overlays[0]).muted).toBe(false);
  });

  it('refuses an overlay of audio', () => {
    const project = base();
    const overlay = { ...defined(project.overlays[0]), id: 'o9', layer: 1, mediaId: 'a1' };
    expect(applyEdit(project, { type: 'addOverlay', overlay, media: a1(project) })).toBe(project);
  });
});

describe('moving music', () => {
  const move = (project: Project, start: number): MusicItem =>
    u1(apply(project, { type: 'moveItem', target: { track: 'music', id: 'u1' }, start }));

  it('keeps the length and stops at 0 and at the end of the video', () => {
    const project = base();
    expect(move(project, 0.5)).toMatchObject({ start: 0.5, end: 3.5 });
    expect(move(project, -4)).toMatchObject({ start: 0, end: 3 });
    expect(move(project, 4)).toMatchObject({ start: 2, end: 5 });
  });

  it('stops at its neighbours', () => {
    const project = { ...base(), music: [item('u0', 0, 1), u1(base()), item('u2', 4.5, 5)] };
    const moved = (start: number): MusicItem =>
      defined(
        apply(project, {
          type: 'moveItem',
          target: { track: 'music', id: 'u1' },
          start,
        }).music.find((m) => m.id === 'u1'),
      );
    expect(moved(0)).toMatchObject({ start: 1, end: 4 });
    expect(moved(3)).toMatchObject({ start: 1.5, end: 4.5 });
  });

  it('gives back the same project for an unknown id', () => {
    const project = base();
    expect(
      applyEdit(project, { type: 'moveItem', target: { track: 'music', id: 'nope' }, start: 0 }),
    ).toBe(project);
  });
});

describe('trimming music', () => {
  const trim = (project: Project, edge: 'start' | 'end', time: number): MusicItem =>
    u1(apply(project, { type: 'trimItem', target: { track: 'music', id: 'u1' }, edge, time }));

  it('moves the start and the source start together', () => {
    const next = trim(base(), 'start', 0.5);
    expect(next).toMatchObject({ start: 0.5, end: 4 });
    expect(next.sourceStart).toBeCloseTo(2.5, 9);
  });

  it('does not take the start below a source start of 0', () => {
    const next = trim(base(), 'start', 0);
    expect(next).toMatchObject({ start: 0, sourceStart: 2 });
    const far = { ...base(), music: [{ ...u1(base()), start: 4, end: 5, sourceStart: 1 }] };
    expect(trim(far, 'start', 0)).toMatchObject({ start: 3, sourceStart: 0 });
  });

  it('does not move the start past the minimum length from the end', () => {
    const next = trim(base(), 'start', 3.99);
    expect(next.end).toBe(4);
    expect(next.start).toBeCloseTo(3.8, 9);
  });

  it('extends the end to the end of the video, the next item or the track, whichever is first', () => {
    expect(trim(base(), 'end', 9)).toMatchObject({ start: 1, end: 5 });
    const next = { ...base(), music: [u1(base()), item('u2', 4.5, 5)] };
    expect(trim(next, 'end', 9).end).toBe(4.5);
    const shortTrack = {
      ...base(),
      media: base().media.map((m) => (m.id === 'a1' ? { ...m, durationSeconds: 5 } : m)),
    };
    expect(trim(shortTrack, 'end', 9)).toMatchObject({ start: 1, end: 3 });
  });

  it('shortens the end, leaving the source start alone', () => {
    expect(trim(base(), 'end', 2)).toMatchObject({ start: 1, end: 2, sourceStart: 3 });
  });
});

describe('splitting music', () => {
  it('makes two items, the second with a source start advanced and no fade in', () => {
    const project = {
      ...base(),
      music: [{ ...u1(base()), fadeIn: 0.5, fadeOut: 1 }],
    };
    const next = apply(project, {
      type: 'split',
      target: { track: 'music', id: 'u1' },
      time: 2.5,
      newId: 'u2',
    });
    const [first, second] = next.music;
    expect(first).toMatchObject({
      id: 'u1',
      start: 1,
      end: 2.5,
      sourceStart: 3,
      fadeIn: 0.5,
      fadeOut: 0,
    });
    expect(second).toMatchObject({ id: 'u2', start: 2.5, end: 4, fadeIn: 0, fadeOut: 1 });
    expect(defined(second).sourceStart).toBeCloseTo(4.5, 9);
  });

  it('refuses a time at or near an end', () => {
    const project = base();
    for (const time of [1, 4, 1.05, 0.5, 9]) {
      expect(
        applyEdit(project, {
          type: 'split',
          target: { track: 'music', id: 'u1' },
          time,
          newId: 'x',
        }),
      ).toBe(project);
    }
  });
});

describe('deleting music and media', () => {
  it('deletes a music item', () => {
    const next = apply(base(), { type: 'delete', target: { track: 'music', id: 'u1' } });
    expect(next.music).toEqual([]);
  });

  it('gives back the same project for an unknown music id', () => {
    const project = base();
    expect(applyEdit(project, { type: 'delete', target: { track: 'music', id: 'nope' } })).toBe(
      project,
    );
  });

  it('removes the music that uses a removed media', () => {
    const next = apply(base(), { type: 'removeMedia', mediaId: 'a1' });
    expect(next.music).toEqual([]);
    expect(next.media.some((m) => m.id === 'a1')).toBe(false);
  });
});

describe('music and the Video row', () => {
  it('does not ripple when a Video-row clip is deleted, but clamps to the new end', () => {
    // s1 is 3 s and s2 is 2 s: the video is 5 s. Deleting s2 leaves 3 s.
    const project = { ...base(), music: [item('u1', 0, 5)] };
    const next = apply(project, { type: 'delete', target: { track: 'video', index: 1 } });
    expect(next.music).toEqual([item('u1', 0, 3)]);
  });

  it('drops music that starts at or after the new end', () => {
    const project = { ...base(), music: [item('u1', 0, 2), item('u2', 3, 5)] };
    const next = apply(project, { type: 'delete', target: { track: 'video', index: 1 } });
    expect(next.music).toEqual([item('u1', 0, 2)]);
  });

  it('keeps music in place when the video grows', () => {
    const project = base();
    const segment = { ...defined(project.segments[0]), id: 's9' };
    const next = apply(project, {
      type: 'addClip',
      segment,
      media: defined(project.media.find((m) => m.id === 'm1')),
      index: 0,
    });
    expect(next.music).toEqual(project.music);
  });

  it('clamps music when a Video-row trim shortens the video', () => {
    const project = { ...base(), music: [item('u1', 0, 5)] };
    const next = apply(project, { type: 'trim', index: 1, edge: 'end', sourceTime: 9 });
    expect(next.music).toEqual([item('u1', 0, 4)]);
  });
});
