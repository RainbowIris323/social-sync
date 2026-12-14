import { describe, expect, it } from 'vitest';
import { defined } from './testHelpers';
import {
  LOAD_TOLERANCE,
  MIX_DEFAULTS,
  newProject,
  parseProject,
  type MediaEntry,
  type OverlayItem,
  type Project,
  type Segment,
  type TextItem,
} from './schema';
import { sampleProject, sampleProjectWithMusic } from './sampleProject';
import { TEXT_STYLES } from './textStyles';

/** Deep-clones a project through JSON so a test can edit it freely. */
function clone(project: Project): Record<string, unknown> {
  return JSON.parse(JSON.stringify(project)) as Record<string, unknown>;
}

describe('parseProject', () => {
  it('accepts the sample project', () => {
    expect(parseProject(sampleProject()).ok).toBe(true);
  });

  it('reports a newer version', () => {
    const data = { ...clone(sampleProject()), version: 3 };
    expect(parseProject(data)).toEqual({
      ok: false,
      reason: 'newer-version',
      message: 'This project was made by a newer version of Social Sync.',
    });
  });

  it('names the path of an overlay whose media is missing', () => {
    const data = clone(sampleProject());
    defined((data.overlays as { mediaId: string }[])[0]).mediaId = 'nope';
    const result = parseProject(data);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('invalid');
      expect(result.message).toContain('overlays.0.mediaId');
    }
  });

  it('accepts segments from any video in any order, overlapping or not', () => {
    const base = sampleProject();
    const [s1, s2] = base.segments as [Project['segments'][0], Project['segments'][0]];
    const overlapping = { ...clone(base), segments: [s1, { ...s2, sourceStart: 4, sourceEnd: 6 }] };
    const reversed = { ...clone(base), segments: [s2, s1] };
    expect(parseProject(overlapping).ok).toBe(true);
    expect(parseProject(reversed).ok).toBe(true);
  });

  it('refuses a segment of an image, duplicate segment ids and no segments', () => {
    const base = sampleProject();
    const [s1, s2] = base.segments as [Project['segments'][0], Project['segments'][0]];
    expect(parseProject({ ...clone(base), segments: [{ ...s1, mediaId: 'm3' }] }).ok).toBe(false);
    expect(parseProject({ ...clone(base), segments: [s1, { ...s2, id: s1.id }] }).ok).toBe(false);
    expect(parseProject({ ...clone(base), segments: [] }).ok).toBe(false);
  });

  it('refuses a segment shorter than the minimum or starting before zero', () => {
    const base = sampleProject();
    const [s1] = base.segments as [Project['segments'][0]];
    expect(parseProject({ ...clone(base), segments: [{ ...s1, sourceEnd: 2.1 }] }).ok).toBe(false);
    expect(
      parseProject({ ...clone(base), segments: [{ ...s1, sourceStart: -1, sourceEnd: 3 }] }).ok,
    ).toBe(false);
  });

  it('allows a second overlay on another layer but not on the same layer or beyond the last', () => {
    const base = sampleProject();
    const o1 = defined(base.overlays[0]);
    const second = (layer: number) => ({
      ...clone(base),
      overlays: [o1, { ...o1, id: 'o2', layer, start: 2, end: 4 }],
    });
    expect(parseProject(second(0)).ok).toBe(false);
    expect(parseProject(second(1)).ok).toBe(true);
    expect(parseProject(second(4)).ok).toBe(false);
  });

  it('reads a strictly valid file with nothing to repair', () => {
    const result = parseProject(clone(sampleProject()));
    expect(result).toMatchObject({ ok: true, repairs: [] });
  });

  describe('repairs rounding errors up to LOAD_TOLERANCE, and no more', () => {
    /** The sample with its first overlay, segment and text changed. */
    function edited(change: {
      overlay?: Partial<OverlayItem>;
      segment?: Partial<Segment>;
      text?: Partial<TextItem>;
    }): Record<string, unknown> {
      const base = sampleProject();
      const [s1, s2] = base.segments as [Segment, Segment];
      return {
        ...clone(base),
        segments: [{ ...s1, ...change.segment }, s2],
        overlays: [{ ...defined(base.overlays[0]), ...change.overlay }],
        texts: [{ ...defined(base.texts[0]), ...change.text }],
      };
    }

    it('reads a value just below 0 as 0, and refuses one further below', () => {
      const cases: [string, (value: number) => Record<string, unknown>][] = [
        ['overlays.0.sourceStart', (v) => edited({ overlay: { sourceStart: v } })],
        ['overlays.0.start', (v) => edited({ overlay: { start: v } })],
        [
          'overlays.0.crop.x',
          (v) => edited({ overlay: { crop: { x: v, y: 0, width: 0.5, height: 1 } } }),
        ],
        ['segments.0.sourceStart', (v) => edited({ segment: { sourceStart: v } })],
        ['texts.0.start', (v) => edited({ text: { start: v } })],
      ];
      for (const [path, make] of cases) {
        const inside = parseProject(make(-LOAD_TOLERANCE));
        expect(inside, path).toMatchObject({ ok: true, repairs: [path] });
        if (inside.ok) {
          const value: unknown = path
            .split('.')
            .reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], inside.project);
          expect(value, path).toBe(0);
        }
        const outside = parseProject(make(-1.01 * LOAD_TOLERANCE));
        expect(outside, path).toMatchObject({ ok: false, reason: 'invalid' });
        if (!outside.ok) {
          expect(outside.message).toContain(path);
        }
      }
    });

    it('trims the earlier of two overlays on a layer that overlap by a rounding error to touch', () => {
      const base = sampleProject();
      const o1 = defined(base.overlays[0]);
      // o1 runs 1 to 3 s on layer 0; o2 starts a hair before 3. (3 minus the tolerance is not
      // exact in floating point, so the edges are tested a hundredth inside and outside it.)
      const pair = (overlap: number) => ({
        ...clone(base),
        overlays: [o1, { ...o1, id: 'o2', start: 3 - overlap, end: 4 }],
      });
      const inside = parseProject(pair(0.99 * LOAD_TOLERANCE));
      expect(inside).toMatchObject({ ok: true, repairs: ['overlays.0.end'] });
      if (inside.ok) {
        const [first, second] = inside.project.overlays as [OverlayItem, OverlayItem];
        expect(first.end).toBe(second.start);
        expect(second.start).toBe(3 - 0.99 * LOAD_TOLERANCE);
      }
      expect(parseProject(pair(1.01 * LOAD_TOLERANCE))).toMatchObject({
        ok: false,
        message: 'overlays.1.layer: overlaps another overlay on the same layer',
      });
    });

    it('refuses overlays on a layer that start together, even when one is a hair long', () => {
      const base = sampleProject();
      const o1 = defined(base.overlays[0]);
      const data = {
        ...clone(base),
        overlays: [o1, { ...o1, id: 'o2', start: 1, end: 1 + LOAD_TOLERANCE / 2 }],
      };
      expect(parseProject(data).ok).toBe(false);
    });

    it('leaves the data it was given unchanged', () => {
      const data = edited({ overlay: { sourceStart: -LOAD_TOLERANCE } });
      const before = JSON.stringify(data);
      expect(parseProject(data).ok).toBe(true);
      expect(JSON.stringify(data)).toBe(before);
    });
  });

  it('refuses an unknown text style', () => {
    const data = clone(sampleProject());
    defined((data.texts as { styleId: string }[])[0]).styleId = 'banner-red';
    expect(parseProject(data).ok).toBe(false);
  });

  it('preserves reserved fields and sourceUrl through a round trip', () => {
    const data = clone(sampleProject());
    data.captions = [{ a: 1 }];
    defined(
      (data.media as { id: string; sourceUrl?: string }[]).find((m) => m.id === 'm2'),
    ).sourceUrl = 'https://example.com/v';
    const parsed = parseProject(data);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(JSON.parse(JSON.stringify(parsed.project))).toEqual(data);
    }
  });

  it("keeps a media entry's attribution through parse, and reads a file without one", () => {
    const data = clone(sampleProject());
    const attribution = '"Lake" by Ann. Licence: CC BY 2.0 (https://x). Source: https://y';
    defined(
      (data.media as { id: string; attribution?: string }[]).find((m) => m.id === 'm3'),
    ).attribution = attribution;
    const parsed = parseProject(data);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.project.version).toBe(2);
      expect(parsed.project.media.find((m) => m.id === 'm3')?.attribution).toBe(attribution);
      expect(parsed.project.media.find((m) => m.id === 'm2')?.attribution).toBeUndefined();
    }
    const without = parseProject(clone(sampleProject()));
    expect(without.ok).toBe(true);
    if (without.ok) {
      expect(without.project.media.every((m) => m.attribution === undefined)).toBe(true);
    }
  });

  it('refuses an attribution that is not text', () => {
    const data = clone(sampleProject());
    defined((data.media as { id: string; attribution?: unknown }[])[0]).attribution = 5;
    expect(parseProject(data).ok).toBe(false);
  });
});

