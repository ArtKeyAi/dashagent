/// <reference lib="dom" />
/**
 * The dev page's script (bundled to `dist/dev-page.js` for the browser): what the app's renderer does for a mounted
 * dashboard (`dashboard-frame.tsx`), against the dev server. On each frame's load it hands over a `MessageChannel`
 * port with `hello` (`dev: true`, so the frame also sends its console), relays calls to `POST /call` and errors and
 * console lines to `POST /log`, forwards the server's events into the port, and mounts a new frame on each reload.
 * Messages are relayed as they are; the server checks them. `window.__halfdeskDev` is what `screenshot` reads.
 */

interface Problem {
  file: string;
  line: number | null;
  message: string;
}
interface Build {
  ok: boolean;
  problems: Problem[];
  warnings: Problem[];
}
interface Gate {
  runId: string;
  runNumber: number;
  stepId: string;
  target: string;
  gate: { kind: string; label: string | null };
  title: string;
}
interface Config {
  token: string;
  frameUrl: string;
  name: string;
  data: string;
  build: Build | null;
  gates: Gate[];
}

const PROTOCOL_VERSION = 1;
const READY_TIMEOUT = 2500;
const FADE = 180;
const MAX_PROBLEMS = 50;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const config = JSON.parse(byId('dev-config').textContent ?? '{}') as Config;
const query = new URLSearchParams(location.search);
if (query.get('bare') === '1') document.body.classList.add('bare');

/** For `screenshot`: the frame said it rendered, what went wrong, and how many calls are still out. */
const state = { ready: false, errors: [] as string[], pending: 0, activeAt: Date.now(), mounts: 0 };
(window as unknown as { __halfdeskDev: typeof state }).__halfdeskDev = state;
const active = () => {
  state.activeAt = Date.now();
};

async function api(path: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Halfdesk-Token': config.token }, body: JSON.stringify(body) });
  const json = (await response.json().catch(() => ({ ok: false, error: { message: `HTTP ${response.status}` } }))) as { ok: boolean; error?: { message: string } };
  if (!json.ok) throw new Error(json.error?.message ?? `HTTP ${response.status}`);
  return json as Record<string, unknown>;
}

// ---- Status, problems and the build overlay ------------------------------------------------------------------------
let build = config.build;
let gates = config.gates;
const problems: Array<{ at: number; text: string }> = [];

function renderStatus(): void {
  const status = byId('status');
  const [tone, text] = gates.length > 0 ? ['waiting', gates.length === 1 ? 'Waiting for your approval' : `${gates.length} waiting for your approval`] : build && !build.ok ? ['failed', "Build failed: the last good build shows"] : !state.ready ? ['idle', 'Loading'] : ['idle', 'Ready'];
  status.dataset['tone'] = tone;
  byId('status-text').textContent = text;
}

function renderProblems(): void {
  const toggle = byId('problems-toggle');
  toggle.dataset['count'] = String(problems.length);
  toggle.textContent = problems.length === 0 ? 'No problems' : problems.length === 1 ? '1 problem' : `${problems.length} problems`;
  const list = byId('problems');
  if (problems.length === 0) return;
  list.replaceChildren(
    ...problems.map(({ at, text }) => {
      const item = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = new Date(at).toISOString();
      time.textContent = new Date(at).toLocaleTimeString();
      const message = document.createElement('span');
      message.textContent = text;
      item.append(time, message);
      return item;
    }),
  );
}

/** A problem for the list; `since` is false for those from before this page opened (not this load's errors). */
function addProblem(text: string, at = Date.now(), since = true): void {
  problems.unshift({ at, text });
  problems.length = Math.min(problems.length, MAX_PROBLEMS);
  if (since) state.errors.push(text);
  renderProblems();
}

function renderBuild(next: Build | null): void {
  build = next;
  const overlay = byId('overlay');
  overlay.hidden = !build || build.ok;
  if (build && !build.ok) {
    byId('overlay-list').replaceChildren(
      ...build.problems.map((problem) => {
        const item = document.createElement('li');
        const where = document.createElement('code');
        where.textContent = `${problem.file}${problem.line ? `:${problem.line}` : ''}`;
        item.append(where, document.createTextNode(`  ${problem.message}`));
        return item;
      }),
    );
  }
  // Type problems don't stop the frame, as in the app; they go to the problems list.
  if (build?.ok) for (const problem of build.problems.slice(0, 5)) addProblem(`Type check: ${problem.file}${problem.line ? `:${problem.line}` : ''} ${problem.message}`);
  renderStatus();
}

