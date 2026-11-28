import { coordinatorPrompt, firstMissing, loadPipeline, readAppFiles, type GateRecord, type Pipeline, type PipelineStep, type RunRecord } from '@dashagent/pipeline';
import { DEFAULT_WORKFLOW } from '@dashagent/types';
import type { Checkpoints } from '../pipelines/checkpoints';
import { coordinatorWork } from '../routing/work';
import { checkRequirements, missingRefusal, requirementsInput, skippedNames } from '../pipelines/requirements';
import { readSetup } from '../pipelines/setup';
import type { PipelineEntry } from '../pipelines/store';
import { promptContextFor } from '../user-context';
import { coordinatorTools } from './coordinator';
import { preApprove, waitForGate } from './gates';
import { guarded, holdAtStart, holdIfLimited } from './hold';
import { checkpointsOf, detectionOf, newLive, ORCHESTRATOR_ID, problemText, settleCalls, type Live, type RunKit } from './kit';
import { driveScript, driveTask, taskRunWork } from './one-step';
import { driveOrchestrator, orchestratorSpec, saveOrchestratorUsage } from './orchestrator';
import { otherRunsOf } from './others';
import { runScriptTool } from './script-call';
import { runSession, runStep, runWork, turnError } from './step';

/**
 * The run loop. A steps workflow runs its steps in order (agent and script steps); a free workflow or a task with
 * subagents runs the orchestrator; the default workflow of a coordinator pipeline runs M3's coordinator; a one-step
 * task or script runs alone.
 */

export type RunOutcome = 'stopped' | 'rejected' | { ok: boolean; error: string | null };

