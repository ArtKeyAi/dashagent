import type { AppApi, Handlers } from '@dashagent/types';

/** The `dashboard:` protocol, frame tokens and their guards (M5 task 7). */

export function dashboardHandlers(): Pick<Handlers<AppApi>, 'dashboards.mount' | 'dashboards.unmount'> {
  return {
    'dashboards.mount': () => {
      throw new Error("dashboards.mount isn't built yet.");
    },
    'dashboards.unmount': () => ({}),
  };
}
