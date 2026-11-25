import { afterEach, describe, expect, it, vi } from 'vitest';
import { version } from '../package.json';
import { createService } from './service';

afterEach(() => {
  vi.useRealTimers();
});

describe('createService', () => {
  it('system.info reports the process and an uptime from the injected clock', async () => {
    const times = [1_000, 1_500];
    const dispatch = createService({ onShutdown: () => {}, now: () => times.shift() ?? 0 });

    const response = await dispatch({ type: 'request', id: 1, method: 'system.info', params: {} });
    expect(response).toMatchObject({
      id: 1,
      ok: true,
      result: { version, pid: process.pid, nodeVersion: process.versions.node, uptimeMs: 500 },
    });
  });

  it('system.shutdown answers before calling onShutdown', async () => {
    vi.useFakeTimers();
    const onShutdown = vi.fn();
    const dispatch = createService({ onShutdown });

    const response = await dispatch({ type: 'request', id: 2, method: 'system.shutdown', params: {} });
    expect(response).toEqual({ type: 'response', id: 2, ok: true, result: {} });
    expect(onShutdown).not.toHaveBeenCalled();

    vi.runAllTimers();
    expect(onShutdown).toHaveBeenCalledOnce();
  });
});
