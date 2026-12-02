import { z } from 'zod';
import { DashboardFrameEvent, EditJob, dashboardSdk, type DashboardSdk, type Params, type Result } from '@halfdesk/types';

/**
 * The wire protocol between a dashboard frame and its host (M5). Browser- and Node-safe: zod and
 * `@halfdesk/types` only, so the host (renderer), main and the orchestrator can all import it.
 *
 * The handshake:
 * 1. The host mounts `<iframe sandbox="allow-scripts" src="dashboard://<token>/">`. The frame's runtime starts
 *    listening for `hello` on `window` while its scripts load.
 * 2. On the iframe's `load`, the host creates a `MessageChannel` and posts `hello` to the frame's window with
 *    `port2` transferred: `frame.contentWindow.postMessage(hello, '*', [port2])`. The frame accepts only the first
 *    `hello` whose `event.source` is `window.parent` and that carries exactly one port.
 * 3. From then on everything goes over the port. The frame sends `ready` once the dashboard has rendered (the host
 *    can fade the frame in then), `call`s for the SDK, forwarded `key`s and uncaught `error`s. The host answers each
 *    call with one `result` (same `id`) and forwards its own suite's `event`s.
 *
 * A reload (the dashboard rebuilt) is a new frame: the host sends a new `hello` with a new port.
 */

export const PROTOCOL_VERSION = 1;

/** Every SDK method name (`dashboardSdk`'s keys). */
export type SdkMethod = keyof DashboardSdk & string;
export type SdkParams<M extends SdkMethod> = Params<DashboardSdk, M>;
export type SdkResult<M extends SdkMethod> = Result<DashboardSdk, M>;

export const sdkMethods = Object.keys(dashboardSdk) as SdkMethod[];

export function isSdkMethod(method: string): method is SdkMethod {
  return Object.hasOwn(dashboardSdk, method);
}

const CallId = z.number().int().positive();

// ---- Host to frame ----------------------------------------------------------------------------

/** At most this many entries in a frame's view, each key and value at most 300 characters. */
export const VIEW_LIMIT = 50;
export const VIEW_TEXT_LIMIT = 300;

/**
 * Where the user is in the dashboard: its page, tabs and open sheet, by key (`kit/view.ts`). `start` is the value the
 * control started with in that frame and `now` the one it shows. The frame sends it as it changes; the host hands the
 * latest back in the next frame's hello, so a reload (a new build, Keep, a preview) opens where the user was.
 */
export const FrameView = z
  .record(z.string().max(VIEW_TEXT_LIMIT), z.object({ start: z.string().max(VIEW_TEXT_LIMIT), now: z.string().max(VIEW_TEXT_LIMIT) }))
  .refine((view) => Object.keys(view).length <= VIEW_LIMIT, `At most ${VIEW_LIMIT} entries.`);
export type FrameView = z.infer<typeof FrameView>;

/**
 * Posted with the port, on `window` (the only message that isn't on the port). `job` is the suite's edit job, if
 * one is running or just finished, so a frame that reloaded mid-job (a parameter save rebuilds it) still shows it.
 */
export const HelloMessage = z.object({
  type: z.literal('hello'),
  version: z.literal(PROTOCOL_VERSION),
  job: EditJob.nullable(),
  /**
   * M6b: set when the frame runs a suggested update's draft instead of the dashboard's own build. The kit's
   * `Suggested` marks the drafted parts only then. Absent or null: the dashboard's own build.
   */
  draft: z.object({ suggestionId: z.string(), title: z.string() }).nullable().optional(),
  /** M8b: a developer is watching (`halfdesk dev`, or the app's developer mode): the frame also sends its console. */
  dev: z.boolean().optional(),
  /** Where the user was in the frame this one replaces: it opens there. */
  view: FrameView.optional(),
});
export type HelloMessage = z.infer<typeof HelloMessage>;

export const ResultMessage = z.union([
  z.object({ type: z.literal('result'), id: CallId, ok: z.literal(true), result: z.unknown() }),
  z.object({ type: z.literal('result'), id: CallId, ok: z.literal(false), error: z.object({ message: z.string() }) }),
]);
export type ResultMessage = z.infer<typeof ResultMessage>;

/** Something that happened to the frame's suite. The host forwards only its own suite's events. */
export const EventMessage = z.object({ type: z.literal('event'), event: DashboardFrameEvent });
export type EventMessage = z.infer<typeof EventMessage>;

