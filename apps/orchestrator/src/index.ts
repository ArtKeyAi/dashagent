import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixPath, killAll } from '@halfdesk/agents';
import type { EventMessage } from '@halfdesk/types';
import { createKeychain, keychainEntries } from './keychain';
import { copyDashagentKeys } from './legacy-keys';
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
const dataDir = process.env['HALFDESK_DATA_DIR'] ?? join(tmpdir(), 'halfdesk-orchestrator');
// The app passes the same folder main uses for `files.*`.
const suitesDir = process.env['HALFDESK_SUITES_DIR'] ?? join(homedir(), 'Halfdesk');

const keychain = createKeychain(process.env['HALFDESK_KEYCHAIN_SERVICE'] ?? 'Halfdesk');

/** Once, after the app's first start copied Dashagent's folders: its keys too, before any suite needs one. */
const legacyKeys = copyDashagentKeys(dataDir, keychain, keychainEntries).then(
  (copied) => copied !== null && console.log(`[orchestrator] Copied ${copied} keychain entries from Dashagent.`),
  (error: unknown) => console.error(`[orchestrator] Copying Dashagent's keychain entries failed; the next start tries again: ${(error as Error).message}`),
);

// On macOS and Linux, PATH comes from the login shell before anything looks for an agent (an app started from a menu
// inherits a short one).
const service = Promise.all([openSettings(dataDir), fixPath(), legacyKeys]).then(([settings]) =>
  createService({
    onShutdown: exit,
    emit: (event) => channel.send({ type: 'event', name: event.name, payload: event.payload } satisfies EventMessage),
    dataDir,
    suitesDir,
    settings,
    keychain,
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
