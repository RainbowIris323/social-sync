import { describe, expect, it } from 'vitest';
import { buildDescription, creditedSources, musicCredits } from './description';
import { sampleProject, sampleProjectWithMusic } from './sampleProject';
import type { Project } from './schema';

/** The sample project with these overlay credits, one overlay each, starting in order. */
function withCredits(credits: string[]): Project {
  const project = sampleProject();
  const [first] = project.overlays;
  if (!first) {
    throw new Error('The sample project has an overlay.');
  }
  const overlays = credits.map((credit, index) => {
    return { ...first, id: `o${String(index)}`, start: index, layer: 0, credit };
  });
  return { ...project, overlays };
}

describe('creditedSources', () => {
  it('trims, drops empty ones and keeps the first spelling of a repeat', () => {
    const project = withCredits(['Channel A', ' channel a ', '', 'Clips Daily']);
    expect(creditedSources(project)).toEqual(['Channel A', 'Clips Daily']);
  });

  it('orders by start time, then layer', () => {
    const project = withCredits(['Late', 'Early B', 'Early A']);
    const [a, b, c] = project.overlays;
    if (!a || !b || !c) {
      throw new Error('three overlays');
    }
    project.overlays = [
      { ...a, start: 5, layer: 0 },
      { ...b, start: 1, layer: 1 },
      { ...c, start: 1, layer: 0 },
    ];
    expect(creditedSources(project)).toEqual(['Early A', 'Early B', 'Late']);
  });

  it('is empty when no overlay has a credit', () => {
    expect(creditedSources(withCredits(['', '  ']))).toEqual([]);
  });
});

describe('buildDescription', () => {
  it('is the name, a blank line, "Clips used:" and one credit per line', () => {
    const project = withCredits(['Channel A', ' channel a ', '', 'Clips Daily']);
    expect(buildDescription(project)).toBe('My short\n\nClips used:\nChannel A\nClips Daily');
  });

  it('is just the name when there are no credits', () => {
    expect(buildDescription(withCredits(['']))).toBe('My short');
  });

  it('lists music credits under "Music:" after the clips', () => {
    expect(buildDescription(sampleProjectWithMusic())).toBe(
      'My short\n\nClips used:\nChannel A\n\nMusic:\nArtist - Song',
    );
  });

  it('keeps a multi-line credit whole and adds the NCS tag line', () => {
    const credit =
      'Song: A - B [NCS Release]\nMusic provided by NoCopyrightSounds\nFree Download/Stream: https://ncs.io/B';
    const project = sampleProjectWithMusic();
    const [item] = project.music;
    if (!item) {
      throw new Error('The sample has music.');
    }
    project.music = [{ ...item, credit: ` ${credit} ` }];
    project.overlays = [];
    expect(buildDescription(project)).toBe(
      `My short\n\nMusic:\n${credit}\n\n@nocopyrightsounds #ncs`,
    );
  });

  it('matches NoCopyrightSounds in any letter case', () => {
    const project = sampleProjectWithMusic();
    const [item] = project.music;
    if (!item) {
      throw new Error('The sample has music.');
    }
    project.music = [{ ...item, credit: 'by NOCOPYRIGHTSOUNDS' }];
    expect(buildDescription(project)).toMatch(/\n\n@nocopyrightsounds #ncs$/);
  });

  it('is unchanged when there is no music', () => {
    expect(buildDescription(sampleProject())).toBe('My short\n\nClips used:\nChannel A');
  });
});

describe('musicCredits', () => {
  it('trims, orders by start and drops blanks and repeats', () => {
    const project = sampleProjectWithMusic();
    const [item] = project.music;
    if (!item) {
      throw new Error('The sample has music.');
    }
    project.music = [
      { ...item, id: 'u3', start: 8, end: 9, credit: 'Artist - Song' },
      { ...item, id: 'u2', start: 5, end: 6, credit: '  ' },
      { ...item, id: 'u1', start: 0, end: 1, credit: ' Other - Tune ' },
      { ...item, id: 'u4', start: 10, end: 11, credit: 'Other - Tune' },
    ];
    expect(musicCredits(project)).toEqual(['Other - Tune', 'Artist - Song']);
  });
});
