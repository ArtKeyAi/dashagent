import type { AgentEvent, PermissionMode } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { replay } from './test-fixtures';
import { createTranslator } from './translate';

const translator = (cwd: string, mode: PermissionMode, apiKey = false) =>
  createTranslator({ cwd, platform: 'win32', mode: () => mode, apiKey });
const scratch = (folder: string) => `C:\\Users\\user\\scratch\\work\\${folder}`;
const ofType = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);

describe('Codex translator', () => {
  it('turns a Manual turn into text, tools, permissions with paths, limits, usage and a completed turn end', () => {
    const { events, replies } = replay('manual', translator(scratch('live-manual'), 'manual'));
    expect(replies).toEqual([]);
    expect(ofType(events, 'permission')).toMatchObject([
      { requestId: '0', toolName: 'apply_patch', kind: 'edit', paths: [`${scratch('live-manual')}\\m2-manual.txt`] },
      { requestId: '1', toolName: 'shell', kind: 'execute', detail: 'echo MANUAL-echo', paths: [] },
    ]);
    expect(ofType(events, 'tool').map((tool) => `${tool.kind}:${tool.status}`)).toEqual(['edit:running', 'edit:done', 'execute:running', 'execute:done']);
    expect(ofType(events, 'text').map((text) => text.delta).join('')).toBe('done');
    expect(ofType(events, 'limits')[0]?.usage.windows[0]).toMatchObject({ id: 'primary', label: '30-day' });
    expect(ofType(events, 'usage')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'turnEnd', status: 'completed', error: null });
    expect(ofType(events, 'requestCancelled')).toEqual([]);
  });

  it('accepts an in-folder edit itself in Accept edits, and still asks for the command', () => {
    const { events, replies } = replay('accept-edits', translator(scratch('live-accept-edits'), 'acceptEdits'));
    expect(replies).toEqual([{ id: 0, reply: { result: { decision: 'accept' } } }]);
    expect(ofType(events, 'permission').map((permission) => permission.kind)).toEqual(['execute']);
  });

  it('asks for the same edit in Manual', () => {
    const { events, replies } = replay('accept-edits', translator(scratch('live-accept-edits'), 'manual'));
    expect(replies).toEqual([]);
    expect(ofType(events, 'permission').map((permission) => permission.kind)).toEqual(['edit', 'execute']);
  });

  it('asks for nothing in Auto', () => {
    const { events } = replay('auto', translator(scratch('live-auto'), 'auto'));
    expect(ofType(events, 'permission')).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: 'turnEnd', status: 'completed' });
  });

  it('ends an interrupted turn as interrupted', () => {
    const { events } = replay('interrupt', translator(scratch('live-interrupt'), 'auto'));
    expect(events.at(-1)).toEqual({ type: 'turnEnd', status: 'interrupted', error: null });
  });

  it('reports a rejected API key once as an error and fails the turn', () => {
    const { events } = replay('invalid-key', translator(scratch('fake-private-noretry'), 'manual', true));
    const message = 'OpenAI rejected the API key (invalid_api_key). Check the key and try again.';
    expect(ofType(events, 'error')).toEqual([{ type: 'error', message }]);
    expect(events.at(-1)).toEqual({ type: 'turnEnd', status: 'failed', error: message });
  });

  it('marks a subagent\'s requests and tools with its thread, and keeps its words out of the main text', () => {
    const child = '01a21134-ffab-7a91-8b48-e0926e293672';
    const { events } = replay('subagent', translator(scratch('subagent'), 'manual'));
    expect(ofType(events, 'permission')).toMatchObject([{ kind: 'edit', subagent: child, paths: [`${scratch('subagent')}\\m2-cfg-canary.txt`] }]);
    expect(ofType(events, 'tool')).toContainEqual(expect.objectContaining({ id: `subagent:${child}`, status: 'done' }));
    expect(ofType(events, 'text').map((text) => text.delta).join('')).toBe("CFG-4417 unknown agent_type 'm2_proj_canary'");
    expect(events.at(-1)).toMatchObject({ type: 'turnEnd', status: 'completed' });
  });

  it('refuses server requests it doesn\'t handle, and maps answers to Codex decisions', () => {
    const t = translator(scratch('x'), 'manual');
    t.setThread('main');
    expect(t.request(7, 'item/tool/requestUserInput', {}).reply).toEqual({ error: { code: -32601, message: "Dashagent doesn't handle item/tool/requestUserInput." } });
    t.request(8, 'item/commandExecution/requestApproval', { threadId: 'main', itemId: 'a', command: 'echo hi' });
    expect(t.answer('8', { type: 'permission', decision: 'deny' })).toEqual({ id: 8, result: { decision: 'decline' } });
    expect(() => t.answer('8', { type: 'permission', decision: 'allow' })).toThrow(/no longer open/);
  });

  it('asks before an MCP tool call, naming the tool from its item, and allows it once', () => {
    const t = translator(scratch('x'), 'manual');
    t.setThread('main');
    const args = { text: 'hello', note: null };
    t.notification('item/started', { threadId: 'main', item: { type: 'mcpToolCall', id: 'c1', server: 'dashagent', tool: 'ping', status: 'inProgress', arguments: args } });
    const step = t.request(0, 'mcpServer/elicitation/request', {
      threadId: 'main',
      serverName: 'dashagent',
      mode: 'form',
      message: 'Allow the dashagent MCP server to run tool "ping"?',
      requestedSchema: { type: 'object', properties: {} },
      _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_params: args },
    });
    expect(step.reply).toBeUndefined();
    expect(step.events).toEqual([
      { type: 'permission', requestId: '0', toolName: 'dashagent.ping', kind: 'other', title: 'dashagent: ping', detail: '{"text":"hello","note":null}', paths: [] },
    ]);
    expect(t.answer('0', { type: 'permission', decision: 'allow' })).toEqual({ id: 0, result: { action: 'accept', content: {} } });
    expect(t.request(1, 'mcpServer/elicitation/request', { threadId: 'main', serverName: 'x', mode: 'form', message: 'Your name?' }).reply).toEqual({
      result: { action: 'decline', content: null },
    });
  });
});
