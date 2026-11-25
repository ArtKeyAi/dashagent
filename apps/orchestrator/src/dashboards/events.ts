import type { DashboardFrameEvent, PipelineSummary } from '@dashagent/types';
import type { ServiceContext } from '../context';

/**
 * The events a pipeline's dashboard frame gets (`dashboards.frame`), shaped from the orchestrator's own: its runs
 * (whole runs and the step agents' streams), its chat, and "fetch again" when the pipeline changes. The host forwards
 * each one into that pipeline's frame only.
 */

export function sendFrame(context: ServiceContext, pipelineId: string, event: DashboardFrameEvent): void {
  context.emit({ name: 'dashboards.frame', payload: { pipelineId, event } });
}

/** Listens until the returned function is called. `onPipelines` also hears every pipelines list. */
export function forwardFrameEvents(context: ServiceContext, onPipelines: (pipelines: PipelineSummary[]) => void): () => void {
  return context.on((event) => {
    switch (event.name) {
      case 'runs.event': {
        const { runId, pipelineId, event: inner } = event.payload;
        sendFrame(
          context,
          pipelineId,
          inner.type === 'run' ? { type: 'run', run: inner.run } : { type: 'step', runId, stepId: inner.stepId, event: inner.event },
        );
        return;
      }
      case 'chat.event':
        if (event.payload.chatId !== 'app') sendFrame(context, event.payload.chatId, { type: 'chat', item: event.payload.item });
        return;
      case 'chat.busy':
        if (event.payload.chatId !== 'app') sendFrame(context, event.payload.chatId, { type: 'chatBusy', busy: event.payload.busy });
        return;
      case 'pipelines.changed':
        for (const pipeline of event.payload) sendFrame(context, pipeline.id, { type: 'changed', what: 'pipeline' });
        onPipelines(event.payload);
        return;
      default:
        // Our own dashboards.* events come back here too; they're never forwarded again.
        return;
    }
  });
}
