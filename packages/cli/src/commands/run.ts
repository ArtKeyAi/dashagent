import { createDevLog } from '@halfdesk/host';
import { loadSuite } from '@halfdesk/suite';
import type { InputValues, RecordLink } from '@halfdesk/types';
import type { Command } from '../command';
import { MCP_FIX, MCP_IN_APP } from '../dev/actions';
import { createDevHost } from '../dev/host';
import { keysReader } from '../dev/keys';
import { makeScratch, workFolder } from '../dev/scratch';
import { runningServer } from '../dev/server';
import { CliError, EXIT } from '../output';
import { devPaths, findProject } from '../project';
import { dataFlag } from './dev';

/** `--input id=value`, each typed by the action's field: numbers and toggles from their text. */
function inputsOf(given: unknown, fields: ReadonlyArray<{ id: string; type: string }>, action: string): InputValues {
  const values: InputValues = {};
  for (const pair of Array.isArray(given) ? given : given === undefined ? [] : [given]) {
    const at = String(pair).indexOf('=');
    if (at <= 0) throw new CliError(EXIT.usage, `--input takes <id>=<value>, not "${String(pair)}".`, 'For example: --input day=3.');
    const id = String(pair).slice(0, at);
    const text = String(pair).slice(at + 1);
    const field = fields.find((item) => item.id === id);
    if (!field) throw new CliError(EXIT.usage, `The action "${action}" has no input "${id}".`, `Its inputs: ${fields.map((item) => item.id).join(', ') || 'none'}.`);
    if (field.type === 'number' && text.trim() !== '' && Number.isFinite(Number(text))) values[id] = Number(text);
    else if (field.type === 'toggle' && /^(true|false|yes|no)$/i.test(text)) values[id] = /^(true|yes)$/i.test(text);
    else values[id] = text;
  }
  return values;
}

function recordOf(value: unknown): RecordLink | undefined {
  if (value === undefined) return undefined;
  const text = String(value);
  const at = text.indexOf('/');
  if (at <= 0 || at === text.length - 1) throw new CliError(EXIT.usage, `--record takes <collection>/<id>, not "${text}".`, 'For example: --record posts/cold-brew-at-home.');
  return { collection: text.slice(0, at), id: text.slice(at + 1) };
}

export const runCommand: Command = {
  name: 'run',
  summary: "Run one of the suite's actions on the dev data, without a page.",
  usage: 'halfdesk run <action> [folder] [--input <id>=<value>]... [--record <collection>/<id>] [--data demo|empty|worst]',
  details:
    "Runs a script action the way the app does (its args, inputs, keys and the HALFDESK_RECORDS_* files) in the scratch copy, and prints its result and record changes. Keys are placeholders unless set in .halfdesk-dev/keys.env. A gated action isn't run: start it from the dev page, where a person approves it. MCP actions run only in the app.",
  flags: {
    input: { type: 'string', multiple: true, value: '<id>=<value>', description: 'An input value; repeat for more.' },
    record: { type: 'string', value: '<collection>/<id>', description: 'The row the action runs on ({{record.*}} in its args).' },
    data: { type: 'string', value: '<choice>', description: 'demo, empty or worst, as in dev.' },
  },
  output: {
    action: "The action's name.",
    result: '{ ok, summary, output, error, exitCode, ms }.',
    records: 'The record changes it made: { collection, op, id }.',
  },
  exits: {
    [EXIT.ok]: 'The action succeeded.',
    [EXIT.problems]: 'The action failed (see result.error).',
    [EXIT.usage]: 'No such action, a bad input, or an MCP action (those run in the app).',
    [EXIT.environment]: "No suite found, or it doesn't load.",
    [EXIT.waiting]: 'The action is gated: run it from the dev page, where a person approves it.',
  },
  async run({ positionals, flags, cwd }) {
    const [name, folder, ...rest] = positionals;
    if (!name) throw new CliError(EXIT.usage, 'Name the action to run.', 'halfdesk run <action> [folder]: the actions are under actions: in suite.yaml.');
    if (rest.length > 0) throw new CliError(EXIT.usage, `run takes an action and a folder, not ${positionals.length} arguments.`, 'Pass inputs with --input <id>=<value>.');
    const project = findProject(cwd, folder);
    const paths = devPaths(project);
    const data = dataFlag(flags['data']);
    const record = recordOf(flags['record']);

    // The running dev server's scratch copy when it shows the same data (it mirrors every save); else a fresh one, so
    // the action is the one in the suite folder now.
    const running = await runningServer(project);
    const work = running && running.data === data ? workFolder(paths.work, data) : await makeScratch(project.suite, paths.work, data);
    const loaded = await loadSuite(work);
    if (!loaded.ok) {
      throw new CliError(EXIT.environment, `The suite doesn't load: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`, 'Run "halfdesk validate" and fix what it reports.');
    }
    const action = loaded.suite.actions.find((item) => item.name === name);
    if (!action) {
      throw new CliError(EXIT.usage, `This suite has no action "${name}".`, `Its actions: ${loaded.suite.actions.map((item) => item.name).join(', ') || 'none (declare them under actions: in suite.yaml)'}.`);
    }
    if (action.kind === 'mcp') throw new CliError(EXIT.usage, MCP_IN_APP, MCP_FIX);
    const inputs = inputsOf(flags['input'], action.inputs, name);

    let host: ReturnType<typeof createDevHost> | null = null;
    const log = createDevLog(paths.devLog, { source: 'dev', secrets: () => host?.secrets() ?? [] });
    host = createDevHost({ folder: work, exports: paths.exports, keys: keysReader(paths.keys), log: (entry) => log.write(entry), emit: () => {} });
    try {
      let prepared: Awaited<ReturnType<typeof host.prepare>>;
      try {
        prepared = await host.prepare(name, inputs, record);
      } catch (error) {
        throw new CliError(EXIT.usage, (error as Error).message, record ? 'Check the inputs and that the row exists in the dev data.' : 'Check the inputs against the action in suite.yaml.');
      }
      const { gate } = prepared.prepared;
      if (gate) {
        throw new CliError(
          EXIT.waiting,
          `The action "${name}" is gated (${gate.kind}${gate.label ? `: ${gate.label}` : ''}), so it waits for a person.`,
          'Start it from the dev page (halfdesk dev), where its approval sheet waits for a click. No command approves it.',
        );
      }
      const outcome = await host.execute(prepared.suite, prepared.prepared);
      const result = { ok: outcome.ok, summary: outcome.summary, output: outcome.output, error: outcome.error, exitCode: outcome.exitCode, ms: outcome.ms };
      const lines = [
        `${outcome.ok ? 'Ran' : 'Failed'} ${name} in ${outcome.ms} ms${outcome.exitCode !== null ? ` (exit code ${outcome.exitCode})` : ''}.`,
        ...(outcome.summary ? [`Summary: ${outcome.summary}`] : []),
        ...(outcome.error ? [`Error: ${outcome.error}`] : []),
        ...(outcome.output !== null && outcome.output !== undefined ? [`Output: ${JSON.stringify(outcome.output, null, 2)}`] : []),
        outcome.changes.length > 0 ? `Record changes: ${outcome.changes.map((change) => `${change.op} ${change.collection}/${change.id ?? '(new)'}`).join(', ')}` : 'No record changes.',
      ];
      return { code: outcome.ok ? EXIT.ok : EXIT.problems, data: { action: name, result, records: outcome.changes }, text: lines.join('\n') };
    } finally {
      host.dispose();
    }
  },
};
