import { type JSX, useEffect, useRef } from 'react';
import { useEditorContext } from './EditorContext';
import { PreviewSelection } from './PreviewSelection';
import './PreviewCanvas.css';

/**
 * The live preview: a 9:16 canvas the player paints on. Its pixel size follows its size on screen
 * and the device's pixel ratio, and the player is attached again after each change, as its
 * contract asks. Over it sits the selection layer (`PreviewSelection`), beside the clipped canvas and not inside it, so that the handles of a box at the edge are not cut off.
 *
 * @returns The preview.
 */
export function PreviewCanvas(): JSX.Element {
  const { player } = useEditorContext();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }
    const fit = (): void => {
      const rect = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(rect.width * ratio));
      const height = Math.max(1, Math.round(rect.height * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      player.attach(canvas);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, [player]);

  return (
    <div className="cvwrap">
      <div className="canvas">
        <canvas ref={canvasRef} role="img" aria-label="Preview, 1080 by 1920" />
      </div>
      <PreviewSelection canvasRef={canvasRef} />
    </div>
  );
}
