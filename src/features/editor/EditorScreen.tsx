import { type JSX, useCallback, useEffect, useRef } from 'react';
import { IMPORT_WARNING_TEXT } from '../../engine/probe';
import type { MediaSources } from '../../platform/sources';
import type { Storage } from '../../platform/storage';
import { Icon } from '../common/Icon';
import { AddVideoProvider, AddVideoStatus } from './AddVideo';
import { ClipInspector } from './ClipPanel';
import { EditorContext, useEditorContext } from './EditorContext';
import { takeImportWarnings } from './importFlow';
import { MissingMediaNotice } from './MissingMediaNotice';
import { PreviewCanvas } from './PreviewCanvas';
import { ScrimChoice } from './Sheet';
import { SHEETS } from './sheets';
import { Timeline } from './Timeline';
import { Toast } from './Toast';
import { ToolBar } from './ToolBar';
import { Transport } from './Transport';
import { useEditor } from './useEditor';
import { useIncomingFiles } from './useIncomingFiles';
import { useShortcuts } from './useShortcuts';
import { useWideLayout } from './useWideLayout';
import type { SaveState } from './useAutosave';
import './EditorScreen.css';

/** What the top bar says for each save state. */
const SAVE_TEXT: Readonly<Record<SaveState, string>> = {
  saved: 'Saved on this device',
  saving: 'Saving…',
  error: "Couldn't save your changes",
};

/**
 * The editor once the project is open: the top bar, the preview, the transport, the timeline,
 * the tool bar (the rail from 900 px), the sheets and the toast. An image or video pasted or
 * dropped anywhere on it starts an overlay.
 *
 * @returns The editor.
 */
function EditorView(): JSX.Element {
  const editor = useEditorContext();
  const { project, sheet, openSheet, dispatch, toast } = editor;
  useShortcuts();
  useIncomingFiles(editor.receiveFile, toast);
  const { wide, measure } = useWideLayout();
  const OpenSheet = sheet === null ? undefined : SHEETS[sheet];
  /** Whether a tap on the scrim closes the open sheet, as the sheet chose (see `ScrimChoice`). */
  const scrimCloses = useRef(true);
  const chooseScrim = useCallback((closes: boolean): void => {
    scrimCloses.current = closes;
  }, []);

  // Warnings from creating the project are shown once, when it first opens.
  const projectId = project.id;
  useEffect(() => {
    const warnings = takeImportWarnings(projectId);
    if (warnings.length > 0) {
      toast(warnings.map((w) => IMPORT_WARNING_TEXT[w]).join(' '));
    }
  }, [projectId, toast]);

  return (
    <AddVideoProvider>
      <div className="view ed" ref={measure}>
        <header className="top">
          <button
            type="button"
            className="ib"
            aria-label="Back to projects"
            onClick={() => {
              window.location.hash = '#/';
            }}
          >
            <Icon name="back" />
          </button>
          <div className="name">
            <b>{project.name}</b>
            <small>{SAVE_TEXT[editor.saveState]}</small>
          </div>
          <button
            type="button"
            className="ib"
            aria-label="Undo"
            disabled={!editor.canUndo}
            onClick={() => {
              dispatch({ type: 'undo' });
            }}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            className="ib"
            aria-label="Redo"
            disabled={!editor.canRedo}
            onClick={() => {
              dispatch({ type: 'redo' });
            }}
          >
            <Icon name="redo" />
          </button>
          <button
            type="button"
            className="btn pri"
            disabled={SHEETS.export === undefined}
            onClick={() => {
              openSheet('export');
            }}
          >
            Export
          </button>
        </header>

        <div className="stage">
          <MissingMediaNotice />
          <PreviewCanvas />
        </div>

        <Transport wide={wide} />
        <Timeline />
        <ToolBar />

        <div className={sheet === null ? 'sheets' : 'sheets has-open'}>
          <div
            className="scrim"
            aria-hidden="true"
            onClick={() => {
              if (scrimCloses.current) {
                openSheet(null);
              }
            }}
          />
          <ScrimChoice.Provider value={chooseScrim}>
            {OpenSheet && <OpenSheet />}
          </ScrimChoice.Provider>
          {sheet === null && wide && <ClipInspector />}
        </div>

        <AddVideoStatus />

        <Toast
          toast={editor.toastMessage}
          onUndo={() => {
            dispatch({ type: 'undo' });
            editor.hideToast();
          }}
          onDone={editor.hideToast}
        />
      </div>
    </AddVideoProvider>
  );
}

/**
 * The editor screen at `#/project/<id>`: it opens the project, and shows the editor, or why the
 * project cannot be opened with a way back to the projects.
 *
 * @param props - The project's id, the storage it is kept in, where images are searched for, and
 *   the platform.
 * @returns The screen.
 */
export function EditorScreen(props: {
  projectId: string;
  storage: Storage;
  sources: MediaSources;
  platform: string;
}): JSX.Element {
  const editor = useEditor(props.projectId, props.storage, props.sources, props.platform);
  if (editor.status === 'loading') {
    return <div className="view ed-msg" aria-busy="true" aria-label="Opening the project" />;
  }
  if (editor.status === 'failed') {
    return (
      <main className="view ed-msg">
        <h2>This project can't be opened</h2>
        <p>{editor.message}</p>
        <a className="btn sec" href="#/">
          <Icon name="back" />
          Back to projects
        </a>
      </main>
    );
  }
  return (
    <EditorContext.Provider value={editor}>
      <EditorView />
    </EditorContext.Provider>
  );
}
