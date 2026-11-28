import type { ImportReview } from '@dashagent/types';
import { buildPipeline, included, type BuildResult } from './build';
import type { CopyReport } from './copy';
import { checkDraft, type Draft, type DraftCheck } from './draft';
import type { SourceMcpEntry } from './mcp-entries';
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
  /** Outside candidates to copy in, by `to` (or `from`); every one by default. */
  include?: string[];
  /** Shared servers already in the app, for the review's MCP needs. */
  sharedServers?: Array<{ id: string; name: string }>;
  /** Entries from a project `.mcp.json` above the folder (`projectMcpEntries`). */
  sourceMcp?: SourceMcpEntry[];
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
            mcp: [],
          },
          warnings: [],
        }
      : checkDraft(input.draft, input.summary);
  if (!check.ok) return { ok: false, stage: 'draft', problems: check.problems };
  const draft = withLeftOutFiles(check.draft, input.summary, input.include);
  const build = await buildPipeline({ summary: input.summary, draft, source: input.source, stage: input.stage, include: input.include });
  if (!build.ok) return { ok: false, stage: 'build', problems: build.problems };
  const review = buildReview({
    summary: input.summary,
    draft,
    undeclaredKeys: check.undeclared.keys,
    undeclaredMcp: check.undeclared.mcp,
    warnings: check.warnings,
    copy: input.copy,
    build,
    storedKeys: input.storedKeys ?? [],
    sharedServers: input.sharedServers,
    sourceMcp: input.sourceMcp,
  });
  return { ok: true, draft, review, build };
}

/**
 * An outside file the user switched off that the texts still reference stays in `requirements.files`, so the run
 * check names it ("Include from source") instead of a step failing.
 */
function withLeftOutFiles(draft: Draft, summary: SourceSummary, include: string[] | undefined): Draft {
  const needed = (summary.outside?.files ?? [])
    .filter((file) => !included(file, include) && file.kind !== 'package' && file.referencedIn.length > 0)
    .map((file) => (file.kind === 'skill' ? `${file.to}/SKILL.md` : file.to));
  const files = draft.requirements?.files ?? [];
  const missing = needed.filter((path) => !files.includes(path));
  if (missing.length === 0) return draft;
  return { ...draft, requirements: { ...draft.requirements, files: [...files, ...missing] } };
}
