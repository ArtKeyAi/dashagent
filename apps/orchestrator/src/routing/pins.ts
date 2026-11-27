import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModelPick, ModelTarget } from '@dashagent/types';
import { z } from 'zod';
import { PipelineEntry } from '../pipelines/store';
import { writeJsonAtomic } from '../runs/files';

/**
 * Where the user's picks live (M6b "Overrides"), all in app data so an update from source never clobbers them: a step's
 * or subagent's in `<data>/pipelines/<id>/routing.json`, the pipeline's in its settings (`pipelines.json`), the global
 * ones in `settings.json`.
 */

const RoutingFile = z.object({ pins: z.array(z.object({ target: ModelTarget, pick: ModelPick })) });
type RoutingFile = z.infer<typeof RoutingFile>;
export type Pin = RoutingFile['pins'][number];

export const routingFile = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId, 'routing.json');

const sameTarget = (a: ModelTarget, b: ModelTarget) =>
  a.kind === 'step' && b.kind === 'step' ? a.workflow === b.workflow && a.step === b.step : a.kind === 'agent' && b.kind === 'agent' && a.agent === b.agent;

/** The pipeline's step and subagent pins. A missing or damaged file has none. */
export function readPins(dataDir: string, pipelineId: string): Pin[] {
  const file = routingFile(dataDir, pipelineId);
  if (!dataDir || !existsSync(file)) return [];
  try {
    return RoutingFile.parse(JSON.parse(readFileSync(file, 'utf8'))).pins;
  } catch {
    console.error(`[orchestrator] Ignored a damaged ${file}.`);
    return [];
  }
}

export function pinOf(pins: Pin[], target: ModelTarget): ModelPick | null {
  return pins.find((pin) => sameTarget(pin.target, target))?.pick ?? null;
}

/** Sets (or, with null, clears) one target's pin. */
export function savePin(dataDir: string, pipelineId: string, target: ModelTarget, pick: ModelPick | null): void {
  const pins = readPins(dataDir, pipelineId).filter((pin) => !sameTarget(pin.target, target));
  writeJsonAtomic(routingFile(dataDir, pipelineId), { pins: pick ? [...pins, { target, pick }] : pins } satisfies RoutingFile);
}

/**
 * A pipeline as the pipelines service last saved it (its folder and settings). Read from `pipelines.json` each time:
 * routing has no handle on that service, and the file is written whole on every change.
 */
export function pipelineEntry(dataDir: string, pipelineId: string): PipelineEntry | null {
  const file = join(dataDir, 'pipelines.json');
  if (!dataDir || !existsSync(file)) return null;
  try {
    return z.object({ pipelines: z.array(PipelineEntry) }).parse(JSON.parse(readFileSync(file, 'utf8'))).pipelines.find((item) => item.id === pipelineId) ?? null;
  } catch {
    return null;
  }
}
