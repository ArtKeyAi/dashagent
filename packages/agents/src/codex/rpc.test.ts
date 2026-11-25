import { describe, expect, it, vi } from 'vitest';
import { RpcError, createRpcPeer } from './rpc';

function peer() {
  const sent: Record<string, unknown>[] = [];
  const handlers = { onNotification: vi.fn(), onRequest: vi.fn(), onMalformed: vi.fn() };
  const rpc = createRpcPeer({ ...handlers, send: (message) => sent.push(message as Record<string, unknown>) });
  return { rpc, sent, ...handlers };
}

describe('Codex JSON-RPC peer', () => {
  it('matches replies to requests and routes notifications and server requests', async () => {
    const { rpc, sent, onNotification, onRequest } = peer();
    const reply = rpc.request('model/list', { includeHidden: false });
    expect(sent[0]).toEqual({ jsonrpc: '2.0', id: 1, method: 'model/list', params: { includeHidden: false } });
    rpc.handleLine('{"method":"turn/started","params":{"threadId":"t"}}');
    rpc.handleLine('{"method":"item/fileChange/requestApproval","id":0,"params":{"itemId":"i"}}');
    rpc.handleLine('{"id":1,"result":{"data":[]}}');
    await expect(reply).resolves.toEqual({ data: [] });
    expect(onNotification).toHaveBeenCalledWith('turn/started', { threadId: 't' });
    expect(onRequest).toHaveBeenCalledWith(0, 'item/fileChange/requestApproval', { itemId: 'i' });
  });

  it('rejects on an error reply, on a timeout and when closed', async () => {
    const { rpc } = peer();
    const refused = rpc.request('thread/start', {});
    rpc.handleLine('{"id":1,"error":{"code":-32600,"message":"failed to load configuration"}}');
    await expect(refused).rejects.toEqual(new RpcError('thread/start', -32600, 'failed to load configuration'));
    await expect(rpc.request('slow', {}, 5)).rejects.toThrow(/didn't answer "slow"/);
    const open = rpc.request('turn/start', {});
    rpc.close(new Error('Codex has exited.'));
    await expect(open).rejects.toThrow('Codex has exited.');
  });

  it('reports lines it can\'t read instead of throwing', () => {
    const { rpc, onMalformed } = peer();
    rpc.handleLine('WARNING: not json');
    rpc.handleLine('{"id":"x","result":{}}');
    expect(onMalformed.mock.calls.map(([, reason]) => reason)).toEqual(['not JSON', 'a reply to no open request']);
  });
});
