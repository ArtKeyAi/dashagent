import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppApi, Handlers, OrchestratorApi, Params, SuiteId, Result } from '@halfdesk/types';
import { app, protocol, session, shell, type BrowserWindow, type WebFrameMain } from 'electron';
import { fileResponse } from './dashboard-files';

/**
 * The `dashboard:` protocol (M5). The UI mounts a suite's dashboard and gets `dashboard://<token>/index.html`, where
 * the token is a random capability for that suite only. Per token, main serves:
 * - `/index.html`: a shell page that loads the runtime, its CSS, then the suite's compiled dashboard;
 * - `/_app/runtime.js` and `/_app/kit.css`: the runtime we ship (React, the SDK, the kit);
 * - `/_app/app.js`: the current build, from the orchestrator, cached by build id. A token mounted with a suggestion
 *   (M6b) serves that suggestion's draft build instead (`dashboards.bundle { suggestionId }`), and one mounted with a
 *   waiting chat change its preview (`dashboards.bundle { reviewId }`);
 * - `/files/<path>`: a file inside the suite folder, once the orchestrator approves the path, as data only, with Range.
 * Every response carries a strict CSP for its token: scripts only from that token's `_app/`, data from anywhere on the
 * network (the user's decision), no frames, workers or forms. The guards stop a dashboard frame from navigating,
 * reaching `file:` or another token, or being granted a permission.
 * The privileges, CSP, path check and guards are the spike's tested ones: docs/milestones/m5/frame.md.
 */

export const DASHBOARD_SCHEME = 'dashboard';

type DashboardRequest = <M extends 'dashboards.bundle' | 'dashboards.filePath'>(
  method: M,
  params: Params<OrchestratorApi, M>,
) => Promise<Result<OrchestratorApi, M>>;

/**
 * What a token's frame shows: a suite's dashboard, (M6b) a suggested update's draft of it, or a waiting chat change's
 * preview. Each is served under its own token, so its build never reaches another's frame.
 */
interface Mount {
  suiteId: SuiteId;
  suggestionId: string | null;
  reviewId: string | null;
}

/** token → what its frame shows, for every frame the UI mounted and hasn't unmounted. */
const mounts = new Map<string, Mount>();
/** The last build fetched per mount target (`buildKey`), served again while its id matches. */
const builds = new Map<string, { buildId: string; script: string }>();
let orchestrator: DashboardRequest | null = null;

const buildKey = (mount: Mount) => `${mount.suiteId}:${mount.suggestionId ?? ''}:${mount.reviewId ?? ''}`;
const bundleParams = (mount: Mount) => ({
  suiteId: mount.suiteId,
  ...(mount.suggestionId ? { suggestionId: mount.suggestionId } : {}),
  ...(mount.reviewId ? { reviewId: mount.reviewId } : {}),
});

/** Must run before `app` is ready: Electron fixes scheme privileges at start-up. */
export function registerDashboardScheme(): void {
  protocol.registerSchemesAsPrivileged([
    // `standard` makes the token the host (per-token CSP, relative URLs); `secure` gives crypto.subtle; `codeCache`
    // lets V8 cache the runtime; `corsEnabled` lets the shell load its two scripts with `crossorigin` (Chromium refuses
    // CORS requests to other schemes), so their errors aren't muted. Only those scripts answer with CORS, so nothing
    // else of the folder becomes readable. Off on purpose: bypassCSP, supportFetchAPI, stream, service workers.
    { scheme: DASHBOARD_SCHEME, privileges: { standard: true, secure: true, codeCache: true, corsEnabled: true } },
  ]);
}

/** After `app` is ready, before the first window: serves the scheme and guards the session. */
export function startDashboards(request: DashboardRequest): void {
  orchestrator = request;
  protocol.handle(DASHBOARD_SCHEME, serve);
  guardSession();
}

export function dashboardHandlers(): Pick<Handlers<AppApi>, 'dashboards.mount' | 'dashboards.unmount'> {
  return {
    'dashboards.mount': ({ suiteId, suggestionId, reviewId }) => {
      if (!orchestrator) throw new Error('Dashboards are not started yet.');
      const token = randomBytes(16).toString('hex');
      mounts.set(token, { suiteId, suggestionId: suggestionId ?? null, reviewId: reviewId ?? null });
      return { url: `${DASHBOARD_SCHEME}://${token}/index.html` };
    },
    'dashboards.unmount': ({ url }) => {
      const token = parse(url)?.protocol === `${DASHBOARD_SCHEME}:` ? parse(url)!.hostname : null;
      const mount = token ? mounts.get(token) : undefined;
      if (token) mounts.delete(token);
      if (mount && ![...mounts.values()].some((other) => buildKey(other) === buildKey(mount))) builds.delete(buildKey(mount));
      return {};
    },
  };
}

