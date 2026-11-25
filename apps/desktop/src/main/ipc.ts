import {
  appApi,
  createDispatcher,
  forwardedApi,
  ipcChannels,
  type AppApi,
  type AppEvent,
  type ForwardedApi,
  type Handlers,
  type MethodName,
  type ResponseMessage,
} from '@dashagent/types';
import { ipcMain, type BrowserWindow, type WebContents } from 'electron';

/** Answers the renderer's requests. Every request is checked against the app API before it runs. */
export function registerApi(handlers: Handlers<AppApi>, isTrusted: (sender: WebContents) => boolean): void {
  const dispatch = createDispatcher(appApi, handlers);

  ipcMain.handle(ipcChannels.request, async (event, raw: unknown): Promise<ResponseMessage> => {
    if (!isTrusted(event.sender)) {
      return { type: 'response', id: 0, ok: false, error: { code: 'unavailable', message: 'Untrusted sender.' } };
    }
    return (
      (await dispatch(raw)) ?? {
        type: 'response',
        id: 0,
        ok: false,
        error: { code: 'invalid_message', message: 'The request has no id.' },
      }
    );
  });
}

export function sendEvent(window: BrowserWindow | null, event: AppEvent): void {
  if (window && !window.isDestroyed()) window.webContents.send(ipcChannels.event, event);
}

/** Handlers that pass each orchestrator method through unchanged. */
export function forwardHandlers(
  request: (method: MethodName<ForwardedApi>, params: unknown) => Promise<unknown>,
): Pick<Handlers<AppApi>, MethodName<ForwardedApi>> {
  const handlers: Record<string, (params: unknown) => Promise<unknown>> = {};
  for (const method of Object.keys(forwardedApi) as MethodName<ForwardedApi>[]) {
    handlers[method] = (params) => request(method, params);
  }
  return handlers as unknown as Pick<Handlers<AppApi>, MethodName<ForwardedApi>>;
}
