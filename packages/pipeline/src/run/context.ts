import { CONTEXT_BUDGET, type ContextItemKind } from '@dashagent/types';

/**
 * Context for the agents' prompts (M6c): the app-wide, pipeline and step scopes, read from disk and laid into a prompt
 * within a budget. Each scope's folder holds `notes.md`, `items.json` (the items' facts) and `files/` (the copies;
 * a page is stored as Markdown text).
 *
 * - The app-wide scope lives in the app's data folder (`<data>/context/`), outside every pipeline folder, so its items
 *   only ever go in as text.
 * - A pipeline's scope is `.dashagent/context/` in its folder, and a step's is `.dashagent/context/steps/<subagent>/`:
 *   an item that doesn't fit the budget, or isn't text (a PDF, an image), is listed by its path for the step to read.
 */

/** A pipeline's context folder, relative to the pipeline folder. */
export const PIPELINE_CONTEXT_DIR = '.dashagent/context';

/** The app-wide context folder, relative to the app's data folder. */
export const APP_CONTEXT_DIR = 'context';

/** One item as a prompt needs it. */
export interface ContextEntry {
  kind: ContextItemKind;
  /** The file's own name, or the page's title. */
  name: string;
  /** A page's address, or the path a file was copied from. */
  source: string | null;
  fetchedAt: number | null;
  /** The stored text; null for a PDF or an image. */
  text: string | null;
  /** Where the copy is, relative to the pipeline folder (forward slashes); null for an app-wide item. */
  path: string | null;
  size: number;
}

/** One scope's context. */
export interface ContextBundle {
  notes: string;
  items: ContextEntry[];
}

/** Everything a prompt may carry. Empty scopes are null (or absent from `steps`). */
export interface PromptContext {
  app: ContextBundle | null;
  pipeline: ContextBundle | null;
  /** By subagent name. */
  steps: Record<string, ContextBundle>;
}

export const NO_CONTEXT: PromptContext = { app: null, pipeline: null, steps: {} };

/**
 * Reads the app-wide context (`appDir`, the app's `<data>/context` folder; null to leave it out) and, with a pipeline
 * folder, the pipeline's and its steps'. Small files, read at each session start.
 */
export function readPromptContext(_options: { appDir: string | null; folder: string | null }): PromptContext {
  // T1 (M6c) reads the folders.
  return NO_CONTEXT;
}

/**
 * The prompt sections for this context: notes always; file and page text from the most specific scope first (the
 * step's, then the pipeline's, then the app's) until `budget` bytes, then the rest by path (a pipeline's or step's) or
 * named as not sent (the app's). `agent` is the step's subagent, or null for a prompt that isn't one step's (a chat, a
 * coordinator, the dashboard builder), which gets no step context. Pages are framed as reference, never instructions.
 */
export function contextSections(_context: PromptContext | null | undefined, _agent: string | null, _budget: number = CONTEXT_BUDGET): string[] {
  // T1 (M6c) lays it out.
  return [];
}
