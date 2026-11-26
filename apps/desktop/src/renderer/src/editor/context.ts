import type { EditOp, PipelineDetail } from '@dashagent/types';
import { createContext, useContext, useEffect } from 'react';
import type { SaveResult } from './save';

export type Section = 'workflows' | 'agents' | 'instructions' | 'rules' | 'files' | 'changes';

/** Where to land in a section: a workflow, an agent or a file. */
export interface Focus {
  section: Section;
  target?: string;
}

export interface Editor {
  pipeline: PipelineDetail;
  save: (ops: EditOp[], summary?: string) => Promise<SaveResult>;
  saving: boolean;
  /** Reads the pipeline again (after a save, the detail carries the new workflows and agents). */
  refresh: () => Promise<void>;
  setDirty: (key: string, dirty: boolean) => void;
  /** Runs `proceed` now, or after "Discard unsaved changes?" when something isn't saved. */
  confirmLeave: (proceed: () => void) => void;
  go: (focus: Focus) => void;
  focus: Focus;
}

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error('useEditor needs the editor page.');
  return editor;
}

/** Tells the page this view holds unsaved edits, so leaving it asks first. Cleared when the view goes. */
export function useDirty(key: string, dirty: boolean): void {
  const { setDirty } = useEditor();
  useEffect(() => {
    setDirty(key, dirty);
  }, [key, dirty, setDirty]);
  useEffect(() => () => setDirty(key, false), [key, setDirty]);
}
