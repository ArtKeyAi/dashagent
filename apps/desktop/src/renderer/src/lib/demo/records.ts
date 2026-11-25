import type { DemoContext, Handler } from './backend';

/**
 * Demo record collections and safety settings (M5b). A placeholder: M5b's UI task fills it with demo and worst-case
 * data. It registers after the dashboards demo, so it can wrap earlier handlers if it needs to.
 */
export function recordsDemo(_context: DemoContext, _previous: Record<string, Handler>): Record<string, Handler> {
  return {
    'records.collections': () => [],
    'records.list': () => ({ rows: [], next: null, total: 0 }),
    'records.history': () => [],
    'records.problems': () => [],
    'pipelines.safety': ({ pipelineId }: { pipelineId: string }) => ({ pipelineId, pinnedAt: null, changes: [] }),
  };
}
