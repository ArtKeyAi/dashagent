import { fileURLToPath } from 'node:url';
import { loadPipeline, type GateRecord, type RunRecord, type StepResult } from '@dashagent/pipeline';
import { describe, expect, it } from 'vitest';
import { coordinatorTools, type StepOutcome } from './coordinator';

const SAMPLE_COORDINATOR = fileURLToPath(new URL('../../../../packages/pipeline/examples/sample-coordinator', import.meta.url));
const signal = new AbortController().signal;

const failed: StepResult = {
  version: 1,
  stepId: 'ideas',
  agent: 'ideas',
  ok: false,
  summary: null,
  error: 'No ideas came.',
  outputs: [],
  usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: 1 },
  agentId: 'claude',
  model: 'haiku',
  stepVersion: 'v',
  startedAt: 0,
  endedAt: 1,
};

describe('coordinator tools', () => {
  it('answer "still running" in time, re-attach, report a failure that lands between calls, and reuse an approval', async () => {
    const loaded = await loadPipeline(SAMPLE_COORDINATOR);
    if (!loaded.ok) throw new Error('The example should load.');
    const record = { plan: [], gates: [], alwaysAsk: true } as unknown as RunRecord;
    const results = new Map<string, StepResult>();
    const flights = new Map<string, Promise<StepOutcome>>();
    let starts = 0;
    let finish!: (outcome: StepOutcome) => void;
    const [runStep, askApproval] = coordinatorTools({
      pipeline: loaded.pipeline,
      record,
      results: () => results,
      inFlight: (stepId) => flights.get(stepId),
      startStep(step) {
        starts++;
        record.plan.push({ id: step.id, agent: step.agent });
        const run = new Promise<StepOutcome>((resolve) => (finish = resolve));
        flights.set(step.id, run);
        void run.then(() => flights.delete(step.id));
        return run;
      },
      waitForGate: () => new Promise(() => {}),
      addGate: (gate: GateRecord) => record.gates.push(gate),
      atGate: () => false,
      waitMs: 20,
    });

    expect(await runStep!.run({ agent: 'ideas' }, signal)).toMatchObject({ status: 'running', stepId: 'ideas' });
    expect(await runStep!.run({ agent: 'ideas' }, signal)).toMatchObject({ status: 'running', stepId: 'ideas' });
    expect(starts).toBe(1);

    // The step fails while nobody is waiting on it: the next call reports that, rather than running it again.
    results.set('ideas', failed);
    finish({ result: failed });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await runStep!.run({ agent: 'ideas' }, signal)).toMatchObject({ status: 'failed', error: 'No ideas came.' });
    expect(starts).toBe(1);

    await expect(runStep!.run({ agent: 'nobody' }, signal)).rejects.toThrow(/no step agent "nobody"/);

    const ask = { title: 'Publish the note', kind: 'publish' };
    expect(await askApproval!.run(ask, signal)).toMatchObject({ status: 'waiting' });
    expect(await askApproval!.run(ask, signal)).toMatchObject({ status: 'waiting' });
    expect(record.gates.map((gate) => gate.stepId)).toEqual(['approval-1']);
    Object.assign(record.gates[0]!, { state: 'approved' });
    expect(await askApproval!.run(ask, signal)).toMatchObject({ status: 'approved' });
  });
});