byId('problems-toggle').addEventListener('click', () => {
  const list = byId('problems');
  list.hidden = !list.hidden;
  byId('problems-toggle').setAttribute('aria-expanded', String(!list.hidden));
});

// ---- The approval sheet: a person's click decides ------------------------------------------------------------------
const approval = byId('approval');

function renderGates(next: Gate[]): void {
  gates = next;
  const [first] = gates;
  approval.hidden = !first;
  if (first) {
    byId('approval-count').textContent = gates.length === 1 ? 'Waiting for you' : `${gates.length} waiting for you`;
    byId('approval-title').textContent = first.gate.label ?? `Approve ${first.target}`;
    byId('approval-detail').textContent = `${first.title}, run ${first.runNumber}, waits for a ${first.gate.kind} approval. Only a click here decides it.`;
  }
  renderStatus();
}

async function decide(decision: 'approve' | 'reject'): Promise<void> {
  const [first] = gates;
  if (!first) return;
  const buttons = [byId<HTMLButtonElement>('approve'), byId<HTMLButtonElement>('reject')];
  for (const button of buttons) button.disabled = true;
  try {
    await api('/gate', { runId: first.runId, stepId: first.stepId, decision });
  } catch (error) {
    addProblem(`Couldn't ${decision}: ${(error as Error).message}`);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}
byId('approve').addEventListener('click', () => void decide('approve'));
byId('reject').addEventListener('click', () => void decide('reject'));

// ---- The frame -----------------------------------------------------------------------------------------------------
const viewport = byId('viewport');
const ports = new Map<HTMLIFrameElement, MessagePort>();
/** The newest frame: an older one that gets ready later never covers it. */
let latest: HTMLIFrameElement | null = null;

function retire(iframe: HTMLIFrameElement): void {
  ports.get(iframe)?.close();
  ports.delete(iframe);
  iframe.remove();
}

/** Base64 of a file's bytes, in slices (one `fromCharCode` call with millions of arguments overflows the stack). */
async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/** The browser's file picker, standing in for the app's Open dialog: the files picked, none when cancelled. */
function pickFiles(accept: string[], multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    if (accept.length > 0) input.accept = accept.map((extension) => `.${extension.replace(/^\./, '')}`).join(',');
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/**
 * `files.import` and `files.importDropped`: the app shows its Open dialog or takes the drop's files from disk. Here
 * the browser's picker stands in, and the files' bytes go to the dev server, which copies them into `inbox/`.
 */
async function importHere(method: string, params: unknown): Promise<unknown> {
  const options = (params ?? {}) as { accept?: string[]; multiple?: boolean; files?: File[] };
  const files = method === 'files.import' ? await pickFiles(options.accept ?? [], options.multiple ?? false) : (options.files ?? []);
  if (files.length === 0) return [];
  const size = files.reduce((total, file) => total + file.size, 0);
  if (size > IMPORT_LIMIT) throw new Error(`halfdesk dev imports up to 4 MB at once (these are ${(size / 1_000_000).toFixed(1)} MB). The app takes files up to 200 MB.`);
  const uploads = await Promise.all(files.map(async (file) => ({ name: file.name, base64: await base64Of(file) })));
  return (await api('/import', { method, files: uploads, accept: options.accept ?? [] })).result;
}
/** The dev server takes 6 MB a request; base64 makes bytes a third bigger. */
const IMPORT_LIMIT = 4_000_000;

async function relay(port: MessagePort, id: unknown, method: unknown, params: unknown): Promise<void> {
  state.pending += 1;
  active();
  try {
    const { result } = method === 'files.import' || method === 'files.importDropped' ? { result: await importHere(method, params) } : await api('/call', { method, params });
    port.postMessage({ type: 'result', id, ok: true, result });
  } catch (error) {
    port.postMessage({ type: 'result', id, ok: false, error: { message: (error as Error).message } });
  } finally {
    state.pending -= 1;
    active();
  }
}

/** A new frame over the current one; it fades in once it says it rendered, and the old one goes. */
function mount(): void {
  state.mounts += 1;
  state.ready = false;
  renderStatus();
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts allow-popups allow-forms');
  iframe.setAttribute('allow', 'clipboard-write');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.title = config.name;
  iframe.src = `${config.frameUrl}?v=${state.mounts}`;
  latest = iframe;
  let loads = 0;
  let timer = 0;
  const show = () => {
    window.clearTimeout(timer);
    if (iframe.classList.contains('shown') || !iframe.isConnected) return;
    if (iframe !== latest) return retire(iframe);
    iframe.classList.add('shown');
    state.ready = true;
    active();
    renderStatus();
    for (const other of [...ports.keys(), ...viewport.querySelectorAll('iframe')]) if (other !== iframe) window.setTimeout(() => retire(other as HTMLIFrameElement), FADE + 40);
  };
  iframe.addEventListener('load', () => {
    loads += 1;
    ports.get(iframe)?.close();
    if (loads > 1) {
      // It navigated away: the app stops such a frame too.
      addProblem("The dashboard left its page, so it was stopped. Dashboards can't navigate; Reload starts it again.");
      return;
    }
    const channel = new MessageChannel();
    const port = channel.port1;
    ports.set(iframe, port);
    port.onmessage = (event: MessageEvent) => {
      const message = event.data as { type?: unknown; [key: string]: unknown } | null;
      if (!message || typeof message.type !== 'string') return;
      if (message.type === 'call') void relay(port, message['id'], message['method'], message['params']);
      else if (message.type === 'ready') show();
      else if (message.type === 'error' || message.type === 'console') void api('/log', message).catch(() => {});
    };
    iframe.contentWindow?.postMessage({ type: 'hello', version: PROTOCOL_VERSION, job: null, draft: null, dev: true }, '*', [channel.port2]);
    timer = window.setTimeout(show, READY_TIMEOUT);
  });
  viewport.append(iframe);
}

byId('reload').addEventListener('click', () => {
  mount();
  void api('/log', { type: 'reload' }).catch(() => {});
});

// ---- Width presets and the data choice -----------------------------------------------------------------------------
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-width]')) {
  button.addEventListener('click', () => {
    const width = button.dataset['width'];
    viewport.style.width = width === 'full' ? '' : `${width}px`;
    viewport.classList.toggle('framed', width !== 'full');
    for (const other of document.querySelectorAll('[data-width]')) other.setAttribute('aria-pressed', String(other === button));
  });
}

