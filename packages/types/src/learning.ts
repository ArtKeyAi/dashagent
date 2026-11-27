import { z } from 'zod';
import { RouteInfo } from './agents';
import { PipelineId, RunId, ShortId } from './pipelines';
import type { Contract } from './rpc';

/**
 * The learning loop (M6). Your words (feedback comments, reasons you give when you reject a gate or a step card, and
 * "from now on…" in a chat turn you typed) become short rules in `rules.md` on the fast tier, checked for duplicates
 * and contradictions. Once `rules.md` passes `CONSOLIDATE_WORDS`, the strong tier tidies it. Each is one change you
 * can undo, shown before and after.
 */

/** `rules.md` is consolidated once it passes this many words ("for now", the user's pick). */
export const CONSOLIDATE_WORDS = 2000;

/** What started a learning job. */
export const LearningSource = z.enum(['feedback', 'gate', 'card', 'chat', 'tidy', 'size']);
export type LearningSource = z.infer<typeof LearningSource>;

export const LearningJobKind = z.enum(['rule', 'consolidate']);
export type LearningJobKind = z.infer<typeof LearningJobKind>;

/** What a rule job did to the list: `none` when the words weren't a lasting preference ("thanks"). */
export const RuleChange = z.enum(['added', 'merged', 'replaced', 'none']);
export type RuleChange = z.infer<typeof RuleChange>;

export const LearningJob = z.object({
  id: ShortId,
  pipelineId: PipelineId,
  kind: LearningJobKind,
  status: z.enum(['queued', 'working', 'done', 'failed']),
  source: LearningSource,
  /** The run the words came from, if any. */
  runId: RunId.nullable(),
  /** Your words, as given. Null for a consolidation. */
  text: z.string().nullable(),
  change: RuleChange.nullable(),
  /** One line on what changed, for the notice ("New rule: …"). */
  summary: z.string().nullable(),
  /** The change it made (undo it with `pipelines.undoChange`). */
  changeId: ShortId.nullable(),
  error: z.string().nullable(),
  queuedAt: z.number(),
  endedAt: z.number().nullable(),
  /** M6b: the model it runs on and why, once picked. Absent in older jobs. */
  route: RouteInfo.nullable().optional(),
});
export type LearningJob = z.infer<typeof LearningJob>;

export const RulesInfo = z.object({
  pipelineId: PipelineId,
  /** One line each, in the file's order. */
  rules: z.array(z.string()),
  /** Hand-written lines that aren't rules (kept and passed to agents as they are). */
  notes: z.array(z.string()),
  words: z.number().int().nonnegative(),
  /** Consolidation runs past this many words. */
  consolidateAt: z.number().int().positive(),
  /** The jobs queued or working, then the latest few that ended, newest first. */
  jobs: z.array(LearningJob),
});
export type RulesInfo = z.infer<typeof RulesInfo>;

const pipeline = z.object({ pipelineId: PipelineId });

export const learningApi = {
  'rules.list': { params: pipeline, result: RulesInfo },
  /** Turns your words into a rule (checked for duplicates and contradictions): the chat's "from now on…". */
  'rules.learn': { params: pipeline.extend({ text: z.string().min(1).max(4000) }), result: LearningJob },
  /** Consolidates the rules now, on the strong tier ("Tidy rules"). */
  'rules.tidy': { params: pipeline, result: LearningJob },
} satisfies Contract;
export type LearningApi = typeof learningApi;
