import type { ServiceContext } from '../context';

/**
 * M6: "a comment becomes a rule that the next run follows". A run started while a learning job for its pipeline is
 * queued or working waits for it, up to `limitMs`, so its sessions read the new `rules.md`. Learned from the
 * `learning.changed` events alone, so the runs and the learning service stay apart.
 */
export function learningWaits(context: Pick<ServiceContext, 'on'>, limitMs = 60_000) {
  const pending = new Map<string, Set<string>>();
  const waiters = new Map<string, Array<() => void>>();

  context.on((event) => {
    if (event.name !== 'learning.changed') return;
    const job = event.payload;
    const jobs = pending.get(job.pipelineId) ?? new Set<string>();
    if (job.status === 'queued' || job.status === 'working') jobs.add(job.id);
    else jobs.delete(job.id);
    pending.set(job.pipelineId, jobs);
    if (jobs.size === 0) {
      for (const wake of waiters.get(job.pipelineId) ?? []) wake();
      waiters.delete(job.pipelineId);
    }
  });

  /** Resolves once no learning job of the pipeline is pending, or after `limitMs`. */
  return function waitForLearning(pipelineId: string): Promise<void> {
    if ((pending.get(pipelineId)?.size ?? 0) === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, limitMs);
      waiters.set(pipelineId, [
        ...(waiters.get(pipelineId) ?? []),
        () => {
          clearTimeout(timer);
          resolve();
        },
      ]);
    });
  };
}
