/**
 * The channel to whoever started this process: Electron's `process.parentPort` when the app
 * runs it as a utility process, or Node's IPC channel when plain Node forks it.
 */
export interface ParentChannel {
  onMessage(listener: (message: unknown) => void): void;
  send(message: unknown): void;
}

interface ElectronParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

export function connectToParent(onParentGone: () => void): ParentChannel {
  const parentPort = (process as { parentPort?: ElectronParentPort }).parentPort;
  if (parentPort) {
    return {
      onMessage: (listener) => parentPort.on('message', (event) => listener(event.data)),
      send: (message) => parentPort.postMessage(message),
    };
  }

  if (process.send) {
    process.on('disconnect', onParentGone);
    return {
      onMessage: (listener) => process.on('message', listener),
      send: (message) => process.send?.(message),
    };
  }

  throw new Error('No parent channel. Start the orchestrator from the app, or fork it with an IPC channel.');
}
