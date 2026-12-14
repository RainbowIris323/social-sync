import { describe, expect, it } from 'vitest';
import { canvasScale, clientToCanvas } from './canvasMath';

describe('canvasMath', () => {
  it('scales a 360 px preview by 3', () => {
    expect(canvasScale(360)).toBe(3);
  });

  it('turns a point on screen into a canvas point', () => {
    expect(clientToCanvas(190, 420, { left: 10, top: 20, width: 360 })).toEqual({
      x: 540,
      y: 1200,
    });
  });
});
