import type { ActionSpec } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { actionChanges, actionFields, actionProblem, bundleProblem, newActionFields, newBundleFields } from './definition-ops';

const check: ActionSpec = {
  name: 'check-post',
  title: 'Check post',
  description: null,
  kind: 'script',
  run: 'helpers/check.mjs',
  args: ['posts/{{inputs.slug}}'],
  mcp: null,
  inputs: [],
  quick: true,
  gate: null,
  keys: [],
  timeoutSeconds: 600,
};

describe('action drafts', () => {
  it('sends only what changed, and a switch to an MCP tool sends the tool', () => {
    const before = actionFields(check);
    expect(actionChanges(before, before)).toBeNull();
    expect(actionChanges(before, { ...before, title: 'Check a post', timeout: '60' })).toEqual({ title: 'Check a post', timeout: 60 });
    expect(actionChanges(before, { ...before, kind: 'mcp', server: 'crm', tool: 'check', mcpArgs: '{ "q": "{{inputs.slug}}" }' })).toEqual({
      mcp: { server: 'crm', tool: 'check', args: { q: '{{inputs.slug}}' } },
    });
    expect(actionChanges(before, { ...before, quick: false, gate: 'publish', gateLabel: 'Publish it' })).toEqual({ quick: false, gate: { kind: 'publish', label: 'Publish it', cost: null } });
    expect(actionChanges(null, { ...newActionFields('Publish'), run: 'helpers/publish.mjs' })).toEqual({ title: 'Publish', description: null, run: 'helpers/publish.mjs' });
  });

  it('refuses a draft the service would refuse, with a friendly line', () => {
    expect(actionProblem({ ...newActionFields('Check') })).toContain('Name the file');
    expect(actionProblem({ ...actionFields(check), gate: 'send' })).toContain('quick action can’t be gated');
    expect(actionProblem({ ...actionFields(check), kind: 'mcp', server: 'crm', tool: 'x', mcpArgs: '[1]' })).toContain('JSON object');
    expect(bundleProblem({ ...newBundleFields('posts', 'Posts'), path: 'posts/{slug}/{lang}' })).toContain('exactly one {key}');
    expect(bundleProblem(newBundleFields('posts', 'Posts'))).toBeNull();
  });
});
