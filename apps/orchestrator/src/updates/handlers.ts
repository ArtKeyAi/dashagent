import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';

type UpdatesMethod =
  | 'updates.status'
  | 'updates.check'
  | 'updates.download'
  | 'updates.install'
  | 'updates.setSettings'
  | 'updates.restartCheck'
  | 'system.updateDone';

/** M8: the chat's way to the app's own updates, done by main (T3). Stubs until the task lands. */
export function createUpdatesHandlers(_context: ServiceContext): HandlerGroup<UpdatesMethod> {
  return {
    'updates.status': () => notBuilt('updates.status'),
    'updates.check': () => notBuilt('updates.check'),
    'updates.download': () => notBuilt('updates.download'),
    'updates.install': () => notBuilt('updates.install'),
    'updates.setSettings': () => notBuilt('updates.setSettings'),
    'updates.restartCheck': () => notBuilt('updates.restartCheck'),
    'system.updateDone': () => ({}),
  };
}
