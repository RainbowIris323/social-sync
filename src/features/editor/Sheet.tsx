import { createContext, type JSX, type ReactNode, useContext, useEffect, useRef } from 'react';
import { Icon } from '../common/Icon';
import './Sheet.css';

/**
 * Lets the open sheet tell the scrim behind it whether a tap on the scrim closes the sheet. The
 * editor provides it around its sheets and reads the choice when the scrim is tapped; elsewhere
 * it is `null` and the choice has no effect.
 */
export const ScrimChoice = createContext<((closes: boolean) => void) | null>(null);

/**
 * The mockup's sheet: a bottom sheet on a phone and, in the editor from an app width of 900 px,
 * the inspector on the right. Its close button and the Escape key call `onClose`. An editor sheet
 * that holds a gesture dispatches `gestureCancel` there, then `openSheet(null)`. A tap on the
 * editor's scrim closes it too, unless `scrimCloses` is `false`.
 *
 * @param props - The title, the dialog's name when it differs from the title (as in the Export
 *   sheet, whose title changes while its name stays), whether it is a half sheet that keeps the
 *   preview in view on a phone, whether a tap on the scrim closes it (`true` by default), the
 *   footer's buttons, what closing does, and the content.
 * @returns The sheet.
 */
export function Sheet(props: {
  title: string;
  label?: string;
  half?: boolean;
  scrimCloses?: boolean;
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
  const {
    title,
    label = title,
    half = false,
    scrimCloses = true,
    footer,
    onClose,
    children,
  } = props;
  const closeButton = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const chooseScrim = useContext(ScrimChoice);

  useEffect(() => {
    chooseScrim?.(scrimCloses);
    return () => {
      chooseScrim?.(true);
    };
  }, [chooseScrim, scrimCloses]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <section className={half ? 'sheet open half' : 'sheet open'} role="dialog" aria-label={label}>
      <div className="grab" aria-hidden="true" />
      <div className="sh-h">
        <h3>{title}</h3>
        <button ref={closeButton} type="button" className="ib" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="sh-b">{children}</div>
      {footer !== undefined && <div className="sh-f">{footer}</div>}
    </section>
  );
}
