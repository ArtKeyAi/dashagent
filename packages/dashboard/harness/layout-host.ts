import { FrameMessage, isSdkMethod, PROTOCOL_VERSION, type HelloMessage } from '../src/protocol';
import { createFakeHost } from './fake-host';
import type { ScenarioName } from './scenarios';

/**
 * The layout harness's host page (`layout.html`, M6d task 8): the same frame handshake as `host.ts`, answered by the
 * fake host. `?data=demo|worst|empty|one`, `?page=<id>`, `?icons=0` (pages without icons: the narrow frame's tab row),
 * `?bare=1` (no bar, for screenshots at a given frame width).
 */

const query = new URLSearchParams(location.search);
const data = (['demo', 'worst', 'empty', 'one'].includes(query.get('data') ?? '') ? query.get('data') : 'demo') as ScenarioName;
const frame = document.getElementById('frame') as HTMLIFrameElement;
const logLine = document.getElementById('log')!;
const log = (line: string) => {
  logLine.textContent = line;
  console.info(`[host] ${line}`);
};
if (query.get('bare')) document.body.classList.add('bare');

let port: MessagePort | null = null;
const send = (message: unknown) => port?.postMessage(message);
const host = createFakeHost(data, (event) => send({ type: 'event', event }), log);

frame.addEventListener('load', () => {
  port?.close();
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = async (event) => {
    const message = FrameMessage.safeParse(event.data);
    if (!message.success || message.data.type !== 'call') return;
    const { id, method, params } = message.data;
    try {
      if (!isSdkMethod(method)) throw new Error(`Unknown method: ${method}`);
      send({ type: 'result', id, ok: true, result: await host.handle(method, params) });
    } catch (error) {
      send({ type: 'result', id, ok: false, error: { message: error instanceof Error ? error.message : String(error) } });
    }
  };
  const hello: HelloMessage = { type: 'hello', version: PROTOCOL_VERSION, job: null, draft: null };
  frame.contentWindow?.postMessage(hello, '*', [channel.port2]);
});
frame.src = `layout-frame.html?${new URLSearchParams({ data, ...(query.get('page') ? { page: query.get('page')! } : {}), ...(query.get('icons') ? { icons: query.get('icons')! } : {}) })}`;

const select = document.getElementById('data') as HTMLSelectElement;
select.value = data;
select.addEventListener('change', () => {
  query.set('data', select.value);
  location.search = query.toString();
});
