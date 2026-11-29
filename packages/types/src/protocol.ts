import { z } from 'zod';

/** The message envelopes shared by every channel: renderer to main, main to orchestrator. */

export const RequestMessage = z.object({
  type: z.literal('request'),
  id: z.number().int().nonnegative(),
  method: z.string().min(1),
  params: z.unknown(),
});
export type RequestMessage = z.infer<typeof RequestMessage>;

export const ErrorCode = z.enum([
  'invalid_message',
  'unknown_method',
  'invalid_params',
  'invalid_result',
  'handler_failed',
  'timeout',
  'unavailable',
  /** A run can't start (or go on to a gate) until what the suite needs is connected; `suites.requirements` lists it. */
  'requirements_missing',
  /** M6d: a method whose task hasn't landed yet (its handler is a stub). */
  'not_implemented',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

const ResponseId = z.number().int().nonnegative();

export const ResponseMessage = z.union([
  z.object({ type: z.literal('response'), id: ResponseId, ok: z.literal(true), result: z.unknown() }),
  z.object({
    type: z.literal('response'),
    id: ResponseId,
    ok: z.literal(false),
    error: z.object({ code: ErrorCode, message: z.string() }),
  }),
]);
export type ResponseMessage = z.infer<typeof ResponseMessage>;

/** A one-way notice, such as a streamed agent event. It needs no answer. */
export const EventMessage = z.object({
  type: z.literal('event'),
  name: z.string().min(1),
  payload: z.unknown(),
});
export type EventMessage = z.infer<typeof EventMessage>;

export class RpcError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}
