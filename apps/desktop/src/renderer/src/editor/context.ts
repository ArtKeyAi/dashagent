import type { EditOp, SuiteDetail } from '@dashagent/types';
import { createContext, useContext, useEffect } from 'react';
import type { SaveResult } from './save';

export type Section = 'sop' | 'agents' | 'workflows' | 'actions' | 'bundles' | 'capabilities' | 'rules' | 'files' | 'changes';

/**
 * Where to land in a section: a workflow, an agent, an action, a bundle or a file. `instructions` is the SOP section's
 * name before M6d (`target: 'preferences.md'` opens your preferences there).
 */
export interface Focus {
  section: Section | 'instructions';
  target?: string;
}

/** The section a focus lands on. */
export const sectionOf = (focus: Focus): Section => (focus.section === 'instructions' ? 'sop' : focus.section);

export interface Editor {
  suite: SuiteDetail;
  save: (ops: EditOp[], summary?: string) => Promise<SaveResult>;
  saving: boolean;
  /** Reads the suite again (after a save, the detail carries the new workflows and agents). */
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
