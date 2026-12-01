import { spawn } from 'node:child_process';
import type { Command } from '../command';
import { isDataChoice } from '../dev/scratch';
import { startDevServer } from '../dev/server';
import { CliError, EXIT } from '../output';
import { findProject } from '../project';

/** Opens a URL in the default browser, without waiting for it. */
export function openInBrowser(url: string): void {
  const [file, args] =
    process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', `start "" "${url}"`]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: process.platform === 'win32' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // The URL is printed anyway.
  }
}

/** `--data`, checked: demo by default. */
export function dataFlag(value: unknown) {
  if (value === undefined) return 'demo' as const;
  if (!isDataChoice(value)) throw new CliError(EXIT.usage, `--data is demo, empty or worst, not "${String(value)}".`, "Leave it out for the suite's own data.");
  return value;
}

/** `--port`, checked. */
export function portFlag(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CliError(EXIT.usage, `--port must be a number from 1 to 65535, not "${String(value)}".`, 'Leave it out to take a free port from 5170.');
  return port;
}

export const devCommand: Command = {
  name: 'dev',
  summary: 'Serve the dashboard on a local page with live reload, on sample data, and log everything it does.',
  usage: 'dashagent dev [folder] [--port <port>] [--data demo|empty|worst] [--open]',
  details:
    "Compiles dashboard/ with the app's compiler and serves it at http://127.0.0.1:<port>/ with the app's frame runtime. A save rebuilds and reloads. Works on a scratch copy in .dashagent-dev/work, so clicks never change the suite folder. Records, files, bundles and script actions are real; workflows, tasks and chat are simulated runs (no agent runs). A gated action waits for a person's click in the page; no command approves it. Keys are placeholders unless set in .dashagent-dev/keys.env. Every call, request, gate, action, error and console line goes to .dashagent-dev/dev-log.jsonl. Keeps running until stopped; with --json it prints one line once ready.",
  flags: {
    port: { type: 'string', value: '<port>', description: 'The port. Default: a free one from 5170.' },
    data: { type: 'string', value: '<choice>', description: "demo (the suite's own data, the default), empty (no rows) or worst (long, huge and odd values from the field types)." },
    open: { type: 'boolean', description: 'Open the page in the default browser.' },
  },
  output: { url: 'The page to open.', log: 'The dev log file, absolute.', pid: "The server's process id, to stop it." },
  exits: { [EXIT.ok]: 'Stopped.', [EXIT.environment]: 'No suite found, or the port is taken.' },
  async run({ positionals, flags, cwd }) {
    if (positionals.length > 1) throw new CliError(EXIT.usage, `dev takes one folder, not ${positionals.length} arguments.`, 'Give the suite folder, or run it inside the project.');
    const project = findProject(cwd, positionals[0]);
    const server = await startDevServer({ project, data: dataFlag(flags['data']), port: portFlag(flags['port']), announce: true });
    const stop = () => {
      void server.close().finally(() => process.exit(EXIT.ok));
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    if (process.platform !== 'win32') process.once('SIGHUP', stop);
    if (flags['open']) openInBrowser(server.url);
    return {
      code: EXIT.ok,
      data: { url: server.url, log: server.log, pid: process.pid },
      text: [`Serving ${server.name()} at ${server.url}`, `Data: ${server.data()}. Log: ${server.log}`, 'Ctrl+C to stop.'].join('\n'),
    };
  },
};
