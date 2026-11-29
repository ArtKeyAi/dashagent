import { FrameMessage, isSdkMethod, PROTOCOL_VERSION, type HelloMessage } from '../src/protocol';
import { bundleState } from './bundles';
import { createFakeHost, type SheetRequest } from './fake-host';
import { playStory, worstRuns } from './runs-scenario';

/**
 * The run panel harness's host page (`runs.html`): the frame handshake of `host.ts`, against a fake host that starts
 * with no runs ("demo", where "Play story" starts them) or with break-ui runs ("worst"). The story ends by switching
 * the frame's page, so the panel is seen to survive it; "Reload frame" shows it survives a reload too.
 */

const query = new URLSearchParams(location.search);
const data = query.get('data') === 'worst' ? 'worst' : 'demo';
const frame = document.getElementById('frame') as HTMLIFrameElement;
const logLine = document.getElementById('log')!;
const log = (line: string, failed = false) => {
  logLine.textContent = line;
  logLine.classList.toggle('failed', failed);
  console.info(`[host] ${line}`);
};
if (query.get('bare')) document.body.classList.add('bare');
(document.getElementById('data') as HTMLSelectElement).value = data;

const sheet = document.getElementById('sheet') as HTMLDialogElement;
let sheetRequest: SheetRequest | null = null;
const showSheet = (request: SheetRequest) => {
  sheetRequest = request;
  document.getElementById('sheet-title')!.textContent = request.gate.spec.label ?? `Approve “${request.gate.stepId}”`;
  document.getElementById('sheet-detail')!.textContent = `Run ${request.run.number} waits for a ${request.gate.spec.kind} approval. Only a click here decides it.`;
  if (!sheet.open) sheet.showModal();
};

let port: MessagePort | null = null;
const send = (message: unknown) => port?.postMessage(message);
const host = createFakeHost('demo', (event) => send({ type: 'event', event }), log, showSheet, {
  bundles: bundleState('demo'),
  runs: data === 'worst' ? worstRuns() : [],
});

const decideInSheet = (decision: 'approve' | 'reject') => {
  if (!sheetRequest) return;
  try {
    host.decideAsHost(sheetRequest.run.id, sheetRequest.gate.stepId, decision);
    log(decision === 'approve' ? 'Approved in the app' : 'Rejected in the app');
  } catch (error) {
    log(error instanceof Error ? error.message : String(error), true);
  }
  sheet.close();
};
document.getElementById('sheet-approve')!.addEventListener('click', () => decideInSheet('approve'));
document.getElementById('sheet-reject')!.addEventListener('click', () => decideInSheet('reject'));

frame.addEventListener('load', () => {
  port?.close();
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = async (event) => {
    const message = FrameMessage.safeParse(event.data);
    if (!message.success) return;
    const m = message.data;
    if (m.type === 'error') log(`Dashboard error: ${m.message}`, true);
    if (m.type !== 'call') return;
    try {
      if (!isSdkMethod(m.method)) throw new Error(`Unknown method: ${m.method}`);
      send({ type: 'result', id: m.id, ok: true, result: await host.handle(m.method, m.params) });
    } catch (error) {
      send({ type: 'result', id: m.id, ok: false, error: { message: error instanceof Error ? error.message : String(error) } });
    }
  };
  const hello: HelloMessage = { type: 'hello', version: PROTOCOL_VERSION, job: null, draft: null };
  frame.contentWindow?.postMessage(hello, '*', [channel.port2]);
});
frame.src = `runs-frame.html?${new URLSearchParams({ panel: query.get('panel') ?? '', page: query.get('page') ?? 'home' })}`;

/** The frame's page switch (`usePages().go`), which the frame app hands to the harness. */
const switchPage = () => {
  const harness = (frame.contentWindow as (Window & { __harness?: { go: (id: string) => void; current: () => string } }) | null)?.__harness;
  if (!harness) return;
  const next = harness.current() === 'home' ? 'posts' : 'home';
  harness.go(next);
  log(`Switched to ${next}`);
};

const story = () => {
  playStory(host);
  log('Two Write a post runs started');
  // Once one waits and the other finished, switch page: the panel stays as it was.
  setTimeout(switchPage, 7_500);
};
document.getElementById('story')!.addEventListener('click', story);
document.getElementById('switch')!.addEventListener('click', switchPage);
document.getElementById('reload')!.addEventListener('click', () => frame.contentWindow?.location.reload());
document.getElementById('data')!.addEventListener('change', (event) => {
  query.set('data', (event.target as HTMLSelectElement).value);
  location.search = query.toString();
});
if (data === 'demo' && query.get('story') !== '0') frame.addEventListener('load', () => setTimeout(story, 600), { once: true });
