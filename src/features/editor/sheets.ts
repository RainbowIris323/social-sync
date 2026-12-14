import type { ComponentType } from 'react';
import { ClipPanel } from './ClipPanel';
import type { SheetId } from './useEditor';

/**
 * The editor's sheets, by id. Each renders a `Sheet` and reads the editor through
 * `useEditorContext`. A tool or top-bar button whose sheet is not here is disabled. This step
 * registers the clip panel; later steps register Reframe, Overlay, Text and Export.
 */
export const SHEETS: Partial<Record<SheetId, ComponentType>> = { clip: ClipPanel };
