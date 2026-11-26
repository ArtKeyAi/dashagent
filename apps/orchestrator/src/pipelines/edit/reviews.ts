import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ChangedPath, PendingReview, type FileDiff, type SafetyChange } from '@dashagent/types';
import { z } from 'zod';
import { fileDiff } from '../../changes';
import type { Emit } from '../../handlers';
import { writeJsonAtomic } from '../../runs/files';
import { shortId } from '../store';

/**
 * Chat edits waiting for your Keep or Discard (M6 "Editing by chat, reviewed before kept"), in app data, never in the
 * folder: `<data>/pipelines/<id>/reviews/<reviewId>/` holds `review.json` and each file's bytes before and after
 * (`before/<path>`, `after/<path>`). The diff stays as it was when the review was made, and Keep checks that the folder
 * still has the "before" bytes. The latest 20 decided reviews are kept for History; older ones go.
 */

/** One file of an edit: its bytes before and after (null: missing). */
export interface FileEdit {
  path: string;
  change: ChangedPath['change'];
  before: Buffer | null;
  after: Buffer | null;
}

const KEPT_DECIDED = 20;

const StoredReview = z.object({ version: z.literal(1), review: PendingReview });

export const reviewsDir = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId, 'reviews');
const reviewFile = (dir: string) => join(dir, 'review.json');
const sideFile = (dir: string, side: 'before' | 'after', path: string) => join(dir, side, ...path.split('/'));

/** The edit's files as History lists them, from their bytes; unchanged files are left out. */
export function changedFiles(edits: FileEdit[]): FileEdit[] {
  return edits.filter((edit) => !(edit.before === null ? edit.after === null : edit.after !== null && edit.before.equals(edit.after)));
}

export interface ReviewDeps {
  dataDir: string;
  emit: Emit;
  now?: () => number;
}

export function createReview(
  { dataDir, emit, now = Date.now }: ReviewDeps,
  input: { pipelineId: string; source: PendingReview['source']; summary: string; safety: SafetyChange[]; files: FileEdit[] },
): PendingReview {
  const root = reviewsDir(dataDir, input.pipelineId);
  const id = shortId((candidate) => existsSync(join(root, candidate)));
  const dir = join(root, id);
  for (const file of input.files) {
    for (const side of ['before', 'after'] as const) {
      const data = file[side];
      if (data === null) continue;
      mkdirSync(dirname(sideFile(dir, side, file.path)), { recursive: true });
      writeFileSync(sideFile(dir, side, file.path), data);
    }
  }
  const review: PendingReview = {
    id,
    pipelineId: input.pipelineId,
    source: input.source,
    summary: input.summary,
    files: input.files.map(({ path, change }) => ({ path, change })),
    at: now(),
    state: 'pending',
    changeId: null,
    safety: input.safety,
  };
  writeJsonAtomic(reviewFile(dir), { version: 1, review } satisfies z.infer<typeof StoredReview>);
  emit({ name: 'history.changed', payload: { pipelineId: input.pipelineId } });
  return review;
}

function readReview(dir: string): PendingReview | null {
  try {
    return StoredReview.parse(JSON.parse(readFileSync(reviewFile(dir), 'utf8'))).review;
  } catch {
    return null;
  }
}

function allReviews(dataDir: string, pipelineId: string): PendingReview[] {
  const root = reviewsDir(dataDir, pipelineId);
  let ids: string[];
  try {
    ids = readdirSync(root);
  } catch {
    return [];
  }
  return ids.map((id) => readReview(join(root, id))).filter((review): review is PendingReview => review !== null);
}

/** Pending reviews first, then the latest 20 decided, each newest first. */
export function listReviews(dataDir: string, pipelineId: string): PendingReview[] {
  const newest = allReviews(dataDir, pipelineId).sort((a, b) => b.at - a.at);
  return [...newest.filter((review) => review.state === 'pending'), ...newest.filter((review) => review.state !== 'pending').slice(0, KEPT_DECIDED)];
}

/** A review by id, in whichever pipeline holds it. */
export function findReview(dataDir: string, reviewId: string): PendingReview | null {
  let pipelineIds: string[];
  try {
    pipelineIds = readdirSync(join(dataDir, 'pipelines'));
  } catch {
    return null;
  }
  for (const pipelineId of pipelineIds) {
    const dir = join(reviewsDir(dataDir, pipelineId), reviewId);
    if (existsSync(reviewFile(dir))) return readReview(dir);
  }
  return null;
}

/** The review's files with their bytes before and after. */
export function reviewFiles(dataDir: string, review: PendingReview): FileEdit[] {
  const dir = join(reviewsDir(dataDir, review.pipelineId), review.id);
  const read = (side: 'before' | 'after', path: string, change: FileEdit['change']) =>
    (side === 'before' ? change === 'added' : change === 'deleted') ? null : readFileSync(sideFile(dir, side, path));
  return review.files.map(({ path, change }) => ({ path, change, before: read('before', path, change), after: read('after', path, change) }));
}

export function reviewDiff(dataDir: string, review: PendingReview): FileDiff[] {
  return reviewFiles(dataDir, review).map((file) => fileDiff(file.path, file.change, file.before, file.after));
}

/** Records Keep or Discard, drops decided reviews past the latest 20, and tells the app. */
export function decideReview({ dataDir, emit }: ReviewDeps, review: PendingReview, state: 'kept' | 'discarded', changeId: string | null): PendingReview {
  const decided: PendingReview = { ...review, state, changeId };
  const root = reviewsDir(dataDir, review.pipelineId);
  writeJsonAtomic(reviewFile(join(root, review.id)), { version: 1, review: decided } satisfies z.infer<typeof StoredReview>);
  const old = allReviews(dataDir, review.pipelineId)
    .filter((item) => item.state !== 'pending')
    .sort((a, b) => b.at - a.at)
    .slice(KEPT_DECIDED);
  for (const item of old) rmSync(join(root, item.id), { recursive: true, force: true });
  emit({ name: 'history.changed', payload: { pipelineId: review.pipelineId } });
  return decided;
}
