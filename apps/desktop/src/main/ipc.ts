import {
  appApi,
  createDispatcher,
  ipcChannels,
  type AppApi,
  type AppEvent,
  type Handlers,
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
