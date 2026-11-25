import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';

/** Dashboards, edit jobs, parameters and changes (M5). Filled in by tasks 5 and 6. */

export type DashboardMethods =
  | 'pipelines.create'
  | 'dashboards.get'
  | 'dashboards.change'
  | 'dashboards.stop'
  | 'dashboards.bundle'
  | 'dashboards.filePath'
  | 'dashboards.call'
  | 'pipelines.parameters'
  | 'pipelines.setParameters'
  | 'pipelines.changes'
  | 'pipelines.undoChange'
  | 'runs.task'
  | 'runs.script';

export function createDashboardService(_context: ServiceContext): HandlerGroup<DashboardMethods> & { closeAll(): Promise<void> } {
  return {
    'pipelines.create': () => notBuilt('pipelines.create'),
    'dashboards.get': () => notBuilt('dashboards.get'),
    'dashboards.change': () => notBuilt('dashboards.change'),
    'dashboards.stop': () => notBuilt('dashboards.stop'),
    'dashboards.bundle': () => notBuilt('dashboards.bundle'),
    'dashboards.filePath': () => notBuilt('dashboards.filePath'),
    'dashboards.call': () => notBuilt('dashboards.call'),
    'pipelines.parameters': () => notBuilt('pipelines.parameters'),
    'pipelines.setParameters': () => notBuilt('pipelines.setParameters'),
    'pipelines.changes': () => notBuilt('pipelines.changes'),
    'pipelines.undoChange': () => notBuilt('pipelines.undoChange'),
    'runs.task': () => notBuilt('runs.task'),
    'runs.script': () => notBuilt('runs.script'),
    async closeAll() {},
  };
}
