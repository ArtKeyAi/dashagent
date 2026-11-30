import { z } from 'zod';

/** A small JSON-RPC 2.0 peer for `codex app-server` over stdio: one JSON message per line, both directions. */

export type RpcId = number | string;

const Message = z.looseObject({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.looseObject({ code: z.number(), message: z.string() }).optional(),
});

export class RpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    message: string,
    /** No answer came within the request's time limit. */
    readonly timedOut = false,
  ) {
    super(message);
  }
}

export interface RpcHandlers {
  /** Writes one message to the other side. */
  send(message: object): void;
  onNotification(method: string, params: unknown): void;
  /** A request from Codex. Answer it later with `respond` or `respondError`. */
  onRequest(id: RpcId, method: string, params: unknown): void;
  /** A line that isn't a JSON-RPC message we understand. */
  onMalformed(line: string, reason: string): void;
}

export interface RpcPeer {
  handleLine(line: string): void;
  request(method: string, params: unknown, timeoutMs?: number): Promise<unknown>;
  notify(method: string, params: unknown): void;
  respond(id: RpcId, result: unknown): void;
  respondError(id: RpcId, code: number, message: string): void;
  /** Fails every request still waiting, for example when the process exits. */
  close(error: Error): void;
}

const DEFAULT_TIMEOUT_MS = 30_000;

export function createRpcPeer(handlers: RpcHandlers): RpcPeer {
  let nextId = 1;
  const waiting = new Map<number, { method: string; resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  return {
    handleLine(line) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        handlers.onMalformed(line, 'not JSON');
        return;
      }
      const message = Message.safeParse(parsed);
      if (!message.success) {
        handlers.onMalformed(line, 'not a JSON-RPC message');
        return;
      }
      const { id, method, params, result, error } = message.data;
      if (method !== undefined && id !== undefined) handlers.onRequest(id, method, params);
      else if (method !== undefined) handlers.onNotification(method, params);
      else if (typeof id === 'number' && waiting.has(id)) {
        const entry = waiting.get(id)!;
        waiting.delete(id);
        if (error) entry.reject(new RpcError(entry.method, error.code, error.message));
        else entry.resolve(result);
      } else handlers.onMalformed(line, 'a reply to no open request');
    },

    request(method, params, timeoutMs = DEFAULT_TIMEOUT_MS) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new RpcError(method, -32000, `Codex didn't answer "${method}" in time.`, true));
        }, timeoutMs);
        waiting.set(id, {
          method,
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        try {
          handlers.send({ jsonrpc: '2.0', id, method, params });
        } catch (error) {
          waiting.get(id)?.reject(error as Error);
          waiting.delete(id);
        }
      });
    },

    notify(method, params) {
      handlers.send({ jsonrpc: '2.0', method, params });
    },

    respond(id, result) {
      handlers.send({ jsonrpc: '2.0', id, result });
    },

    respondError(id, code, message) {
      handlers.send({ jsonrpc: '2.0', id, error: { code, message } });
    },

    close(error) {
      for (const entry of waiting.values()) entry.reject(error);
      waiting.clear();
    },
  };
}