/** Starts the loop for a run, unless it's already live. */
export function launch(kit: RunKit, record: RunRecord, prepare?: (checkpoints: Checkpoints) => Promise<void>): void {
  if (kit.live.has(record.id)) return;
  const state = newLive();
  kit.live.set(record.id, state);
  state.done = drive(kit, record, state, prepare)
    .catch((error: unknown) => {
      if (!state.closing && !state.held) kit.finish(record, 'failed', state.blocked ?? (error as Error).message);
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
  // Every way into the loop (a start, a resume, an approval after a restart) checks what the run needs first.
  const refusal = missingRefusal(checkRequirements(await requirementsInput(kit.context, item.id, pipeline, kit.connect)));
  if (refusal) return kit.finish(record, 'failed', refusal);

  const named = record.workflow && record.workflow !== DEFAULT_WORKFLOW ? record.workflow : null;
  const workflow = named ? (pipeline.workflows.find((candidate) => candidate.id === named) ?? null) : null;
  if (named && !workflow) return kit.finish(record, 'failed', `The workflow "${named}" isn't in the pipeline any more.`);
  const orchestrated = orchestratorSpec(record, workflow);

  // M6: a scheduled run that will use its agent holds at its start while a plan window is used up. M6b: a steps run's
  // agent (and a one-step task's) is routed at each session, so it holds on the agent its next session routes to, on
  // a fresh reading of the preferred agent; each later session checks its own routed agent.
  const steps = workflow?.steps ?? (record.runner === 'steps' ? pipeline.steps : null);
  const usesAgent = record.kind !== 'script' && (orchestrated !== null || record.kind === 'task' || steps === null || steps.some((step) => !step.script));
  if (usesAgent && guarded(record) && !orchestrated && (record.kind === 'task' || (record.kind === 'pipeline' && steps !== null))) {
    const { registry, routing } = kit.context;
    await registry.limits.fresh(item.settings.agentId ?? registry.defaultAgent() ?? record.agentId).catch(() => null);
    const next = steps?.find((step) => !step.script && !kit.history.resultsOf(record).get(step.id)?.ok);
    const work = record.kind === 'task' ? taskRunWork(record, item, pipeline) : next ? runWork(record, item, pipeline, next) : null;
    const agentId = work ? ((await routing.pick(work).catch(() => null))?.agentId ?? record.agentId) : record.agentId;
    if (await holdAtStart(kit, record, state, agentId)) return;
  } else if (usesAgent && (await holdAtStart(kit, record, state))) return;

  // A task or a script is a run of its own; the pipeline's steps never run in it.
  const outcome = orchestrated
    ? await driveOrchestrator(kit, record, state, pipeline, item, orchestrated)
    : record.kind === 'task'
      ? await driveTask(kit, record, state, pipeline, item)
      : record.kind === 'script'
        ? await driveScript(kit, record, state, pipeline, item)
        : workflow
          ? await driveSteps(kit, record, state, pipeline, item, workflow.steps)
          : record.runner === 'steps'
            ? await driveSteps(kit, record, state, pipeline, item, pipeline.steps)
            : await driveCoordinator(kit, record, state, pipeline, item);
  if (outcome === 'stopped') {
    // On shutdown the record stays as it is: a gate wait survives, a running step becomes "stopped" at startup.
    // A held run stays `running` with `held` saved, for the scheduler to continue. A run stopped before a gate because
    // something it needs went missing fails, saying what.
    if (state.blocked) kit.finish(record, 'failed', state.blocked);
    else if (!state.closing && !state.held) kit.finish(record, 'stopped', null);
  } else if (outcome === 'rejected') {
    kit.finish(record, 'stopped', record.error);
  } else if (outcome.ok) {
    record.checkpoints.run = await checkpoints.checkpoint(`Run ${record.number}`);
    kit.finish(record, 'completed', null);
  } else {
    kit.finish(record, 'failed', outcome.error);
  }
}

async function driveSteps(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry, steps: PipelineStep[]): Promise<RunOutcome> {
  // Steps follow the pipeline as it is now, so a resumed run picks up edits.
  record.plan = steps.map((step) => ({ id: step.id, agent: step.agent }));
  kit.changed(record);
  for (;;) {
    if (state.abort.signal.aborted) return 'stopped';
    const index = firstMissing(record.plan, kit.history.resultsOf(record));
    if (index === -1) return { ok: true, error: null };
    const step = steps.find((candidate) => candidate.id === record.plan[index]?.id);
    if (!step) throw new Error(`Step ${record.plan[index]?.id} isn't in the pipeline any more.`);
    // M6: before its gate and locks, so a held run neither asks you nor holds a lock. M6b: on the agent the step routes
    // to, which is a used-up one only for a pinned step or one with nowhere else to go.
    if (!step.script && guarded(record)) {
      const route = await kit.context.routing.pick(runWork(record, item, pipeline, step)).catch(() => null);
      if (holdIfLimited(kit, record, state, route?.agentId ?? record.agentId)) return 'stopped';
    }
    const outcome = await runStep(kit, { record, state, pipeline, item, step, position: { index: index + 1, total: record.plan.length } });
    if (outcome === 'stopped' || outcome === 'rejected') return outcome;
    if (!outcome.result.ok) return { ok: false, error: outcome.result.error };
  }
}

async function driveCoordinator(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  const { signal } = state.abort;
  const { registry, routing } = kit.context;
  await detectionOf(registry, record.agentId);
  const context = { record, state, pipeline, item };
  const tools = [
    ...coordinatorTools({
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
        preApprove(kit, record, gate);
        kit.changed(record);
      },
      atGate: (stepId) => state.gates.has(stepId),
      waitMs: kit.toolWaitMs,
    }),
    // M5b's scripts and records, only for pipelines that declare them: older coordinators keep exactly their two tools.
    ...(pipeline.scripts.length > 0 ? [runScriptTool(kit, context, ORCHESTRATOR_ID)] : []),
    ...(pipeline.collections.length > 0
      ? kit.records.tools(record.pipelineId, { kind: 'orchestrator', runId: record.id, stepId: ORCHESTRATOR_ID }, { id: record.id, number: record.number })
      : []),
  ];

  const setup = readSetup(kit.dataDir, record.pipelineId);
  // A coordinator keeps the run's agent; the steps it starts route one by one.
  const work = coordinatorWork({ pipeline, pipelineId: record.pipelineId, agentId: item.settings.agentId, mode: record.mode });
  const route = routing.on(record.agentId, work);
  const startedAt = kit.now();
  const turn = await runSession(kit, {
    record,
    state,
    stepId: 'coordinator',
    work,
    route,
    item,
    pipeline,
    setup,
    holder: { kind: 'orchestrator' },
    cleared: false,
    tools,
    noSubagents: true,
    prompt: coordinatorPrompt({
      pipeline,
      inputs: record.inputs,
      fields: pipeline.inputs,
      setup: setup.values,
      skipped: skippedNames(pipeline.declares, setup),
      appFiles: readAppFiles(item.folder),
      context: promptContextFor(kit.dataDir, item.folder),
      otherRuns: otherRunsOf(kit, record, pipeline),
      done: record.plan.flatMap((planned) => {
        const result = kit.history.resultsOf(record).get(planned.id);
        return result?.ok ? [{ id: planned.id, ok: true, summary: result.summary, outputs: result.outputs }] : [];
      }),
    }),
    label: `${pipeline.name} · coordinator`,
    kind: 'coordinator',
  });
  // The coordinator may have stopped waiting on a step; the run ends when its steps and calls do.
  await settleCalls(state);
  saveOrchestratorUsage(kit, record, turn, startedAt);
  if (signal.aborted) return 'stopped';
  return { ok: turnError(turn) === null, error: turnError(turn) };
}
