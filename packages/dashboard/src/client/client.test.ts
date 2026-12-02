import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBenignError, type CallMessage } from '../protocol';
import { createCalls, DashboardError } from './calls';
import { createConnection, type PortLike } from './connection';
import { hostKey } from './frame';

function callsWithOutbox() {
  const sent: CallMessage[] = [];
  const calls = createCalls((message) => sent.push(message));
  return { calls, sent };
}

describe('calls', () => {
  afterEach(() => vi.useRealTimers());

  it('settles each call with the result that carries its id, in any order', async () => {
    const { calls, sent } = callsWithOutbox();
    const first = calls.call('files.read', { path: 'a.md' });
    const second = calls.call('suite.get', {});
    expect(sent.map((message) => [message.id, message.method])).toEqual([
      [1, 'files.read'],
      [2, 'suite.get'],
    ]);

    expect(calls.receive({ type: 'result', id: 2, ok: false, error: { message: 'No suite' } })).toBe(true);
    expect(calls.receive({ type: 'result', id: 1, ok: true, result: { path: 'a.md', text: 'hi', truncated: false, size: 2 } })).toBe(true);

    await expect(first).resolves.toMatchObject({ text: 'hi' });
    await expect(second).rejects.toMatchObject({ name: 'DashboardError', method: 'suite.get', message: 'No suite' });
    // A late or stray answer settles nothing.
    expect(calls.receive({ type: 'result', id: 1, ok: true, result: null })).toBe(false);
    expect(calls.pendingCount).toBe(0);
  });

  it('refuses bad params before sending, naming the field', async () => {
    const { calls, sent } = callsWithOutbox();
    const error = await calls.call('runs.task', { title: '', prompt: 'Find topics' }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(DashboardError);
    expect((error as Error).message).toContain('title');
    expect(sent).toHaveLength(0);
  });

  it('times out a call nobody answers, and fails every waiting call on close', async () => {
    vi.useFakeTimers();
    const { calls } = callsWithOutbox();
    const slow = calls.call('suite.get', {});
    vi.advanceTimersByTime(60_001);
    await expect(slow).rejects.toThrow('got no answer');

    const pending = calls.call('chat.get', {});
    calls.failAll('Disconnected');
    await expect(pending).rejects.toThrow('Disconnected');
  });
});

describe('connection', () => {
  it('sends calls over the port, routes results to them and events to listeners, and drops anything else', async () => {
    const channel = new MessageChannel();
    const host = channel.port1;
    const connection = createConnection(channel.port2 as unknown as PortLike, { type: 'hello', version: 1, job: null });
    const events: string[] = [];
    connection.onEvent((event) => events.push(event.type));

    host.on('message', (message: CallMessage) => {
      host.postMessage({ nonsense: true });
      host.postMessage({ type: 'event', event: { type: 'changed', what: 'files' } });
      host.postMessage({ type: 'result', id: message.id, ok: true, result: [] });
    });

    await expect(connection.call('changes.list', {})).resolves.toEqual([]);
    expect(events).toEqual(['changed']);
    connection.close();
    host.close();
  });
});

describe('host keys', () => {
  const key = (init: Partial<KeyboardEvent>) =>
    ({ key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, repeat: false, target: null, ...init }) as KeyboardEvent;

  it('forwards the host shortcuts the dashboard left alone', () => {
    expect(hostKey(key({ key: 'Escape' }), false, false)).toBe('Escape');
    expect(hostKey(key({ key: 'Escape' }), false, true)).toBeNull(); // a dialog in the frame owns it
    expect(hostKey(key({ key: '2', ctrlKey: true }), false, false)).toBe('Mod+2');
    expect(hostKey(key({ key: '2', metaKey: true }), true, false)).toBe('Mod+2');
    expect(hostKey(key({ key: '2', ctrlKey: true }), true, false)).toBeNull();
    expect(hostKey(key({ key: '5', ctrlKey: true }), false, false)).toBe('Mod+5');
    expect(hostKey(key({ key: ',', ctrlKey: true }), false, false)).toBe('Mod+,');
    expect(hostKey(key({ key: '6', ctrlKey: true }), false, false)).toBe('Mod+6'); // M6c: Context
    expect(hostKey(key({ key: '7', ctrlKey: true }), false, false)).toBeNull();
    expect(hostKey(key({ key: 'b', ctrlKey: true }), false, false)).toBe('Mod+b'); // the sidebar rail
    expect(hostKey(key({ key: 'j', metaKey: true }), true, false)).toBe('Mod+j'); // the Agents panel
    expect(hostKey(key({ key: 'e' }), false, false)).toBe('e'); // the request box
    expect(hostKey(key({ key: 'F' }), false, false)).toBe('f'); // Full window, with Caps Lock on
    expect(hostKey(key({ key: 'e' }), false, true)).toBeNull(); // a menu in the frame owns it
    expect(hostKey(key({ key: 'f', ctrlKey: true }), false, false)).toBeNull();
    expect(hostKey(key({ key: 'f', shiftKey: true }), false, false)).toBeNull();
    expect(hostKey(key({ key: 'h' }), false, false)).toBe('h'); // History; A, C and P alike
    expect(hostKey(key({ key: '?', shiftKey: true }), false, false)).toBe('?'); // the keyboard shortcuts, Shift and all
    expect(hostKey(key({ key: '?', shiftKey: true }), false, true)).toBeNull();
    expect(hostKey(key({ key: '/', ctrlKey: true }), false, false)).toBe('Mod+/');
    expect(hostKey(key({ key: 'Enter', ctrlKey: true, defaultPrevented: true }), false, false)).toBeNull();
    expect(hostKey(key({ key: 'r' }), false, false)).toBeNull();
  });
});

describe('benign errors', () => {
  it("drops ResizeObserver's loop notices and keeps real errors", () => {
    expect(isBenignError('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isBenignError('Uncaught Error: ResizeObserver loop limit exceeded')).toBe(true);
    expect(isBenignError("Cannot read properties of undefined (reading 'map')")).toBe(false);
    expect(isBenignError('My ResizeObserver loop helper failed')).toBe(false);
  });
});
