import type { BundleDetail } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import type { Connection, EventListener } from '../src/client/connection';
import { PROTOCOL_VERSION } from '../src/protocol';
import { createDashboard } from '../src/react/dashboard';
import { fileResources } from '../src/react/files';
import { bundleHandlers, bundleState, writeNextPart } from './bundles';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the file hooks', () => {
  it('read a bundle item again when the folder watcher says files changed, and not on other events', async () => {
    const state = bundleState('demo');
    const handlers = bundleHandlers(state) as Record<string, (params: unknown) => unknown>;
    const calls: string[] = [];
    let send: EventListener = () => {};
    const connection = {
      hello: { type: 'hello', version: PROTOCOL_VERSION, job: null },
      call: async (method: string, params: unknown) => {
        calls.push(method);
        return handlers[method]!(params);
      },
      onEvent: (listener: EventListener) => {
        send = listener;
        return () => {};
      },
      send: () => {},
      close: () => {},
    } as unknown as Connection;

    const dashboard = createDashboard(connection);
    const key = 'trail-shoes-for-beginners';
    const spec = fileResources.bundle(dashboard.call, 'posts', key);
    dashboard.store.use(spec.key!, spec.fetch, spec.topics);
    const read = () => dashboard.store.read<BundleDetail>(spec.key!).data;
    await settle();
    expect(read()?.next?.title).toBe('Brief');

    // A run writes the brief: nothing refetches until the watcher's event.
    const written = writeNextPart(state, 'posts', key)!;
    send({ type: 'changed', what: 'schedules' });
    await settle();
    expect(calls).toEqual(['bundles.get']);

    send({ type: 'files', paths: [written] });
    await settle();
    expect(calls).toEqual(['bundles.get', 'bundles.get']);
    expect(read()?.parts.find((part) => part.title === 'Brief')?.present).toBe(true);
    expect(read()?.next?.title).toBe('Draft');
  });
});
