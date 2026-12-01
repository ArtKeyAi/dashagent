import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Command } from '../command';
import { findBrowser, launchBrowser, type Cdp } from '../dev/browser';
import { runningServer, startDevServer, type DevServer } from '../dev/server';
import { CliError, EXIT } from '../output';
import { findProject } from '../project';
import { dataFlag } from './dev';

/**
 * `screenshot`: the dev page, bare, in headless Edge or Chrome over the DevTools protocol. It waits for the frame's
 * `ready`, picks the page by clicking its item inside the frame (the kit's `Pages` keeps its choice in React state,
 * with no outside switch), waits until the calls settle, and writes a PNG.
 */

const READY_TIMEOUT_MS = 30_000;
const SETTLE_TIMEOUT_MS = 10_000;
const QUIET_MS = 600;

interface PageState {
  ready: boolean;
  errors: string[];
  pending: number;
  activeAt: number;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Runs inside the frame: finds the page's item (a tab, the sidebar or the narrow tab row) by its id (the Radix trigger's
 * id, or the React key the kit gives each item) or by its title, and clicks it. Returns what it found.
 */
function clickPage(want: string | null): { found: boolean; current: string | null; pages: string[] } {
  const norm = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  const keyOf = (element: Element): string | null => {
    const trigger = /-trigger-(.+)$/.exec(element.id)?.[1];
    if (trigger) return trigger;
    for (const name of Object.keys(element)) {
      if (!name.startsWith('__reactFiber$')) continue;
      let fiber = (element as unknown as Record<string, { key: string | null; return: unknown } | undefined>)[name];
      for (let depth = 0; fiber && depth < 12; depth++, fiber = fiber.return as typeof fiber) if (fiber.key) return fiber.key;
    }
    return null;
  };
  const items = [...document.querySelectorAll('[role="tab"], nav[aria-label="Pages"] button')].map((element) => ({
    element: element as HTMLElement,
    key: keyOf(element),
    title: norm(element.getAttribute('aria-label') ?? element.textContent ?? ''),
  }));
  const match = want === null ? undefined : (items.find((item) => item.key === want) ?? items.find((item) => item.title === norm(want)));
  if (match) {
    // Radix tabs switch on mousedown and focus; the sidebar's buttons on click.
    match.element.focus();
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) match.element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  }
  const current = items.find((item) => item.element.getAttribute('aria-current') === 'page' || item.element.getAttribute('aria-selected') === 'true');
  return { found: !!match, current: current ? (current.key ?? current.title) : null, pages: [...new Set(items.map((item) => item.key ?? item.title))] };
}

async function capture(
  cdp: Cdp,
  { url, width, height, theme, page }: { url: string; width: number; height: number; theme: 'light' | 'dark'; page: string | null },
): Promise<{ png: Buffer; page: string | null; errors: string[] }> {
  const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const send = <T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) => cdp.send<T>(method, params, sessionId);
  const media = { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] };

  // The frame may run in its own process (a sandboxed frame often does): each one gets the same media before it starts.
  const frames: string[] = [];
  cdp.on('Target.attachedToTarget', (params, parent) => {
    const info = params['targetInfo'] as { type: string };
    const child = params['sessionId'] as string;
    if (parent !== sessionId) return;
    if (info.type === 'iframe') frames.push(child);
    void cdp
      .send('Emulation.setEmulatedMedia', media, child)
      .catch(() => {})
      .finally(() => void cdp.send('Runtime.runIfWaitingForDebugger', {}, child).catch(() => {}));
  });
  cdp.on('Target.detachedFromTarget', (params) => {
    const index = frames.indexOf(params['sessionId'] as string);
    if (index >= 0) frames.splice(index, 1);
  });
  // Or in the page's own process: its default context, by frame id.
  const contexts: Array<{ id: number; frameId: string }> = [];
  cdp.on('Runtime.executionContextCreated', (params, from) => {
    const context = params['context'] as { id: number; auxData?: { frameId?: string; isDefault?: boolean } };
    if (from === sessionId && context.auxData?.isDefault && context.auxData.frameId) contexts.push({ id: context.id, frameId: context.auxData.frameId });
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', media);
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await send('Page.navigate', { url });

  const pageState = async (): Promise<PageState | null> => {
    const { result } = await send<{ result: { value?: string | null } }>('Runtime.evaluate', { expression: 'window.__dashagentDev ? JSON.stringify(window.__dashagentDev) : null', returnByValue: true });
    return result.value ? (JSON.parse(result.value) as PageState) : null;
  };
  const end = Date.now() + READY_TIMEOUT_MS;
  let state = await pageState().catch(() => null);
  while (!state?.ready) {
    if (Date.now() > end) {
      throw new CliError(EXIT.environment, `The dashboard never got ready.${state?.errors.length ? ` It said: ${state.errors.slice(0, 3).join(' | ')}` : ''}`, 'Look at .dashagent-dev/dev-log.jsonl (dashagent log --type error) for why.');
    }
    await sleep(150);
    state = await pageState().catch(() => null);
  }

  /** Evaluates `fn(arg)` inside the frame, wherever it runs. */
  const inFrame = async <T>(fn: (arg: string | null) => T, arg: string | null): Promise<T | null> => {
    const expression = `(${fn.toString()})(${JSON.stringify(arg)})`;
    const frameSession = frames.at(-1);
    if (frameSession) {
      const { result } = await cdp.send<{ result: { value?: T } }>('Runtime.evaluate', { expression, returnByValue: true }, frameSession);
      return result.value ?? null;
    }
    const tree = await send<{ frameTree: { childFrames?: Array<{ frame: { id: string } }> } }>('Page.getFrameTree');
    const child = tree.frameTree.childFrames?.at(-1)?.frame.id;
    const context = contexts.findLast((item) => item.frameId === child);
    if (!context) return null;
    const { result } = await send<{ result: { value?: T } }>('Runtime.evaluate', { expression, returnByValue: true, contextId: context.id });
    return result.value ?? null;
  };

  const settle = async () => {
    const until = Date.now() + SETTLE_TIMEOUT_MS;
    await sleep(QUIET_MS);
    for (;;) {
      const now = await pageState().catch(() => null);
      const quiet = await send<{ result: { value: number } }>('Runtime.evaluate', { expression: 'Date.now()', returnByValue: true }).then((answer) => answer.result.value);
      if (!now || (now.pending === 0 && quiet - now.activeAt >= QUIET_MS) || Date.now() > until) return;
      await sleep(100);
    }
  };

  await settle();
  let shown = await inFrame(clickPage, page);
  if (page !== null) {
    if (!shown?.found) {
      const known = shown?.pages.length ? `Its pages: ${shown.pages.join(', ')}.` : "It shows no page navigation, so it has one page.";
      throw new CliError(EXIT.usage, `The dashboard has no page "${page}".`, `${known} Give one of them to --page, or leave it out for the first.`);
    }
    await settle();
    shown = await inFrame(clickPage, null);
  }
  const { data } = await send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  const final = await pageState().catch(() => null);
  return { png: Buffer.from(data, 'base64'), page: shown?.current ?? page, errors: final?.errors ?? [] };
}

const positive = (value: unknown, name: string, fallback: number) => {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 200 || number > 8000) throw new CliError(EXIT.usage, `--${name} must be a whole number of pixels from 200 to 8000, not "${String(value)}".`, `Leave it out for ${fallback}.`);
  return number;
};

