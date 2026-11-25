import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { listFiles, mergeSummary, planMerge, regenerateNativeFiles, type MergeStep } from '@dashagent/importer';
import type { ReviewMerge } from '@dashagent/types';
import { gitBlobId, mergeFileText, type Checkpoints } from '../pipelines/checkpoints';

/**
 * Update from source (M4 "three-way merge"): base = the last import's snapshot, ours = the pipeline folder now,
 * theirs = the new build. Where only the source changed, its version lands; where only the user did, theirs stays;
 * where both changed, `git merge-file` merges lines and a conflict keeps the user's version as a clash. Each agent's
 * native files are regenerated from the merged canonical files, never merged.
 */

/** Folders checkpoints skip, so they never count as the user's edits. */
const SKIPPED = /(^|\/)(node_modules|\.venv|__pycache__)\//;

export interface MergePlan {
  steps: MergeStep[];
  /** Files both sides changed whose line merge clashes. */
  conflicted: string[];
  summary: ReviewMerge;
}

async function blobIds(dir: string, isGenerated: (path: string) => boolean): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const path of await listFiles(dir)) {
    if (SKIPPED.test(path) || isGenerated(path)) continue;
    ids[path] = gitBlobId(readFileSync(join(dir, ...path.split('/'))));
  }
  return ids;
}

/** What an update would do, with the line merges tried in a scratch folder so the review can list the clashes. */
export async function planUpdate(options: {
  dataDir: string;
  checkpoints: Checkpoints;
  folder: string;
  stage: string;
  upstream: string;
  isGenerated: (path: string) => boolean;
  scratch: string;
}): Promise<MergePlan> {
  const { checkpoints, isGenerated } = options;
  const base = Object.fromEntries(Object.entries(await checkpoints.treeBlobs(options.upstream)).filter(([path]) => !isGenerated(path)));
  const ours = await blobIds(options.folder, isGenerated);
  const theirs = await blobIds(options.stage, isGenerated);
  const steps = planMerge(base, ours, theirs, isGenerated);
  const conflicted: string[] = [];
  for (const step of steps.filter((item) => item.action === 'merge')) {
    const merged = await lineMerge(options, step.path);
    if (merged.conflicts > 0) conflicted.push(step.path);
  }
  return { steps, conflicted, summary: mergeSummary(steps, conflicted) };
}

async function lineMerge(options: { dataDir: string; checkpoints: Checkpoints; folder: string; stage: string; upstream: string; scratch: string }, path: string) {
  const read = (root: string) => readFileSync(join(root, ...path.split('/')));
  const base = (await options.checkpoints.treeBlobs(options.upstream))[path] ? await options.checkpoints.blob(options.upstream, path) : Buffer.alloc(0);
  const ours = read(options.folder);
  try {
    return await mergeFileText(options.dataDir, options.scratch, { ours, base, theirs: read(options.stage) });
  } catch {
    // Git can't line-merge it (a binary file, say): the user's version stays, as a clash.
    return { merged: ours, conflicts: 1 };
  }
}

/** Applies a plan to the pipeline folder and regenerates the native files. Returns the clashes and the new generated files. */
export async function applyUpdate(options: {
  dataDir: string;
  checkpoints: Checkpoints;
  folder: string;
  stage: string;
  upstream: string;
  plan: MergePlan;
  previousGenerated: readonly string[];
  scratch: string;
}): Promise<{ clashes: string[]; generated: string[] }> {
  const { folder, stage } = options;
  const clashes: string[] = [];
  const target = (path: string) => join(folder, ...path.split('/'));
  for (const step of options.plan.steps) {
    switch (step.action) {
      case 'takeTheirs':
      case 'added':
        mkdirSync(dirname(target(step.path)), { recursive: true });
        writeFileSync(target(step.path), readFileSync(join(stage, ...step.path.split('/'))));
        break;
      case 'removed':
        rmSync(target(step.path), { force: true });
        break;
      case 'merge': {
        const merged = await lineMerge(options, step.path);
        if (merged.conflicts > 0) clashes.push(step.path);
        else writeFileSync(target(step.path), merged.merged);
        break;
      }
      case 'clash':
        clashes.push(step.path);
        break;
      default:
        break;
    }
  }
  const generated = await regenerateNativeFiles(folder, `${options.scratch}-rs`, options.previousGenerated.filter((path) => existsSync(target(path))));
  return { clashes: clashes.sort(), generated };
}