// ---- Serving ---------------------------------------------------------------------------------------------------

async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token = url.hostname;
  const headers = securityHeaders(token);
  const mount = mounts.get(token);
  if (!mount || !orchestrator) return plain('Not found', 404, headers);
  const { suiteId } = mount;

  // Encoded separators and dots got agent-written code past the path-exact script-src in the spike
  // (`_app/..%2ffiles/x.js`): refuse them before decoding anything, then refuse `\` and `..` after.
  if (/%2f|%5c|%2e/i.test(url.pathname)) return plain('Bad path', 400, headers);
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return plain('Bad path', 400, headers);
  }
  if (path.includes('\\') || path.split('/').includes('..')) return plain('Bad path', 400, headers);

  try {
    if (path === '/' || path === '/index.html') return await shellPage(orchestrator, mount, headers);
    if (path === '/_app/app.js') return await buildScript(orchestrator, mount, url.searchParams.get('b'), headers);
    if (path === '/_app/runtime.js') return shipped('runtime.js', 'text/javascript; charset=utf-8', headers);
    if (path === '/_app/kit.css') return shipped('kit.css', 'text/css; charset=utf-8', headers);
    if (path.startsWith('/files/')) {
      // The orchestrator resolves the path inside the suite folder (lexically and through junctions) or refuses it.
      const resolved = await orchestrator('dashboards.filePath', { suiteId, path: path.slice('/files/'.length) });
      return fileResponse(resolved.path, request.headers.get('Range'), headers);
    }
    return plain('Not found', 404, headers);
  } catch (error) {
    return plain(error instanceof Error ? error.message : String(error), 404, headers);
  }
}

async function shellPage(request: DashboardRequest, mount: Mount, headers: Record<string, string>): Promise<Response> {
  const build = await request('dashboards.bundle', bundleParams(mount));
  builds.set(buildKey(mount), build);
  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">',
    '<link rel="stylesheet" href="_app/kit.css"></head>',
    '<body><div id="root"></div>',
    // `crossorigin`, with the CORS header on the scripts: the frame's origin is opaque, so without it every script is
    // cross-origin and the browser hides its errors behind "Script error." (an onClick that throws, for one).
    '<script crossorigin src="_app/runtime.js"></script>',
    `<script crossorigin src="_app/app.js?b=${encodeURIComponent(build.buildId)}"></script>`,
    '</body></html>',
  ].join('');
  return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
}

async function buildScript(
  request: DashboardRequest,
  mount: Mount,
  buildId: string | null,
  headers: Record<string, string>,
): Promise<Response> {
  let build = builds.get(buildKey(mount));
  if (!build || build.buildId !== buildId) {
    build = await request('dashboards.bundle', bundleParams(mount));
    builds.set(buildKey(mount), build);
  }
  return new Response(build.script, { headers: { ...headers, ...SCRIPT_CORS, 'Content-Type': 'text/javascript; charset=utf-8' } });
}

function shipped(name: 'runtime.js' | 'kit.css', type: string, headers: Record<string, string>): Response {
  const file = join(runtimeDir(), name);
  if (!existsSync(file)) return plain('Not found', 404, headers);
  return new Response(readFileSync(file), { headers: { ...headers, ...(name === 'runtime.js' ? SCRIPT_CORS : {}), 'Content-Type': type } });
}

/**
 * The frame's scripts may be read cross-origin, so its own error events carry the real message and stack. Only the
 * scripts: they're our runtime and the suite's own compiled dashboard, and another token's frame is refused anyway.
 */
const SCRIPT_CORS = { 'Access-Control-Allow-Origin': '*' };

/**
 * Where the shipped runtime lives: `runtime.js` and `kit.css`, built by `packages/dashboard` (M5 task 4).
 * TODO(M5 task 8): ship that build in electron-builder's `extraResources` as `dashboard`.
 */
function runtimeDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'dashboard') : resolve(app.getAppPath(), '../../packages/dashboard/dist');
}

