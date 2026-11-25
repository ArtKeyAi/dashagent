import type { AppEvent } from './app-api';
import type { ResponseMessage } from './protocol';

// Kept free of runtime imports, so the sandboxed preload bundles nothing but these names.

/** IPC channel names between preload and main. */
export const ipcChannels = {
  request: 'dashagent:request',
  event: 'dashagent:event',
} as const;

/** What the preload exposes to the renderer as `window.dashagent`. */
export interface DashagentBridge {
  invoke(method: string, params: unknown): Promise<ResponseMessage>;
  onEvent(listener: (event: AppEvent) => void): () => void;
  readonly platform: string;
}