/** What the host sends over the port. */
export const HostMessage = z.union([ResultMessage, EventMessage]);
export type HostMessage = z.infer<typeof HostMessage>;

// ---- Frame to host ----------------------------------------------------------------------------

/**
 * An SDK call. `method` is any string here, so the host can still answer an unknown method with an error under the
 * call's `id`; `parseCall` checks the method and its params against `dashboardSdk`. The frame never names a suite:
 * the host adds the suite id of the frame it mounted.
 */
export const CallMessage = z.object({
  type: z.literal('call'),
  id: CallId,
  method: z.string().min(1).max(100),
  params: z.unknown(),
});
export type CallMessage = z.infer<typeof CallMessage>;

/**
 * A shortcut pressed inside the frame that belongs to the host. `Mod` is Ctrl, or Cmd on macOS. Escape, `?` (the
 * keyboard shortcuts) and the plain letters (`e`: the request box, `f`: Full window, `a`: Approvals, `h`: History, `c`:
 * Chat, `p`: Edit the suite) are forwarded only when nothing in the frame used them (no open dialog, menu or listbox,
 * not typing in a field, no other modifier). `Mod+/` opens or closes the keyboard shortcuts.
 */
export const FrameKey = z.enum([
  'Escape',
  '?',
  'e',
  'f',
  'a',
  'h',
  'c',
  'p',
  'Mod+1',
  'Mod+2',
  'Mod+3',
  'Mod+4',
  'Mod+5',
  'Mod+6',
  'Mod+,',
  'Mod+b',
  'Mod+j',
  'Mod+/',
  'Mod+Enter',
]);
export type FrameKey = z.infer<typeof FrameKey>;

export const KeyMessage = z.object({ type: z.literal('key'), key: FrameKey });
export type KeyMessage = z.infer<typeof KeyMessage>;

/** The dashboard rendered for the first time. */
export const ReadyMessage = z.object({ type: z.literal('ready') });
export type ReadyMessage = z.infer<typeof ReadyMessage>;

/** An uncaught error in the dashboard's code, for the host to show beside the frame. */
export const ErrorMessage = z.object({
  type: z.literal('error'),
  message: z.string().max(4000),
  stack: z.string().max(20000).nullable(),
  /** For a render error: the React components it happened in, innermost first. */
  componentStack: z.string().max(10000).nullable().optional(),
});
export type ErrorMessage = z.infer<typeof ErrorMessage>;

/**
 * Chromium's ResizeObserver notices ("loop completed with undelivered notifications", "loop limit exceeded"): the
 * observer simply runs again next frame, so nothing broke and the host never shows them.
 */
export const isBenignError = (message: string): boolean => /^(Uncaught )?(Error: )?ResizeObserver loop/i.test(message.trim());

/** M8b: a line the dashboard wrote to its console. Sent only when `hello.dev` is set, for the developer's log. */
export const ConsoleMessage = z.object({
  type: z.literal('console'),
  level: z.enum(['debug', 'log', 'info', 'warn', 'error']),
  message: z.string().max(2000),
});
export type ConsoleMessage = z.infer<typeof ConsoleMessage>;

/** The frame's view changed (a page, a tab, a sheet): the whole of it. */
export const ViewMessage = z.object({ type: z.literal('view'), view: FrameView });
export type ViewMessage = z.infer<typeof ViewMessage>;

/** What the frame sends over the port. */
export const FrameMessage = z.discriminatedUnion('type', [CallMessage, KeyMessage, ReadyMessage, ErrorMessage, ConsoleMessage, ViewMessage]);
export type FrameMessage = z.infer<typeof FrameMessage>;

// ---- Helpers -----------------------------------------------------------------------------------

/** A call's method and params checked against `dashboardSdk`, or why not. The orchestrator checks again. */
export function parseCall(
  call: Pick<CallMessage, 'method' | 'params'>,
): { ok: true; method: SdkMethod; params: unknown } | { ok: false; message: string } {
  if (!isSdkMethod(call.method)) return { ok: false, message: `Unknown method: ${call.method}` };
  const params = dashboardSdk[call.method].params.safeParse(call.params ?? {});
  if (!params.success) return { ok: false, message: `${call.method}: ${z.prettifyError(params.error)}` };
  return { ok: true, method: call.method, params: params.data };
}
