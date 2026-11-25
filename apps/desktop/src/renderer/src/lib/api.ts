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

export function onEvent(listener: (event: AppEvent) => void): () => void {
  return window.dashagent.onEvent(listener);
}

export const platform = window.dashagent.platform;
