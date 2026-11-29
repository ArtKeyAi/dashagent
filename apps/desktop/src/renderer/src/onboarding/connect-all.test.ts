import type { AgentServerMatch, RequirementFix, RequirementItem } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { planConnect, stepFor } from './connect-all';

const fixes: RequirementFix[] = [
  { action: 'importAgent', label: 'Import from your agents', target: 'tinyfish' },
  { action: 'find', label: 'Find it for me', target: 'tinyfish' },
  { action: 'skip', label: 'Run without it', target: null },
];
const item: RequirementItem = { id: 'mcp:tinyfish', kind: 'mcp', name: 'tinyfish', title: 'TinyFish', why: null, required: true, state: 'missing', detail: 'Not connected', fixes };
const match = (complete: boolean): AgentServerMatch => ({
  agent: 'claude',
  file: '~/.claude/plugins/cache/market/tinyfish/1.0.0/.mcp.json',
  name: 'tinyfish',
  need: 'tinyfish',
  type: 'http',
  target: 'https://agent.tinyfish.test/mcp',
  slots: ['TINYFISH_X_API_KEY'],
  signIn: false,
  complete,
});

describe('Connect everything', () => {
  it("imports from an agent only when the match fills every key, else takes the row's next fix", () => {
    expect(stepFor(item, fixes, [match(true)])?.kind).toBe('agents');
    expect(stepFor(item, fixes, [match(false)])?.kind).toBe('find');
    const plan = planConnect([item], (row) => row.fixes, [match(false)], null);
    expect([plan.agents.length, plan.finds]).toEqual([0, [item]]);
  });
});