describe('version 2', () => {
  /** The sample project as a version 1 file would hold it: no mix, and an opaque `music`. */
  function versionOne(music?: unknown): Record<string, unknown> {
    const data = clone(sampleProject());
    data.version = 1;
    delete data.mix;
    if (music === undefined) {
      delete data.music;
    } else {
      data.music = music;
    }
    return data;
  }

  it('migrates a version 1 file, dropping whatever its music held', () => {
    for (const data of [versionOne(), versionOne([{ b: 2 }])]) {
      const result = parseProject(data);
      expect(result).toMatchObject({ ok: true, migrated: true, repairs: [] });
      if (result.ok) {
        expect(result.project).toEqual(sampleProject());
        expect(result.project.version).toBe(2);
        expect(result.project.music).toEqual([]);
        expect(result.project.mix).toEqual(MIX_DEFAULTS);
      }
    }
  });

  it('reads a version 2 file as not migrated', () => {
    expect(parseProject(clone(sampleProject()))).toMatchObject({ ok: true, migrated: false });
    expect(parseProject(clone(sampleProjectWithMusic()))).toMatchObject({
      ok: true,
      migrated: false,
      repairs: [],
    });
  });

  it('validates a migrated file as version 2', () => {
    const data = versionOne();
    defined((data.overlays as { mediaId: string }[])[0]).mediaId = 'nope';
    expect(parseProject(data)).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('round-trips music and a non-default mix', () => {
    const project = sampleProjectWithMusic();
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.ok && parsed.project).toEqual(project);
  });

  /** The music project as data, with its first music item changed. */
  function withMusic(change: Record<string, unknown>): Record<string, unknown> {
    const data = clone(sampleProjectWithMusic());
    Object.assign(defined((data.music as Record<string, unknown>[])[0]), change);
    return data;
  }

  it('refuses a music item that names a video, or nothing', () => {
    expect(parseProject(withMusic({ mediaId: 'm1' })).ok).toBe(false);
    expect(parseProject(withMusic({ mediaId: 'nope' })).ok).toBe(false);
  });

  it('refuses two music items that overlap, and accepts ones that touch', () => {
    const base = sampleProjectWithMusic();
    const u1 = defined(base.music[0]);
    const touching = { ...u1, id: 'u2', start: u1.end, end: u1.end + 1 };
    expect(parseProject({ ...clone(base), music: [u1, touching] }).ok).toBe(true);
    const clash = { ...u1, id: 'u2', start: u1.end - 1, end: u1.end + 1 };
    expect(parseProject({ ...clone(base), music: [u1, clash] })).toMatchObject({
      ok: false,
      message: 'music.1.start: overlaps another music item',
    });
  });

  it('refuses music that is too short, backwards, or has a negative source start or fade', () => {
    expect(parseProject(withMusic({ end: 0.1 })).ok).toBe(false);
    expect(parseProject(withMusic({ start: 3, end: 2 })).ok).toBe(false);
    expect(parseProject(withMusic({ sourceStart: -1 })).ok).toBe(false);
    expect(parseProject(withMusic({ fadeIn: -0.5 })).ok).toBe(false);
    expect(parseProject(withMusic({ fadeOut: -0.5 })).ok).toBe(false);
  });

  it('refuses an overlay of audio and a segment of audio', () => {
    const data = clone(sampleProjectWithMusic());
    defined((data.overlays as { mediaId: string }[])[0]).mediaId = 'a1';
    expect(parseProject(data).ok).toBe(false);
    const data2 = clone(sampleProjectWithMusic());
    defined((data2.segments as { mediaId: string }[])[0]).mediaId = 'a1';
    expect(parseProject(data2).ok).toBe(false);
  });

  it('refuses a mix gain outside 0 to the maximum', () => {
    const data = clone(sampleProject());
    (data.mix as Record<string, number>).music = 1.6;
    expect(parseProject(data).ok).toBe(false);
    (data.mix as Record<string, number>).music = -0.1;
    expect(parseProject(data).ok).toBe(false);
    (data.mix as Record<string, number>).music = 1.5;
    expect(parseProject(data).ok).toBe(true);
  });

  it('refuses a version 2 file with no mix', () => {
    const data = clone(sampleProject());
    delete data.mix;
    expect(parseProject(data).ok).toBe(false);
  });

  it('repairs a rounding error in music like one overlay layer', () => {
    const base = sampleProjectWithMusic();
    const u1 = defined(base.music[0]);
    const data = {
      ...clone(base),
      music: [
        { ...u1, start: -LOAD_TOLERANCE / 2, sourceStart: -LOAD_TOLERANCE / 2, end: 2 },
        { ...u1, id: 'u2', start: 2 - LOAD_TOLERANCE / 2, end: 4 },
      ],
    };
    const result = parseProject(data);
    expect(result).toMatchObject({ ok: true, migrated: false });
    if (result.ok) {
      expect(result.repairs.sort()).toEqual([
        'music.0.end',
        'music.0.sourceStart',
        'music.0.start',
      ]);
      expect(result.project.music.map((m) => [m.start, m.end, m.sourceStart])).toEqual([
        [0, 2 - LOAD_TOLERANCE / 2, 0],
        [2 - LOAD_TOLERANCE / 2, 4, u1.sourceStart],
      ]);
    }
  });
});

describe('newProject', () => {
  it('makes one clip of the whole video with a centred 9:16 crop', () => {
    const base: MediaEntry = {
      id: 'b1',
      kind: 'video',
      name: 'base.mp4',
      durationSeconds: 10,
      codedSize: { width: 1920, height: 1080 },
      rotation: 0,
      hasAudio: true,
      storage: { kind: 'stored', file: 'b1.mp4' },
    };
    const project = newProject({ id: 'p1', name: 'New', base, clipId: 'c1', now: 5 });
    expect(project.segments).toEqual([
      {
        id: 'c1',
        mediaId: base.id,
        sourceStart: 0,
        sourceEnd: 10,
        reframe: { mode: 'fill', crop: { x: 0.341796875, y: 0, width: 0.31640625, height: 1 } },
      },
    ]);
    expect(project.canvas).toEqual({ width: 1080, height: 1920, fps: 30 });
    expect(parseProject(project).ok).toBe(true);
  });
});

describe('TEXT_STYLES', () => {
  it('has the four presets from the mockup', () => {
    expect(Object.keys(TEXT_STYLES)).toEqual(['banner', 'tape', 'outline', 'shadow']);
    expect(TEXT_STYLES.banner.background).toBe('#3FD0B4');
    expect(TEXT_STYLES.shadow.shadow).toEqual({ color: 'rgba(0,0,0,0.8)', blur: 31, offsetY: 8 });
  });
});
