import { describe, expect, it } from 'vitest';
import { sampleProject } from '../project/sampleProject';
import { streamSpans, videoRequestTime } from './exportVideo';

describe('streamSpans', () => {
  it('gives each clip and video overlay the frames that draw it', () => {
    // s1 is 0–3 s, s2 3–5 s; o1 (a video) shows from 1 to 3 s.
    expect([...streamSpans(sampleProject(), 150).values()]).toEqual([
      { key: 's1', mediaId: 'm1', first: 0, last: 89 },
      { key: 'o1', mediaId: 'm2', first: 30, last: 89 },
      { key: 's2', mediaId: 'm1', first: 90, last: 149 },
    ]);
  });

  it('opens no stream for an image overlay', () => {
    const project = sampleProject();
    const [o1] = project.overlays;
    project.overlays = o1 ? [{ ...o1, mediaId: 'm3' }] : [];
    expect([...streamSpans(project, 150).keys()]).toEqual(['s1', 's2']);
  });
});

describe('videoRequestTime', () => {
  it('asks for the source time itself, on the same clock as the sound', () => {
    expect(videoRequestTime(1.25, 0)).toBe(1.25);
    // A video track that starts 0.4 s into the file adds nothing to later times.
    expect(videoRequestTime(1.25, 0.4)).toBe(1.25);
  });

  it('asks for the first frame before the video track starts', () => {
    expect(videoRequestTime(0, 0.4)).toBe(0.4);
    expect(videoRequestTime(0.39, 0.4)).toBe(0.4);
  });
});
