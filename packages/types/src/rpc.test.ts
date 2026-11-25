import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { RpcError, type RequestMessage } from './protocol';
import { createDispatcher, createRpcClient, type RpcClient } from './rpc';

const contract = {
  add: {
    params: z.object({ a: z.number(), b: z.number() }),
    result: z.object({ sum: z.number() }),
  },
};
type AddResult = { sum: number };
type AddParams = { a: number; b: number };

function request(id: number, method: string, params: unknown) {
  return { type: 'request', id, method, params };
}

function failureCode(response: unknown) {
  return (response as { error?: { code?: string } } | undefined)?.error?.code;
}

/** A client whose sent messages are collected, for answering by hand. */
function clientWithOutbox(timeoutMs = 1_000) {
  const sent: RequestMessage[] = [];
  const client = createRpcClient(contract, (message) => sent.push(message), { timeoutMs });
  return { client, sent };
}

function idOf(message: RequestMessage | undefined): number {
  if (!message) throw new Error('Nothing was sent.');
  return message.id;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createDispatcher', () => {
  const dispatch = createDispatcher(contract, {
    add: ({ a, b }) => {
      if (a < 0) throw new Error('negative input');
      if (a === 999) return { sum: 'many' } as unknown as AddResult;
      // The extra field must not survive result validation.
      return { sum: a + b, extra: true } as AddResult;
    },
  });

  it('answers with the validated result', async () => {
    await expect(dispatch(request(1, 'add', { a: 2, b: 3 }))).resolves.toEqual({
      type: 'response',
      id: 1,
      ok: true,
      result: { sum: 5 },
    });
  });

  it('rejects a method the contract does not define, including inherited keys', async () => {
    const response = await dispatch(request(2, 'toString', {}));
    expect(response).toMatchObject({ id: 2, ok: false, error: { code: 'unknown_method' } });
  });

  it('rejects params that fail the schema', async () => {
    const response = await dispatch(request(3, 'add', { a: 'two', b: 3 }));
    expect(response).toMatchObject({ id: 3, ok: false, error: { code: 'invalid_params' } });
  });

  it('reports a throwing handler as handler_failed', async () => {
    const response = await dispatch(request(4, 'add', { a: -1, b: 3 }));
    expect(response).toEqual({
      type: 'response',
      id: 4,
      ok: false,
      error: { code: 'handler_failed', message: 'negative input' },
    });
  });

  it('keeps the code of an RpcError a handler throws, such as a forwarded unavailable', async () => {
    const forward = createDispatcher(contract, {
      add: () => {
        throw new RpcError('unavailable', 'The orchestrator is not running.');
      },
    });
    const response = await forward(request(9, 'add', { a: 1, b: 2 }));
    expect(response).toMatchObject({ ok: false, error: { code: 'unavailable', message: 'The orchestrator is not running.' } });
  });

  it('rejects a handler result of the wrong shape', async () => {
    const response = await dispatch(request(5, 'add', { a: 999, b: 1 }));
    expect(failureCode(response)).toBe('invalid_result');
  });

  it('answers a malformed message only when it carries a usable id', async () => {
    const withId = await dispatch({ type: 'request', id: 6, method: '' });
    expect(withId).toMatchObject({ id: 6, ok: false, error: { code: 'invalid_message' } });

    await expect(dispatch({ type: 'request', method: 'add' })).resolves.toBeUndefined();
  });
});

describe('createRpcClient', () => {
  it('matches each response to its request by id', async () => {
    const { client, sent } = clientWithOutbox();
    const first = client.request('add', { a: 1, b: 1 });
    const second = client.request('add', { a: 2, b: 2 });
    const [firstId, secondId] = [idOf(sent[0]), idOf(sent[1])];

    expect(client.receive({ type: 'response', id: secondId, ok: true, result: { sum: 4 } })).toBe(true);
    expect(client.receive({ type: 'response', id: firstId, ok: true, result: { sum: 2 } })).toBe(true);

    await expect(first).resolves.toEqual({ sum: 2 });
    await expect(second).resolves.toEqual({ sum: 4 });
    expect(client.pendingCount).toBe(0);
  });

  it('rejects with an RpcError carrying the code of an error response', async () => {
    const { client, sent } = clientWithOutbox();
    const pending = client.request('add', { a: 1, b: 1 });
    client.receive({
      type: 'response',
      id: idOf(sent[0]),
      ok: false,
      error: { code: 'handler_failed', message: 'boom' },
    });

    await expect(pending).rejects.toBeInstanceOf(RpcError);
    await expect(pending).rejects.toMatchObject({ code: 'handler_failed', message: 'boom' });
  });

  it('rejects a result that fails the schema as invalid_result', async () => {
    const { client, sent } = clientWithOutbox();
    const pending = client.request('add', { a: 1, b: 1 });
    client.receive({ type: 'response', id: idOf(sent[0]), ok: true, result: { sum: 'two' } });

    await expect(pending).rejects.toMatchObject({ code: 'invalid_result' });
  });

  it('rejects invalid params without sending anything', async () => {
    const { client, sent } = clientWithOutbox();
    const pending = client.request('add', { a: 'one', b: 1 } as unknown as AddParams);

    await expect(pending).rejects.toMatchObject({ code: 'invalid_params' });
    expect(sent).toHaveLength(0);
    expect(client.pendingCount).toBe(0);
  });

  it('times out a request that gets no answer', async () => {
    vi.useFakeTimers();
    const { client } = clientWithOutbox(1_000);
    const rejection = expect(client.request('add', { a: 1, b: 1 })).rejects.toMatchObject({
      code: 'timeout',
    });

    vi.advanceTimersByTime(1_000);
    await rejection;
    expect(client.pendingCount).toBe(0);
  });

  it('failAll rejects every pending request', async () => {
    const { client } = clientWithOutbox();
    const gone = new RpcError('unavailable', 'orchestrator exited');
    const rejections = [
      expect(client.request('add', { a: 1, b: 1 })).rejects.toBe(gone),
      expect(client.request('add', { a: 2, b: 2 })).rejects.toBe(gone),
    ];
    expect(client.pendingCount).toBe(2);

    client.failAll(gone);
    await Promise.all(rejections);
    expect(client.pendingCount).toBe(0);
  });

  it('receive returns false for messages that answer nothing pending', async () => {
    const { client, sent } = clientWithOutbox();
    const pending = client.request('add', { a: 1, b: 1 }).catch(() => 'cleaned up');
    const unknownId = idOf(sent[0]) + 100;

    expect(client.receive({ type: 'response', id: unknownId, ok: true, result: { sum: 2 } })).toBe(false);
    expect(client.receive(request(idOf(sent[0]), 'add', {}))).toBe(false);
    expect(client.receive('not a message')).toBe(false);
    expect(client.pendingCount).toBe(1);

    client.failAll(new RpcError('unavailable', 'test over'));
    await expect(pending).resolves.toBe('cleaned up');
  });
});

describe('client and dispatcher', () => {
  it('complete a round trip', async () => {
    const dispatch = createDispatcher(contract, { add: ({ a, b }) => ({ sum: a + b }) });
    const client: RpcClient<typeof contract> = createRpcClient(contract, (message) => {
      void dispatch(message).then((response) => client.receive(response));
    });

    await expect(client.request('add', { a: 20, b: 22 })).resolves.toEqual({ sum: 42 });
    expect(client.pendingCount).toBe(0);
  });
});
