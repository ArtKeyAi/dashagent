import { CODE_SPAN, commandArgs, commandScript, isCommandLine } from './read/proposals';

/**
 * M6d: an instruction that runs an action's script itself (`node helpers/x.mjs …` in a code span or on a command line,
 * or the script's path in a code span) becomes "the `<name>` action". Run directly, a script gets none of the suite's
 * keys and skips its gate. Only a run that fits exactly one action changes; the prompts cover the rest.
 */

export interface ScriptAction {
  name: string;
  /** The script, as a path in the suite folder. */
  run: string;
  args: string[];
}

export interface ActionRewrite {
  from: string;
  to: string;
}

/** The draft's script actions, as the rewrite needs them. */
export function scriptActions(actions: Record<string, { run?: string; args?: string[] }> | undefined): ScriptAction[] {
  return Object.entries(actions ?? {}).flatMap(([name, action]) => (action.run ? [{ name, run: bare(action.run), args: action.args ?? [] }] : []));
}

export function rewriteActionRuns(text: string, actions: readonly ScriptAction[]): { text: string; rewrites: ActionRewrite[] } {
  const rewrites: ActionRewrite[] = [];
  if (actions.length === 0) return { text, rewrites };
  const swap = (from: string, call: { script: string; args: string[] }) => {
    const action = actionFor(actions, call);
    if (!action) return null;
    const to = `the \`${action.name}\` action`;
    if (!rewrites.some((item) => item.from === from)) rewrites.push({ from, to });
    return to;
  };
  const lines = text.split('\n').map((line) => {
    if (isCommandLine(line)) {
      const command = commandScript(line.trim());
      const to = command && swap(line.trim(), { script: command.script, args: commandArgs(command.rest) });
      return to ? `${/^\s*/.exec(line)![0]}${to}` : line;
    }
    return line.replace(CODE_SPAN, (span: string, inner: string) => {
      const command = commandScript(inner.trim());
      // No runner in front: the script's own path, with any args after it.
      const direct = /^(\S+)(.*)$/.exec(inner.trim());
      const call = command ? { script: command.script, args: commandArgs(command.rest) } : { script: direct?.[1] ?? inner.trim(), args: commandArgs(direct?.[2] ?? '') };
      return swap(span, call) ?? span;
    });
  });
  return { text: lines.join('\n'), rewrites };
}

/** A script path as the manifest writes it: no `./` or `${CLAUDE_PLUGIN_ROOT}/` in front. */
const bare = (path: string) => path.replace(/^\$\{?CLAUDE_PLUGIN_ROOT\}?\//, '').replace(/^(?:\.\/)+/, '');

/**
 * The one action a run of a script means. A script split into several actions (`blog-publish.mjs push` and `verify`) is
 * matched by the literal args each starts with; the bare path, or a run no single action fits, means none.
 */
function actionFor(actions: readonly ScriptAction[], call: { script: string; args: string[] }): ScriptAction | null {
  const mine = actions.filter((action) => action.run === bare(call.script));
  const lead = (action: ScriptAction) => {
    const index = action.args.findIndex((arg) => arg.includes('{{'));
    return index < 0 ? action.args : action.args.slice(0, index);
  };
  if (mine.length === 1 && call.args.length === 0) return mine[0]!;
  const fits = mine.filter((action) => lead(action).every((arg, index) => call.args[index] === arg));
  const longest = Math.max(...fits.map((action) => lead(action).length));
  const best = fits.filter((action) => lead(action).length === longest);
  return best.length === 1 ? best[0]! : null;
}
