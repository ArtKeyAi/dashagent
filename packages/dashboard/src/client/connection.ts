import type { DashboardFrameEvent } from '@halfdesk/types';
import {
  HelloMessage,
  HostMessage,
  type ConsoleMessage,
  type ErrorMessage,
  type KeyMessage,
  type ReadyMessage,
  type SdkMethod,
  type SdkParams,
  type SdkResult,
  type ViewMessage,
} from '../protocol';
import { createCalls } from './calls';

/** The part of a `MessagePort` the client uses, so tests can hand it a Node `MessageChannel` port. */
export interface PortLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  start?(): void;
  close(): void;
}

export type EventListener = (event: DashboardFrameEvent) => void;

/** A frame's live link to its host: SDK calls, the host's events, and the frame's own notices. */
export interface Connection {
  /** What the host said when it connected. */
  readonly hello: HelloMessage;
  call<M extends SdkMethod>(method: M, params: SdkParams<M>): Promise<SdkResult<M>>;
  /** Every event the host forwards, in order. Returns the unsubscribe. */
  onEvent(listener: EventListener): () => void;
  send(message: KeyMessage | ReadyMessage | ErrorMessage | ConsoleMessage | ViewMessage): void;
  close(): void;
}

/** Wraps a port the host handed over. Messages that don't match the protocol are dropped. */
export function createConnection(port: PortLike, hello: HelloMessage): Connection {
  const listeners = new Set<EventListener>();
  const calls = createCalls((message) => port.postMessage(message));
  let closed = false;

  port.addEventListener('message', (event) => {
    const message = HostMessage.safeParse(event.data);
    if (!message.success) {
      console.warn('[dashboard] Ignored a message from the host that isn\'t in the protocol.');
      return;
    }
    if (message.data.type === 'result') {
      calls.receive(message.data);
      return;
    }
    for (const listener of listeners) {
      try {
        listener(message.data.event);
      } catch (error) {
        // One broken listener (a dashboard's own) must not stop the others.
        console.error(error);
      }
    }
  });
  port.start?.();

  return {
    hello,
    call(method, params) {
      if (closed) return Promise.reject(new Error('The dashboard is no longer connected to the app.'));
      return calls.call(method, params);
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(message) {
      if (!closed) port.postMessage(message);
    },
    close() {
      if (closed) return;
      closed = true;
      calls.failAll('The dashboard was disconnected from the app.');
      listeners.clear();
      port.close();
    },
  };
}

/**
 * Waits for the host's `hello` and its port. Call it while the page's scripts load (the host sends `hello` on the
 * frame's `load`). Only the first `hello` from the parent window counts. Rejects after `timeoutMs` without one, for
 * example when the page was opened outside the app.
 */
export function connect({ timeoutMs = 15_000 }: { timeoutMs?: number } = {}): Promise<Connection> {
  return new Promise((resolve, reject) => {
    if (window.parent === window) {
      reject(new Error('This dashboard runs inside Halfdesk. Open its suite in the app to see it.'));
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.ports.length !== 1) return;
      const hello = HelloMessage.safeParse(event.data);
      if (!hello.success) return;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(createConnection(event.ports[0]!, hello.data));
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error("The app didn't connect to this dashboard. Reload it from the suite's menu."));
    }, timeoutMs);
  });
}
