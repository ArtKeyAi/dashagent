import { FrameMessage, isSdkMethod, PROTOCOL_VERSION, type HelloMessage } from '../src/protocol';
import { createFakeHost } from './fake-host';

/**
 * The row actions harness's host page (`rowactions.html`, an M6d follow-up): the frame handshake of `host.ts`, answered
 * by the fake host. `?data=demo|worst`, `?width=<px>`, `?details=sheet`, `?bare=1`.
 */

const query = new URLSearchParams(location.search);
const data = query.get('data') === 'worst' ? 'worst' : 'demo';
const width = Number(query.get('width')) || null;
const frame = document.getElementById('frame') as HTMLIFrameElement;
const logLine = document.getElementById('log')!;
const log = (line: string) => {
  logLine.textContent = line;
  console.info(`[host] ${line}`);
};
if (query.get('bare')) document.body.classList.add('bare');
if (width) frame.style.width = `${width}px`;

let port: MessagePort | null = null;
const send = (message: unknown) => port?.postMessage(message);
// No runs: the RunPanel stays a line at the bottom, clear of the rows.
const host = createFakeHost(data, (event) => send({ type: 'event', event }), log, undefined, { runs: [] });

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
frame.src = `rowactions-frame.html?${new URLSearchParams({ data, ...(query.get('details') ? { details: query.get('details')! } : {}) })}`;

for (const id of ['data', 'width'] as const) {
  const select = document.getElementById(id) as HTMLSelectElement;
  select.value = id === 'data' ? data : String(width ?? '');
  select.addEventListener('change', () => {
    if (select.value) query.set(id, select.value);
    else query.delete(id);
    location.search = query.toString();
  });
}
