import {
  RpcError,
  type AppApi,
  type AppEvent,
  type MethodName,
  type Params,
  type Result,
} from '@dashagent/types';

/** Calls the app API. Rejects with an RpcError when the app or the orchestrator refuses. */
export async function request<M extends MethodName<AppApi>>(
  method: M,
  params: Params<AppApi, M>,
): Promise<Result<AppApi, M>> {
  const response = await window.dashagent.invoke(method, params);
  if (response.ok) return response.result as Result<AppApi, M>;
  throw new RpcError(response.error.code, response.error.message);
}

const listeners = new Set<(event: AppEvent) => void>();
let unsubscribe: (() => void) | null = null;

/**
 * One bridge subscription fans out to every listener. A Created pipeline's page alone listens from more than ten
 * places, and one IPC listener each tripped Node's MaxListenersExceededWarning.
 */
export function onEvent(listener: (event: AppEvent) => void): () => void {
  listeners.add(listener);
  unsubscribe ??= window.dashagent.onEvent((event) => {
    for (const each of [...listeners]) {
      try {
        each(event);
      } catch (error) {
        console.error(error);
      }
    }
  });
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      unsubscribe?.();
      unsubscribe = null;
    }
  };
}

export const platform = window.dashagent.platform;
