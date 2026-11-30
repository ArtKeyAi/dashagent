import { z } from 'zod';
import { SuiteId, ShortId } from './suites';
import type { Contract } from './rpc';

/**
 * Context (M6c): what you tell Dashagent about your work, given to the agents as reference. Three scopes:
 * - `app`: shared by every suite's steps, tasks and coordinators, both chats and the dashboard builder;
 * - `suite`: every step, task, coordinator and chat of one suite;
 * - `step`: one subagent of a suite, in whatever workflow or task runs it.
 *
 * Each scope holds notes (Markdown you write), files copied in, and web pages the app fetched as text. You change it in
 * the app, or the chat behind a confirm card; never from a dashboard. A suite's and a step's changes are versioned
 * and can be undone (`ChangeKind` `context`).
 */
export const ContextScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('app') }),
  z.object({ kind: z.literal('suite'), suiteId: SuiteId }),
  /** `agent` is the subagent's name, as in `suite.yaml` and `agents/<name>.md`. */
  z.object({ kind: z.literal('step'), suiteId: SuiteId, agent: z.string().min(1).max(200) }),
]);
export type ContextScope = z.infer<typeof ContextScope>;

export const ContextItemKind = z.enum(['file', 'page']);
export type ContextItemKind = z.infer<typeof ContextItemKind>;

export const ContextItem = z.object({
  id: ShortId,
  kind: ContextItemKind,
  /** A file's own name (`bhived-context.md`), or a page's title. */
  name: z.string(),
  /** A page's address; for a file, the path it was copied from (for your reference; never read again). */
  source: z.string().nullable(),
  /** The stored copy's size in bytes. */
  size: z.number().int().nonnegative(),
  /** True for text the agents get inline. A PDF or an image is false: steps read it by its path. */
  text: z.boolean(),
  addedAt: z.number(),
  /** A page: when it was last fetched. */
  fetchedAt: z.number().nullable(),
});
export type ContextItem = z.infer<typeof ContextItem>;

/** The most file and page text one prompt carries inline, in bytes. Notes always go in. */
export const CONTEXT_BUDGET = 64 * 1024;

/** The most a scope's notes may hold, in characters. */
export const CONTEXT_NOTES_LIMIT = 20_000;

export const ContextInfo = z.object({
  scope: ContextScope,
  notes: z.string(),
  /** Oldest first. */
  items: z.array(ContextItem),
  /**
   * What a step in this scope gets, across the scopes it inherits (a step: app, suite and its own; a suite: app
   * and suite; the app: its own): `bytes` of file and page text against `budget`. `over` lists the names of the
   * items left out of the prompt's text (a suite's or step's file is then listed by path; an app-wide one isn't sent).
   */
  sent: z.object({ bytes: z.number().int().nonnegative(), budget: z.number().int().positive(), over: z.array(z.string()) }),
});
export type ContextInfo = z.infer<typeof ContextInfo>;

/** One subagent's step context at a glance, for the step list. */
export const StepContextSummary = z.object({ agent: z.string(), notes: z.boolean(), items: z.number().int().nonnegative() });
export type StepContextSummary = z.infer<typeof StepContextSummary>;

const scoped = z.object({ scope: ContextScope });
const item = scoped.extend({ itemId: ShortId });

export const contextApi = {
  'context.get': { params: scoped, result: ContextInfo },
  /** The suite's subagents that have step context. */
  'context.steps': { params: z.object({ suiteId: SuiteId }), result: z.array(StepContextSummary) },
  /**
   * `draft`: saved while the user types. It's written at once, and a suite's or a step's goes into History with the
   * next save that isn't a draft (when the field is left), as one change.
   */
  'context.setNotes': { params: scoped.extend({ notes: z.string().max(CONTEXT_NOTES_LIMIT), draft: z.boolean().optional() }), result: ContextInfo },
  /**
   * Copies a file in. `path` is on this computer (the app's file picker, or one you named in the chat). The app-wide
   * context takes text files only. At most 5 MB.
   */
  'context.addFile': { params: scoped.extend({ path: z.string().min(1).max(4096) }), result: ContextInfo },
  /** Fetches an http(s) page now and stores its text. */
  'context.addPage': { params: scoped.extend({ url: z.string().url().max(2048) }), result: ContextInfo },
  /** Fetches the page again. Pages are only fetched when added or refreshed. */
  'context.refreshPage': { params: item, result: ContextInfo },
  'context.remove': { params: item, result: ContextInfo },
} satisfies Contract;
export type ContextApi = typeof contextApi;

export const ContextChanged = z.object({ scope: ContextScope });
export type ContextChanged = z.infer<typeof ContextChanged>;
