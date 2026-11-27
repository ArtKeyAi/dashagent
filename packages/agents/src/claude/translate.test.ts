import type { AgentEvent } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { stdoutLines } from './test-fixtures';
import { createTranslator, type ControlResult } from './translate';

const NOW = 1_800_000_000_000;

function run(lines: string[], translator = createTranslator()) {
  const events: AgentEvent[] = [];
  const replies: object[] = [];
  const controls: ControlResult[] = [];
  for (const line of lines) {
    const step = translator.push(line, NOW);
    events.push(...step.events);
    if (step.reply) replies.push(step.reply);
    if (step.control) controls.push(step.control);
  }
  const of = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);
  const text = of('text').map((event) => event.delta).join('');
  return { events, replies, controls, of, text, translator };
}

describe('Claude Code stream translation', () => {
  it('turns a streamed turn into started, text deltas, tools, a permission, usage and a completed turnEnd', () => {
    const { events, of, text, controls } = run(stdoutLines('allow'));
    expect(of('started')).toEqual([{ type: 'started', sessionId: 'dedfa7bf-ee36-4fa4-a029-c5855ff57803', model: 'claude-haiku-5-5' }]);
    // Text arrives as deltas only: the full assistant message that follows isn't repeated.
    expect(text).toBe('1: done\n2: done');
    expect(of('text').length).toBeGreaterThan(0);
    expect(of('permission')).toEqual([
      {
        type: 'permission',
        requestId: 'c3d26e94-c9a1-40c3-bdbf-842765d60dbb',
        toolName: 'Write',
        kind: 'edit',
        title: 'C:\\Users\\user\\scratch\\work\\ws\\mode-default.txt',
        detail: 'mode-default.txt',
        paths: ['C:\\Users\\user\\scratch\\work\\ws\\mode-default.txt'],
        subagent: undefined,
      },
    ]);
    expect(of('tool').map((tool) => [tool.name, tool.kind, tool.status])).toEqual([
      ['Write', 'edit', 'running'],
      ['Write', 'edit', 'done'],
      ['Bash', 'execute', 'running'],
      ['Bash', 'execute', 'done'],
    ]);
    expect(of('usage')).toEqual([{ type: 'usage', inputTokens: 83154, outputTokens: 413, costUsd: 0.0026704899999999998 }]);
    expect(events.at(-1)).toEqual({ type: 'turnEnd', status: 'completed', error: null });
    expect(of('error')).toEqual([]);
    expect(controls.map((control) => control.ok)).toEqual([true]);
  });

  it('reports plan windows from rate_limit_event as percents and epoch milliseconds', () => {
    const { of } = run(stdoutLines('allow'));
    expect(of('limits')).toEqual([
      {
        type: 'limits',
        usage: {
          windows: [
            { id: 'five_hour', label: '5-hour limit', usedPercent: 32, resetsAt: 1_795_590_000_000, kind: 'fiveHour' },
            { id: 'seven_day', label: 'Weekly limit', usedPercent: 28, resetsAt: 1_795_957_200_000, kind: 'weekly' },
          ],
          checkedAt: NOW,
        },
      },
    ]);
  });

  it('ends a denied tool as declined and takes text from full messages when nothing was streamed', () => {
    const { of, text, events } = run(stdoutLines('deny'));
    expect(of('permission').map((event) => event.requestId)).toEqual(['97808898-f07e-425f-a017-4a21a61e4a2b']);
    expect(of('tool').map((tool) => tool.status)).toEqual(['running', 'declined']);
    expect(text).toContain('Reason code: BLUE-HERON-42');
    expect(events.at(-1)).toEqual({ type: 'turnEnd', status: 'completed', error: null });
  });

  it('turns AskUserQuestion into a question event', () => {
    const { of } = run(stdoutLines('ask'));
    expect(of('question')).toEqual([
      {
        type: 'question',
        requestId: 'cc5accf1-5e93-42c0-ac38-a8cfd31abf90',
        questions: [
          {
            question: 'Which colour do you prefer?',
            header: 'Colour',
            options: [
              { label: 'Red', description: 'Choose red' },
              { label: 'Blue', description: 'Choose blue' },
            ],
            multiSelect: false,
          },
        ],
        subagent: undefined,
      },
    ]);
    expect(of('permission')).toEqual([]);
  });

  it('ends interrupted turns as interrupted and withdraws a pending permission', () => {
    const { of, translator } = run(stdoutLines('interrupt'));
    expect(of('turnEnd').map((event) => event.status)).toEqual(['interrupted', 'interrupted', 'completed']);
    const [permission] = of('permission');
    expect(of('requestCancelled')).toEqual([{ type: 'requestCancelled', requestId: permission?.requestId }]);
    expect(translator.pendingIds()).toEqual([]);
    expect(of('tool').map((tool) => tool.status)).toEqual(['running', 'declined']);
  });

  it('names the subagent on its tool calls and permission requests', () => {
    const { of } = run(stdoutLines('subagent'));
    expect(of('permission').map((event) => [event.toolName, event.subagent])).toEqual([['Write', 'aabab68fa22e11f78']]);
    expect(of('tool').map((tool) => [tool.name, tool.status, tool.subagent])).toEqual([
      ['Agent', 'running', undefined],
      ['Write', 'running', 'aabab68fa22e11f78'],
      ['Write', 'done', 'aabab68fa22e11f78'],
      ['Agent', 'done', undefined],
    ]);
  });

  it('ends a turn we interrupted as interrupted even without an aborted reason, and a failure with its message', () => {
    const translator = createTranslator();
    translator.interrupting();
    const stopped = run([JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true })], translator);
    expect(stopped.events.at(-1)).toEqual({ type: 'turnEnd', status: 'interrupted', error: null });
    const failed = run([JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 Overloaded' })], translator);
    expect(failed.events.at(-1)).toEqual({ type: 'turnEnd', status: 'failed', error: 'API Error: 529 Overloaded' });
  });

  it('refuses unknown control requests, reports unreadable lines and ignores unknown message types', () => {
    const { events, replies } = run([
      JSON.stringify({ type: 'control_request', request_id: 'r1', request: { subtype: 'hook_callback', callback_id: 'x' } }),
      'not json',
      JSON.stringify({ type: 'result' }),
      JSON.stringify({ type: 'something_new', value: 1 }),
    ]);
    expect(replies).toEqual([
      { type: 'control_response', response: { subtype: 'error', request_id: 'r1', error: 'Unsupported request: hook_callback' } },
    ]);
    expect(events.map((event) => event.type)).toEqual(['error', 'error']);
  });
});
