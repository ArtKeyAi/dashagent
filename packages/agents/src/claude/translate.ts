import type { AgentEvent, Question, ToolKind } from '@dashagent/types';
import { usageLimitError } from '../limits';
import { usageFromRateLimit } from './account';
import {
  CanUseTool,
  controlError,
  parseLine,
  type CliMessage,
  type PendingRequest,
} from './protocol';

/** Turns Claude Code's stdout, one line at a time, into `AgentEvent`s. No I/O: the driver writes replies. */

const KINDS: Record<string, ToolKind> = {
  Read: 'read',
  NotebookRead: 'read',
  LS: 'read',
  Glob: 'search',
  Grep: 'search',
  WebSearch: 'search',
  Write: 'edit',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Bash: 'execute',
  PowerShell: 'execute',
  BashOutput: 'execute',
  KillShell: 'execute',
  WebFetch: 'fetch',
  AskUserQuestion: 'question',
};

/** Plan windows (`five_hour`, `seven_day`, `seven_day_opus`…). A plain 429 or `overage` alone isn't the plan. */
const PLAN_WINDOWS = /^(five_hour|seven_day)/;

export function toolKind(name: string): ToolKind {
  return KINDS[name] ?? 'other';
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

function toolPaths(input: Record<string, unknown>): string[] {
  return ['file_path', 'notebook_path', 'path'].flatMap((key) => (text(input[key]) ? [input[key] as string] : []));
}

/** A short line naming what the tool acts on: a path, a command, a pattern, a URL. */
export function toolTitle(name: string, input: Record<string, unknown>): string {
  const firstQuestion = Array.isArray(input['questions']) ? (input['questions'][0] as Record<string, unknown> | undefined) : undefined;
  const target =
    text(firstQuestion?.['question']) ??
    toolPaths(input)[0] ??
    text(input['command']) ??
    text(input['pattern']) ??
    text(input['url']) ??
    text(input['query']) ??
    text(input['description']) ??
    text(input['subagent_type']);
  return target ? target.slice(0, 300) : name;
}

function questions(input: Record<string, unknown>): Question[] {
  const list = Array.isArray(input['questions']) ? (input['questions'] as Record<string, unknown>[]) : [];
  return list.map((item) => ({
    question: String(item['question'] ?? ''),
    header: text(item['header']),
    options: (Array.isArray(item['options']) ? (item['options'] as Record<string, unknown>[]) : []).map((option) => ({
      label: String(option['label'] ?? ''),
      description: text(option['description']),
    })),
    multiSelect: item['multiSelect'] === true,
  }));
}

interface ToolInfo {
  name: string;
  kind: ToolKind;
  title: string;
  subagent?: string;
}

export interface ControlResult {
  requestId: string;
  ok: boolean;
  response: Record<string, unknown>;
  error: string | null;
}

export interface Step {
  events: AgentEvent[];
  /** A message to write back to the CLI's stdin. */
  reply?: object;
  /** The CLI's answer to one of our control requests. */
  control?: ControlResult;
}

export function createTranslator() {
  let sessionId: string | null = null;
  let interrupting = false;
  const streamed = new Set<string>();
  const tools = new Map<string, ToolInfo>();
  /** Agent tool_use id to the subagent's task id, so its tool calls can name it. */
  const tasks = new Map<string, string>();
  const pending = new Map<string, PendingRequest>();
  let limitHit: { resetsAt: number | null } | null = null;

  const subagentFor = (parentId: string | null | undefined) => (parentId ? (tasks.get(parentId) ?? parentId) : undefined);

  function onAssistant(message: Extract<CliMessage, { type: 'assistant' }>, events: AgentEvent[]) {
    if (message.apiError === 'usage_limit_reached') noteLimit({ status: 'rejected', ...message.apiErrorParams?.rate_limit_info });
    const topLevel = !message.parent_tool_use_id;
    const alreadyStreamed = message.message.id !== undefined && streamed.has(message.message.id);
    for (const block of message.message.content) {
      if (block.type === 'text' && topLevel && !alreadyStreamed && block.text) events.push({ type: 'text', delta: block.text });
      if (block.type === 'thinking' && topLevel && !alreadyStreamed && block.thinking) events.push({ type: 'thinking', delta: block.thinking });
      if (block.type === 'tool_use' && block.id && block.name) {
        const info: ToolInfo = {
          name: block.name,
          kind: toolKind(block.name),
          title: toolTitle(block.name, block.input ?? {}),
          subagent: subagentFor(message.parent_tool_use_id),
        };
        tools.set(block.id, info);
        events.push({ type: 'tool', id: block.id, ...info, status: 'running' });
      }
    }
  }

  function onUser(message: Extract<CliMessage, { type: 'user' }>, events: AgentEvent[]) {
    if (typeof message.message.content === 'string') return;
    const declined = new Set(
      (message.tool_result_meta ?? [])
        .filter((meta) => meta.non_execution_kind || meta.permission_decision?.decision === 'reject')
        .map((meta) => meta.id),
    );
    for (const block of message.message.content) {
      if (block.type !== 'tool_result' || !block.tool_use_id) continue;
      const info = tools.get(block.tool_use_id);
      if (!info) continue;
      const status = declined.has(block.tool_use_id) ? 'declined' : block.is_error ? 'failed' : 'done';
      events.push({ type: 'tool', id: block.tool_use_id, ...info, status });
    }
  }

  function onResult(message: Extract<CliMessage, { type: 'result' }>, events: AgentEvent[]) {
    const perModel = Object.values(message.model_usage_since_last_result ?? {});
    if (perModel.length) {
      const sum = (pick: (usage: (typeof perModel)[number]) => number | undefined) => perModel.reduce((total, usage) => total + (pick(usage) ?? 0), 0);
      events.push({
        type: 'usage',
        inputTokens: sum((usage) => (usage.inputTokens ?? 0) + (usage.cacheReadInputTokens ?? 0) + (usage.cacheCreationInputTokens ?? 0)),
        outputTokens: sum((usage) => usage.outputTokens),
        costUsd: sum((usage) => usage.costUSD),
      });
    } else if (message.usage) {
      const usage = message.usage;
      events.push({
        type: 'usage',
        inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
        outputTokens: usage.output_tokens ?? null,
        costUsd: null,
      });
    }
    const succeeded = message.subtype === 'success' && !message.is_error;
    const aborted = interrupting || (message.terminal_reason?.startsWith('aborted') ?? false);
    const hit = limitHit;
    interrupting = false;
    limitHit = null;
    streamed.clear();
    if (succeeded) events.push({ type: 'turnEnd', status: 'completed', error: null });
    else if (aborted) events.push({ type: 'turnEnd', status: 'interrupted', error: null });
    else {
      const error = text(message.result) ?? message.errors?.[0] ?? message.subtype;
      events.push({ type: 'turnEnd', status: 'failed', error: hit ? usageLimitError(error, hit.resetsAt) : error });
    }
  }

  /** M6: a plan window the server rejected in this turn (`rate_limit_event` or the assistant's usage-limit error). */
  function noteLimit(info: { status?: string; rateLimitType?: string; resetsAt?: number } | undefined): void {
    if (info?.status !== 'rejected' || !PLAN_WINDOWS.test(info.rateLimitType ?? 'five_hour')) return;
    limitHit = { resetsAt: info.resetsAt ? info.resetsAt * 1000 : (limitHit?.resetsAt ?? null) };
  }

  function onControlRequest(message: Extract<CliMessage, { type: 'control_request' }>, events: AgentEvent[]): object | undefined {
    const request = CanUseTool.safeParse(message.request);
    if (!request.success) return controlError(message.request_id, `Unsupported request: ${message.request.subtype}`);
    const { tool_name: toolName, input = {}, agent_id: subagent } = request.data;
    if (toolName === 'AskUserQuestion' || request.data.requires_user_interaction) {
      pending.set(message.request_id, { kind: 'question', input });
      events.push({ type: 'question', requestId: message.request_id, questions: questions(input), subagent });
      return undefined;
    }
    pending.set(message.request_id, { kind: 'permission', input });
    const kind = toolKind(toolName);
    events.push({
      type: 'permission',
      requestId: message.request_id,
      toolName,
      kind,
      title: toolTitle(toolName, input),
      detail: kind === 'execute' ? text(input['command']) : text(request.data.description),
      paths: toolPaths(input),
      subagent,
    });
    return undefined;
  }

  return {
    get sessionId() {
      return sessionId;
    },
    /** Marks the running turn as stopped by us, so its `result` ends as `interrupted`. */
    interrupting() {
      interrupting = true;
    },
    pending(requestId: string): PendingRequest | undefined {
      return pending.get(requestId);
    },
    settle(requestId: string): void {
      pending.delete(requestId);
    },
    pendingIds(): string[] {
      return [...pending.keys()];
    },

    push(line: string, now: number): Step {
      const parsed = parseLine(line);
      if (parsed.kind === 'ignored') return { events: [] };
      if (parsed.kind === 'malformed') return { events: [{ type: 'error', message: `Claude Code sent a message the app couldn't read (${parsed.reason}).` }] };
      const message = parsed.message;
      const events: AgentEvent[] = [];
      switch (message.type) {
        case 'system':
          if (message.subtype === 'init' && message.session_id && message.session_id !== sessionId) {
            sessionId = message.session_id;
            events.push({ type: 'started', sessionId, model: message.model ?? null });
          }
          if (message.subtype === 'task_started' && message.tool_use_id && message.task_id) tasks.set(message.tool_use_id, message.task_id);
          return { events };
        case 'stream_event': {
          if (message.parent_tool_use_id) return { events };
          const { event } = message;
          if (event.type === 'message_start' && event.message?.id) streamed.add(event.message.id);
          if (event.delta?.type === 'text_delta' && event.delta.text) events.push({ type: 'text', delta: event.delta.text });
          if (event.delta?.type === 'thinking_delta' && event.delta.thinking) events.push({ type: 'thinking', delta: event.delta.thinking });
          return { events };
        }
        case 'assistant':
          onAssistant(message, events);
          return { events };
        case 'user':
          onUser(message, events);
          return { events };
        case 'result':
          onResult(message, events);
          return { events };
        case 'rate_limit_event': {
          noteLimit(message.rate_limit_info);
          const usage = usageFromRateLimit(message.rate_limit_info.unifiedWindows, now);
          return { events: usage ? [{ type: 'limits', usage }] : [] };
        }
        case 'control_request':
          return { events, reply: onControlRequest(message, events) };
        case 'control_cancel_request':
          if (pending.delete(message.request_id)) events.push({ type: 'requestCancelled', requestId: message.request_id });
          return { events };
        case 'control_response': {
          const { response } = message;
          return {
            events,
            control: {
              requestId: response.request_id,
              ok: response.subtype === 'success',
              response: response.response ?? {},
              error: response.subtype === 'success' ? null : (response.error ?? response.subtype),
            },
          };
        }
      }
    },
  };
}

export type Translator = ReturnType<typeof createTranslator>;
