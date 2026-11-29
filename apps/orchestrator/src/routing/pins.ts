import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModelPick, ModelTarget } from '@dashagent/types';
import { z } from 'zod';
import { SuiteEntry } from '../suites/store';
import { writeJsonAtomic } from '../runs/files';

/**
 * Where the user's picks live (M6b "Overrides"), all in app data so an update from source never clobbers them: a
 * subagent's in `<data>/suites/<id>/routing.json`, the suite's in its settings (`suites.json`), the global
 * ones in `settings.json`.
 */

const RoutingFile = z.object({ pins: z.array(z.object({ target: ModelTarget, pick: ModelPick })) });
type RoutingFile = z.infer<typeof RoutingFile>;
export type Pin = RoutingFile['pins'][number];

export const routingFile = (dataDir: string, suiteId: string) => join(dataDir, 'suites', suiteId, 'routing.json');

const sameTarget = (a: ModelTarget, b: ModelTarget) => (a.kind === 'agent' ? b.kind === 'agent' && a.agent === b.agent : a.kind === b.kind);

/**
 * The suite's pins: its orchestrator's and its subagents' (M6d). A missing or damaged file has none, and a step pin
 * from before M6d is dropped.
 */
export function readPins(dataDir: string, suiteId: string): Pin[] {
  const file = routingFile(dataDir, suiteId);
  if (!dataDir || !existsSync(file)) return [];
  try {
    const { pins } = z.object({ pins: z.array(z.unknown()) }).parse(JSON.parse(readFileSync(file, 'utf8')));
    return pins.flatMap((pin) => {
      const parsed = RoutingFile.shape.pins.element.safeParse(pin);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    console.error(`[orchestrator] Ignored a damaged ${file}.`);
    return [];
  }
}

export function pinOf(pins: Pin[], target: ModelTarget): ModelPick | null {
  return pins.find((pin) => sameTarget(pin.target, target))?.pick ?? null;
}

/** Sets (or, with null, clears) one target's pin. */
export function savePin(dataDir: string, suiteId: string, target: ModelTarget, pick: ModelPick | null): void {
  const pins = readPins(dataDir, suiteId).filter((pin) => !sameTarget(pin.target, target));
  writeJsonAtomic(routingFile(dataDir, suiteId), { pins: pick ? [...pins, { target, pick }] : pins } satisfies RoutingFile);
}

/**
 * A suite as the suites service last saved it (its folder and settings). Read from `suites.json` each time:
 * routing has no handle on that service, and the file is written whole on every change.
 */
export function suiteEntry(dataDir: string, suiteId: string): SuiteEntry | null {
  const file = join(dataDir, 'suites.json');
  if (!dataDir || !existsSync(file)) return null;
  try {
    return z.object({ suites: z.array(SuiteEntry) }).parse(JSON.parse(readFileSync(file, 'utf8'))).suites.find((item) => item.id === suiteId) ?? null;
  } catch {
    return null;
  }
}
