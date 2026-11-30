import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixPath, killAll } from '@dashagent/agents';
import type { EventMessage } from '@dashagent/types';
import { createKeychain } from './keychain';
import { createService } from './service';
import { openSettings } from './settings';
import { connectToParent } from './transport';

const exit = () => process.exit(0);
const channel = connectToParent(exit);

// Every agent process ends with the orchestrator, however it ends: after a shutdown, killed by the app or crashed. A
// check, a test or a run cut short would otherwise keep going after the app quits (each agent has its own process
// group on POSIX, and Windows never ends a process's children with it). The app's kill is SIGTERM on POSIX; on Windows
// the app ends this whole process tree itself.
process.on('exit', killAll);
process.on('SIGTERM', () => process.exit(143));

// The app passes its data folder. A bare `node` run (tests, later the server mode) falls back to a temp folder.
const dataDir = process.env['DASHAGENT_DATA_DIR'] ?? join(tmpdir(), 'dashagent-orchestrator');
// The app passes the same folder main uses for `files.*`.
const suitesDir = process.env['DASHAGENT_SUITES_DIR'] ?? join(homedir(), 'Dashagent');

// On macOS and Linux, PATH comes from the login shell before anything looks for an agent (an app started from a menu
// inherits a short one).
const service = Promise.all([openSettings(dataDir), fixPath()]).then(([settings]) =>
  createService({
    onShutdown: exit,
    emit: (event) => channel.send({ type: 'event', name: event.name, payload: event.payload } satisfies EventMessage),
    dataDir,
    suitesDir,
    settings,
    keychain: createKeychain(process.env['DASHAGENT_KEYCHAIN_SERVICE'] ?? 'Dashagent'),
  }),
);

// Listen at once, so nothing the app sends while settings load is lost.
channel.onMessage(async (message) => {
  const { dispatch } = await service;
  const response = await dispatch(message);
  if (response) {
    channel.send(response);
  } else {
    console.error('[orchestrator] Ignored a message with no request id.');
  }
});

service.catch((error: unknown) => {
  console.error('[orchestrator] Failed to start:', error);
  process.exit(1);
});

console.log(`[orchestrator] Started, pid ${process.pid}, Node ${process.versions.node}.`);
