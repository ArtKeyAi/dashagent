import { FrameMessage, isSdkMethod, PROTOCOL_VERSION, type HelloMessage } from '../src/protocol';
import { bundleHandlers, bundleState, keysOf, writeNextPart, type BundleData } from './bundles';
import { createFakeHost } from './fake-host';

/**
 * The bundles harness's host page (`bundles.html`): the same frame handshake as `host.ts`, with documents and bundles
 * answered from `bundles.ts` and everything else from the demo fake host.
 */

const query = new URLSearchParams(location.search);
const data = (['demo', 'worst', 'empty'].includes(query.get('data') ?? '') ? query.get('data') : 'demo') as BundleData;
const state = bundleState(data);
const frame = document.getElementById('frame') as HTMLIFrameElement;
const logLine = document.getElementById('log')!;
const log = (line: string) => {
  logLine.textContent = line;
  console.info(`[host] ${line}`);
};
if (query.get('bare')) document.body.classList.add('bare');

// Every item of every bundle, as `bundle/key`.
const items = state.bundles.flatMap((bundle) => keysOf(state, bundle.name).map((key) => `${bundle.name}/${key}`));
const chosen = items.find((item) => item === `${query.get('bundle') ?? 'posts'}/${query.get('item') ?? ''}`) ?? items[0] ?? 'posts/none';
const [bundle, item] = [chosen.slice(0, chosen.indexOf('/')), chosen.slice(chosen.indexOf('/') + 1)];

let port: MessagePort | null = null;
const send = (message: unknown) => port?.postMessage(message);
const fake = createFakeHost('demo', (event) => send({ type: 'event', event }), log);
const own = bundleHandlers(state) as Record<string, (params: unknown) => unknown>;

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
      await new Promise((resolve) => queueMicrotask(() => resolve(null)));
      send({ type: 'result', id, ok: true, result: own[method] ? own[method](params) : await fake.handle(method, params) });
    } catch (error) {
      send({ type: 'result', id, ok: false, error: { message: error instanceof Error ? error.message : String(error) } });
    }
  };
  const hello: HelloMessage = { type: 'hello', version: PROTOCOL_VERSION, job: null, draft: null };
  frame.contentWindow?.postMessage(hello, '*', [channel.port2]);
});
frame.src = `bundles-frame.html?${new URLSearchParams({ bundle, item, ...(query.get('doc') ? { doc: query.get('doc')! } : {}) })}`;

const select = document.getElementById('item') as HTMLSelectElement;
select.append(...items.map((value) => new Option(value, value, false, value === chosen)));
select.addEventListener('change', () => {
  const [name, ...key] = select.value.split('/');
  query.set('bundle', name!);
  query.set('item', key.join('/'));
  location.search = query.toString();
});
const dataSelect = document.getElementById('data') as HTMLSelectElement;
dataSelect.value = data;
dataSelect.addEventListener('change', () => {
  query.set('data', dataSelect.value);
  query.delete('item');
  query.delete('bundle');
  location.search = query.toString();
});
document.getElementById('write')!.addEventListener('click', () => {
  const path = writeNextPart(state, bundle, item);
  if (!path) {
    log('Every required part is there');
    return;
  }
  send({ type: 'event', event: { type: 'files', paths: [path] } });
  log(`The run wrote ${path}`);
});
