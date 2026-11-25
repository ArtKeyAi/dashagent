import { z } from 'zod';
import { EventMessage, RequestMessage, ResponseMessage, RpcError, type ErrorCode } from './protocol';

/** A typed API: each method names the schema of its params and of its result. */
export type Method = { params: z.ZodType; result: z.ZodType };
export type Contract = Record<string, Method>;

/** Typed events: each event name has the schema of its payload. */
export type EventContract = Record<string, z.ZodType>;
export type EventOf<E extends EventContract> = {
  [K in keyof E & string]: { name: K; payload: z.output<E[K]> };
}[keyof E & string];

/** Checks an incoming event against its contract. Returns undefined for anything that isn't a valid event. */
export function parseEvent<E extends EventContract>(contract: E, raw: unknown): EventOf<E> | undefined {
  const message = EventMessage.safeParse(raw);
  if (!message.success || !Object.hasOwn(contract, message.data.name)) return undefined;
  const payload = (contract[message.data.name] as z.ZodType).safeParse(message.data.payload);
  if (!payload.success) return undefined;
  return { name: message.data.name, payload: payload.data } as EventOf<E>;
}

export type MethodName<C extends Contract> = keyof C & string;
export type Params<C extends Contract, M extends MethodName<C>> = z.input<C[M]['params']>;
export type Result<C extends Contract, M extends MethodName<C>> = z.output<C[M]['result']>;

export type Handlers<C extends Contract> = {
  [M in MethodName<C>]: (
    params: z.output<C[M]['params']>,
  ) => z.input<C[M]['result']> | Promise<z.input<C[M]['result']>>;
};

function failure(id: number, code: ErrorCode, message: string): ResponseMessage {
  return { type: 'response', id, ok: false, error: { code, message } };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The receiving side of a contract. Checks the envelope, the method and its params,
 * runs the handler, and checks the handler's result before answering.
 * Returns undefined only when the message has no usable id to answer.
 */
export function createDispatcher<C extends Contract>(contract: C, handlers: Handlers<C>) {
  return async function dispatch(raw: unknown): Promise<ResponseMessage | undefined> {
    const request = RequestMessage.safeParse(raw);
    if (!request.success) {
      const id = (raw as { id?: unknown } | null)?.id;
      return typeof id === 'number' && Number.isInteger(id) && id >= 0
        ? failure(id, 'invalid_message', z.prettifyError(request.error))
        : undefined;
    }

    const { id, method, params } = request.data;
    if (!Object.hasOwn(contract, method)) {
      return failure(id, 'unknown_method', `Unknown method: ${method}`);
    }

    const definition = contract[method] as Method;
    const handler = handlers[method] as (params: unknown) => unknown;
    const input = definition.params.safeParse(params);
    if (!input.success) {
      return failure(id, 'invalid_params', z.prettifyError(input.error));
    }

    let result: unknown;
    try {
      result = await handler(input.data);
    } catch (error) {
      // An RpcError keeps its code, so "the orchestrator isn't running" stays `unavailable` end to end.
      if (error instanceof RpcError) return failure(id, error.code, error.message);
      return failure(id, 'handler_failed', errorMessage(error));
    }

    const output = definition.result.safeParse(result);
    if (!output.success) {
      return failure(id, 'invalid_result', z.prettifyError(output.error));
    }
    return { type: 'response', id, ok: true, result: output.data };
  };
}

export interface RpcClient<C extends Contract> {
  request<M extends MethodName<C>>(
    method: M,
    params: Params<C, M>,
    options?: { timeoutMs?: number },
  ): Promise<Result<C, M>>;
  /** Feed every incoming message here. Returns false for anything that isn't an answer to a pending request. */
  receive(raw: unknown): boolean;
  /** Rejects every pending request, for example when the other side exits. */
  failAll(error: RpcError): void;
  readonly pendingCount: number;
}

type Pending = {
  method: string;
  result: z.ZodType;
  resolve: (value: unknown) => void;
  reject: (error: RpcError) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** The calling side of a contract, over any transport that can send a message and hand back replies. */
export function createRpcClient<C extends Contract>(
  contract: C,
  send: (message: RequestMessage) => void,
  defaults: { timeoutMs: number } = { timeoutMs: 10_000 },
): RpcClient<C> {
  let nextId = 1;
  const pending = new Map<number, Pending>();

  return {
    request(method, params, options) {
      const definition = contract[method] as Method;
      const input = definition.params.safeParse(params);
      if (!input.success) {
        return Promise.reject(new RpcError('invalid_params', z.prettifyError(input.error)));
      }

      const id = nextId++;
      const timeoutMs = options?.timeoutMs ?? defaults.timeoutMs;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new RpcError('timeout', `${method} got no answer within ${timeoutMs} ms`));
        }, timeoutMs);
        pending.set(id, {
          method,
          result: definition.result,
          resolve: resolve as (value: unknown) => void,
          reject,
          timer,
        });
        try {
          send({ type: 'request', id, method, params: input.data });
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(new RpcError('unavailable', errorMessage(error)));
        }
      });
    },

    receive(raw) {
      const response = ResponseMessage.safeParse(raw);
      if (!response.success) return false;
      const entry = pending.get(response.data.id);
      if (!entry) return false;

      clearTimeout(entry.timer);
      pending.delete(response.data.id);
      if (!response.data.ok) {
        entry.reject(new RpcError(response.data.error.code, response.data.error.message));
        return true;
      }
      const output = entry.result.safeParse(response.data.result);
      if (output.success) {
        entry.resolve(output.data);
      } else {
        entry.reject(
          new RpcError('invalid_result', `${entry.method}: ${z.prettifyError(output.error)}`),
        );
      }
      return true;
    },

    failAll(error) {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      pending.clear();
    },

    get pendingCount() {
      return pending.size;
    },
  };
}
