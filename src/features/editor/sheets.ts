import type { ComponentType } from 'react';
import { ExportSheet } from '../export/ExportSheet';
import { ClipPanel } from './ClipPanel';
import { MusicSheet } from './music/MusicSheet';
import { VolumeSheet } from './music/VolumeSheet';
import { OverlaySheet } from './overlay/OverlaySheet';
import { ReframeSheet } from './reframe/ReframeSheet';
import { TextSheet } from './text/TextSheet';
import type { SheetId } from './useEditor';

/**
 * The editor's sheets, by id. Each renders a `Sheet` and reads the editor through
 * `useEditorContext`. A tool or top-bar button whose sheet is not here is disabled. The clip
 * panel, Reframe, Overlay, Text, Music, Volume and Export are registered.
 */
export const SHEETS: Partial<Record<SheetId, ComponentType>> = {
  clip: ClipPanel,
  reframe: ReframeSheet,
  overlay: OverlaySheet,
  text: TextSheet,
  music: MusicSheet,
  volume: VolumeSheet,
  export: ExportSheet,
};
