import { describe, expect, it } from 'vitest';
import type { Project } from '../project/schema';
import { sampleProject, sampleProjectWithMusic } from '../project/sampleProject';
import { defined } from '../project/testHelpers';
import {
  checkExportable,
  describeFailure,
  ExportBlockedError,
  ExportCancelledError,
  ExportInterruptedError,
  estimateExportBytes,
  exportLimitSeconds,
} from './exportProject';

/**
 * Makes the sample project's Video row one clip of m1 from 0 s.
 *
 * @param seconds - The clip's length; 400 s unless given.
 * @returns The project.
 */
function longProject(seconds = 400): Project {
  const project = sampleProject();
  const first = defined(project.segments[0]);
  return { ...project, segments: [{ ...first, sourceStart: 0, sourceEnd: seconds }] };
}

describe('exportLimitSeconds', () => {
  it('allows 5 minutes on phones and 15 on desktop', () => {
    expect(exportLimitSeconds('ios')).toBe(300);
    expect(exportLimitSeconds('android')).toBe(300);
    expect(exportLimitSeconds('windows')).toBe(900);
    expect(exportLimitSeconds('macos')).toBe(900);
  });
});

describe('estimateExportBytes', () => {
  it('estimates the size from the bitrates', () => {
    expect(estimateExportBytes(38)).toBe(38_608_000);
  });
});

describe('checkExportable', () => {
  it('names a missing media that the project uses', () => {
    expect(checkExportable(sampleProject(), new Set(['m1']), 'ios')).toEqual({
      ok: false,
      reason: 'missing-media',
      message: 'Can\'t export: "clip.mp4" is missing. Locate it or remove it from the project.',
    });
  });

  it('names a missing music file', () => {
    expect(checkExportable(sampleProjectWithMusic(), new Set(['m1', 'm2']), 'ios')).toEqual({
      ok: false,
      reason: 'missing-media',
      message: 'Can\'t export: "song.mp3" is missing. Locate it or remove it from the project.',
    });
    expect(checkExportable(sampleProjectWithMusic(), new Set(['m1', 'm2', 'a1']), 'ios')).toEqual({
      ok: true,
    });
  });

  it('ignores missing media that nothing uses', () => {
    expect(checkExportable(sampleProject(), new Set(['m1', 'm2']), 'ios')).toEqual({ ok: true });
  });

  it('refuses a video longer than the device can export', () => {
    expect(checkExportable(longProject(), new Set(['m1', 'm2']), 'ios')).toEqual({
      ok: false,
      reason: 'too-long',
      message: 'This video is 6 min 40 s long. This device can export up to 5 minutes.',
    });
    expect(checkExportable(longProject(), new Set(['m1', 'm2']), 'windows')).toEqual({
      ok: true,
    });
  });

  it('never says a video just over the limit is at the limit', () => {
    expect(checkExportable(longProject(300.4), new Set(['m1', 'm2']), 'ios')).toEqual({
      ok: false,
      reason: 'too-long',
      message: 'This video is 5 min 1 s long. This device can export up to 5 minutes.',
    });
    expect(checkExportable(longProject(300), new Set(['m1', 'm2']), 'ios')).toEqual({ ok: true });
  });
});

describe('describeFailure', () => {
  it('returns the error unchanged when the app never went to the background', () => {
    const error = new Error('Encoding failed');
    expect(describeFailure(error, 0)).toBe(error);
  });

  it('explains an interruption, keeping the original as the cause', () => {
    const error = new Error('Encoding failed');
    const described = describeFailure(error, 1);
    expect(described).toBeInstanceOf(ExportInterruptedError);
    expect(described.message).toBe(
      'The export was interrupted when Social Sync went to the background. Keep the app open and try again.',
    );
    expect(described.cause).toBe(error);
  });

  it('leaves a cancel the person asked for as it is', () => {
    const cancelled = new ExportCancelledError();
    expect(describeFailure(cancelled, 2)).toBe(cancelled);
  });
});

describe('errors', () => {
  it('carries the block reason and names each error', () => {
    const blocked = new ExportBlockedError('too-long', 'Too long.');
    expect(blocked.reason).toBe('too-long');
    expect(blocked.message).toBe('Too long.');
    expect(blocked.name).toBe('ExportBlockedError');
    expect(new ExportCancelledError().name).toBe('ExportCancelledError');
    expect(new ExportInterruptedError('x').name).toBe('ExportInterruptedError');
  });
});
