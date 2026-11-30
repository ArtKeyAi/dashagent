import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DASHBOARD_DIR } from '@dashagent/suite';
import type { BuildProblem, SuiteDetail, RouteInfo, SuggestionSaves, Usage } from '@dashagent/types';
import { authoring } from '@dashagent/dashboard/assets';
import type { ServiceContext } from '../context';
import { buildDashboard, readSources } from '../dashboards/build';
import { esbuildCompiler } from '../dashboards/compile';
import { checkStage, problemKey, type StageTypes } from '../dashboards/edits';
import { runEditSession } from '../dashboards/edits/session';
import { stagedChanges, stageSuite, type Snapshot } from '../dashboards/edits/staging';
import { findTypeChecker, typeCheckDashboard } from '../dashboards/edits/typecheck';
import type { Work } from '../routing';
import { detectionOf } from '../runs/kit';
import type { DraftFile } from './store';

/**
 * The suggestion job (M6b): the edit engine's staged copy, session, `dashboard_check`, build and type check, without
 * the edit lock, the job file or the request box. The suite is copied to `<data>/suggest/<jobId>/suite/`; the
 * agent drafts on the copy, or says nothing is worth suggesting. Only `dashboard/**` comes back, as a draft.
 */

export const SUGGEST_TIMEOUT_MS = 15 * 60_000;
/** Where jobs stage their copies; cleared when the service starts (a job never outlives the app). */
export const jobsDir = (dataDir: string) => join(dataDir, 'suggest');

export type JobResult =
  | { none: string; route: RouteInfo }
  | { title: string; why: string; saves: SuggestionSaves; files: DraftFile[]; over: string | null; buildId: string; script: string; route: RouteInfo; usage: Usage | null };

export interface JobInput {
  context: ServiceContext;
  detail: SuiteDetail;
  jobId: string;
  prompt: string;
  /** A revision: the draft's files, laid over the copy before the agent starts. */
  draft?: readonly DraftFile[];
  signal: AbortSignal;
  timeoutMs?: number;
}

const problemLine = (problem: BuildProblem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`;

/** Files the agent changed outside `dashboard/`: a suggestion can't. */
function outside(stage: string, snapshot: Snapshot): string[] {
  return stagedChanges(stage, snapshot)
    .filter((change) => !change.path.startsWith(`${DASHBOARD_DIR}/`))
    .map((change) => `${change.path}: a suggestion changes only files under dashboard/. Put this file back as it was.`);
}

export async function runSuggestionJob({ context, detail, jobId, prompt, draft, signal, timeoutMs = SUGGEST_TIMEOUT_MS }: JobInput): Promise<JobResult> {
  const { dataDir, registry } = context;
  const dir = join(jobsDir(dataDir), jobId);
  const stage = join(dir, 'suite');
  try {
    const snapshot = stageSuite(detail.folder, stage);
    // The dashboard the draft is made over: its bytes (for the three-way merge later) and its hash.
    const base = join(dir, 'base');
    if (existsSync(join(stage, DASHBOARD_DIR))) cpSync(join(stage, DASHBOARD_DIR), join(base, DASHBOARD_DIR), { recursive: true });
    const over = readSources(stage, esbuildCompiler.id)?.hash ?? null;
    const checker = findTypeChecker();
    const types: StageTypes = { checker, configDir: join(dir, 'check'), before: new Set() };
    if (checker && existsSync(join(stage, DASHBOARD_DIR))) {
      for (const problem of (await typeCheckDashboard(stage, types.configDir, { checker })).problems) types.before.add(problemKey(problem));
    }
    for (const file of draft ?? []) {
      const target = join(stage, ...file.path.split('/'));
      if (file.after === null) rmSync(target, { force: true });
      else {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.after);
      }
    }
    writeFileSync(join(dir, 'AUTHORING.md'), authoring);

    const work: Work = { kind: 'suggestion', tier: 'standard', suiteId: detail.id, wanted: detail.settings.agentId, wantedBy: 'suite' };
    const route = await context.routing.pick(work);
    const problems = async () => [...outside(stage, snapshot), ...(await checkStage(stage, true, types)).problems.map(problemLine)];
    let usage: Usage | null = null;
    // The route that really ran (a retry may move it) is the suggestion's.
    let ran = route;
    // runEditSession throws on the agent's error, which routing.session reads: a usage limit moves the job once.
    const outcome = await context.routing.session(work, route, async (used) => {
      ran = used;
      return runEditSession({
        context,
        kind: 'suggestion',
        label: `${detail.name} · Suggesting an update`,
        suiteId: detail.id,
        agentId: used.agentId,
        detection: await detectionOf(registry, used.agentId),
        model: used.model,
        effort: used.effort ?? null,
        modelLabel: used.modelLabel,
        cwd: dir,
        writable: join(stage, DASHBOARD_DIR),
        prompt,
        check: () => checkStage(stage, true, types),
        submit: problems,
        signal,
        timeoutMs,
        say: () => {},
        onUsage: (latest) => (usage = latest),
      });
    }, () => null);
    if (outcome.none !== undefined) return { none: outcome.none, route: ran };
    if (!outcome.accepted) throw new Error(`The draft didn't pass the checks after its tries: ${outcome.problems.join(' ')}`);
    // The agent may have kept editing after its submit: the final state is checked again.
    const left = await problems();
    if (left.length > 0) throw new Error(`The draft didn't pass the final checks: ${left.join(' ')}`);
    const changes = stagedChanges(stage, snapshot).filter((change) => change.path.startsWith(`${DASHBOARD_DIR}/`));
    if (changes.length === 0) return { none: 'The agent changed nothing in the dashboard.', route: ran };
    const files: DraftFile[] = changes.map(({ path, change }) => ({
      path,
      change,
      base: change === 'added' ? null : readFileSync(join(base, ...path.split('/'))),
      after: change === 'deleted' ? null : readFileSync(join(stage, ...path.split('/'))),
    }));
    const built = await buildDashboard(stage);
    if (!built.ok || built.script === null) throw new Error(`The draft didn't build: ${built.problems.map(problemLine).join(' ')}`);
    const { summary, why, saves } = outcome.accepted;
    // The contract's limits, held by suggestion_submit's arguments too.
    return {
      title: summary.slice(0, 120),
      why: (why ?? '').slice(0, 600),
      saves: saves ?? 'clicks',
      files,
      over,
      buildId: readSources(stage, esbuildCompiler.id)?.hash ?? jobId,
      script: built.script,
      route: ran,
      usage,
    };
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error: unknown) =>
      console.error(`[orchestrator] Couldn't remove ${dir}: ${(error as Error).message}`),
    );
  }
}