const dataSelect = byId<HTMLSelectElement>('data');
async function switchData(data: string): Promise<void> {
  dataSelect.disabled = true;
  byId('status-text').textContent = `Switching to ${data} data`;
  try {
    await api('/data', { data });
  } catch (error) {
    addProblem(`Couldn't switch the data: ${(error as Error).message}`);
  } finally {
    dataSelect.disabled = false;
  }
}
dataSelect.addEventListener('change', () => void switchData(dataSelect.value));

// ---- Events from the server ----------------------------------------------------------------------------------------
let started = false;
const events = new EventSource(`/events?token=${encodeURIComponent(config.token)}`);
events.onmessage = (event: MessageEvent<string>) => {
  const message = JSON.parse(event.data) as { kind: string; [key: string]: unknown };
  switch (message.kind) {
    case 'state': {
      renderBuild(message['build'] as Build | null);
      renderGates(message['gates'] as Gate[]);
      dataSelect.value = message['data'] as string;
      if (started) return;
      for (const problem of (message['problems'] as Array<{ at: number; text: string }> | undefined) ?? []) addProblem(problem.text, problem.at, false);
      started = true;
      // `?data=` (screenshot's choice) switches first; the server's reload then mounts the frame.
      const wanted = query.get('data');
      if (wanted && wanted !== message['data'] && ['demo', 'empty', 'worst'].includes(wanted)) {
        dataSelect.value = wanted;
        void switchData(wanted);
      } else {
        mount();
      }
      return;
    }
    case 'event':
      active();
      for (const port of ports.values()) port.postMessage({ type: 'event', event: message['event'] });
      return;
    case 'reload':
      if (started) mount();
      return;
    case 'build':
      renderBuild(message['build'] as Build);
      return;
    case 'data':
      dataSelect.value = message['data'] as string;
      return;
    case 'gates':
      renderGates(message['gates'] as Gate[]);
      return;
    case 'sheet':
      approval.classList.add('flash');
      byId('approve').focus();
      window.setTimeout(() => approval.classList.remove('flash'), 1200);
      return;
    case 'problem':
      addProblem(String(message['text']), Number(message['at']) || Date.now());
      return;
  }
};
events.onerror = () => {
  if (events.readyState === EventSource.CLOSED) addProblem('Lost the dev server. Is halfdesk dev still running?');
};

renderStatus();
