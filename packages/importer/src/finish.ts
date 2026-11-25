import type { ImportReview } from '@dashagent/types';
import { buildPipeline, type BuildResult } from './build';
import type { CopyReport } from './copy';
import { checkDraft, type Draft, type DraftCheck } from './draft';
import { buildReview } from './review';
import type { SourceSummary } from './summary';

export type FinishResult =
  | { ok: true; draft: Draft; review: ImportReview; build: Extract<BuildResult, { ok: true }> }
  /** `stage: 'draft'` problems go back to the import agent; `stage: 'build'` ones are the importer's. */
  | { ok: false; stage: 'draft' | 'build'; problems: string[] };

/**
 * Checks a draft, builds the pipeline into `stage` and makes the review: the last three steps of an import.
 * For a Dashagent pipeline source, pass `summary.baseline` as the draft (no import agent).
 */
export async function finishImport(input: {
  summary: SourceSummary;
  draft: unknown;
  copy: CopyReport;
  /** The folder the summary was read from. */
  source: string;
  /** An empty folder for the pipeline. */
  stage: string;
  /** Key names already in the keychain. */
  storedKeys?: string[];
}): Promise<FinishResult> {
  // A Dashagent pipeline already loads and is copied as it is: the draft schema's limits don't apply to it.
  const check: DraftCheck =
    input.summary.kind === 'pipeline'
      ? {
          ok: true,
          draft: input.summary.baseline,
          undeclared: {
            keys: input.summary.keys.filter((key) => !input.summary.baseline.keys?.some((item) => item.name === key.name)).map((key) => key.name),
            domains: [],
          },
          warnings: [],
        }
      : checkDraft(input.draft, input.summary);
  if (!check.ok) return { ok: false, stage: 'draft', problems: check.problems };
  const build = await buildPipeline({ summary: input.summary, draft: check.draft, source: input.source, stage: input.stage });
  if (!build.ok) return { ok: false, stage: 'build', problems: build.problems };
  const review = buildReview({
    summary: input.summary,
    draft: check.draft,
    undeclaredKeys: check.undeclared.keys,
    warnings: check.warnings,
    copy: input.copy,
    build,
    storedKeys: input.storedKeys ?? [],
  });
  return { ok: true, draft: check.draft, review, build };
}