export const screenshotCommand: Command = {
  name: 'screenshot',
  summary: 'Save a PNG of a dashboard page, as the dev page shows it.',
  usage: 'dashagent screenshot [folder] [--page <id>] [--data demo|empty|worst] [--width <px>] [--height <px>] [--theme light|dark] [--out <file>]',
  details:
    'Uses the running dev server, or starts a short-lived one. Drives Edge or Chrome (already on the machine) headless, waits for the dashboard to be ready, opens the page and writes the PNG. Open the file to look at it.',
  flags: {
    page: { type: 'string', value: '<id>', description: "The page's id in App.tsx's pages list (or its title). Default: the first." },
    data: { type: 'string', value: '<choice>', description: 'demo, empty or worst.' },
    width: { type: 'string', value: '<px>', description: 'Default 1280.' },
    height: { type: 'string', value: '<px>', description: 'Default 800.' },
    theme: { type: 'string', value: '<theme>', description: 'light (default) or dark.' },
    out: { type: 'string', value: '<file>', description: 'Default: .dashagent-dev/screenshots/<page>-<data>.png (<page>-<data>-dark.png for the dark theme).' },
  },
  output: { file: 'The PNG, absolute.', page: 'The page shown.', errors: 'Errors the dashboard logged while loading.' },
  exits: {
    [EXIT.ok]: 'Saved.',
    [EXIT.problems]: 'Saved, but the dashboard logged errors.',
    [EXIT.usage]: 'A bad flag, or no page with that id.',
    [EXIT.environment]: 'No Edge or Chrome found, or the dashboard never got ready.',
  },
  async run({ positionals, flags, cwd }) {
    if (positionals.length > 1) throw new CliError(EXIT.usage, `screenshot takes one folder, not ${positionals.length} arguments.`, 'Give the suite folder, or run it inside the project.');
    const project = findProject(cwd, positionals[0]);
    const data = flags['data'] === undefined ? null : dataFlag(flags['data']);
    const width = positive(flags['width'], 'width', 1280);
    const height = positive(flags['height'], 'height', 800);
    const theme = flags['theme'] ?? 'light';
    if (theme !== 'light' && theme !== 'dark') throw new CliError(EXIT.usage, `--theme is light or dark, not "${String(theme)}".`, 'Leave it out for light.');
    const page = typeof flags['page'] === 'string' ? flags['page'] : null;
    const executable = findBrowser();
    if (!executable) {
      throw new CliError(EXIT.environment, 'No Edge or Chrome was found on this computer.', 'Install Microsoft Edge or Google Chrome (on Linux, google-chrome, chromium or microsoft-edge on PATH), then run screenshot again.');
    }

    // The running dev server, unless it shows other data: then a short-lived one of its own, so the developer's page
    // keeps its data choice.
    const running = await runningServer(project);
    let own: DevServer | null = null;
    let base: string;
    let shownData: string;
    if (running && (data === null || data === running.data)) {
      base = running.url;
      shownData = running.data;
    } else {
      own = await startDevServer({ project, data: data ?? 'demo', announce: false, watch: false });
      base = own.url;
      shownData = own.data();
    }
    const out = typeof flags['out'] === 'string' ? resolve(cwd, flags['out']) : join(project.dev, 'screenshots', `${page ?? 'first'}-${shownData}${theme === 'dark' ? '-dark' : ''}.png`);
    let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
    try {
      browser = await launchBrowser(executable);
      const shot = await capture(browser.cdp, { url: `${base}?bare=1`, width, height, theme, page });
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, shot.png);
      const code = shot.errors.length > 0 ? EXIT.problems : EXIT.ok;
      const text = [`Saved ${out}`, `Page: ${shot.page ?? 'the first'}, data: ${shownData}, ${width}x${height}, ${theme}.`, ...(shot.errors.length > 0 ? ['The dashboard logged errors:', ...shot.errors.map((error) => `  ${error}`)] : [])].join('\n');
      return { code, data: { file: out, page: shot.page, data: shownData, errors: shot.errors }, text };
    } finally {
      await browser?.close();
      await own?.close();
    }
  },
};
