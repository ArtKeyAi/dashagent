import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { AgentId, ChangedPath, EditKind, ShortId, Tier, Usage, type PipelineChange } from '@dashagent/types';
import { z } from 'zod';
import { UndoConflictError, type Checkpoints } from '../pipelines/checkpoints';
import { shortId } from '../pipelines/store';
import { writeJsonAtomic } from '../runs/files';

/**
 * The app's edits to a pipeline (M5 "Change records"): Create, dashboard changes and parameter saves, each one commit
 * of just its files (`Checkpoints.commitPaths`). Kept in `<data>/pipelines/<id>/changes.json`, oldest first.
 * Undo reverts the latest change not yet undone; a clash with later edits is refused with the folder unchanged.
 */

export const ChangeRecord = z.object({
  id: ShortId,
  kind: EditKind,
  summary: z.string(),
  request: z.string().nullable(),
  files: z.array(ChangedPath),
  at: z.number(),
  agentId: AgentId.nullable(),
  tier: Tier.nullable(),
  usage: Usage.nullable(),
  /** The change's commit in the checkpoint history. */
  commit: z.string(),
  undone: z.boolean(),
  /** The commit that reverted it. */
  undoCommit: z.string().nullable(),
});
export type ChangeRecord = z.infer<typeof ChangeRecord>;

const ChangesFile = z.object({ version: z.literal(1), changes: z.array(ChangeRecord) });

/** What the edit jobs pass once they've committed a change. `files` defaults to what the commit changed. */
export type NewChange = Omit<ChangeRecord, 'id' | 'at' | 'files' | 'undone' | 'undoCommit'> & { files?: ChangeRecord['files'] };

export const changesFile = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId, 'changes.json');

export function readChanges(dataDir: string, pipelineId: string): ChangeRecord[] {
  const file = changesFile(dataDir, pipelineId);
  if (!existsSync(file)) return [];
  try {
    return ChangesFile.parse(JSON.parse(readFileSync(file, 'utf8'))).changes;
  } catch (error) {
    // Kept aside, not deleted: the commits it names are still in the history.
    const aside = `${file.slice(0, -'.json'.length)}.invalid-${Date.now()}.json`;
    renameSync(file, aside);
    console.error(`[orchestrator] ${file} was invalid (${(error as Error).message.split('\n')[0]}); kept it as ${aside}.`);
    return [];
  }
}

function saveChanges(dataDir: string, pipelineId: string, changes: ChangeRecord[]): void {
  writeJsonAtomic(changesFile(dataDir, pipelineId), { version: 1, changes } satisfies z.infer<typeof ChangesFile>);
}

/** The change `undoChange` would undo next: the latest one not undone. */
const nextUndo = (changes: ChangeRecord[]) => changes.findLast((change) => !change.undone) ?? null;

/** Newest first, as the API shows them. */
export function changeViews(changes: ChangeRecord[]): PipelineChange[] {
  const next = nextUndo(changes);
  return changes
    .map(({ commit: _commit, undoCommit: _undoCommit, ...change }) => ({ ...change, canUndo: change.id === next?.id }))
    .reverse();
}

export function createChanges({ dataDir, now = Date.now }: { dataDir: string; now?: () => number }) {
  // One write at a time per pipeline, so a record and an undo never race for the file.
  const queues = new Map<string, Promise<unknown>>();
  function serialized<T>(pipelineId: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(pipelineId) ?? Promise.resolve()).then(task);
    queues.set(pipelineId, run.catch(() => undefined));
    return run;
  }

  return {
    list: (pipelineId: string) => changeViews(readChanges(dataDir, pipelineId)),

    /** Records a change the caller has committed. */
    record: (pipelineId: string, change: NewChange, checkpoints: Checkpoints): Promise<PipelineChange> =>
      serialized(pipelineId, async () => {
        const files = change.files ?? (await checkpoints.changedFiles(`${change.commit}~1`, change.commit));
        const changes = readChanges(dataDir, pipelineId);
        const record = ChangeRecord.parse({
          ...change,
          id: shortId((id) => changes.some((item) => item.id === id)),
          at: now(),
          files,
          undone: false,
          undoCommit: null,
        });
        saveChanges(dataDir, pipelineId, [...changes, record]);
        return changeViews([...changes, record]).find((item) => item.id === record.id)!;
      }),

    /** Reverts the latest change not undone, with a commit of just the revert. */
    undo: (pipelineId: string, checkpoints: Checkpoints): Promise<PipelineChange> =>
      serialized(pipelineId, async () => {
        const changes = readChanges(dataDir, pipelineId);
        const change = nextUndo(changes);
        if (!change) throw new Error('There is no change to undo.');
        let undoCommit: string | null;
        try {
          undoCommit = await checkpoints.undoChange(change.commit, `Undo: ${change.summary}`);
        } catch (error) {
          if (!(error instanceof UndoConflictError)) throw error;
          throw new Error(`Can't undo "${change.summary}": ${error.files.join(', ') || 'some files'} changed since, in ways that clash with it. Nothing was changed.`);
        }
        Object.assign(change, { undone: true, undoCommit });
        saveChanges(dataDir, pipelineId, changes);
        return { ...changeViews(changes).find((item) => item.id === change.id)!, canUndo: false };
      }),
  };
}

export type Changes = ReturnType<typeof createChanges>;
