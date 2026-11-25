import type { DashboardFrameEvent, RunInfo, RunStep } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { approvalsOf, emptyRuns, foldChatEvent, foldRunEvent, mergeFetched, runEnded, type LiveRuns } from './live';

function step(id: string, status: RunStep['status']): RunStep {
  return { id, agent: id, title: `Step ${id}`, status, summary: null, error: null, usage: null, startedAt: null, endedAt: null, waitingFor: null };
}

function run(id: string, partial: Partial<RunInfo> = {}): RunInfo {
  return {
    id,
    pipelineId: 'pipe0001',
    kind: 'pipeline',
    number: 1,
    status: 'running',
    runner: 'steps',
    agentId: 'claude',
    mode: 'manual',
    inputs: {},
    startedAt: 1_000,
    endedAt: null,
    steps: [],
    gates: [],
    requests: [],
    usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: 0 },
    outputs: [],
    feedback: [],
    error: null,
    canResume: false,
    canUndo: false,
    ...partial,
  };
}

const fold = (state: LiveRuns, ...events: DashboardFrameEvent[]) => events.reduce(foldRunEvent, state);
const tool = (runId: string, stepId: string, title: string): DashboardFrameEvent => ({
  type: 'step',
  runId,
  stepId,
  event: { type: 'tool', id: title, name: 'Read', kind: 'read', title, status: 'running' },
});

describe('run events', () => {
  it('follows a coordinator run whose steps grow, with each step\'s tool and the coordinator\'s own line', () => {
    let state = fold(emptyRuns, { type: 'run', run: run('runaaaaa', { runner: 'coordinator' }) });
    state = fold(state, tool('runaaaaa', 'coordinator', 'Planning the next step'));
    expect(state.activity.runaaaaa).toEqual({ coordinator: 'Planning the next step' });

    // The coordinator starts a step that wasn't in the run before.
    state = fold(
      state,
      { type: 'run', run: run('runaaaaa', { runner: 'coordinator', steps: [step('research', 'running')] }) },
      tool('runaaaaa', 'research', 'Reading notes.md'),
    );
    expect(state.byId.runaaaaa?.steps.map((s) => s.id)).toEqual(['research']);
    expect(state.activity.runaaaaa).toEqual({ coordinator: 'Planning the next step', research: 'Reading notes.md' });

    // A step's turn ends: its line goes; other lines stay.
    state = fold(state, { type: 'step', runId: 'runaaaaa', stepId: 'research', event: { type: 'turnEnd', status: 'completed', error: null } });
    expect(state.activity.runaaaaa).toEqual({ coordinator: 'Planning the next step' });

    // The run ends: nothing is live any more.
    state = fold(state, { type: 'run', run: run('runaaaaa', { status: 'completed', endedAt: 5_000 }) });
    expect(state.activity.runaaaaa).toBeUndefined();
    expect(state.byId.runaaaaa?.status).toBe('completed');
  });

  it('keeps an event\'s snapshot over a list fetched while it arrived', () => {
    const state = fold(emptyRuns, { type: 'run', run: run('runbbbbb', { status: 'waiting' }) });
    const merged = mergeFetched(
      state,
      [run('runbbbbb', { status: 'running' }), run('runccccc', { status: 'completed', number: 2 })],
      new Set(['runbbbbb']),
    );
    expect(merged.byId.runbbbbb?.status).toBe('waiting');
    expect(merged.byId.runccccc?.status).toBe('completed');
  });

  it('says when a run ended, for refetching the estimate', () => {
    expect(runEnded(run('a', { status: 'running' }), run('a', { status: 'completed' }))).toBe(true);
    expect(runEnded(undefined, run('a', { status: 'failed' }))).toBe(true);
    expect(runEnded(run('a', { status: 'completed' }), run('a', { status: 'completed' }))).toBe(false);
    expect(runEnded(undefined, run('a', { status: 'running' }))).toBe(false);
  });
});

describe('approvals', () => {
  it('lists pending gates of waiting runs and open requests of active runs, oldest run first', () => {
    const gate = { stepId: 'publish', spec: { kind: 'publish' as const, label: null, cost: null }, comment: null, decidedAt: null, byDashboard: false, estimate: null };
    const approvals = approvalsOf([
      run('runnewer', {
        number: 2,
        startedAt: 2_000,
        steps: [step('draft', 'running')],
        requests: [{ type: 'permission', requestId: 'req1', stepId: 'draft', toolName: 'Bash', kind: 'execute', title: 'npm test', detail: null, paths: [] }],
      }),
      run('runolder', { status: 'waiting', steps: [step('publish', 'waiting')], gates: [{ ...gate, state: 'pending' }] }),
      run('rundone0', { status: 'stopped', gates: [{ ...gate, state: 'rejected' }] }),
    ]);
    expect(approvals.map((a) => [a.type, a.run.id, a.stepTitle])).toEqual([
      ['gate', 'runolder', 'Step publish'],
      ['permission', 'runnewer', 'Step draft'],
    ]);
  });
});

describe('chat events', () => {
  it('appends items, replaces a card with the same request id, and follows busy', () => {
    let chat = { busy: false, items: [] as never[] } as Parameters<typeof foldChatEvent>[0];
    chat = foldChatEvent(chat, { type: 'chatBusy', busy: true });
    chat = foldChatEvent(chat, { type: 'chat', item: { type: 'user', id: 'u1', text: 'Hi', at: 1 } });
    const confirm = { type: 'confirm' as const, requestId: 'c1', title: 'Undo run 3', detail: null, at: 2 };
    chat = foldChatEvent(chat, { type: 'chat', item: { ...confirm, state: 'pending' } });
    chat = foldChatEvent(chat, { type: 'chat', item: { ...confirm, state: 'confirmed' } });
    expect(chat.busy).toBe(true);
    expect(chat.items.map((item) => (item.type === 'confirm' ? item.state : item.type))).toEqual(['user', 'confirmed']);
  });
});
