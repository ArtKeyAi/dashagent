// M8: builds the update-test flavour of Dashagent for the Windows done-check, so updating is tried without touching the
// user's own install: its own name, app id, exe, install folder, data and suites folders, test-instance mode built in,
// the local server http://127.0.0.1:8787, and no dashagent:// registration. It needs no environment variables to
// stay apart, because the installer's relaunch after an update may drop them.
//
//   pnpm --filter @dashagent/desktop dist:updatetest -- --version 0.9.1 [--server http://127.0.0.1:8787]
//
// The installer and its latest.yml land in apps/desktop/release/updatetest/<version>/. Nothing is installed or
// published.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'electron-builder';

const { values } = parseArgs({
  // pnpm passes the `--` of `pnpm dist:updatetest -- --version x` through; after it, parseArgs reads only positionals.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { version: { type: 'string' }, server: { type: 'string', default: 'http://127.0.0.1:8787' } },
  allowPositionals: true,
});
const version = values.version ?? '';
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('Give the version to build, for example --version 0.9.1');
  process.exit(1);
}

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(desktop, '..', '..');

// Turbo hashes MAIN_VITE_* (turbo.json), so this build and a normal one never share a cached out/.
const env = { ...process.env, MAIN_VITE_FLAVOUR: 'updatetest', MAIN_VITE_SERVER_URL: values.server };
const turbo = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build'], { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' });
if (turbo.status !== 0) process.exit(turbo.status ?? 1);

const name = 'Dashagent Update Test';
await build({
  projectDir: desktop,
  publish: 'never',
  config: {
    productName: name,
    // The id a test instance's windows and toasts carry (identity.ts), so the installed shortcut matches it.
    appId: 'app.dashagent.desktop.test',
    extraMetadata: { name: 'dashagent-update-test', productName: name, version },
    directories: { output: `release/updatetest/${version}` },
    // No spaces in what the feed lists.
    nsis: { artifactName: 'Dashagent-Update-Test-Setup-${version}-${arch}.${ext}' },
    linux: { executableName: 'dashagent-update-test', artifactName: 'Dashagent-Update-Test-${version}-${arch}.${ext}' },
    mac: { artifactName: 'Dashagent-Update-Test-${version}-${arch}-mac.${ext}' },
    dmg: { artifactName: 'Dashagent-Update-Test-${version}-${arch}.${ext}' },
    // `protocols` stays: the NSIS installer doesn't register it (main does at run time, never in this build). A macOS
    // or Linux build of this flavour would still declare it in Info.plist or the deb's desktop entry.
  },
});
console.log(`Built ${name} ${version} in ${join(desktop, 'release', 'updatetest', version)}`);