/** The frame's CSP, exact to its token: `*` would also match other tokens' `dashboard:` URLs (spike, question 1). */
function securityHeaders(token: string): Record<string, string> {
  const self = `${DASHBOARD_SCHEME}://${token}`;
  return {
    'Content-Security-Policy': [
      "default-src 'none'",
      `script-src ${self}/_app/`,
      `style-src ${self} http: https: 'unsafe-inline'`,
      `img-src ${self} http: https: data: blob:`,
      `media-src ${self} http: https: data: blob:`,
      `font-src ${self} http: https: data:`,
      `connect-src ${self} http: https: ws: wss: data: blob:`,
      "frame-src 'none'",
      "worker-src 'none'",
      "object-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      'sandbox allow-scripts allow-popups allow-forms',
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
}

function plain(body: string, status: number, headers: Record<string, string>): Response {
  return new Response(body, { status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
}

// ---- Guards --------------------------------------------------------------------------------------------------------

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/**
 * The token of the dashboard a frame belongs to: its own, or its nearest dashboard ancestor's (`srcdoc` and
 * `about:blank` children included). A frame that's gone mid-walk counts as a dashboard whose token matches nothing.
 */
function tokenOf(frame: WebFrameMain | null | undefined): string | null {
  try {
    for (let current = frame ?? null; current; current = current.parent) {
      if (current.url.startsWith(`${DASHBOARD_SCHEME}://`)) return new URL(current.url).hostname;
    }
  } catch {
    return 'gone';
  }
  return null;
}

/** What a dashboard may use: the kit's Copy buttons. Loopback and LAN fetches work without a permission (spike). */
const DASHBOARD_PERMISSIONS = new Set(['clipboard-sanitized-write']);
/** What the app's own UI uses: copy buttons (the chat's code blocks). Electron grants everything when no handler is set. */
const HOST_PERMISSIONS = new Set(['clipboard-sanitized-write']);

const fromDashboard = (requestingUrl: string | undefined, isMainFrame: boolean) =>
  !isMainFrame || requestingUrl === 'null' || (requestingUrl?.startsWith(`${DASHBOARD_SCHEME}:`) ?? false);

/** Session-wide: a dashboard frame's requests can't reach `file:`, another token or a frame; permissions are narrowed. */
function guardSession(): void {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const token = details.frame ? tokenOf(details.frame) : null;
    const target = parse(details.url);
    const cancel =
      token !== null &&
      (!target ||
        target.protocol === 'file:' ||
        (target.protocol === `${DASHBOARD_SCHEME}:` && target.hostname !== token) ||
        details.resourceType === 'subFrame' ||
        details.resourceType === 'mainFrame');
    callback({ cancel });
  });

  ses.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(fromDashboard(details.requestingUrl, details.isMainFrame) ? DASHBOARD_PERMISSIONS.has(permission) : HOST_PERMISSIONS.has(permission)),
  );
  ses.setPermissionCheckHandler((_contents, permission, origin, details) =>
    fromDashboard(details.requestingUrl ?? origin, details.isMainFrame) ? DASHBOARD_PERMISSIONS.has(permission) : HOST_PERMISSIONS.has(permission),
  );
  ses.setDevicePermissionHandler(() => false);
}

/** Development only: the demo data's stand-in dashboard, served by the renderer's dev server (`src/dashboards/`). */
function isDevDemoFrame(target: URL): boolean {
  const devServer = process.env['ELECTRON_RENDERER_URL'];
  return !app.isPackaged && !!devServer && target.origin === new URL(devServer).origin && target.pathname === '/src/dashboards/demo-frame.htm';
}

/**
 * Per window (call it right after the window is made; it replaces the window's pop-up handler):
 * - a loaded dashboard frame never navigates, reloads included (the host makes a new frame instead);
 * - a new frame under the app's page may only open an issued token's `/index.html`;
 * - pop-ups: https opens in the user's browser, at most one a second, because a dashboard can open them without a
 *   click (spike); everything else is denied.
 */
export function guardDashboardWindow(window: BrowserWindow): void {
  window.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return; // The window's own rule (window.ts, `will-navigate`) covers the app's page.
    const target = parse(event.url);
    const frame = event.frame;
    const underHost = !!frame?.parent && !frame.parent.parent;
    const allowed =
      !!target &&
      !tokenOf(frame) &&
      underHost &&
      ((target.protocol === `${DASHBOARD_SCHEME}:` && mounts.has(target.hostname) && target.pathname === '/index.html') || isDevDemoFrame(target));
    if (!allowed) event.preventDefault();
  });

  let lastOpened = 0;
  window.webContents.setWindowOpenHandler(({ url }) => {
    const now = Date.now();
    if (parse(url)?.protocol === 'https:' && now - lastOpened >= 1000) {
      lastOpened = now;
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}
