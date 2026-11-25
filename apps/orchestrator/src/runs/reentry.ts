/**
 * Bridge tools answer within about 120 s (agents cut a call off at 3 to 5 minutes, M3), so a tool that waits on a
 * subagent, a script or the user says "still working, call again", and the next call with the same key re-attaches.
 * A result that lands while nobody waits is kept for the next call, so it is reported rather than run again.
 */

/** Resolves with the value, or with "timeout" when the time is up or the caller stopped waiting. */
export function waitUpTo<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T | 'timeout'> {
  return new Promise((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      finish();
    };
    const onAbort = () => settle(() => resolve('timeout'));
    const timer = setTimeout(onAbort, ms);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}

export type Reentered<T> = { done: false } | { done: true; value: T; late: boolean };

/** Calls keyed by what they act on. `start` must not reject: turn failures into values. */
export function createReentry<T>() {
  const flights = new Map<string, { promise: Promise<T>; waiting: number }>();
  const owed = new Map<string, T>();

  return {
    /**
     * Returns an owed result first (`late`), else waits on the call going for this key, else calls `start`
     * (synchronously, so it can reserve what it needs before any other call runs).
     */
    async call(key: string, start: () => Promise<T>, ms: number, signal: AbortSignal): Promise<Reentered<T>> {
      if (owed.has(key)) {
        const value = owed.get(key) as T;
        owed.delete(key);
        return { done: true, value, late: true };
      }
      let flight = flights.get(key);
      if (!flight) {
        const promise = start();
        const started = { promise, waiting: 0 };
        flight = started;
        flights.set(key, started);
        // Registered before any waiter's, so a waiter still counts when the value lands.
        void promise.then((value) => {
          flights.delete(key);
          if (started.waiting === 0) owed.set(key, value);
        });
      }
      flight.waiting += 1;
      try {
        const outcome = await waitUpTo(flight.promise, ms, signal);
        return outcome === 'timeout' ? { done: false } : { done: true, value: outcome, late: false };
      } finally {
        flight.waiting -= 1;
      }
    },
  };
}
