import type { CapabilityInfo } from '@dashagent/types';
import type { CapabilityContext } from './capabilities-model';
import { describe, expect, it } from 'vitest';
import { capabilityGroups, gateWhen, gateWords, overrideInput, toolOf } from './capabilities-model';

const gate = (kind: 'approval' | 'money' | 'publish' | 'send' | 'delete') => ({ kind, label: null, cost: null });
const list: CapabilityInfo[] = [
  { id: 'agent:writer', kind: 'agent', title: 'writer', gate: null, per: null, source: 'manifest', reservedKeys: [] },
  { id: 'agent:publisher', kind: 'agent', title: 'publisher', gate: gate('publish'), per: 'run', source: 'manifest', reservedKeys: ['SINK_TOKEN'] },
  { id: 'action:check-post', kind: 'action', title: 'Check post', gate: null, per: null, source: 'manifest', reservedKeys: [], quick: true },
  { id: 'mcp:crm/search', kind: 'tool', title: 'crm: Search', gate: null, per: null, source: 'hint', reservedKeys: [] },
  { id: 'mcp:crm/send_email', kind: 'tool', title: 'crm: send_email', gate: gate('send'), per: 'call', source: 'manifest', reservedKeys: [] },
  { id: 'mcp:crm/merge', kind: 'tool', title: 'crm: merge', gate: gate('approval'), per: 'run', source: 'default', reservedKeys: [] },
];
const context: CapabilityContext = {
  agents: [{ name: 'publisher', description: 'Publishes the post.' }],
  actions: [{ name: 'check-post', description: 'Runs the sanity check.' }],
  servers: [
    { name: 'crm', title: 'The CRM', declared: true, inSuite: false, tools: { send_email: { gate: { kind: 'send' as const, label: 'Send the email', cost: null } } } },
    { name: 'mail', title: null, declared: false, inSuite: true, tools: {} },
  ],
};

describe('the capabilities view', () => {
  it('says each gate in words', () => {
    expect(gateWords({ gate: null, per: null })).toBe('Never asks');
    expect(gateWords({ gate: gate('approval'), per: 'run' })).toBe('Asks once per run');
    expect(gateWords({ gate: gate('money'), per: 'run' })).toBe('Asks once per run: spends money');
    expect(gateWords({ gate: gate('send'), per: 'call' })).toBe('Asks every time: sends');
    // The same kind asks at different times by what it is: a subagent before its first turn, an action on each call.
    expect(gateWhen({ kind: 'agent', gate: gate('publish'), per: 'run' })).toBe('Before its first turn in each run');
    expect(gateWhen({ kind: 'action', gate: gate('publish'), per: 'call' })).toBe('Before each call');
    expect(gateWhen({ kind: 'tool', gate: gate('approval'), per: 'run' })).toBe('At its first call in each run');
    expect(gateWhen({ kind: 'agent', gate: null, per: null })).toBeNull();
  });

  it('groups subagents, actions and each server, with sources for tools only and an empty server kept', () => {
    const groups = capabilityGroups(list, context);
    expect(groups.map((group) => [group.title, group.rows.map((row) => row.name), group.empty])).toEqual([
      ['Subagents', ['writer', 'publisher'], null],
      ['Actions', ['Check post'], null],
      ['crm', ['search', 'send_email', 'merge'], null],
      ['mail', [], 'Its tools show here after a run uses it.'],
    ]);
    const publisher = groups[0]!.rows[1]!;
    expect(publisher).toMatchObject({ caption: 'Publishes the post.', gate: 'Asks once per run: publishes', source: null, keys: 'Keys: SINK_TOKEN' });
    expect(groups[2]!.rows.map((row) => [row.source, row.tool?.value])).toEqual([
      ['From the server’s hints', 'hints'],
      ['Your override', 'send'],
      ['No hints from the server', 'hints'],
    ]);
  });

  it('filters rows by name, caption, gate or server, and drops the groups it empties', () => {
    expect(capabilityGroups(list, context, 'SANITY').map((group) => group.rows.map((row) => row.name))).toEqual([['Check post']]);
    expect(capabilityGroups(list, context, 'crm').map((group) => group.title)).toEqual(['crm']);
    expect(capabilityGroups(list, context, 'every time').flatMap((group) => group.rows.map((row) => row.name))).toEqual(['send_email']);
  });

  it('turns a picked class into a tool override, keeping the label a gate had', () => {
    const current = { gate: { kind: 'send' as const, label: 'Send the email', cost: null } };
    expect(overrideInput('hints', current)).toBeNull();
    expect(overrideInput('read', current)).toBe('read');
    expect(overrideInput('delete', current)).toEqual({ gate: { kind: 'delete', label: 'Send the email', cost: null } });
    expect(toolOf('mcp:crm/a/b')).toEqual({ server: 'crm', name: 'a/b' });
  });
});
