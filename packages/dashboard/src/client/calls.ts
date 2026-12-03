import { z } from 'zod';
import { dashboardSdk } from '@halfdesk/types';
import type { CallMessage, ResultMessage, SdkMethod, SdkParams, SdkResult } from '../protocol';

/** A failed SDK call: the host's or the orchestrator's reason, with the method it came from. */
export class DashboardError extends Error {
  readonly method: string;

  constructor(method: string, message: string) {
    super(message);
    this.name = 'DashboardError';
    this.method = method;
  }
}

/** Most calls answer at once (runs, tasks and jobs start in the background); `net.fetch` waits for its request. */
const DEFAULT_TIMEOUT_MS = 60_000;
/** The Open and Save dialogs wait on the user; a dropped import copies up to 100 files. */
const DIALOG_TIMEOUT_MS = 60 * 60_000;
const COPY_TIMEOUT_MS = 10 * 60_000;

function timeoutFor(method: SdkMethod, params: unknown): number {
  if (method === 'files.import' || method === 'files.export') return DIALOG_TIMEOUT_MS;
  if (method === 'files.importDropped') return COPY_TIMEOUT_MS;
  if (method !== 'net.fetch') return DEFAULT_TIMEOUT_MS;
  const requested = (params as { timeoutMs?: number }).timeoutMs ?? 30_000;
  return requested + 10_000;
}

type Pending = {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: DashboardError) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * Matches results to calls by id. Params are checked against `dashboardSdk` before anything is sent, so a mistake in
 * a dashboard's code fails at once, with the field that's wrong. Results are trusted: the orchestrator checked them.
 */
export function createCalls(send: (message: CallMessage) => void) {
  let nextId = 1;
  const pending = new Map<number, Pending>();

  return {
    call<M extends SdkMethod>(method: M, params: SdkParams<M>): Promise<SdkResult<M>> {
      const definition = dashboardSdk[method] as { params: z.ZodType } | undefined;
      if (!definition) return Promise.reject(new DashboardError(method, `Unknown method: ${method}`));
      const input = definition.params.safeParse(params ?? {});
      if (!input.success) return Promise.reject(new DashboardError(method, `${method}: ${z.prettifyError(input.error)}`));

      const id = nextId++;
      const timeoutMs = timeoutFor(method, input.data);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new DashboardError(method, `${method} got no answer within ${Math.round(timeoutMs / 1000)} s`));
        }, timeoutMs);
        pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, timer });
        try {
          send({ type: 'call', id, method, params: input.data });
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(new DashboardError(method, error instanceof Error ? error.message : String(error)));
        }
      });
    },

    /** Settles the call a result answers. False for a result no call is waiting for (late, or a stray id). */
    receive(message: ResultMessage): boolean {
      const entry = pending.get(message.id);
      if (!entry) return false;
      clearTimeout(entry.timer);
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.result);
      else entry.reject(new DashboardError(entry.method, message.error.message));
      return true;
    },

    /** Rejects every waiting call, for example when the port closes. */
    failAll(reason: string) {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new DashboardError(entry.method, reason));
      }
      pending.clear();
    },

    get pendingCount() {
      return pending.size;
    },
  };
}

export type Calls = ReturnType<typeof createCalls>;
