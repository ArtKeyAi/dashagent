import type { AgentEvent } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { promptFailure } from './acp/translate';
import { createTranslator as claudeTranslator } from './claude/translate';
import { createTranslator as codexTranslator } from './codex/translate';
import { parseUsageLimit, usageLimitError } from './limits';
import { createTranslator as openCodeTranslator } from './opencode/translate';

/**
 * M6: each agent's usage-limit failure becomes a failed `turnEnd` whose error carries `usage_limit` and the reset time
 * where the agent gives one (spike §3). The wire shapes are from the spike's reading of each binary, not observed.
 */

const RESET_S = 1_795_590_000;
const turnEnd = (events: AgentEvent[]) => events.find((event): event is Extract<AgentEvent, { type: 'turnEnd' }> => event.type === 'turnEnd');

describe('usage-limit errors', () => {
  it('round-trip the message and the reset time, and leave other errors alone', () => {
    expect(parseUsageLimit(usageLimitError("You've hit your limit · resets 3pm", RESET_S * 1000))).toEqual({
      message: "You've hit your limit · resets 3pm",
      resetsAt: RESET_S * 1000,
    });
    expect(parseUsageLimit(usageLimitError('Quota used up.', null))).toEqual({ message: 'Quota used up.', resetsAt: null });
    expect(parseUsageLimit('The agent stopped.')).toBeNull();
    expect(parseUsageLimit(null)).toBeNull();
  });

  it('Claude: a rejected plan window in the turn makes the failed result a usage limit, with its reset', () => {
    const translator = claudeTranslator();
    const allowed = { status: 'allowed', resetsAt: RESET_S, rateLimitType: 'five_hour', overageStatus: 'rejected', isUsingOverage: false };
    const line = (msg: object) => translator.push(JSON.stringify(msg), 0).events;
    // `overageStatus: rejected` alone (as in every recorded turn) is not the limit.
    line({ type: 'rate_limit_event', rate_limit_info: { ...allowed, unifiedWindows: { five_hour: { utilization: 0.3, resetsAt: RESET_S, status: 'allowed' } } } });
    expect(turnEnd(line({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Something else.' }))?.error).toBe('Something else.');

    const limits = line({
      type: 'rate_limit_event',
      rate_limit_info: { ...allowed, status: 'rejected', unifiedWindows: { five_hour: { utilization: 0.98, resetsAt: RESET_S, status: 'rejected' } } },
    });
    // A rejected window counts as used up, whatever its rounded utilization says.
    expect(limits).toMatchObject([{ type: 'limits', usage: { windows: [{ id: 'five_hour', usedPercent: 100 }] } }]);
    const end = turnEnd(line({ type: 'result', subtype: 'error_during_execution', is_error: true, result: "You've hit your limit · resets 3pm" }));
    expect(end?.status).toBe('failed');
    expect(parseUsageLimit(end?.error)).toEqual({ message: "You've hit your limit · resets 3pm", resetsAt: RESET_S * 1000 });
  });

  it('Codex: usageLimitExceeded (not rateLimitExceeded) takes the reset of the used-up window', () => {
    const translator = codexTranslator({ cwd: 'C:\\work', platform: 'win32', mode: () => 'manual', apiKey: false });
    translator.setThread('main');
    translator.notification('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: RESET_S } } });
    const failed = (codexErrorInfo: unknown) =>
      turnEnd(translator.notification('turn/completed', { threadId: 'main', turn: { id: 't', status: 'failed', error: { message: "You've hit your usage limit.", codexErrorInfo } } }).events);
    expect(parseUsageLimit(failed('usageLimitExceeded')?.error)).toEqual({ message: "You've hit your usage limit.", resetsAt: RESET_S * 1000 });
    expect(parseUsageLimit(failed('rateLimitExceeded')?.error)).toBeNull();
  });

  it('Antigravity: a used-up quota has no reset', () => {
    expect(parseUsageLimit(promptFailure('You have exhausted your quota on this model.'))).toEqual({ message: 'You have exhausted your quota on this model.', resetsAt: null });
    expect(parseUsageLimit(promptFailure('Internal error'))).toBeNull();
  });

  it('OpenCode: quota and free-tier failures have no reset; other failures stay as they are', () => {
    const translator = openCodeTranslator({ cwd: 'C:\\work' });
    translator.setRoot('ses_1', null);
    const failed = (type: string) =>
      turnEnd(translator.push({ type: 'session.execution.failed', data: { sessionID: 'ses_1', error: { type, message: 'Limit reached.' } } }).events);
    expect(parseUsageLimit(failed('provider.free-limit')?.error)).toEqual({ message: 'Limit reached.', resetsAt: null });
    expect(parseUsageLimit(failed('provider.quota')?.error)).not.toBeNull();
    expect(failed('provider.internal')?.error).toBe('Limit reached.');
  });
});
