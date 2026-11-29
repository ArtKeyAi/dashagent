import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Schedule, ScheduleEvent } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';

/**
 * Schedules on disk (M6), in app data, never the suite folder (a dashboard may write there, and a schedule can carry
 * your pre-approval): `<data>/suites/<id>/schedules.json`, and the app-wide pause in `<data>/schedules.json`.
 * Reads go to disk every time, so a proposal an agent's tool wrote is seen at once; writes are synchronous, so a
 * read-change-write never interleaves.
 */

/** What's kept besides the API's fields: `nextFireAt` is worked out on reading. */
export const StoredSchedule = Schedule.omit({ nextFireAt: true }).extend({
  /** The target's hash when you switched Skip approval on (`scheduleTargetHash`); null when it's off. */
  approvedHash: z.string().nullable(),
  /** Fires are counted from here (or the last fire): set when the schedule is made, switched on, accepted, changed or unpaused. */
  armedAt: z.number(),
});
export type StoredSchedule = z.infer<typeof StoredSchedule>;

const SuiteFile = z.object({ version: z.literal(1), schedules: z.array(StoredSchedule) });
const PausedFile = z.object({ version: z.literal(1), paused: z.boolean() });

const EVENTS_KEPT = 50;

const suiteFile = (dataDir: string, suiteId: string) => join(dataDir, 'suites', suiteId, 'schedules.json');
const pausedFile = (dataDir: string) => join(dataDir, 'schedules.json');

function readJson<T>(file: string, schema: z.ZodType<T>): T | null {
  if (!existsSync(file)) return null;
  try {
    return schema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    console.error(`[orchestrator] Couldn't read ${file}: ${(error as Error).message}`);
    return null;
  }
}

export function readSchedules(dataDir: string, suiteId: string): StoredSchedule[] {
  return readJson(suiteFile(dataDir, suiteId), SuiteFile)?.schedules ?? [];
}

/** Changes one suite's schedules; returns them as saved. */
export function updateSchedules(dataDir: string, suiteId: string, change: (schedules: StoredSchedule[]) => StoredSchedule[]): StoredSchedule[] {
  const next = change(readSchedules(dataDir, suiteId));
  writeJsonAtomic(suiteFile(dataDir, suiteId), { version: 1, schedules: next } satisfies z.infer<typeof SuiteFile>);
  return next;
}

/** Changes one schedule; returns it as saved, or throws when it's gone. */
export function updateSchedule(dataDir: string, found: StoredSchedule, change: (schedule: StoredSchedule) => StoredSchedule): StoredSchedule {
  let saved: StoredSchedule | null = null;
  updateSchedules(dataDir, found.suiteId, (list) =>
    list.map((item) => {
      if (item.id !== found.id) return item;
      saved = change(item);
      return saved;
    }),
  );
  if (!saved) throw new Error('That schedule is no longer in the app.');
  return saved;
}

/** Adds an event, keeping the latest 50. */
export const withEvent = (schedule: StoredSchedule, event: ScheduleEvent): StoredSchedule => ({
  ...schedule,
  events: [...schedule.events, event].slice(-EVENTS_KEPT),
});

/** The suites that have a schedules file. */
export function scheduleSuites(dataDir: string): string[] {
  const dir = join(dataDir, 'suites');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(suiteFile(dataDir, entry.name)))
    .map((entry) => entry.name);
}

export function findSchedule(dataDir: string, scheduleId: string): StoredSchedule {
  for (const suiteId of scheduleSuites(dataDir)) {
    const found = readSchedules(dataDir, suiteId).find((item) => item.id === scheduleId);
    if (found) return found;
  }
  throw new Error('That schedule is no longer in the app.');
}

export const allScheduleIds = (dataDir: string) => new Set(scheduleSuites(dataDir).flatMap((suiteId) => readSchedules(dataDir, suiteId).map((item) => item.id)));

export const readPaused = (dataDir: string) => readJson(pausedFile(dataDir), PausedFile)?.paused ?? false;
export const writePaused = (dataDir: string, paused: boolean) => writeJsonAtomic(pausedFile(dataDir), { version: 1, paused } satisfies z.infer<typeof PausedFile>);
