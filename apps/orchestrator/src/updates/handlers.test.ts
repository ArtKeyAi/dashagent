import type { EventOf, OrchestratorEvents, UpdateStatus } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context';
import { createUpdatesHandlers } from './handlers';

const STATUS: UpdateStatus = {
  phase: 'available',
  currentVersion: '0.9.0',
  version: '0.9.1',
  notes: null,
  bytes: 100,
  percent: null,
  manualUrl: null,
  message: null,
  lastChecked: 1,
  settings: { autoCheck: true, channel: 'stable' },
};

function setup(answerMs?: number) {
  const events: Array<EventOf<OrchestratorEvents>> = [];
  const call = (async (method: string) => {
    if (method === 'activity.list') {
      return [
        { kind: 'step', runId: 'r1' },
        { kind: 'coordinator', runId: 'r1' },
        { kind: 'step', runId: 'r2' },
        { kind: 'chat', runId: null },
        { kind: 'import', runId: null },
      ];
    }
    if (method === 'imports.list') return [{ status: 'importing' }, { status: 'ready' }, { status: 'fetching' }];
    throw new Error(`Unexpected ${method}`);
  }) as unknown as ServiceContext['call'];
  const handlers = createUpdatesHandlers({ emit: (event) => events.push(event), call }, answerMs ? { answerMs } : {});
  const asked = () => {
    const event = events.at(-1);
    if (event?.name !== 'app.updateRequest') throw new Error('No request was sent.');
    return event.payload;
  };
  return { handlers, events, asked };
}

describe('the chat’s update requests', () => {
  it('asks main and returns what main answers', async () => {
    const { handlers, asked } = setup();
    const checking = handlers['updates.check']({});
    expect(asked()).toMatchObject({ action: 'check' });
    handlers['system.updateDone']({ requestId: asked().requestId, error: null, status: STATUS });
    await expect(checking).resolves.toEqual(STATUS);

    const setting = handlers['updates.setSettings']({ channel: 'beta' });
    expect(asked()).toMatchObject({ action: 'settings', settings: { channel: 'beta' } });
    handlers['system.updateDone']({ requestId: asked().requestId, error: 'No update is downloaded yet.', status: null });
    await expect(setting).rejects.toThrow('No update is downloaded yet.');
  });

  it('gives up with a clear message when main never answers', async () => {
    const { handlers, asked } = setup(20);
    const installing = handlers['updates.install']({});
    const { requestId } = asked();
    await expect(installing).rejects.toThrow("didn't answer");
    // A late answer is ignored.
    expect(handlers['system.updateDone']({ requestId, error: null, status: STATUS })).toEqual({});
  });

  it('counts the live runs and the imports still at work', async () => {
    await expect(setup().handlers['updates.restartCheck']({})).resolves.toEqual({ runs: 2, imports: 2 });
  });
});
