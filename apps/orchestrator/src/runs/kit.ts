import type { AgentSession, Detection } from '@dashagent/agents';
import type { RunRecord } from '@dashagent/pipeline';
import type { AgentId, PipelineProblem, RunRequest, Tier } from '@dashagent/types';
import type { Registry } from '../agents/registry';
import type { ServiceContext } from '../context';
import { openCheckpoints, type Checkpoints } from '../pipelines/checkpoints';
import type { PipelineEntry } from '../pipelines/store';
import type { GateDecision, StepOutcome } from './coordinator';
import type { History } from './history';
import type { Locks } from './locks';

/** What the runner's modules share: the live runs, the history, and the few helpers every part needs. */

/** A run the app is working on right now. */
export interface Live {
  abort: AbortController;
  /** The step being worked on (steps run one at a time). */
  step: { stepId: string; startedAt: number | null; waitingFor: string | null } | null;
  /** Open requests from the step's agent or the coordinator, and the session that asked each one. */
  /**
   * Open requests. `request.requestId` is ours and unique in the run; `agentRequestId` is the agent's own, which
   * repeats across steps (Codex numbers each session's requests from 0).
   */
  requests: Array<{ request: RunRequest; session: AgentSession; agentRequestId: string }>;
  /** Gates the run waits at, by step id. */
  gates: Map<string, { promise: Promise<GateDecision>; decide: (decision: GateDecision) => void }>;
  /** Coordinator mode: steps going in the background, and the queue that runs them one at a time. */
  steps: Map<string, Promise<StepOutcome>>;
  queue: Promise<unknown>;
  /** Shutdown: leave the record as it is, for startup to label. */
  closing: boolean;
  done: Promise<void>;
}

export function newLive(): Live {
  return {
    abort: new AbortController(),
    step: null,
    requests: [],
    gates: new Map(),
    steps: new Map(),
    queue: Promise.resolve(),
    closing: false,
    done: Promise.resolve(),
  };
}

export interface RunKit {
  context: ServiceContext;
  dataDir: string;
  now: () => number;
  entry(pipelineId: string): PipelineEntry;
  history: History;
  live: Map<string, Live>;
  locks: Locks;
  /** How long a bridge tool waits before it answers "still waiting, call again". */
  toolWaitMs: number;
  /** Sends the run's state to the app, in order. */
  emitRun(record: RunRecord): void;
  /** Saves the record and sends it; a state change also refreshes the pipelines list. */
  changed(record: RunRecord, stateChange?: boolean): void;
  finish(record: RunRecord, status: 'completed' | 'failed' | 'stopped', error: string | null): void;
}

export function problemText(problems: PipelineProblem[]): string {
  return problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`).join(' ');
}

export function checkpointsOf(dataDir: string, item: PipelineEntry): Checkpoints {
  return openCheckpoints({ dataDir, pipelineId: item.id, folder: item.folder });
}

/** The model for a tier on that agent, or null when the agent's tiers aren't known yet. */
export function tierModel(registry: Registry, agentId: AgentId, tier: Tier): string | null {
  try {
    return registry.tiers(agentId)?.[tier] ?? null;
  } catch {
    return null;
  }
}

export async function detectionOf(registry: Registry, agentId: AgentId): Promise<Detection> {
  const detection = registry.detection(agentId) ?? (await registry.rescan(agentId), registry.detection(agentId));
  if (!detection?.installed) throw new Error(`${registry.info(agentId).name} isn't installed.`);
  return detection;
}
