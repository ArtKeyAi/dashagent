/**
 * Gathers paths per pipeline and hands them over together once `delayMs` pass with no new one (M6 "Dashboard writes
 * become changes"), or at once on `flush`. A dashboard saving a file at every keystroke makes one change, not fifty.
 */

export const DASHBOARD_WRITE_DELAY_MS = 60_000;

/** Every batch made, so a run can flush a pipeline's pending writes before its checkpoint (`flushPendingWrites`). */
const batches = new Set<{ flush(pipelineId: string): Promise<void> }>();

/**
 * Commits a pipeline's pending dashboard writes as their own "Dashboard edits" change now. A run calls it before its
 * "Changes before run N" checkpoint, so those writes keep an undo of their own instead of joining the run's commit.
 */
export async function flushPendingWrites(pipelineId: string): Promise<void> {
  await Promise.all([...batches].map((batch) => batch.flush(pipelineId)));
}

export function createWriteBatch(commit: (pipelineId: string, paths: string[]) => Promise<void>, delayMs = DASHBOARD_WRITE_DELAY_MS) {
  const pending = new Map<string, { paths: Set<string>; timer: ReturnType<typeof setTimeout> | null }>();

  async function flush(pipelineId: string): Promise<void> {
    const batch = pending.get(pipelineId);
    if (!batch) return;
    pending.delete(pipelineId);
    if (batch.timer) clearTimeout(batch.timer);
    try {
      await commit(pipelineId, [...batch.paths].sort());
    } catch (error) {
      console.error(`[orchestrator] Couldn't record a dashboard's edits: ${(error as Error).message}`);
    }
  }

  const writeBatch = {
    add(pipelineId: string, path: string): void {
      const batch = pending.get(pipelineId) ?? { paths: new Set<string>(), timer: null };
      batch.paths.add(path);
      if (batch.timer) clearTimeout(batch.timer);
      batch.timer = setTimeout(() => void flush(pipelineId), delayMs);
      batch.timer.unref?.();
      pending.set(pipelineId, batch);
    },
    flush,
    async flushAll(): Promise<void> {
      await Promise.all([...pending.keys()].map(flush));
    },
  };
  batches.add(writeBatch);
  return writeBatch;
}
