import { z } from 'zod';
import { RouteInfo } from './agents';
import { ChangedPath } from './dashboards';
import { FileDiff } from './editing';
import { PipelineId, ShortId } from './pipelines';
import type { Contract } from './rpc';

/**
 * Suggested dashboard updates (M6b). Code notices a signal; an agent drafts a change to `dashboard/**` on a copy and
 * judges it worth it (it saves clicks or time, or shows useful data). While it waits, the dashboard runs the draft with
 * the new parts marked, and the host's bar offers Accept, Discard and Adjust in chat. Nothing is kept silently.
 */

/**
 * - `shape`: the workflow changed (a collection, field, workflow, step, output kind or outcome the dashboard doesn't show);
 * - `feedback`: the same point in your feedback three times;
 * - `manual`: the same thing done by hand three times in 14 days;
 * - `outcome`: an outcome with enough values that no page shows.
 */
export const SuggestionSignalKind = z.enum(['shape', 'feedback', 'manual', 'outcome']);
export type SuggestionSignalKind = z.infer<typeof SuggestionSignalKind>;

export const SuggestionSignal = z.object({
  /** Stable per thing noticed, for dedupe (`shape:collection:keywords`, `feedback:<rule>`…). */
  key: z.string().min(1).max(300),
  kind: SuggestionSignalKind,
  /** One line: "New collection Keywords isn't on any page". */
  summary: z.string(),
  /** Short facts behind it (the three similar tasks, the rule). */
  evidence: z.array(z.string()).max(20),
});
export type SuggestionSignal = z.infer<typeof SuggestionSignal>;

export const SuggestionSaves = z.enum(['clicks', 'time', 'data']);
export type SuggestionSaves = z.infer<typeof SuggestionSaves>;

/**
 * - `pending`: waiting for you (the dashboard runs its draft);
 * - `accepted`, `discarded`: decided;
 * - `outdated`: the dashboard changed under it and the draft couldn't follow;
 * - `failed`: the draft broke in the frame, or couldn't be kept.
 */
export const SuggestionState = z.enum(['pending', 'accepted', 'discarded', 'outdated', 'failed']);
export type SuggestionState = z.infer<typeof SuggestionState>;

export const Suggestion = z.object({
  id: ShortId,
  pipelineId: PipelineId,
  /** Short: the drafting agent's submit is held to 120 characters. */
  title: z.string().max(120),
  /** Why it helps, in one or two sentences (at most 600 characters). */
  why: z.string().max(600),
  saves: SuggestionSaves,
  signals: z.array(SuggestionSignal),
  state: SuggestionState,
  /** 1, then +1 each time Adjust in chat revises it. */
  revision: z.number().int().min(1),
  /** True while an Adjust in chat works on it. */
  revising: z.boolean(),
  /** What it changes, all under `dashboard/`. */
  files: z.array(ChangedPath),
  /** The draft's build, served with `dashboards.bundle { suggestionId }`. */
  buildId: z.string().nullable(),
  route: RouteInfo.nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** The change it became, once accepted. */
  changeId: ShortId.nullable(),
  error: z.string().nullable(),
});
export type Suggestion = z.infer<typeof Suggestion>;

const suggestion = z.object({ suggestionId: ShortId });

export const suggestionsApi = {
  /** The pipeline's suggestions: pending first (oldest first), then the latest decided ones. */
  'suggestions.list': { params: z.object({ pipelineId: PipelineId }), result: z.array(Suggestion) },
  'suggestions.diff': { params: suggestion, result: z.array(FileDiff) },
  /** Keeps the draft as one change you can undo. From the app, or the chat behind a confirm card; never a dashboard. */
  'suggestions.accept': { params: suggestion, result: Suggestion },
  'suggestions.discard': { params: suggestion, result: Suggestion },
  /** The host: the draft threw in the frame. It's marked failed (its signals stay quiet) and the dashboard goes back to its own build. */
  'suggestions.fail': { params: suggestion.extend({ error: z.string().max(2000) }), result: Suggestion },
  /** Adjust in chat: the chat agent revises the draft as asked; the result replaces it. */
  'suggestions.revise': { params: suggestion.extend({ request: z.string().min(1).max(4000) }), result: Suggestion },
} satisfies Contract;
export type SuggestionsApi = typeof suggestionsApi;

export const SuggestionsChanged = z.object({ pipelineId: PipelineId });
export type SuggestionsChanged = z.infer<typeof SuggestionsChanged>;
