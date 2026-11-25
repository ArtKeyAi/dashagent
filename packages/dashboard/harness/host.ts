import { FrameMessage, isSdkMethod, PROTOCOL_VERSION, type HelloMessage } from '../src/protocol';
import { createFakeHost } from './fake-host';
import type { ScenarioName } from './scenarios';

/**
 * The harness's host page: what the app's renderer does for a mounted dashboard, against the fake host. It hands the
 * frame a port on load, answers its calls, forwards events, and logs keys and errors in its bar.
 * Query: `?data=demo|worst|empty|one`, `?app=template|tailored`, `?bare=1` (no bar, for screenshots), `?sandbox=1`.
 */

const query = new URLSearchParams(location.search);
const data = (['demo', 'worst', 'empty', 'one'].includes(query.get('data') ?? '') ? query.get('data') : 'demo') as ScenarioName;
const app = query.get('app') === 'tailored' ? 'tailored' : 'template';
const frame = document.getElementById('frame') as HTMLIFrameElement;
const logLine = document.getElementById('log')!;

if (query.get('bare')) document.body.classList.add('bare');
if (query.get('sandbox')) frame.setAttribute('sandbox', 'allow-scripts');
(document.getElementById('data') as HTMLSelectElement).value = data;
(document.getElementById('app') as HTMLSelectElement).value = app;

const log = (line: string, failed = false) => {
  logLine.textContent = line;
  logLine.classList.toggle('failed', failed);
  console.info(`[host] ${line}`);
};

let port: MessagePort | null = null;
const send = (message: unknown) => port?.postMessage(message);
const host = createFakeHost(data, (event) => send({ type: 'event', event }), log);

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
    else {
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
  const hello: HelloMessage = { type: 'hello', version: PROTOCOL_VERSION, job: host.job() };
  frame.contentWindow?.postMessage(hello, '*', [channel.port2]);
});
// `?frame=<url>` loads another frame page instead, for example the built runtime served elsewhere.
frame.src = query.get('frame') ?? `frame.html?app=${app}`;

const reload = (key: string, value: string) => {
  query.set(key, value);
  location.search = query.toString();
};
document.getElementById('data')!.addEventListener('change', (event) => reload('data', (event.target as HTMLSelectElement).value));
document.getElementById('app')!.addEventListener('change', (event) => reload('app', (event.target as HTMLSelectElement).value));
document.getElementById('coordinator')!.addEventListener('click', () => host.coordinatorRun());
document.getElementById('reload')!.addEventListener('click', () => frame.contentWindow?.location.reload());
