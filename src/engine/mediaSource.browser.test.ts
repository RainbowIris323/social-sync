import { beforeEach, describe, expect, it } from 'vitest';
import { simAccess, takeAssetSimLog } from '../../tests/support/simAccess';
import { openMediaInput } from './mediaSource';
import { loadImageLayer, type MediaProbe, probeImage, probeVideo } from './probe';

/**
 * Probes a fixture through a transport, disposing the input afterwards.
 *
 * @param fixture - The fixture's file name.
 * @param transport - How Mediabunny reads it.
 * @returns The probe.
 */
async function probeFixture(fixture: string, transport: 'url' | 'ipc'): Promise<MediaProbe> {
  const input = openMediaInput(await simAccess(fixture, transport));
  try {
    return await probeVideo(input);
  } finally {
    input.dispose();
  }
}

/**
 * Fetches a committed fixture as a Blob.
 *
 * @param name - The fixture's file name.
 * @returns Its contents.
 */
async function fixtureBlob(name: string): Promise<Blob> {
  const response = await fetch(`/tests/fixtures/${name}`);
  if (!response.ok) {
    throw new Error(`Fixture ${name} could not be fetched: HTTP ${String(response.status)}`);
  }
  return response.blob();
}

beforeEach(async () => {
  await takeAssetSimLog();
});

describe('openMediaInput', () => {
  it('probes a video by URL using only range requests', async () => {
    const probe = await probeFixture('landscape.mp4', 'url');

    expect(probe.kind).toBe('video');
    expect(probe.durationSeconds).toBeGreaterThan(0.95);
    expect(probe.durationSeconds).toBeLessThan(1.05);
    expect(probe.codedSize).toEqual({ width: 320, height: 180 });
    expect(probe.rotation).toBe(0);
    expect(probe.hasAudio).toBe(true);
    expect(probe.videoDecodable).toBe(true);

    const log = await takeAssetSimLog();
    expect(log.length).toBeGreaterThan(1);
    expect(log.every((entry) => entry.range !== null)).toBe(true);
  });

  it('gives the same probe through the IPC transport', async () => {
    const byUrl = await probeFixture('landscape.mp4', 'url');
    const byIpc = await probeFixture('landscape.mp4', 'ipc');
    expect(byIpc).toEqual(byUrl);
  });

  it('reads rotation metadata and a missing sound track', async () => {
    const probe = await probeFixture('rotated.mp4', 'url');
    expect(probe.rotation).toBe(90);
    expect(probe.hasAudio).toBe(false);
  });
});

describe('images', () => {
  it('probes an image', async () => {
    const probe = await probeImage(await fixtureBlob('card.png'));
    expect(probe.kind).toBe('image');
    expect(probe.codedSize).toEqual({ width: 320, height: 180 });
    expect(probe.durationSeconds).toBe(0);
  });

  it('scales an image layer down to the longest side', async () => {
    const layer = await loadImageLayer(await fixtureBlob('card.png'), 160);
    try {
      expect([layer.width, layer.height]).toEqual([160, 90]);
    } finally {
      layer.close();
    }
  });

  it('never scales an image layer up', async () => {
    const layer = await loadImageLayer(await fixtureBlob('card.png'));
    try {
      expect([layer.width, layer.height]).toEqual([320, 180]);
    } finally {
      layer.close();
    }
  });
});
