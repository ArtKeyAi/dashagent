import type { DemoContext, Handler } from './backend';

/**
 * Development only: smart model choosing (M6b), in memory. Task 7b fills this in: the roles and their automatic picks,
 * your picks, paid fallback, the 80% nudge and moves, pins per step, and model names on runs and jobs.
 */
export function modelsDemo(_context: DemoContext, _previous: Record<string, Handler>): Record<string, Handler> {
  return {
    'models.get': async () => ({
      roles: [],
      paidFallback: { on: false, capUsd: 5, spentUsd: 0, month: new Date().toISOString().slice(0, 7) },
      nudges: [],
      moves: [],
      limited: [],
    }),
  };
}
