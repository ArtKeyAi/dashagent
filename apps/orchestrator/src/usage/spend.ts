import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';

/**
 * Pay-per-token spend (M6b decision 11): what sessions on `billing: 'key'` models cost, summed per calendar month in
 * `<data>/spend.json` (`{ "2026-11": 0.42 }`), against the paid-fallback cap. Plans and free models never count.
 */

const SpendFile = z.record(z.string(), z.number().min(0));

/** `YYYY-MM` in the system's zone. */
export function monthOf(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** `dataDir` empty keeps the sums in memory only (tests). */
export function createSpend(dataDir: string, now: () => number = Date.now) {
  const file = dataDir ? join(dataDir, 'spend.json') : null;
  let months: Record<string, number> | null = null;

  function load(): Record<string, number> {
    if (months) return months;
    months = {};
    if (file && existsSync(file)) {
      try {
        months = SpendFile.parse(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        console.error(`[orchestrator] Ignored a damaged ${file}; spend starts again from 0.`);
      }
    }
    return months;
  }

  return {
    month: () => monthOf(now()),
    /** Spent this calendar month, in US dollars. */
    spent: () => load()[monthOf(now())] ?? 0,
    add(usd: number): void {
      if (!(usd > 0)) return;
      const all = load();
      const month = monthOf(now());
      all[month] = (all[month] ?? 0) + usd;
      if (file) writeJsonAtomic(file, all);
    },
  };
}

export type Spend = ReturnType<typeof createSpend>;
