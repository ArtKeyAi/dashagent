import type { DashboardFrameEvent, PipelineSummary } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { scrub, type SecretsCache } from './secrets';

/**
 * The events a pipeline's dashboard frame gets (`dashboards.frame`), shaped from the orchestrator's own: its runs
 * (whole runs and the step agents' streams), its chat, and "fetch again" when the pipeline changes. The host forwards
 * each one into that pipeline's frame only. Every event is scrubbed of key values first, in order per pipeline.
 */
export function createFrames(context: ServiceContext, secrets: SecretsCache) {
  const queues = new Map<string, Promise<void>>();

  function send(pipelineId: string, event: DashboardFrameEvent): void {
    const next = (queues.get(pipelineId) ?? Promise.resolve())
      .then(async () => {
        const clean = scrub(event, await secrets.forPipeline(pipelineId));
        context.emit({ name: 'dashboards.frame', payload: { pipelineId, event: clean } });
      })
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't send a dashboard event: ${(error as Error).message}`));
    queues.set(pipelineId, next);
  }

  /** Listens until the returned function is called. `onPipelines` also hears every pipelines list. */
  function forward(onPipelines: (pipelines: PipelineSummary[]) => void): () => void {
    return context.on((event) => {
      switch (event.name) {
        case 'runs.event': {
          const { runId, pipelineId, event: inner } = event.payload;
          send(pipelineId, inner.type === 'run' ? { type: 'run', run: inner.run } : { type: 'step', runId, stepId: inner.stepId, event: inner.event });
          return;
        }
        case 'chat.event':
          if (event.payload.chatId !== 'app') send(event.payload.chatId, { type: 'chat', item: event.payload.item });
          return;
        case 'chat.busy':
          if (event.payload.chatId !== 'app') send(event.payload.chatId, { type: 'chatBusy', busy: event.payload.busy });
          return;
        case 'pipelines.changed':
          // A setup change (a key bound or unbound) comes with one: the next event reads the values again.
          secrets.invalidate();
          for (const pipeline of event.payload) send(pipeline.id, { type: 'changed', what: 'pipeline' });
          onPipelines(event.payload);
          return;
        default:
          // Our own dashboards.* events come back here too; they're never forwarded again.
          return;
      }
    });
  }

  return {
    send,
    forward,
    /** Resolves once every event queued so far has been sent. */
    settled: () => Promise.all(queues.values()).then(() => {}),
  };
}

export type Frames = ReturnType<typeof createFrames>;
