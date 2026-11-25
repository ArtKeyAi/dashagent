/**
 * The lock table for heavy jobs: a step that names a lock (for example `gpu`) runs only while it
 * holds it, across every pipeline. Waiters queue first in, first out.
 */

class LockWaitCancelled extends Error {}

export function createLocks() {
  const locks = new Map<string, { holder: string; waiters: Array<{ holder: string; go: () => void }> }>();

  function release(name: string): void {
    const lock = locks.get(name);
    if (!lock) return;
    const next = lock.waiters.shift();
    if (next) {
      lock.holder = next.holder;
      next.go();
    } else {
      locks.delete(name);
    }
  }

  function take(name: string, holder: string, signal: AbortSignal): Promise<void> {
    const lock = locks.get(name);
    if (!lock) {
      locks.set(name, { holder, waiters: [] });
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        holder,
        go: () => {
          signal.removeEventListener('abort', cancel);
          resolve();
        },
      };
      const cancel = () => {
        lock.waiters.splice(lock.waiters.indexOf(waiter), 1);
        reject(new LockWaitCancelled());
      };
      lock.waiters.push(waiter);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  return {
    /**
     * Takes each lock in turn (sorted, so two steps never wait on each other), telling `onWait` what
     * it waits for, then null once it holds them all. Rejects if the signal aborts. Returns the release.
     */
    async acquire(names: string[], holder: string, signal: AbortSignal, onWait: (text: string | null) => void) {
      const held: string[] = [];
      try {
        for (const name of [...new Set(names)].sort()) {
          if (signal.aborted) throw new LockWaitCancelled();
          const current = locks.get(name)?.holder;
          if (current) onWait(`the ${name} lock (used by ${current})`);
          await take(name, holder, signal);
          held.push(name);
        }
      } catch (error) {
        held.forEach(release);
        throw error;
      }
      if (held.length > 0) onWait(null);
      return () => held.splice(0).forEach(release);
    },
  };
}

export type Locks = ReturnType<typeof createLocks>;
