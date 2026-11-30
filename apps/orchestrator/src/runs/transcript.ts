import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AgentEvent } from '@dashagent/types';
import { runDir } from './files';

/**
 * What each agent of a run said and did, so the Agents panel can show it while it runs and after it ends:
 * `<run>/transcripts/<stepId>.jsonl`, one agent event per line (already scrubbed of the suite's secrets), oldest
 * first. Text and thinking arrive in small pieces: they're joined into one line, written when something else comes,
 * and a read while a piece is still being joined includes it. Usage and limit reports aren't kept.
 */

/** A transcript longer than this is read back from its last events only. */
const READ_LIMIT = 4000;

type Joining = Extract<AgentEvent, { type: 'text' | 'thinking' }>;

const fileOf = (dataDir: string, suiteId: string, runId: string, stepId: string) =>
  join(runDir(dataDir, suiteId, runId), 'transcripts', `${stepId.replace(/[^\w.-]/g, '_')}.jsonl`);

/** Text being joined, by file: a read while the agent is mid-sentence includes it. */
const joining = new Map<string, Joining>();

export interface TranscriptWriter {
  add(event: AgentEvent): void;
  /** Writes what's being joined. Call when the turn ends. */
  close(): void;
}

export function openTranscript(dataDir: string, suiteId: string, runId: string, stepId: string): TranscriptWriter {
  const file = fileOf(dataDir, suiteId, runId, stepId);
  let ready = false;
  const write = (event: AgentEvent) => {
    try {
      if (!ready) mkdirSync(dirname(file), { recursive: true });
      ready = true;
      appendFileSync(file, `${JSON.stringify(event)}\n`, 'utf8');
    } catch (error) {
      console.error(`[orchestrator] Couldn't keep a transcript line: ${(error as Error).message}`);
    }
  };
  const flush = () => {
    const pending = joining.get(file);
    if (!pending) return;
    joining.delete(file);
    write(pending);
  };
  return {
    add(event) {
      if (event.type === 'usage' || event.type === 'limits') return;
      if (event.type === 'text' || event.type === 'thinking') {
        const pending = joining.get(file);
        if (pending && pending.type === event.type) {
          joining.set(file, { ...pending, delta: pending.delta + event.delta });
          return;
        }
        flush();
        joining.set(file, event);
        return;
      }
      flush();
      write(event);
    },
    close: flush,
  };
}

/** A step's transcript so far: its last events (`truncated` when there were more), with any text still being joined. */
export function readTranscript(dataDir: string, suiteId: string, runId: string, stepId: string): { events: AgentEvent[]; truncated: boolean } {
  const file = fileOf(dataDir, suiteId, runId, stepId);
  const events: AgentEvent[] = [];
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(AgentEvent.parse(JSON.parse(line)));
      } catch {
        // A damaged line (a crash mid-write) is skipped.
      }
    }
  }
  const pending = joining.get(file);
  if (pending) events.push(pending);
  const truncated = events.length > READ_LIMIT;
  return { events: truncated ? events.slice(-READ_LIMIT) : events, truncated };
}
