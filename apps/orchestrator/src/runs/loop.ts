import { coordinatorPrompt, firstMissing, loadPipeline, readAppFiles, type GateRecord, type Pipeline, type RunRecord } from '@dashagent/pipeline';
import { allowBridgeTools, isBridgeTool } from '../bridge';
import type { Checkpoints } from '../pipelines/checkpoints';
import { readSetup } from '../pipelines/setup';
import type { PipelineEntry } from '../pipelines/store';
import { coordinatorTools } from './coordinator';
import { waitForGate } from './gates';
import { checkpointsOf, detectionOf, newLive, problemText, tierModel, type Live, type RunKit } from './kit';
import { driveScript, driveTask } from './one-step';
import { runSession, runStep, turnError } from './step';

/** The run loop: steps mode runs the plan in order; coordinator mode runs one coordinator that runs the steps. */

export type RunOutcome = 'stopped' | 'rejected' | { ok: boolean; error: string | null };

/** Starts the loop for a run, unless it's already live. */
export function launch(kit: RunKit, record: RunRecord, prepare?: (checkpoints: Checkpoints) => Promise<void>): void {
  if (kit.live.has(record.id)) return;
  const state = newLive();
  kit.live.set(record.id, state);
  state.done = drive(kit, record, state, prepare)
    .catch((error: unknown) => {
      if (!state.closing) kit.finish(record, 'failed', (error as Error).message);
    })
    .finally(() => {
      kit.live.delete(record.id);
      if (!state.closing) kit.emitRun(record);
    });
}

async function drive(kit: RunKit, record: RunRecord, state: Live, prepare?: (checkpoints: Checkpoints) => Promise<void>): Promise<void> {
  const item = kit.entry(record.pipelineId);
  const checkpoints = checkpointsOf(kit.dataDir, item);
  await checkpoints.ensureRepo();
  if (prepare) await prepare(checkpoints);

  const loaded = await loadPipeline(item.folder);
  if (!loaded.ok) return kit.finish(record, 'failed', problemText(loaded.problems));
  const pipeline = loaded.pipeline;

  // A task or a script is one step of its own; the pipeline's steps never run in it.
  const outcome =
    record.kind === 'task'
      ? await driveTask(kit, record, state, pipeline, item)
      : record.kind === 'script'
        ? await driveScript(kit, record, state, pipeline, item)
        : record.runner === 'steps'
          ? await driveSteps(kit, record, state, pipeline, item)
          : await driveCoordinator(kit, record, state, pipeline, item);
  if (outcome === 'stopped') {
    // On shutdown the record stays as it is: a gate wait survives, a running step becomes "stopped" at startup.
    if (!state.closing) kit.finish(record, 'stopped', null);
  } else if (outcome === 'rejected') {
    kit.finish(record, 'stopped', record.error);
  } else if (outcome.ok) {
    record.checkpoints.run = await checkpoints.checkpoint(`Run ${record.number}`);
    kit.finish(record, 'completed', null);
  } else {
    kit.finish(record, 'failed', outcome.error);
  }
}

async function driveSteps(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  // Steps mode follows the pipeline as it is now, so a resumed run picks up edits.
  record.plan = pipeline.steps.map((step) => ({ id: step.id, agent: step.agent }));
  kit.changed(record);
  for (;;) {
    if (state.abort.signal.aborted) return 'stopped';
    const index = firstMissing(record.plan, kit.history.resultsOf(record));
    if (index === -1) return { ok: true, error: null };
    const step = pipeline.steps.find((candidate) => candidate.id === record.plan[index]?.id);
    if (!step) throw new Error(`Step ${record.plan[index]?.id} isn't in the pipeline any more.`);
    const outcome = await runStep(kit, { record, state, pipeline, item, step, position: { index: index + 1, total: record.plan.length } });
    if (outcome === 'stopped' || outcome === 'rejected') return outcome;
    if (!outcome.result.ok) return { ok: false, error: outcome.result.error };
  }
}

async function driveCoordinator(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  const { signal } = state.abort;
  const { agentId } = record;
  const { registry } = kit.context;
  const detection = await detectionOf(registry, agentId);
  const lead = pipeline.agents.find((agent) => agent.name === pipeline.coordinator);
  const tools = coordinatorTools({
    pipeline,
    record,
    results: () => kit.history.resultsOf(record),
    inFlight: (stepId) => state.steps.get(stepId),
    startStep(step, instructions) {
      if (!record.plan.some((planned) => planned.id === step.id)) {
        record.plan.push({ id: step.id, agent: step.agent });
        kit.changed(record);
      }
      const run = state.queue.then(() => runStep(kit, { record, state, pipeline, item, step, position: null, extra: instructions }));
      state.queue = run.catch(() => {});
      state.steps.set(step.id, run);
      void run.catch(() => {}).finally(() => state.steps.delete(step.id));
      return run;
    },
    waitForGate: (stepId) => waitForGate(kit, record, state, stepId),
    addGate(gate: GateRecord) {
      record.gates.push(gate);
      kit.changed(record);
    },
    atGate: (stepId) => state.gates.has(stepId),
    waitMs: kit.toolWaitMs,
  });

  const access = (await kit.context.bridge()).open({ label: `run:${record.id}`, tools });
  const setup = readSetup(kit.dataDir, record.pipelineId);
  try {
    const turn = await runSession(kit, {
      record,
      state,
      stepId: 'coordinator',
      agentId,
      detection,
      folder: item.folder,
      declares: pipeline.declares,
      setup,
      model: tierModel(registry, agentId, lead?.tier ?? 'standard'),
      mcpServers: [access.launch],
      prompt: coordinatorPrompt({
        pipeline,
        inputs: record.inputs,
        fields: pipeline.inputs,
        setup: setup.values,
        appFiles: readAppFiles(item.folder),
        done: record.plan.flatMap((planned) => {
          const result = kit.history.resultsOf(record).get(planned.id);
          return result?.ok ? [{ id: planned.id, ok: true, summary: result.summary, outputs: result.outputs }] : [];
        }),
      }),
      label: `${pipeline.name} · coordinator`,
      kind: 'coordinator',
      isOwnTool: (toolName) => isBridgeTool(agentId, toolName, tools),
      onSession: (session) => allowBridgeTools(session, tools),
    });
    // The coordinator may have stopped waiting on a step; the run ends when its steps do.
    await Promise.allSettled([...state.steps.values()]);
    if (signal.aborted) return 'stopped';
    return { ok: turnError(turn) === null, error: turnError(turn) };
  } finally {
    access.close();
  }
}
