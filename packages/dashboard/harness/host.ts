import { FrameMessage, isSdkMethod, PROTOCOL_VERSION, type HelloMessage } from '../src/protocol';
import { createFakeHost, type SheetRequest } from './fake-host';
import type { ScenarioName } from './scenarios';

/**
 * The harness's host page: what the app's renderer does for a mounted dashboard, against the fake host. It hands the
 * frame a port on load, answers its calls, forwards events, and logs keys and errors in its bar.
 * Query: `?data=demo|worst|empty|one`, `?app=template|tailored|seo|kit`, `?bare=1` (no bar, for screenshots), `?sandbox=1`,
 * `?draft=1` (the frame runs a suggested update's draft: `hello.draft`, so `Suggested` marks its parts).
 * `approvals.show` opens a stand-in for the app's approval sheet, whose buttons decide as the host.
 */

const query = new URLSearchParams(location.search);
const data = (['demo', 'worst', 'empty', 'one'].includes(query.get('data') ?? '') ? query.get('data') : 'demo') as ScenarioName;
const app = (['tailored', 'seo', 'kit'] as const).find((name) => name === query.get('app')) ?? 'template';
const draft = query.get('draft') === '1' ? { suggestionId: 'sug_harness', title: 'Show views per post as a chart' } : null;
const frame = document.getElementById('frame') as HTMLIFrameElement;
const logLine = document.getElementById('log')!;

if (query.get('bare')) document.body.classList.add('bare');
if (query.get('sandbox')) frame.setAttribute('sandbox', 'allow-scripts');
(document.getElementById('data') as HTMLSelectElement).value = data;
(document.getElementById('app') as HTMLSelectElement).value = app;
(document.getElementById('draft') as HTMLInputElement).checked = draft !== null;

const log = (line: string, failed = false) => {
  logLine.textContent = line;
  logLine.classList.toggle('failed', failed);
  console.info(`[host] ${line}`);
};

let port: MessagePort | null = null;
const send = (message: unknown) => port?.postMessage(message);
const sheet = document.getElementById('sheet') as HTMLDialogElement;
let sheetRequest: SheetRequest | null = null;
const showSheet = (request: SheetRequest) => {
  sheetRequest = request;
  document.getElementById('sheet-title')!.textContent = request.gate.spec.label ?? `Approve “${request.gate.stepId}”`;
  document.getElementById('sheet-detail')!.textContent = `Run ${request.run.number} waits for a ${request.gate.spec.kind} approval. Only a click here decides it.`;
  if (!sheet.open) sheet.showModal();
};
const host = createFakeHost(data, (event) => send({ type: 'event', event }), log, showSheet);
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
    if (!message.success) {
      log('The frame sent a message outside the protocol', true);
      return;
    }
    const m = message.data;
    if (m.type === 'ready') log('Dashboard ready');
    else if (m.type === 'key') log(`Key for the host: ${m.key}`);
    else if (m.type === 'error') log(`Dashboard error: ${m.message}`, true);
    else if (m.type === 'console') console.info(`[frame] ${m.message}`);
    else if (m.type === 'call') {
      if (!isSdkMethod(m.method)) {
        send({ type: 'result', id: m.id, ok: false, error: { message: `Unknown method: ${m.method}` } });
        return;
      }
      try {
        send({ type: 'result', id: m.id, ok: true, result: await host.handle(m.method, m.params) });
      } catch (error) {
        send({ type: 'result', id: m.id, ok: false, error: { message: error instanceof Error ? error.message : String(error) } });
      }
    }
  };
  const hello: HelloMessage = { type: 'hello', version: PROTOCOL_VERSION, job: host.job(), draft };
  frame.contentWindow?.postMessage(hello, '*', [channel.port2]);
});
// `?frame=<url>` loads another frame page instead, for example the built runtime served elsewhere.
// The frame gets the host's query too (the kit page reads `data` and `layout`).
frame.src = query.get('frame') ?? `frame.html?${new URLSearchParams({ ...Object.fromEntries(query), app, data })}`;

const reload = (key: string, value: string) => {
  query.set(key, value);
  location.search = query.toString();
};
document.getElementById('data')!.addEventListener('change', (event) => reload('data', (event.target as HTMLSelectElement).value));
document.getElementById('app')!.addEventListener('change', (event) => reload('app', (event.target as HTMLSelectElement).value));
document.getElementById('draft')!.addEventListener('change', (event) => reload('draft', (event.target as HTMLInputElement).checked ? '1' : '0'));
document.getElementById('coordinator')!.addEventListener('click', () => host.coordinatorRun());
document.getElementById('reload')!.addEventListener('click', () => frame.contentWindow?.location.reload());
