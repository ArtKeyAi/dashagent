import { inputsSchema, type Suite, type SuiteAction } from '@dashagent/suite';
import type { ActionResult, InputValues, RunInfo } from '@dashagent/types';
import type { BridgeTool } from '../bridge';
import type { ServiceContext } from '../context';
import { createReentry } from '../runs/reentry';
import { callAction } from './index';

/** Bridge tools answer within this, then say "still waiting, call again" (agents cut calls off at 3 to 5 minutes). */
const TOOL_WAIT_MS = 120_000;
const ENDED = new Set<RunInfo['status']>(['completed', 'failed', 'stopped', 'undone']);

type Reply =
  | { ok: boolean; summary: string | null; output?: unknown; records?: number; error: string | null }
  | { ok: boolean; run: number; status: RunInfo['status']; summary: string | null; error: string | null };

/** The tool's name: `action_<name>`, with `-` as `_`. */
export const actionToolName = (name: string) => `action_${name.replaceAll('-', '_')}`;

function describe(action: SuiteAction): string {
  const what = action.description ?? action.title;
  const how = action.quick
    ? 'Quick: it returns its result at once and leaves no run and no undo.'
    : `Tracked: it runs as its own run, with undo in History${action.gate ? `, and waits for the user's approval first (${action.gate.kind}${action.gate.label ? `: ${action.gate.label}` : ''})` : ''}.`;
  return `${what} ${how} If it answers that it is still waiting, call it again with the same arguments.`;
}

/** Waits for a run to end, from its events; the first look catches one that already ended. */
function ended(ctx: ServiceContext, runId: string): Promise<RunInfo> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (run: RunInfo) => {
      if (done || !ENDED.has(run.status)) return;
      done = true;
      off();
      resolve(run);
    };
    const off = ctx.on((event) => {
      if (event.name === 'runs.event' && event.payload.runId === runId && event.payload.event.type === 'run') finish(event.payload.event.run);
    });
    ctx.call('runs.get', { runId }).then(finish, (error: unknown) => {
      off();
      reject(error as Error);
    });
  });
}

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The suite's id, from its folder, when the session didn't name it. */
async function suiteIdOf(ctx: ServiceContext, folder: string): Promise<string> {
  const found = (await ctx.call('suites.list', {})).find((item) => samePath(item.folder, folder));
  if (!found) throw new Error("This suite isn't in the app any more.");
  return found.id;
}

async function replyOf(ctx: ServiceContext, result: ActionResult): Promise<Reply> {
  if (result.kind === 'quick') return { ok: result.ok, summary: result.summary, output: result.output, records: result.records, error: result.error };
  const run = await ended(ctx, result.run.id);
  const step = run.steps.at(-1);
  return { ok: run.status === 'completed', run: run.number, status: run.status, summary: step?.summary ?? null, error: run.error };
}

/**
 * Each declared action as an agent's exact tool, `action_<name>`, with its inputs' JSON schema. A call is the agent's
 * (`origin: 'agent'`): in Manual, a tracked action asks first. Calls answer within the bridge's wait; a tracked one that
 * waits at its gate answers "still waiting", and calling again with the same arguments picks it up.
 */
export function actionTools(suite: Suite, ctx: ServiceContext, session?: { suiteId: string; runId: string }, waitMs = TOOL_WAIT_MS): BridgeTool[] {
  return suite.actions.map((action) => {
    const reentry = createReentry<Reply>();
    const name = actionToolName(action.name);
    return {
      name,
      description: describe(action),
      inputSchema: inputsSchema(action.inputs),
      async run(raw, signal) {
        const inputs = raw as InputValues;
        const start = () =>
          (session ? Promise.resolve(session.suiteId) : suiteIdOf(ctx, suite.folder))
            .then((suiteId) => callAction(ctx, { suiteId, name: action.name, inputs, record: null, origin: 'agent', ...(session ? { runId: session.runId } : {}) }))
            .then((result) => replyOf(ctx, result))
            .catch((error: unknown): Reply => ({ ok: false, summary: null, error: (error as Error).message }));
        const outcome = await reentry.call(JSON.stringify(inputs), start, waitMs, signal);
        if (!outcome.done) return { status: 'waiting', message: `Still waiting for the user or for the action. Call ${name} again with the same arguments.` };
        return outcome.value;
      },
    };
  });
}
