import { describe, expect, it } from 'vitest';
import { buildDescription, creditedSources } from './description';
import { sampleProject } from './sampleProject';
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
});
