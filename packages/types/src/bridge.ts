import type { AppEvent } from './app-api';
import type { ResponseMessage } from './protocol';

// Kept free of runtime imports, so the sandboxed preload bundles nothing but these names.

/** IPC channel names between preload and main. */
export const ipcChannels = {
  request: 'halfdesk:request',
  event: 'halfdesk:event',
} as const;

/** What the preload exposes to the renderer as `window.halfdesk`. */
export interface HalfdeskBridge {
  invoke(method: string, params: unknown): Promise<ResponseMessage>;
  onEvent(listener: (event: AppEvent) => void): () => void;
  readonly platform: string;
  /** Where a dropped `File` is on disk; '' for one made in code, which has no place there. */
  pathForFile(file: File): string;
}
