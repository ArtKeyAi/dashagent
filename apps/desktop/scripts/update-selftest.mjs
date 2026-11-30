// M8 (CI on all three systems, or by hand): serves a fixture update feed on 127.0.0.1 from the just-built artifacts,
// with their latest*.yml rewritten to a higher version (the sha512 still matches the same file), and runs the packaged
// app with DASHAGENT_UPDATE_SELFTEST=1. The app checks, downloads and verifies the "update" and exits 0; a Mac without
// a Developer ID only checks and must offer the .dmg link. This script also fails if an update request carries an id
// or a cookie. Nothing is installed: the app runs on a fresh data folder and update cache.
//
//   node apps/desktop/scripts/update-selftest.mjs [--release apps/desktop/release]
//
// Linux runs the AppImage (under xvfb-run when there's no display), Windows runs win-unpacked, macOS the .app.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const LIMIT_MS = 110_000;
const { values } = parseArgs({ options: { release: { type: 'string' } } });
const release = resolve(values.release ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'release'));

const fail = (reason) => {
  console.error(`update self-test: FAIL ${reason}`);
  process.exit(1);
};

const feedName = { win32: 'latest.yml', darwin: 'latest-mac.yml', linux: 'latest-linux.yml' }[process.platform];
if (!feedName) fail(`no feed for ${process.platform}`);
const feedPath = join(release, feedName);
if (!existsSync(feedPath)) fail(`${feedPath} is missing: build first (pnpm dist:win, dist:mac or dist:linux)`);

// The same artifact, offered as the next patch version.
const original = readFileSync(feedPath, 'utf8');
const current = /^version: *['"]?([0-9]+)\.([0-9]+)\.([0-9]+)/m.exec(original);
if (!current) fail(`no version in ${feedName}`);
const next = `${current[1]}.${current[2]}.${Number(current[3]) + 1}`;
const feed = `${original.replace(/^version: .*$/m, `version: ${next}`)}${/^releaseNotes:/m.test(original) ? '' : "releaseNotes: 'Update self-test.'\n"}`;
const listed = [...original.matchAll(/^\s*- url: *['"]?([^'"\r\n]+)/gm)].map((match) => match[1].trim());
const installer = listed.find((name) => /\.(exe|AppImage|zip)$/.test(name));

const requests = [];
const server = createServer((request, response) => {
  requests.push({ url: request.url ?? '', headers: request.headers });
  const path = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
  const prefix = '/updates/stable/';
  const name = path.startsWith(prefix) ? basename(path.slice(prefix.length)) : '';
  if (name === feedName) {
    response.writeHead(200, { 'content-type': 'text/yaml' }).end(feed);
    return;
  }
  const file = join(release, name);
  if (!name || !listed.includes(name) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': statSync(file).size });
  createReadStream(file).pipe(response);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const port = server.address().port;

function appCommand() {
  if (process.platform === 'win32') {
    const dir = join(release, 'win-unpacked');
    const exe = existsSync(dir) ? readdirSync(dir).find((name) => name.endsWith('.exe') && !/^(elevate|uninstall)/i.test(name)) : undefined;
    return exe ? { file: join(dir, exe), args: [] } : null;
  }
  if (process.platform === 'darwin') {
    const dir = readdirSync(release).find((name) => name.startsWith('mac') && statSync(join(release, name)).isDirectory());
    const app = dir ? readdirSync(join(release, dir)).find((name) => name.endsWith('.app')) : undefined;
    if (!dir || !app) return null;
    const macos = join(release, dir, app, 'Contents', 'MacOS');
    return { file: join(macos, readdirSync(macos)[0]), args: [] };
  }
  const image = readdirSync(release).find((name) => name.endsWith('.AppImage'));
  if (!image) return null;
  const file = join(release, image);
  return process.env['DISPLAY'] ? { file, args: ['--no-sandbox'] } : { file: 'xvfb-run', args: ['-a', file, '--no-sandbox'] };
}
const command = appCommand();
if (!command) fail(`no packaged app in ${release}`);

const scratch = mkdtempSync(join(tmpdir(), 'dashagent-update-'));
const env = {
  ...process.env,
  DASHAGENT_UPDATE_SELFTEST: '1',
  DASHAGENT_SERVER_URL: `http://127.0.0.1:${port}`,
  DASHAGENT_TEST_INSTANCE: '1',
  DASHAGENT_USER_DATA: join(scratch, 'data'),
  DASHAGENT_SUITES_DIR: join(scratch, 'suites'),
  // electron-updater keeps its download under the system's cache folder: a fresh one here.
  LOCALAPPDATA: join(scratch, 'cache'),
  XDG_CACHE_HOME: join(scratch, 'cache'),
  // The AppImage runs without FUSE on a runner that has none.
  APPIMAGE_EXTRACT_AND_RUN: '1',
};
console.log(`update self-test: ${basename(command.file)} against http://127.0.0.1:${port}/updates/stable/ (offering ${next})`);

const child = spawn(command.file, command.args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', (chunk) => (output += chunk));
child.stderr.on('data', (chunk) => (output += chunk));
const timer = setTimeout(() => child.kill(), LIMIT_MS);
const code = await new Promise((done) => {
  child.on('exit', (exitCode) => done(exitCode));
  child.on('error', (error) => {
    output += `\n${error.message}`;
    done(-1);
  });
});
clearTimeout(timer);
server.close();
try {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
} catch {
  // A file the app still held: the temp folder is cleared later.
}

const line = output.split(/\r?\n/).find((item) => item.includes('[update-selftest]'));
const problems = [];
if (code !== 0) problems.push(`the app exited with ${code}${code === null ? ' (killed after the time limit)' : ''}`);
if (!line?.includes('[update-selftest] OK')) problems.push(line ? line.trim() : 'the app printed no result');
if (!requests.some((item) => item.url.includes(feedName))) problems.push(`the app never asked for ${feedName}`);
const manual = process.platform === 'darwin' && line?.includes('check only');
const downloaded = requests.some((item) => installer && decodeURIComponent(item.url).endsWith(`/${installer}`));
if (!manual && !downloaded) problems.push(`the app never downloaded ${installer ?? 'the installer'}`);
if (manual && downloaded) problems.push('a Mac without a Developer ID downloaded the update instead of offering the link');
for (const { url, headers } of requests) {
  if (headers['x-user-staging-id']) problems.push(`${url} carried x-user-staging-id`);
  if (headers['cookie']) problems.push(`${url} carried a cookie`);
}

if (problems.length > 0) {
  console.error(output.split(/\r?\n/).slice(-40).join('\n'));
  fail(problems.join('; '));
}
console.log(`update self-test: ${line.trim()}`);
console.log(`update self-test: ${requests.length} request(s), user agent "${requests[0]?.headers['user-agent'] ?? ''}", no ids or cookies`);
