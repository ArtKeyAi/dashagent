import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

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
  run: notBuilt('dev'),
};
