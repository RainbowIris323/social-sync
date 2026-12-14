import { describe, expect, it } from 'vitest';
import type { OverlayItem, TextItem } from '../../project/schema';
import { sampleProject } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { hitTest } from './hitTest';

const TITLE_BOX = { x: 300, y: 620, width: 480, height: 90 };
const T2_BOX = { x: 340, y: 780, width: 400, height: 80 };
const textBoxOf = (item: TextItem) => (item.id === 't2' ? T2_BOX : TITLE_BOX);

/** The sample project with free text t2 on 1 to 3 s. */
function withText() {
  const project = sampleProject();
  const title = defined(project.texts[0]);
  project.texts.push({ ...title, id: 't2', role: 'text', start: 1, end: 3 });
  return project;
}

/** The sample project with overlay o2 on layer 1, 2 to 4 s, in the top right. */
function withSecondOverlay() {
  const project = sampleProject();
  const o1 = defined(project.overlays[0]);
  const o2: OverlayItem = {
    ...o1,
    id: 'o2',
    layer: 1,
    start: 2,
    end: 4,
    frame: { x: 540, y: 120, width: 480, height: 270 },
  };
  project.overlays.push(o2);
  return project;
}

describe('hitTest', () => {
  it('hits free text first, then the overlay, and never the title', () => {
    const project = withText();
    expect(hitTest(project, 2, { x: 540, y: 820 }, textBoxOf)).toEqual({ track: 'text', id: 't2' });
    expect(hitTest(project, 2, { x: 540, y: 300 }, textBoxOf)).toEqual({
      track: 'overlay',
      id: 'o1',
    });
    expect(hitTest(project, 2, { x: 540, y: 640 }, textBoxOf)).toEqual({
      track: 'overlay',
      id: 'o1',
    });
    expect(hitTest(project, 2, { x: 540, y: 700 }, textBoxOf)).toBeNull();
    expect(hitTest(project, 2, { x: 540, y: 1500 }, textBoxOf)).toBeNull();
  });

  it('hits nothing where no overlay is active', () => {
    expect(hitTest(withText(), 4, { x: 540, y: 300 }, textBoxOf)).toBeNull();
  });

  it('prefers the overlay on the highest layer', () => {
    const project = withSecondOverlay();
    expect(hitTest(project, 2.5, { x: 800, y: 200 }, textBoxOf)).toEqual({
      track: 'overlay',
      id: 'o2',
    });
    expect(hitTest(project, 2.5, { x: 200, y: 300 }, textBoxOf)).toEqual({
      track: 'overlay',
      id: 'o1',
    });
    const swapped = withSecondOverlay();
    defined(swapped.overlays[0]).layer = 1;
    defined(swapped.overlays[1]).layer = 0;
    expect(hitTest(swapped, 2.5, { x: 800, y: 200 }, textBoxOf)).toEqual({
      track: 'overlay',
      id: 'o1',
    });
  });
});
