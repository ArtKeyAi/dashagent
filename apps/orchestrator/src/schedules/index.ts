import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';

/**
 * Schedules (M6 task 3): workflows on a timetable, kept in app data, fired by the orchestrator as `startedBy:
 * schedule`. A skeleton until task 3 lands.
 */
export type ScheduleMethods =
  | 'schedules.list'
  | 'schedules.create'
  | 'schedules.update'
  | 'schedules.setOn'
  | 'schedules.remove'
  | 'schedules.accept'
  | 'schedules.decline'
  | 'schedules.pauseAll'
  | 'schedules.paused'
  | 'schedules.preview'
  | 'system.resumed';

export function createScheduleService(_context: ServiceContext): HandlerGroup<ScheduleMethods> & { closeAll(): Promise<void> } {
  return {
    'schedules.list': () => notBuilt('schedules.list'),
    'schedules.create': () => notBuilt('schedules.create'),
    'schedules.update': () => notBuilt('schedules.update'),
    'schedules.setOn': () => notBuilt('schedules.setOn'),
    'schedules.remove': () => notBuilt('schedules.remove'),
    'schedules.accept': () => notBuilt('schedules.accept'),
    'schedules.decline': () => notBuilt('schedules.decline'),
    'schedules.pauseAll': () => notBuilt('schedules.pauseAll'),
    'schedules.paused': () => ({ paused: false }),
    'schedules.preview': () => notBuilt('schedules.preview'),
    'system.resumed': () => ({}),
    closeAll: async () => {},
  };
}
